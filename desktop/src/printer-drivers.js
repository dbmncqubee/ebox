// Підключили принтер без драйвера — програма сама його помічає, шукає драйвер і встановлює (як HelpPrinter):
//   1) драйвер цієї моделі, уже встановлений у Windows (зокрема інсталятором виробника — для чекових принтерів так найчастіше);
//   2) Windows ще раз шукає драйвер у себе;  3) пакет із каталогу EBox (/download/printer-drivers/catalog.json);
//   4) Windows Update. Після цього принтер з'являється в списку «Налаштування → Друк» сам.
// Для більшості китайських чекових принтерів (POS-58 / POS-80, Xprinter) драйвера в Windows Update немає — лише від виробника.
// Підключення помічаємо за подією Windows (Win32_DeviceChangeEvent), а не постійним опитуванням.
// Права адміністратора потрібні лише на встановлення: printer-drivers.ps1 з папки програми, Windows питає дозвіл один раз.
// На інших системах (розробка) нічого не робить.
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const IS_WIN = process.platform === "win32";

// Принтер без драйвера — два випадки:
//   1) пристрій із помилкою Windows (код ≠ 0): принтер або USB-пристрій класу «принтер» (07);
//   2) Windows дала USB-принтеру лише загальний драйвер і порт (USB001), але принтера на цьому порту немає —
//      помилки тут немає, тож шукаємо порт без принтера (так виглядає чековий POS-80 без драйвера в Windows 11).
// ids — коди пристрою й батьківського USB-пристрою (VID/PID): за ними шукають Windows Update і каталог EBox.
const SCAN_PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$queues = @(Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { $_.PortName })
$all = @(Get-CimInstance Win32_PnPEntity)
$byId = @{}
foreach ($d in $all) { $byId[$d.PNPDeviceID] = $d }
$r = @()
foreach ($d in $all) {
  $hw = @($d.HardwareID | Where-Object { $_ }); $cid = @($d.CompatibleID | Where-Object { $_ })
  $isPrinter = $d.PNPClass -eq 'Printer' -or ($cid -match '^USB\\\\Class_07') -or ($hw -match '^(USBPRINT|LPTENUM|WSDPRINT)\\\\')
  if (-not $isPrinter) { continue }
  $port = ''
  if ($d.PNPDeviceID -match '^(USBPRINT|LPTENUM)\\\\') {
    try { $port = [string](Get-ItemProperty -LiteralPath ('HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\' + $d.PNPDeviceID + '\\Device Parameters') -Name PortName -ErrorAction Stop).PortName } catch { }
  }
  $broken = $d.ConfigManagerErrorCode -ne 0
  $noQueue = $port -and ($queues -notcontains $port)
  if (-not ($broken -or $noQueue)) { continue }
  $ids = @($hw + $cid)
  try {
    $parent = (Get-PnpDeviceProperty -InstanceId $d.PNPDeviceID -KeyName DEVPKEY_Device_Parent -ErrorAction Stop).Data
    if ($parent -and $byId[$parent]) { $ids += @($byId[$parent].HardwareID | Where-Object { $_ }) }
  } catch { }
  $r += [pscustomobject]@{ id = $d.PNPDeviceID; name = $d.Name; code = $d.ConfigManagerErrorCode; port = $port; ids = $ids }
}
ConvertTo-Json -InputObject $r -Compress -Depth 4`;

// Драйвери принтерів, уже встановлені в Windows (зокрема інсталятором виробника, без INF): назва й код обладнання
const DRIVERS_PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$r = @(Get-PrinterDriver -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ name = $_.Name; hw = [string]$_.HardwareID; mfg = [string]$_.Manufacturer } })
ConvertTo-Json -InputObject $r -Compress -Depth 3`;

// Рядок у stdout на кожну зміну пристроїв (підключили / відключили)
const WATCH_PS = `
Register-CimIndicationEvent -ClassName Win32_DeviceChangeEvent -SourceIdentifier ebox | Out-Null
while ($true) {
  $null = Wait-Event -SourceIdentifier ebox
  Get-Event -SourceIdentifier ebox -ErrorAction SilentlyContinue | Remove-Event
  [Console]::Out.WriteLine('change'); [Console]::Out.Flush()
}`;

const encode = (script) => Buffer.from(script, "utf16le").toString("base64");
const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encode(script)];
export const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function runPs(script, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", psArgs(script), { windowsHide: true });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    const t = setTimeout(() => p.kill(), timeout);
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      if (code === 0) resolve(out.trim());
      else reject(new Error((err.trim().split("\n")[0] || `PowerShell: код ${code}`).slice(0, 300)));
    });
  });
}

// Назва для людини: як її дає Windows, або модель з коду пристрою (USBPRINT\XprinterXP-58C1A2B → XprinterXP-58C)
export function deviceName(d) {
  if (d.name && !/^(unknown|невідом)/i.test(d.name)) return d.name;
  const usbprint = (d.ids || []).find((x) => /^USBPRINT\\/i.test(x));
  if (usbprint) return usbprint.split("\\")[1].replace(/[0-9A-F]{4}$/i, "") || "Принтер";
  return "Принтер";
}

// Пакет каталогу для пристрою: код каталогу збігається з кодом пристрою повністю або до межі «&» / «\»
// (USB\VID_0483&PID_5743 підходить для USB\VID_0483&PID_5743&REV_0200, але не для …PID_57431)
export function matchCatalog(items, ids) {
  const own = (ids || []).map((x) => String(x).toLowerCase());
  for (const it of Array.isArray(items) ? items : []) {
    for (const raw of it.ids || []) {
      const c = String(raw).toLowerCase();
      if (own.some((x) => x === c || (x.startsWith(c) && "&\\".includes(x[c.length])))) return it;
    }
  }
  return null;
}

// Системні драйвери Windows — не «драйвер моделі»: їх ніколи не обираємо самі
const SYSTEM_DRIVER = /^(microsoft|universal print|remote desktop|send to onenote|fax|generic \/ text only)/i;
// Чековий принтер (ESC/POS): за назвою чи кодом моделі або за USB-контролером, який ставлять у такі принтери
const THERMAL_NAME = /\b(pos|xp|rp|tm-?t|zj|gp)[-\s]?(58|76|80)|thermal|receipt|чеков/i;
const THERMAL_VID = /vid_(0483|0416|1fc9|28e9|0fe6|6868|154f|1504|0dd4|4b43|0519|20d1|1659)\b/i;
const widthOf = (s) => /(?:\b(?:pos|xp|rp|tm-?t|zj|gp)[-\s]?|\b)(58|76|80)(?:\s?mm|[a-z]|\b)/i.exec(s)?.[1] || null;

// Модель у назві: «XP-365B», «POS-80», «TE200», «ZD220» → «xp365b», «pos80», «te200», «zd220» (літери + цифри [+ літери])
const models = (s) => new Set([...String(s || "").matchAll(/\b([a-z]{1,5})[-\s]?(\d{2,4})([a-z]{0,2})\b/gi)]
  .map((m) => (m[1] + m[2] + m[3]).toLowerCase()).filter((x) => !/^(usb|lpt|com|rev|vid|pid|class)\d/.test(x)));

// Уже встановлений драйвер для пристрою (назва драйвера або null) — для чекових принтерів і принтерів етикеток:
//   1) код обладнання драйвера збігається з кодом пристрою (повністю або до межі & / \);
//   2) та сама модель у назві пристрою й драйвера (Xprinter XP-365B ↔ «Xprinter XP-365B», TSC TE200 ↔ «TSC TE200»);
//   3) лише чековий принтер: драйвер чекового принтера тієї самої ширини стрічки (POS-80 → XP-80C).
// Драйвер етикеток чековому принтеру (і навпаки) чи інша ширина (58 замість 80) не підходять.
export function pickInstalledDriver(dev, drivers) {
  const list = (Array.isArray(drivers) ? drivers : []).filter((d) => d?.name && !SYSTEM_DRIVER.test(d.name));
  const ids = (dev?.ids || []).map((x) => String(x).toLowerCase());
  for (const d of list) {
    const hw = String(d.hw || "").toLowerCase();
    if (hw && ids.some((x) => x === hw || (x.startsWith(hw) && "&\\".includes(x[hw.length])))) return d.name;
  }
  const own = models(dev?.name);
  const same = list.find((d) => [...models(d.name)].some((m) => own.has(m)));
  if (same) return same.name;
  const text = `${dev?.name || ""} ${(dev?.ids || []).join(" ")}`;
  if (!THERMAL_NAME.test(text) && !THERMAL_VID.test(text)) return null;
  const width = widthOf(dev?.name || "") || widthOf((dev?.ids || []).join(" "));
  if (!width) return null;
  const fits = list.filter((d) => THERMAL_NAME.test(d.name) && widthOf(d.name) === width);
  return fits.length === 1 ? fits[0].name : fits.length > 1 ? fits.sort((a, b) => a.name.length - b.name.length)[0].name : null;
}

export class PrinterDrivers extends EventEmitter {
  // site() — адреса сайту EBox; printersNow() — назви принтерів Windows; scriptPath — printer-drivers.ps1
  constructor({ site, printersNow, scriptPath, log }) {
    super();
    Object.assign(this, { site, printersNow, scriptPath, log });
    this.devices = [];   // [{ id, name, port, ids }]
    this.job = null;     // { id, name, step, method?, driver?, printer?, message? }
    this.queue = [];     // хто чекає своєї черги: драйвери ставимо по одному
    this.timer = null;
    this.watcher = null;
    this.stopped = false;
  }
  get state() { return { devices: this.devices.map(({ id, name }) => ({ id, name })), job: this.job }; }
  changed() { this.emit("state", this.state); }

  start() {
    if (!IS_WIN) return;
    this.soon(3000);
    this.watch();
  }
  stop() { this.stopped = true; clearTimeout(this.timer); this.watcher?.kill(); }
  soon(ms = 2500) { clearTimeout(this.timer); this.timer = setTimeout(() => this.scan().catch(() => {}), ms); }

  watch() {
    if (this.stopped) return;
    const p = spawn("powershell.exe", psArgs(WATCH_PS), { windowsHide: true });
    this.watcher = p;
    p.stdout.on("data", () => this.soon());
    p.on("close", () => { if (!this.stopped) setTimeout(() => this.watch(), 30000); });   // упав — пізніше знову
    p.on("error", (e) => this.log.warn("принтери: спостереження за пристроями", e.message));
  }

  async scan() {
    if (!IS_WIN) return this.state;
    let list = [];
    try { list = JSON.parse((await runPs(SCAN_PS)) || "[]"); } catch (e) { this.log.warn("принтери: пошук", e.message); return this.state; }
    const before = new Set(this.devices.map((d) => d.id));
    this.devices = (Array.isArray(list) ? list : [list]).filter((d) => d?.id).map((d) => ({ id: d.id, name: deviceName(d), port: d.port || "", ids: d.ids || [] }));
    this.changed();
    for (const d of this.devices) if (!before.has(d.id)) this.emit("found", d);
    return this.state;
  }

  async catalog() {
    try {
      const r = await fetch(`${this.site()}/download/printer-drivers/catalog.json`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
      return r.ok ? (await r.json()).items || [] : [];
    } catch { return []; }
  }

  // Пакет із каталогу — у тимчасову папку, із перевіркою sha256 (вдруге перевіряє вже скрипт адміністратора)
  async download(item) {
    const r = await fetch(`${this.site()}/download/printer-drivers/${encodeURIComponent(item.file)}`, { signal: AbortSignal.timeout(300000) });
    if (!r.ok) throw new Error(`каталог EBox: ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    if (hash !== String(item.sha256).toLowerCase()) throw new Error("пакет драйвера пошкоджений");
    const file = path.join(os.tmpdir(), `ebox-driver-${hash.slice(0, 12)}.zip`);
    fs.writeFileSync(file, buf);
    return file;
  }

  set(patch) { this.job = { ...this.job, ...patch }; this.changed(); }

  async installedDrivers() {
    try { const r = JSON.parse((await runPs(DRIVERS_PS)) || "[]"); return Array.isArray(r) ? r : [r]; } catch { return []; }
  }

  // Кілька принтерів без драйвера — по одному: поки ставиться перший, решта чекає в черзі
  async install(id) {
    if (!IS_WIN) return { ok: false, error: "Лише для Windows" };
    if (this.job && !["done", "not_found", "error", "cancelled"].includes(this.job.step)) {
      if (this.job.id !== id && !this.queue.includes(id)) this.queue.push(id);
      return { ok: true, queued: true };
    }
    try { return await this.installOne(id); } finally {
      const next = this.queue.shift();
      if (next) setTimeout(() => this.install(next), 500);
    }
  }

  async installOne(id) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev) return { ok: false, error: "Принтер не знайдено — перевірте, чи він підключений" };
    this.job = { id, name: dev.name, step: "prepare" };
    this.changed();
    let pkg = null;
    try {
      // уже встановлений драйвер цієї моделі (зокрема від виробника) — без пошуку в інтернеті
      const driverName = pickInstalledDriver(dev, await this.installedDrivers());
      const item = driverName ? null : matchCatalog(await this.catalog(), dev.ids);
      if (item) { this.set({ step: "download" }); pkg = await this.download(item).then((file) => ({ file, sha256: item.sha256 })).catch((e) => { this.log.warn("принтери: каталог", e.message); return null; }); }
      const printersBefore = new Set(await this.printersNow());
      const result = await this.elevated({ deviceId: id, name: dev.name, port: dev.port, ids: dev.ids, driverName,
        package: pkg?.file || null, sha256: pkg?.sha256 || null, windowsUpdate: true });
      if (result.step === "done") {
        // Windows додає принтер не миттєво: чекаємо, поки програма його побачить
        let printer = result.printer || "";
        for (let i = 0; i < 30 && !printer; i++) {
          printer = (await this.printersNow()).find((n) => !printersBefore.has(n)) || "";
          if (!printer) await new Promise((r) => setTimeout(r, 1000));
        }
        this.set({ step: "done", method: result.method, driver: result.driver || driverName || "", printer });
      } else this.set(result);
      this.log.info("принтери: драйвер", dev.name, JSON.stringify(this.job));
    } catch (e) {
      this.set({ step: "error", message: e.message });
    } finally {
      if (pkg?.file) fs.rm(pkg.file, { force: true }, () => {});
      this.soon(1500);
    }
    return { ok: this.job.step === "done", job: this.job };
  }

  // printer-drivers.ps1 з правами адміністратора; поки працює — стан із файлу йде на сторінку
  elevated(params) {
    const status = path.join(os.tmpdir(), `ebox-pd-${crypto.randomBytes(6).toString("hex")}.json`);
    const b64 = Buffer.from(JSON.stringify(params), "utf8").toString("base64");
    const inner = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${this.scriptPath}" -ParamsB64 ${b64} -StatusFile "${status}"`;
    const outer = `$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList ${q(inner)}; exit $p.ExitCode`;
    let last = null;
    const read = () => { try { const s = JSON.parse(fs.readFileSync(status, "utf8").replace(/^\ufeff/, "")); if (s?.step && s.step !== last?.step) { last = s; this.set(s); } } catch { /* ще не записано */ } };
    const poll = setInterval(read, 700);
    return runPs(outer, 15 * 60000)
      .then(() => { read(); return last || { step: "error", message: "Встановлення не відповіло" }; })
      .catch((e) => (/cancel|скасов|отмен/i.test(e.message) ? { step: "cancelled" } : { step: "error", message: e.message }))
      .finally(() => { clearInterval(poll); fs.rm(status, { force: true }, () => {}); });
  }
}

// --- Формат паперу в драйвері. Chromium не передає драйверу свій розмір сторінки — драйвер друкує на своєму
// формате за замовчуванням (XP-80C: «80 x 297 мм» → чек різався на шматки; етикетка — не того розміру).
// Тому перед друком ставимо принтеру (для цього користувача, без прав адміністратора) формат під документ:
// чек — рулон тієї ж ширини паперу (58 / 80), етикетка — точний формат W×H, власний розмір або «USER».
const PS_HEAD = (name) => `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Printing, ReachFramework
$PSF = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
$PSK = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords'
$q = (New-Object System.Printing.LocalPrintServer).GetPrintQueue(${q(name)})
$caps = New-Object System.Xml.XmlDocument; $caps.Load($q.GetPrintCapabilitiesAsXml())
$ns = New-Object System.Xml.XmlNamespaceManager($caps.NameTable); $ns.AddNamespace('psf', $PSF)
$X = "//psf:Feature[@name='psk:PageMediaSize']/psf:Option"
function Size($o, $n) { $v = $o.SelectSingleNode("psf:ScoredProperty[@name='psk:$n']/psf:Value", $ns); if ($v) { [int64]$v.InnerText } else { 0 } }
function Cur() { $t = New-Object System.Xml.XmlDocument; $t.Load($q.UserPrintTicket.GetXmlStream()); $o = $t.SelectSingleNode($X, $ns); if ($o) { @{ name = $o.GetAttribute('name'); w = (Size $o 'MediaSizeWidth'); h = (Size $o 'MediaSizeHeight') } } }
`;
const FORMS_PS = (name) => PS_HEAD(name) + `
$opts = @(foreach ($o in $caps.SelectNodes($X, $ns)) { $d = $o.SelectSingleNode("psf:Property[@name='psk:DisplayName']/psf:Value", $ns); @{ name = $o.GetAttribute('name'); w = (Size $o 'MediaSizeWidth'); h = (Size $o 'MediaSizeHeight'); label = $(if ($d) { $d.InnerText } else { '' }) } })
$custom = [bool]$caps.SelectSingleNode("//psf:ParameterDef[@name='psk:PageMediaSizeMediaSizeWidth']", $ns)
@{ cur = (Cur); custom = $custom; opts = $opts } | ConvertTo-Json -Depth 4 -Compress
`;
const SET_FORM_PS = (name, f) => PS_HEAD(name) + `
$opt = ${q(f.name)}; $w = ${Math.round(f.w)}; $h = ${Math.round(f.h)}
$prefix = $opt.Split(':')[0]; $uri = $caps.DocumentElement.GetNamespaceOfPrefix($prefix); if (-not $uri) { $uri = $PSK }
$I = '<psf:Value xsi:type="xsd:integer">'
if (${f.custom ? "$true" : "$false"}) {
  $body = '<psf:Feature name="psk:PageMediaSize"><psf:Option name="psk:CustomMediaSize"><psf:ScoredProperty name="psk:MediaSizeWidth"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeWidth"/></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight"><psf:ParameterRef name="psk:PageMediaSizeMediaSizeHeight"/></psf:ScoredProperty></psf:Option></psf:Feature>' +
    '<psf:ParameterInit name="psk:PageMediaSizeMediaSizeWidth">' + $I + $w + '</psf:Value></psf:ParameterInit><psf:ParameterInit name="psk:PageMediaSizeMediaSizeHeight">' + $I + $h + '</psf:Value></psf:ParameterInit>'
} else {
  $body = '<psf:Feature name="psk:PageMediaSize"><psf:Option name="' + $opt + '"><psf:ScoredProperty name="psk:MediaSizeWidth">' + $I + $w + '</psf:Value></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight">' + $I + $h + '</psf:Value></psf:ScoredProperty></psf:Option></psf:Feature>'
}
$delta = '<psf:PrintTicket xmlns:psf="' + $PSF + '" xmlns:psk="' + $PSK + '" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:' + $prefix + '="' + $uri + '" version="1">' + $body + '</psf:PrintTicket>'
$ms = New-Object System.IO.MemoryStream(,[Text.Encoding]::UTF8.GetBytes($delta))
$r = $q.MergeAndValidatePrintTicket($q.UserPrintTicket, (New-Object System.Printing.PrintTicket($ms)))
$q.UserPrintTicket = $r.ValidatedPrintTicket
$q.Commit(); $q.Refresh()
(Cur) | ConvertTo-Json -Compress
`;

const mm = (um) => Math.round(um / 100) / 10;
// «80(72.1) x 3276 mm» → папір 80, друк 72.1; без дужок — ширина формату
export function formWidths(o) {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*\(\s*(\d+(?:[.,]\d+)?)\s*\)/.exec(o.label || "");
  const num = (s) => Number(String(s).replace(",", "."));
  return m ? { paper: num(m[1]), printable: num(m[2]) } : { paper: mm(o.w), printable: mm(o.w) };
}
// Вибір формату драйвера. size: { width, height? } мм (без height — чек на рулоні).
// → { name, w, h (мкм), custom?, keep?, printable (мм) } або null (не чіпати)
export function pickForm({ opts = [], cur, custom }, size) {
  const W = Number(size.width) || 0, H = Number(size.height) || 0;
  if (!W) return null;
  const same = (o) => cur && o.name === cur.name && Math.abs(o.w - cur.w) < 600 && Math.abs(o.h - cur.h) < 600;
  if (!H) {   // чек: рулон (висота ≥ 1 м) з тією ж шириною паперу
    const rolls = opts.filter((o) => o.h >= 1000000).map((o) => ({ ...o, ...formWidths(o) }));
    if (!rolls.length) return null;
    const byPaper = rolls.filter((o) => Math.abs(o.paper - W) <= 1.5);
    let pick = byPaper.find(same)
      || byPaper.sort((a, b) => a.printable - b.printable)[0]   // ширина друку — найменша (менше ризику обрізати)
      || rolls.filter((o) => o.printable >= W - 1).sort((a, b) => a.printable - b.printable)[0]
      || rolls.sort((a, b) => b.printable - a.printable)[0];
    return { name: pick.name, w: pick.w, h: pick.h, printable: pick.printable, keep: same(pick) };
  }
  // етикетка: точний формат, інакше власний розмір драйвера, інакше «USER»
  const exact = opts.find((o) => Math.abs(o.w - W * 1000) <= 600 && Math.abs(o.h - H * 1000) <= 600 && o.name !== "psk:CustomMediaSize");
  if (exact) return { name: exact.name, w: exact.w, h: exact.h, printable: mm(exact.w), keep: same(exact) };
  const keepCur = cur && Math.abs(cur.w - W * 1000) <= 600 && Math.abs(cur.h - H * 1000) <= 600;
  if (custom) return { name: "psk:CustomMediaSize", w: W * 1000, h: H * 1000, custom: true, printable: W, keep: keepCur };
  const user = opts.find((o) => /(^|:)(Stock)?USER$/i.test(o.name) || /^USER\b/i.test(o.label || ""));
  if (user) return { name: user.name, w: W * 1000, h: H * 1000, printable: W, keep: keepCur };
  return null;
}

const formDone = new Map();   // принтер → { key, form } — що вже поставлено за цей запуск
// Ставить драйверу формат під документ; → { printable } (мм, ширина друку) або null
export async function ensureForm(printer, size, log) {
  if (process.platform !== "win32" || !printer || !(Number(size?.width) > 0)) return null;
  const key = `${size.width}x${size.height || "roll"}`;
  const done = formDone.get(printer);
  if (done?.key === key) return done.form;
  try {
    const info = JSON.parse((await runPs(FORMS_PS(printer), 20000)) || "{}");
    info.opts = [].concat(info.opts || []);
    const f = pickForm(info, size);
    if (f && !f.keep) {
      const now = JSON.parse((await runPs(SET_FORM_PS(printer, f), 20000)) || "null");
      log?.info?.("друк: формат", printer, key, "→", f.name, JSON.stringify(now));
    }
    const form = f ? { printable: f.printable, name: f.name } : null;
    formDone.set(printer, { key, form });
    return form;
  } catch (e) {
    log?.warn?.("друк: формат паперу", printer, e.message);
    return null;
  }
}
