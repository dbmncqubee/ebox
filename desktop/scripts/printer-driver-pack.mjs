// Пакет драйвера принтера для каталогу EBox (програма сама ставить його, коли підключать такий принтер).
//   node scripts/printer-driver-pack.mjs <папка драйвера з .inf> [--name "Xprinter XP-58 / XP-80"] [--publish]
// Що робить: шукає в .inf коди обладнання (USB\VID_…&PID_…, USBPRINT\…), пакує папку в .zip, рахує sha256
// і друкує запис для catalog.json. З --publish ще й завантажує .zip і оновлений catalog.json на сайт —
// потрібні EBOX_UPLOAD_TOKEN (той самий, що DESKTOP_UPLOAD_TOKEN на сервері) і, за потреби, EBOX_SITE.
// Беріть драйвер, який встановлюється через .inf (не лише .exe-інсталятор): Windows встановить його лише з цифровим підписом.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--name");
const nameArg = args.includes("--name") ? args[args.indexOf("--name") + 1] : "";
const publish = args.includes("--publish");
if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { console.error("Вкажіть папку драйвера з .inf"); process.exit(1); }

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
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
const ids = [...new Set(infs.flatMap((f) => infHardwareIds(readInf(f))))];
if (!ids.length) { console.error("Не знайшов кодів обладнання в .inf"); process.exit(1); }

const name = nameArg || path.basename(path.resolve(dir));
const file = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "driver"}.zip`;
const zip = path.join(os.tmpdir(), file);
fs.rmSync(zip, { force: true });
const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Compress-Archive -Path '${path.resolve(dir).replace(/'/g, "''")}\\*' -DestinationPath '${zip.replace(/'/g, "''")}' -Force`], { stdio: "inherit" });
if (r.status !== 0 || !fs.existsSync(zip)) { console.error("Не вдалося запакувати"); process.exit(1); }
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
const entry = { name, ids, file, sha256 };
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
