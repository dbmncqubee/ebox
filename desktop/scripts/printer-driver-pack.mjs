// Пакет драйвера принтера для каталогу EBox (програма сама ставить його, коли підключать такий принтер).
//   node scripts/printer-driver-pack.mjs <папка драйвера з .inf> [--name "Xprinter XP-58 / XP-80"] [--publish]
// Що робить: шукає в .inf коди обладнання (USB\VID_…&PID_…, USBPRINT\…), пакує папку в .zip, рахує sha256
// і друкує запис для catalog.json. З --publish ще й завантажує .zip і оновлений catalog.json на сайт —
// потрібні EBOX_UPLOAD_TOKEN (той самий, що DESKTOP_UPLOAD_TOKEN на сервері) і, за потреби, EBOX_SITE.
// Беріть драйвер, який встановлюється через .inf (не лише .exe-інсталятор): Windows встановить його лише з цифровим підписом.
//
// Драйвер без .inf (його поставив .exe-інсталятор виробника, як Xprinter XP-58 / XP-80C) — знімаємо з цього ПК:
//   node scripts/printer-driver-pack.mjs --installed "XP-80C" [--name "Xprinter XP-80C (чековий 80 мм)"] [--publish]
// У пакет ідуть файли драйвера з spooldrivers і driver.json; програма ставить його так само, як інсталятор
// (AddPrinterDriverEx), а системні файли Unidrv / PScript бере з тієї Windows, куди ставить. Підбір — за кодом обладнання
// драйвера, а якщо його немає — за моделлю чи шириною стрічки в назві (POS-80 → XP-80C).
// Лише драйвери на Unidrv / PScript (усі файли перелічені у Windows); інші (Seagull тощо) — тільки з --force.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] || "" : "");
// Драйвер, який EBox не роздає (ліцензія виробника, напр. Seagull): у каталог іде лише посилання на інсталятор на сайті
// виробника, його sha256 і підписант — програма сама завантажує його звідти й дістає CAB із .inf.
//   node scripts/printer-driver-pack.mjs --vendor-exe <завантажений інсталятор> --url <офіційне посилання> [--referer <сторінка>]
//     [--signer "Seagull Software"] [--vendor Xprinter] [--driver "модель з .inf"] [--ids "USBPRINT\…,…"] --name "…" [--publish]
//   --driver + --ids — для пристроїв, коду яких у .inf немає: ставиться ця модель (лише для цих кодів).
const VALUE_OPTS = ["--name", "--installed", "--vendor-exe", "--url", "--referer", "--signer", "--vendor", "--driver", "--ids"];
const dir0 = args.find((a, i) => !a.startsWith("--") && !VALUE_OPTS.includes(args[i - 1]));
const vendorExe = (() => { const i = args.indexOf("--vendor-exe"); return i >= 0 ? args[i + 1] : ""; })();
let dir = dir0, vendorEntry = null;
if (vendorExe) {
  const buf = fs.readFileSync(vendorExe);           // як лежить на сайті виробника (.exe або .zip з ним) — від нього sha256
  let exePath = vendorExe, exeBuf = buf;
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const z = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-vendor-zip-"));
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${path.resolve(vendorExe).replace(/'/g, "''")}' -DestinationPath '${z.replace(/'/g, "''")}' -Force`], { stdio: "inherit" });
    if (r.status !== 0) process.exit(1);
    exePath = walk(z).filter((f) => /\.exe$/i.test(f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    if (!exePath) { console.error("В архіві немає .exe"); process.exit(1); }
    exeBuf = fs.readFileSync(exePath);
    console.log(`З архіву: ${path.basename(exePath)}`);
  }
  const url = (() => { const i = args.indexOf("--url"); return i >= 0 ? args[i + 1] : ""; })();
  if (!/^https:\/\//i.test(url)) { console.error("--url: офіційне https-посилання виробника на цей інсталятор"); process.exit(1); }
  const get = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] || "" : ""; };
  const signer = get("--signer");
  if (signer) {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$s = Get-AuthenticodeSignature -LiteralPath '${path.resolve(exePath).replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`], { encoding: "utf8" });
    const [st, subj = ""] = String(r.stdout).trim().split("|");
    if (st !== "Valid" || !subj.toLowerCase().includes(signer.toLowerCase())) { console.error(`Підпис інсталятора: ${st} ${subj}`); process.exit(1); }
    console.log(`Підпис: ${st} — ${subj}`);
  }
  const { cabFrom } = await import("../src/printer-drivers.js");
  const cab = cabFrom(exeBuf);
  if (!cab) { console.error("В інсталяторі немає CAB із драйвером"); process.exit(1); }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-vendor-"));
  fs.writeFileSync(path.join(work, "pkg.cab"), cab);
  fs.mkdirSync(path.join(work, "x"));
  const ex = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "expand.exe"), [path.join(work, "pkg.cab"), "-F:*", path.join(work, "x")], { encoding: "utf8" });
  if (ex.status !== 0) { console.error("expand:", ex.stdout, ex.stderr); process.exit(1); }
  dir = path.join(work, "x");
  vendorEntry = { kind: "vendor", url, ...(get("--referer") && { referer: get("--referer") }), ...(signer && { signer }),
    ...(get("--vendor") && { vendor: get("--vendor") }), ...(get("--driver") && { driver: get("--driver") }),
    sha256: crypto.createHash("sha256").update(buf).digest("hex"), extraIds: get("--ids") ? get("--ids").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : null };
}
const nameArg = opt("--name");
const installed = opt("--installed");
const publish = args.includes("--publish");
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])); }

// Файли Unidrv / PScript, які є в кожній Windows (ntprint.inf): у пакет не кладемо
const INBOX = new Set(["unidrv.dll", "unidrvui.dll", "unidrv.hlp", "unires.dll", "stdnames.gpd", "ttfsub.gpd",
  "pscript5.dll", "ps5ui.dll", "pscript.hlp", "pscript.ntf", "pscrptfe.ntf", "ps_schm.gdl", "msxpsinc.gpd", "msxpsinc.ppd"]);

let srcDir, ids, entryExtra = {}, defaultName;
if (installed) {
  const ps = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
$n = '${installed.replace(/'/g, "''")}'
$d = Get-CimInstance Win32_PrinterDriver | Where-Object { ($_.Name -split ',')[0] -eq $n } | Select-Object -First 1
if (-not $d) { exit 3 }
$env1 = ($d.Name -split ',')[2]
$g = Get-PrinterDriver -Name $n -PrinterEnvironment $env1 -ErrorAction SilentlyContinue
[pscustomobject]@{ name = $n; env = $env1; version = $d.Version; driverPath = $d.DriverPath; configFile = $d.ConfigFile; dataFile = $d.DataFile;
  helpFile = $d.HelpFile; deps = @($d.DependentFiles | Where-Object { $_ }); monitor = [string]$d.MonitorName; dataType = [string]$d.DefaultDataType;
  mfg = [string]$g.Manufacturer; hw = [string]$g.HardwareID; provider = [string]$g.Provider } | ConvertTo-Json -Compress -Depth 3`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  if (r.status === 3) { console.error(`Драйвера «${installed}» на цьому ПК немає (див. Get-PrinterDriver)`); process.exit(1); }
  if (r.status !== 0) { console.error(r.stderr || "PowerShell не відповів"); process.exit(1); }
  const d = JSON.parse(r.stdout);
  const base = (f) => path.basename(String(f || ""));
  const core = base(d.driverPath).toLowerCase();
  // Seagull (Xprinter / TSC / Godex етикетки): Windows не перелічує його файлів — дані моделей лежать поруч у spool\…\3
  // з тією ж версією в назві (xp#base_2022.1.3.0.cab, Defaults[XP]_2022.1.3.0.sds…). Монітор Seagull — лише для мережевих
  // принтерів (стан по мережі); для USB він не потрібен, тож пакет ставимо без нього.
  if (/^seagull_v3_printdispatcher\.dll$/.test(core)) {
    const ver = /_(\d+\.\d+\.\d+\.\d+)\.[^.]+$/.exec(base(d.dataFile))?.[1];
    if (!ver) { console.error(`Не знайшов версії Seagull у назві ${base(d.dataFile)}`); process.exit(1); }
    const dir3 = path.dirname(d.driverPath);
    const main = new Set([d.driverPath, d.configFile, d.dataFile, d.helpFile].map((f) => base(f).toLowerCase()));
    d.deps = fs.readdirSync(dir3).filter((n) => (n.includes(`_${ver}.`) || /^seagull_v3_.+\.dll$/i.test(n)) && !main.has(n.toLowerCase()))
      .map((n) => path.join(dir3, n));
    d.monitor = "";
    console.log(`Seagull ${ver}: ще ${d.deps.length} файлів моделей — ${d.deps.map(base).join(", ")}`);
  } else if (!["unidrv.dll", "pscript5.dll"].includes(core) && !args.includes("--force")) {
    console.error(`«${d.name}» — не Unidrv / PScript (${base(d.driverPath)}): Windows перелічує не всі його файли, і з іншого ПК він може не запрацювати.
` +
      "Візьміть у виробника пакет із .inf (для Seagull — Seagull Driver Wizard) або запустіть з --force на свій ризик.");
    process.exit(1);
  }
  if (d.monitor && !args.includes("--force")) { console.error(`Драйвер потребує монітора друку «${d.monitor}» — такий пакет не підтримується (--force — на свій ризик).`); process.exit(1); }
  srcDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-drv-"));
  const files = [d.driverPath, d.configFile, d.dataFile, d.helpFile, ...(d.deps || [])].filter(Boolean);
  const inbox = [];
  for (const f of files) {
    if (INBOX.has(base(f).toLowerCase())) { inbox.push(base(f)); continue; }
    fs.copyFileSync(f, path.join(srcDir, base(f)));
  }
  const manifest = { name: d.name, env: d.env, version: d.version || 3, driverPath: base(d.driverPath), configFile: base(d.configFile),
    dataFile: base(d.dataFile), helpFile: base(d.helpFile), dependentFiles: (d.deps || []).map(base), monitor: d.monitor || "",
    dataType: d.dataType || "", mfg: d.mfg || "", hw: d.hw || "", provider: d.provider || "", inbox: [...new Set(inbox)] };
  fs.writeFileSync(path.join(srcDir, "driver.json"), JSON.stringify(manifest, null, 2));
  console.log(`Файли драйвера: ${fs.readdirSync(srcDir).join(", ")}; системні (з Windows на місці): ${manifest.inbox.join(", ") || "—"}`);
  // без коду обладнання — службовий код (не збігається з жодним пристроєм; сервер вимагає непорожній ids[]),
  // а підбирає програма за назвою драйвера (модель / ширина стрічки)
  ids = d.hw ? [d.hw.toUpperCase()] : [`EBOX\\SPOOL\\${d.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`];
  entryExtra = { driver: d.name, kind: "spool", env: d.env };
  defaultName = d.name;
} else {
if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { console.error("Вкажіть папку драйвера з .inf або --installed \"назва драйвера\""); process.exit(1); }
srcDir = dir;
defaultName = path.basename(path.resolve(dir));

const infs = walk(dir).filter((f) => /\.inf$/i.test(f));
if (!infs.length) { console.error("У папці немає .inf — такий драйвер (лише .exe) програма встановити сама не зможе."); process.exit(1); }

// .inf буває в UTF-16 (з BOM) або в ANSI
const readInf = (f) => { const b = fs.readFileSync(f); return b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("latin1"); };
// Коди обладнання — з розділів моделей: рядки «Назва = розділ_встановлення, HWID[, HWID…]»
function infHardwareIds(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/;.*$/, "").trim());
  const sections = new Map();
  let cur = null;
  for (const l of lines) {
    const head = /^\[(.+)\]$/.exec(l);
    if (head) { cur = head[1].trim().toLowerCase(); sections.set(cur, []); continue; }
    if (cur && l) sections.get(cur).push(l);
  }
  const models = new Set();
  for (const l of sections.get("manufacturer") || []) {
    const [, rhs = ""] = l.split("=");
    const [base, ...decor] = rhs.split(",").map((s) => s.trim()).filter(Boolean);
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
ids = [...new Set(infs.flatMap((f) => infHardwareIds(readInf(f))))];
if (!ids.length) { console.error("Не знайшов кодів обладнання в .inf"); process.exit(1); }
}

if (vendorEntry) {
  // --driver + --ids: модель із .inf для пристроїв з іншим кодом — така модель має бути в .inf
  if (vendorEntry.driver && !walk(dir).filter((f) => /\.inf$/i.test(f)).some((f) => { const b = fs.readFileSync(f); return (b[0] === 0xff ? b.toString("utf16le") : b.toString("latin1")).includes(`"${vendorEntry.driver}"`); })) {
    console.error(`Моделі «${vendorEntry.driver}» у .inf немає`); process.exit(1);
  }
  const { extraIds, ...rest } = vendorEntry;
  const entry = { name: nameArg || defaultName, ...rest, ids: extraIds || ids };
  console.log(JSON.stringify({ ...entry, ids: entry.ids.length > 6 ? [...entry.ids.slice(0, 6), `… ще ${entry.ids.length - 6}`] : entry.ids }, null, 2));
  if (publish) {
    const SITE = (process.env.EBOX_SITE || pkg.ebox.upload || pkg.ebox.site).replace(/\/+$/, "");
    const TOKEN = process.env.EBOX_UPLOAD_TOKEN;
    if (!TOKEN) { console.error("Задайте EBOX_UPLOAD_TOKEN (той самий, що DESKTOP_UPLOAD_TOKEN на сервері)."); process.exit(1); }
    const cur = await fetch(`${SITE}/download/printer-drivers/catalog.json`, { cache: "no-store" }).then((x) => x.json()).catch(() => ({ items: [] }));
    const items = (cur.items || []).filter((it) => it.name !== entry.name);
    const res = await fetch(`${SITE}/download/printer-drivers/publish/catalog.json`, { method: "PUT", body: JSON.stringify({ items: [...items, entry] }, null, 2), headers: { Authorization: `Bearer ${TOKEN}` } });
    const j = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!j.ok) { console.error(`catalog.json: ${j.error}`); process.exit(1); }
    console.log(`Опубліковано на ${SITE}: тепер у каталозі ${items.length + 1} драйвер(ів).`);
  }
  process.exit(0);
}

const name = nameArg || defaultName;
const file = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "driver"}.zip`;
const zip = path.join(os.tmpdir(), file);
fs.rmSync(zip, { force: true });
const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Compress-Archive -Path '${path.resolve(srcDir).replace(/'/g, "''")}\\*' -DestinationPath '${zip.replace(/'/g, "''")}' -Force`], { stdio: "inherit" });
if (r.status !== 0 || !fs.existsSync(zip)) { console.error("Не вдалося запакувати"); process.exit(1); }
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
const entry = { name, ids, file, sha256, ...entryExtra };
console.log(`Пакет: ${zip} (${Math.round(fs.statSync(zip).size / 1024)} КБ)`);
console.log(JSON.stringify(entry, null, 2));

if (publish) {
  const SITE = (process.env.EBOX_SITE || pkg.ebox.upload || pkg.ebox.site).replace(/\/+$/, "");
  const TOKEN = process.env.EBOX_UPLOAD_TOKEN;
  if (!TOKEN) { console.error("Задайте EBOX_UPLOAD_TOKEN (той самий, що DESKTOP_UPLOAD_TOKEN на сервері)."); process.exit(1); }
  const put = async (n, body) => {
    const res = await fetch(`${SITE}/download/printer-drivers/publish/${n}`, { method: "PUT", body, headers: { Authorization: `Bearer ${TOKEN}` } });
    const j = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!j.ok) { console.error(`${n}: ${j.error}`); process.exit(1); }
  };
  const cur = await fetch(`${SITE}/download/printer-drivers/catalog.json`, { cache: "no-store" }).then((x) => x.json()).catch(() => ({ items: [] }));
  const items = (cur.items || []).filter((it) => it.file !== file);
  await put(file, fs.readFileSync(zip));                                   // спершу пакет, потім каталог з ним
  await put("catalog.json", Buffer.from(JSON.stringify({ items: [...items, entry] }, null, 2)));
  console.log(`Опубліковано на ${SITE}: тепер у каталозі ${items.length + 1} драйвер(ів).`);
}
