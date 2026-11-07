// Підключили принтер без драйвера — програма сама його помічає, шукає драйвер і встановлює (як HelpPrinter):
//   1) Windows ще раз шукає драйвер у себе;  2) пакет із каталогу EBox (/download/printer-drivers/catalog.json);
//   3) Windows Update. Після цього принтер з'являється в списку «Налаштування → Друк» сам.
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

// Принтер або USB-пристрій класу «принтер» (07), у якого немає драйвера (код помилки Windows ≠ 0)
const SCAN_PS = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$r = @(Get-CimInstance Win32_PnPEntity | Where-Object {
  $_.ConfigManagerErrorCode -ne 0 -and (
    $_.PNPClass -eq 'Printer' -or
    (@($_.CompatibleID) -match '^USB\\\\Class_07') -or
    (@($_.HardwareID) -match '^(USBPRINT|LPTENUM|WSDPRINT)\\\\'))
} | ForEach-Object { [pscustomobject]@{ id = $_.PNPDeviceID; name = $_.Name; code = $_.ConfigManagerErrorCode;
  ids = @(@($_.HardwareID) + @($_.CompatibleID) | Where-Object { $_ }) } })
ConvertTo-Json -InputObject $r -Compress -Depth 4`;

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
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

function runPs(script, timeout = 60000) {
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

export class PrinterDrivers extends EventEmitter {
  // site() — адреса сайту EBox; printersNow() — назви принтерів Windows; scriptPath — printer-drivers.ps1
  constructor({ site, printersNow, scriptPath, log }) {
    super();
    Object.assign(this, { site, printersNow, scriptPath, log });
    this.devices = [];   // [{ id, name, ids }]
    this.job = null;     // { id, name, step, method?, printer?, message? }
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
    this.devices = (Array.isArray(list) ? list : [list]).filter((d) => d?.id).map((d) => ({ id: d.id, name: deviceName(d), ids: d.ids || [] }));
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

  async install(id) {
    if (!IS_WIN) return { ok: false, error: "Лише для Windows" };
    if (this.job && !["done", "not_found", "error", "cancelled"].includes(this.job.step)) return { ok: false, error: "Вже встановлюється драйвер" };
    const dev = this.devices.find((d) => d.id === id);
    if (!dev) return { ok: false, error: "Принтер не знайдено — перевірте, чи він підключений" };
    this.job = { id, name: dev.name, step: "prepare" };
    this.changed();
    let pkg = null;
    try {
      const item = matchCatalog(await this.catalog(), dev.ids);
      if (item) { this.set({ step: "download" }); pkg = await this.download(item).then((file) => ({ file, sha256: item.sha256 })).catch((e) => { this.log.warn("принтери: каталог", e.message); return null; }); }
      const printersBefore = new Set(await this.printersNow());
      const result = await this.elevated({ deviceId: id, package: pkg?.file || null, sha256: pkg?.sha256 || null, windowsUpdate: true });
      if (result.step === "done") {
        // Windows додає принтер не миттєво: чекаємо, поки програма його побачить
        let printer = result.printer || "";
        for (let i = 0; i < 30 && !printer; i++) {
          printer = (await this.printersNow()).find((n) => !printersBefore.has(n)) || "";
          if (!printer) await new Promise((r) => setTimeout(r, 1000));
        }
        this.set({ step: "done", method: result.method, printer });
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
