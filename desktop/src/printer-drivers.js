// Принтер без драйвера: «Налаштування → Друк» → «Перевірити» показує підключені принтери, для яких у Windows немає
// драйвера; «Встановити драйвер» шукає його лише на прохання людини (автоматично нічого не ставиться):
//   1) драйвер цієї моделі, уже встановлений у Windows (зокрема інсталятором виробника);
//   2) каталог EBox — перевірені драйвери популярних чекових і етикеткових принтерів (/download/printer-drivers/catalog.json):
//      модель і коди обладнання зіставляються з сумісністю драйвера, пакет звіряється за sha256;
//   3) каталог Microsoft Update і Windows Update.
// Права адміністратора — лише на встановлення: printer-drivers.ps1 з папки програми, Windows питає дозвіл.
// Кожне встановлення (і невдале) — в історії (config.json), її показує сторінка налаштувань.
// На інших системах (розробка) нічого не робить.
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { runPs, q, psError } from "./ps.js";
export { runPs, q, psError };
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
export function deviceName(d) {
  if (d.name && !/^(unknown|невідом)/i.test(d.name)) return d.name;
  const usbprint = (d.ids || []).find((x) => /^USBPRINT\\/i.test(x));
  if (usbprint) return usbprint.split("\\")[1].replace(/[0-9A-F]{4}$/i, "") || "Принтер";
  return "Принтер";
}

// Коди обладнання з .inf — з розділів моделей: рядки «Назва = розділ_встановлення, HWID[, HWID…]» ([Manufacturer] → моделі)
export function infHardwareIds(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/;.*$/, "").trim());
  const sections = new Map();
  let cur = null;
  for (const l of lines) {
    const head = /^\[(.+)\]$/.exec(l);
    if (head) { cur = head[1].trim().toLowerCase(); if (!sections.has(cur)) sections.set(cur, []); continue; }
    if (cur && l) sections.get(cur).push(l);
  }
  const models = new Set();
  for (const l of sections.get("manufacturer") || []) {
    const [, rhs = ""] = l.split("=");
    const [base, ...decor] = rhs.split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!base) continue;
    models.add(base.toLowerCase());
    for (const d of decor) models.add(`${base}.${d}`.toLowerCase());
  }
  const ids = new Set();
  for (const m of models) for (const l of sections.get(m) || []) {
    const [, rhs = ""] = l.split("=");
    for (const id of rhs.split(",").slice(1).map((s) => s.trim()).filter(Boolean)) ids.add(id.toUpperCase());
  }
  return [...ids].filter((id) => /\\/.test(id));
}
// .inf буває в UTF-16 (з BOM) або в ANSI / UTF-8
export const readInf = (buf) => (buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("latin1"));
// Код із .inf підходить пристрою: збігається повністю або до межі «&» / «\»
const idFits = (devIds, infIds) => {
  const own = (devIds || []).map((x) => String(x).toLowerCase());
  return (infIds || []).some((raw) => { const c = String(raw).toLowerCase(); return own.some((x) => x === c || (x.startsWith(c) && "&\\".includes(x[c.length]))); });
};

// Каталог Microsoft Update (catalog.update.microsoft.com) — найбільша відкрита база підписаних драйверів виробників
// (Xprinter, Zebra, TSC, Brother, Epson, Pantum…), зокрема тих, яких Windows Update сам не пропонує.
// Шукає він за назвою пакета (там виробник, а не модель), тож: шукаємо за виробником / назвою, завантажуємо кілька
// найсвіжіших пакетів і беремо той, у чиєму .inf є точний код нашого принтера. Пакет підписаний — Windows ставить його сама.
const MSCAT = "https://www.catalog.update.microsoft.com";
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) EBox" };
const unhtml = (s) => String(s).replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
export function parseMsCatalog(html) {
  return [...String(html).matchAll(/<tr id="([0-9a-f-]{36})_R\d+"[\s\S]*?<\/tr>/g)].map((m) => {
    const c = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => unhtml(x[1]));
    return { id: m[1], title: c[1] || "", products: c[2] || "", kind: c[3] || "", date: c[4] || "", bytes: Number(/(\d+)\s*$/.exec(c[6] || "")?.[1] || 0) };
  });
}
// Що шукати для пристрою: повна назва, «виробник printer», виробник (назва — як її дає Windows з відповіді принтера: «Xprinter XP-365B»)
const GENERIC_WORD = /^(printer|принтер|unknown|невідом\S*|usb|generic|thermal|receipt|pos-?\d*|label)$/i;
export function msQueries(dev) {
  const name = String(dev?.name || "").replace(/\s+/g, " ").trim();
  const words = name.split(" ").filter(Boolean);
  let mfg = words.length > 1 && !GENERIC_WORD.test(words[0]) ? words[0] : "";
  if (!mfg) {   // назви немає — виробник із коду USBPRINT\<Виробник><Модель>…
    const usb = (dev?.ids || []).find((x) => /^USBPRINT\\/i.test(x));
    mfg = /^USBPRINT\\([A-Z][a-z]{2,})(?=[A-Z0-9_-])/.exec(usb || "")?.[1] || "";
    if (GENERIC_WORD.test(mfg)) mfg = "";
  }
  const all = [words.length > 1 || !GENERIC_WORD.test(name) ? name : "", mfg && `${mfg} printer`, mfg];
  return [...new Set(all.filter((q) => q && q.length >= 3 && !GENERIC_WORD.test(q)))];
}
// Порядок перевірки: пакет із моделлю пристрою в назві («Brother HL-1110 series») — першим, далі драйвери для Windows 10 / 11,
// свіжіші — раніше; Microsoft (вбудовані) і завеликі — геть
const MODERN = /windows (10|11)|vibranium|server 20(16|19|22|25)/i;
export function rankMsCatalog(rows, dev = null) {
  const time = (d) => Date.parse(d) || 0;
  const own = models(dev?.name);
  const named = (r) => [...models(r.title)].some((m) => own.has(m));
  return rows.filter((r) => /printer/i.test(`${r.kind} ${r.title}`) && !/^microsoft\b/i.test(r.title) && (!r.bytes || r.bytes < 400e6))
    .sort((a, b) => (named(b) - named(a)) || (MODERN.test(b.products) - MODERN.test(a.products)) || time(b.date) - time(a.date));
}

// Платформа драйверів цієї Windows (драйвер x64 на ARM-ноутбуці не працює)
const HOST_ENV = { AMD64: "Windows x64", ARM64: "Windows ARM64", X86: "Windows NT x86" }[
  String(process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE || "").toUpperCase()] || "";

// Пакет каталогу для пристрою:
//   1) код каталогу збігається з кодом пристрою повністю або до межі «&» / «\»
//      (USB\VID_0483&PID_5743 підходить для USB\VID_0483&PID_5743&REV_0200, але не для …PID_57431);
//   2) пакет без коду (драйвер, знятий з іншого ПК) — за моделлю чи шириною стрічки, як pickInstalledDriver (dev — пристрій).
// Пакети іншої платформи (env) пропускаємо.
export function matchCatalog(items, ids, dev = null, env = HOST_ENV) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && (!it.env || !env || it.env === env));
  const own = (ids || []).map((x) => String(x).toLowerCase());
  for (const it of list) {
    for (const raw of it.ids || []) {
      const c = String(raw).toLowerCase();
      if (own.some((x) => x === c || (x.startsWith(c) && "&\\".includes(x[c.length])))) return it;
    }
  }
  if (!dev) return null;
  const name = pickInstalledDriver(dev, list.map((it) => ({ name: it.driver || it.name, hw: "" })));
  return name ? list.find((it) => (it.driver || it.name) === name) : null;
}

// CAB усередині самостійного інсталятора (Seagull та ін.): заголовок «MSCF», розмір — у полі cbCabinet, версія 1.3.
// Повертає Buffer із CAB або null.
export function cabFrom(buf) {
  const sig = Buffer.from("MSCF\0\0\0\0", "latin1");
  for (let i = buf.indexOf(sig); i >= 0; i = buf.indexOf(sig, i + 1)) {
    if (i + 36 > buf.length) break;
    const size = buf.readUInt32LE(i + 8);
    if (size > 64 && i + size <= buf.length && buf[i + 24] === 3 && buf[i + 25] === 1) return buf.subarray(i, i + size);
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

// Драйвера немає ні в Windows, ні в каталогах Microsoft — відкриваємо офіційну сторінку драйверів виробника
// (EBox драйверів не зберігає й не роздає: лише показує, де їх бере сам виробник). Марка — з назви або коду пристрою.
const XPRINTER = "https://www.xprintertech.com/download.html";
const VENDORS = [
  [/xprinter/i, "Xprinter", XPRINTER],
  [/brother/i, "Brother", "https://support.brother.com/g/b/productsearch.aspx"],
  [/epson/i, "Epson", "https://www.epson.eu/en_EU/support"],
  [/canon/i, "Canon", "https://www.canon-europe.com/support/"],
  [/kyocera/i, "Kyocera", "https://www.kyoceradocumentsolutions.eu/en/support/downloads.html"],
  [/pantum/i, "Pantum", "https://global.pantum.com/"],
  [/xerox/i, "Xerox", "https://www.support.xerox.com/"],
  [/ricoh/i, "Ricoh", "https://support.ricoh.com/"],
  [/lexmark/i, "Lexmark", "https://support.lexmark.com/"],
  [/konica|minolta/i, "Konica Minolta", "https://www.konicaminolta.eu/eu-en/support/download-centre"],
  [/\boki\b|usbprint\\oki/i, "OKI", "https://www.oki.com/eu/printing/support/drivers-and-utilities/"],
  [/\bsharp\b|usbprint\\sharp/i, "Sharp", "https://www.sharp.eu/support"],
  [/zebra|\bztc\b/i, "Zebra", "https://www.zebra.com/us/en/support-downloads.html"],
  [/\btsc\b|usbprint\\tsc/i, "TSC", "https://www.tscprinters.com/EN/support"],
  [/godex/i, "Godex", "https://www.godexintl.com/downloads"],
  [/rongta/i, "Rongta", "https://www.rongtatech.com/download"],
  [/hprt/i, "HPRT", "https://www.hprt.com/Download/"],
  [/citizen/i, "Citizen", "https://www.citizen-systems.com/en/support"],
  [/\bstar\b|usbprint\\star/i, "Star Micronics", "https://starmicronics.com/support/"],
  [/bixolon/i, "Bixolon", "https://www.bixolon.com/"],
  [/gprinter|gainscha/i, "Gprinter", "https://www.gainscha.com/"],
  [/honeywell|intermec/i, "Honeywell", "https://sps.honeywell.com/"],
  [/\bhp\b|usbprint\\hp|hewlett|samsung/i, "HP", "https://support.hp.com/drivers"],
];
// { vendor, url }: сторінка виробника; безіменний чековий (POS-58 / POS-80 — сумісні з Xprinter) — сторінка Xprinter;
// невідома марка — пошук «<модель> driver»
export function vendorPage(dev) {
  const name = deviceName({ name: dev?.name, ids: dev?.ids || [] });
  const text = `${dev?.name || ""} ${(dev?.ids || []).join(" ")}`;
  for (const [re, vendor, url] of VENDORS) if (re.test(text)) return { vendor, url };
  if (THERMAL_NAME.test(text) || THERMAL_VID.test(text)) return { vendor: "Xprinter", url: XPRINTER };
  return { vendor: "", url: `https://www.google.com/search?q=${encodeURIComponent(`${name.slice(0, 120)} printer driver`)}` };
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
    this.stopped = false;
  }
  get state() { return { devices: this.devices.map(({ id, name }) => ({ id, name })), job: this.job }; }
  changed() { this.emit("state", this.state); }

  stop() { this.stopped = true; clearTimeout(this.timer); }
  soon(ms = 2500) { clearTimeout(this.timer); this.timer = setTimeout(() => this.scan().catch(() => {}), ms); }

  async scan() {
    if (!IS_WIN) return this.state;
    let list = [];
    try { list = JSON.parse((await runPs(SCAN_PS)) || "[]"); } catch (e) { this.log.warn("принтери: пошук", e.message); return this.state; }
    const before = new Set(this.devices.map((d) => d.id));
    this.devices = (Array.isArray(list) ? list : [list]).filter((d) => d?.id).map((d) => ({ id: d.id, name: deviceName(d), port: d.port || "", ids: d.ids || [] }));
    this.changed();
    for (const d of this.devices) {
      if (before.has(d.id)) continue;
      // у журнал — усе, що треба, щоб знайти драйвер для цієї моделі (коди пристрою, порт)
      this.log.info("принтери: без драйвера", JSON.stringify({ name: d.name, port: d.port, ids: d.ids }));
    }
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

  // Драйвер, який EBox не зберігає (ліцензія не дозволяє роздавати, напр. Seagull в етикеткових Xprinter): у каталозі
  // запис kind: "vendor" — офіційне посилання виробника (url, referer), sha256 інсталятора й підписант (signer).
  // Програма завантажує інсталятор саме з сайту виробника, звіряє sha256 і цифровий підпис, нічого не запускає —
  // лише дістає з нього CAB із .inf (його ставить printer-drivers.ps1 через pnputil). { file (.cab), sha256 }
  async vendorPackage(item) {
    if (!/^https:\/\//i.test(String(item.url || ""))) throw new Error("немає посилання виробника");
    const r = await fetch(item.url, { headers: { ...UA, ...(item.referer ? { Referer: item.referer } : {}) }, signal: AbortSignal.timeout(900000) });
    if (!r.ok) throw new Error(`сайт виробника: HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    if (hash !== String(item.sha256).toLowerCase()) throw new Error("інсталятор на сайті виробника змінився (контрольна сума не та)");
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-vendor-"));
    try {
      // виробник часто викладає інсталятор у .zip — беремо найбільший .exe з архіву
      let exe = path.join(work, "setup.exe"), data = buf;
      if (buf[0] === 0x50 && buf[1] === 0x4b) {
        const zip = path.join(work, "pkg.zip"), dir = path.join(work, "z");
        fs.writeFileSync(zip, buf);
        await runPs(`Expand-Archive -LiteralPath ${q(zip)} -DestinationPath ${q(dir)} -Force`, 300000);
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
        exe = walk(dir).filter((f) => /\.exe$/i.test(f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
        if (!exe) throw new Error("в архіві виробника немає інсталятора");
        data = fs.readFileSync(exe);
      } else fs.writeFileSync(exe, buf);
      if (item.signer) {
        const s = JSON.parse((await runPs(`$s = Get-AuthenticodeSignature -LiteralPath ${q(exe)}
[pscustomobject]@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress`)) || "{}");
        if (s.status !== "Valid" || !String(s.subject || "").toLowerCase().includes(String(item.signer).toLowerCase()))
          throw new Error(`підпис інсталятора не той: ${s.status || "?"} ${s.subject || ""}`.trim());
      }
      const cab = cabFrom(data);
      if (!cab) throw new Error("в інсталяторі виробника немає пакета драйвера");
      const sha256 = crypto.createHash("sha256").update(cab).digest("hex");
      const file = path.join(os.tmpdir(), `ebox-driver-${sha256.slice(0, 12)}.cab`);
      fs.writeFileSync(file, cab);
      return { file, sha256 };
    } finally { fs.rm(work, { recursive: true, force: true }, () => {}); }
  }

  // Драйвер із каталогу Microsoft Update: { file (.cab), sha256, title } або null. Без прав адміністратора — лише пошук,
  // завантаження й перевірка .inf; ставить уже printer-drivers.ps1. Які пакети вже перевіряли (коди з їхніх .inf) — у кеші,
  // щоб наступного разу не завантажувати знову.
  async msCatalog(dev, { maxPackages = 6, maxBytes = 250e6 } = {}) {
    const queries = msQueries(dev);
    if (!queries.length) { this.log.info("принтери: каталог Microsoft — немає за чим шукати", dev.name); return null; }
    this.set({ step: "ms_search" });
    const cacheFile = path.join(os.tmpdir(), "ebox-mscat-cache.json");
    let cache = {};
    try { cache = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch { /* ще немає */ }
    const rows = new Map();
    for (const q of queries) {
      try {
        const r = await fetch(`${MSCAT}/Search.aspx?q=${encodeURIComponent(q)}`, { headers: UA, signal: AbortSignal.timeout(30000) });
        for (const row of parseMsCatalog(await r.text())) if (!rows.has(row.id)) rows.set(row.id, row);
      } catch (e) { this.log.warn("принтери: каталог Microsoft, пошук", q, e.message); }
    }
    const list = rankMsCatalog([...rows.values()], dev);
    this.log.info("принтери: каталог Microsoft", JSON.stringify({ queries, found: rows.size, printers: list.length }));
    let bytes = 0, checked = 0;
    for (const row of list) {
      if (checked >= maxPackages || bytes + row.bytes > maxBytes) break;
      if (cache[row.id] && !idFits(dev.ids, cache[row.id])) continue;   // уже дивились — нашого принтера там немає
      checked++; bytes += row.bytes;
      this.set({ step: "ms_download", driver: row.title });
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-mscat-"));
      let keep = false;
      try {
        const body = "updateIDs=" + encodeURIComponent(JSON.stringify([{ size: 0, languages: "", uidInfo: row.id, updateID: row.id }]));
        const dlg = await (await fetch(`${MSCAT}/DownloadDialog.aspx`, { method: "POST", body, signal: AbortSignal.timeout(30000),
          headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" } })).text();
        const url = [...dlg.matchAll(/\.url\s*=\s*'([^']+)'/g)].map((m) => m[1]).find((u) => /^https:\/\/[^/]*windowsupdate\.com\/.+\.cab$/i.test(u));
        if (!url) continue;
        const res = await fetch(url, { signal: AbortSignal.timeout(600000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const cab = path.join(work, "driver.cab");
        fs.writeFileSync(cab, buf);
        const dir = path.join(work, "x");
        fs.mkdirSync(dir);
        await new Promise((ok, fail) => {
          const p = spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "expand.exe"), [cab, "-F:*", dir], { windowsHide: true });
          p.on("error", fail); p.on("close", (c) => (c === 0 ? ok() : fail(new Error(`expand: код ${c}`))));
        });
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
        const ids = [...new Set(walk(dir).filter((f) => /\.inf$/i.test(f)).flatMap((f) => infHardwareIds(readInf(fs.readFileSync(f)))))];
        cache[row.id] = ids;
        try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch { /* кеш — не обов'язково */ }
        if (!idFits(dev.ids, ids)) { this.log.info("принтери: каталог Microsoft — не той", row.title, row.date); continue; }
        keep = true;
        const file = path.join(os.tmpdir(), `ebox-driver-${row.id}.cab`);
        fs.renameSync(cab, file);
        this.log.info("принтери: каталог Microsoft — підходить", row.title, row.date, row.products);
        return { file, sha256: crypto.createHash("sha256").update(buf).digest("hex"), title: row.title };
      } catch (e) {
        this.log.warn("принтери: каталог Microsoft", row.title, e.message);
      } finally {
        fs.rm(work, { recursive: true, force: true }, () => {});
        if (!keep) this.set({ driver: "" });
      }
    }
    return null;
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
      const items = driverName ? [] : await this.catalog();
      const item = driverName ? null : matchCatalog(items, dev.ids, dev);
      this.log.info("принтери: вибір", dev.name, JSON.stringify({ installed: driverName || "", catalog: item?.name || "", catalogSize: items.length }));
      if (item?.kind === "vendor") {
        this.set({ step: "vendor_download", driver: item.vendor || "" });
        pkg = await this.vendorPackage(item).then((p) => ({ ...p, source: "vendor", printerDriver: item.driver || "" }))
          .catch((e) => { this.log.warn("принтери: сайт виробника", item.url, e.message); return null; });
        this.set({ driver: "" });
      } else if (item) { this.set({ step: "download" }); pkg = await this.download(item).then((file) => ({ file, sha256: item.sha256, source: "catalog" })).catch((e) => { this.log.warn("принтери: каталог", e.message); return null; }); }
      // немає ні на ПК, ні в каталозі EBox — шукаємо драйвер саме цієї моделі в каталозі Microsoft Update
      if (!driverName && !pkg) {
        pkg = await this.msCatalog(dev).then((p) => (p ? { ...p, source: "ms_catalog" } : null)).catch((e) => { this.log.warn("принтери: каталог Microsoft", e.message); return null; });
      }
      const printersBefore = new Set(await this.printersNow());
      const result = await this.elevated({ deviceId: id, name: dev.name, port: dev.port, ids: dev.ids, driverName,
        package: pkg?.file || null, sha256: pkg?.sha256 || null, packageSource: pkg?.source || "", printerDriver: pkg?.printerDriver || "", windowsUpdate: true });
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
      // історія встановлень (main.js зберігає її в config.json): чим закінчилось — крім «скасовано» (дозволу не дали — нічого не ставили)
      const j = this.job;
      if (["done", "not_found", "error"].includes(j?.step)) {
        this.emit("result", { at: new Date().toISOString(), device: dev.name, step: j.step, method: j.method || "", driver: j.driver || "",
          printer: j.printer || "", message: j.step === "error" ? String(j.message || "").slice(0, 300) : "" });
      }
      if (pkg?.file) fs.rm(pkg.file, { force: true }, () => {});
      this.soon(1500);
    }
    return { ok: this.job.step === "done", job: this.job };
  }

  // printer-drivers.ps1 з правами адміністратора; поки працює — стан із файлу йде на сторінку
  // Скрипт пише ще й журнал (<status>.log) — після завершення він іде в ebox.log: видно, на якому кроці зупинилось.
  elevated(params) {
    const status = path.join(os.tmpdir(), `ebox-pd-${crypto.randomBytes(6).toString("hex")}.json`);
    const b64 = Buffer.from(JSON.stringify(params), "utf8").toString("base64");
    const inner = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${this.scriptPath}" -ParamsB64 ${b64} -StatusFile "${status}"`;
    // відмова в дозволі — код 1223 (текст помилки залежить від мови Windows і кодування консолі, тож на нього не покладаємось)
    const outer = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
if (-not (Test-Path -LiteralPath ${q(this.scriptPath)})) { [Console]::Error.WriteLine('Немає файлу програми printer-drivers.ps1 — перевстановіть EBox'); exit 2 }
try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList ${q(inner)}; exit $p.ExitCode }
catch { $e = $_.Exception; while ($e) { if ($e.NativeErrorCode -eq 1223) { exit 1223 }; $e = $e.InnerException }; [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
    let last = null;
    const read = () => { try { const s = JSON.parse(fs.readFileSync(status, "utf8").replace(/^\ufeff/, "")); if (s?.step && s.step !== last?.step) { last = s; this.set(s); } } catch { /* ще не записано */ } };
    const poll = setInterval(read, 700);
    return runPs(outer, 15 * 60000)
      .then(() => { read(); return last || { step: "error", message: "Встановлення не відповіло" }; })
      .catch((e) => (e.code === 1223 || /cancel|скасов|отмен/i.test(e.message) ? { step: "cancelled" } : { step: "error", message: e.message }))
      .finally(() => {
        clearInterval(poll);
        try { this.log.info("принтери: встановлення\n" + fs.readFileSync(`${status}.log`, "utf8").replace(/^﻿/, "").trim().slice(-6000)); } catch { /* скрипт не запускався */ }
        fs.rm(status, { force: true }, () => {});
        fs.rm(`${status}.log`, { force: true }, () => {});
      });
  }
}
