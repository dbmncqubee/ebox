// Драйвер з офіційного сайту виробника: програма сама знаходить сторінку моделі, завантажує пакет драйвера, перевіряє
// цифровий підпис виробника й готує встановлення разом із залежностями. Сервер EBox драйверів не зберігає й не роздає.
//
//   findVendorDriver(dev)  → [{ vendor, url, referer, title, signers }] — що пропонує сайт виробника для цієї моделі
//   prepareVendorPackage(buf, dev, site) → { file, sha256, method, model, exact, args?, title } — пакет для printer-drivers.ps1:
//     method "seagull"   — драйвер Seagull (етикеткові Xprinter, TSC, Godex…): його DriverWizard ставить модель з усім потрібним
//                          (сертифікат видавця, монітори, файли моделей) і створює принтер на порту;
//     method "inf"       — пакет із .inf (підписаний): pnputil + модель на порт;
//     method "installer" — лише інсталятор виробника (без .inf): запускаємо його в тихому режимі (Inno Setup / NSIS).
// Нічого з завантаженого тут не запускається: лише розпаковка (expand.exe / Expand-Archive) і читання .inf.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { runPs, q } from "./ps.js";

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 EBox" };
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const unhtml = (s) => String(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

// Текст для пошуку моделі: назва від Windows + модель із коду USBPRINT\<Виробник><Модель><4 hex>
const deviceText = (dev) => [dev?.name || "", ...(dev?.ids || []).filter((x) => /^USBPRINT\\/i.test(x))
  .map((x) => String(x).split("\\")[1].replace(/[0-9A-F]{4}$/i, ""))].join(" ");
const RECEIPT = /\b(pos|xp|rp|zj|gp)[-\s]?(58|76|80)|thermal|receipt|чеков/i;

async function getText(url, referer) {
  const r = await fetch(url, { headers: { ...UA, ...(referer ? { Referer: referer } : {}) }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r.text();
}

// --- Сайти виробників ---------------------------------------------------------------------------------------------
// Xprinter (і безіменні чекові POS-58 / POS-80 — це плати Xprinter): сторінка моделі на xprintertech.com, файл «Windows…»
export function xprinterModel(dev) {
  const m = /\bXP-?([A-Z]{0,3}\d{2,4}[A-Z0-9]{0,4})\b/i.exec(deviceText(dev).replace(/Xprinter(?=XP)/gi, "Xprinter "));
  return m ? `xp${m[1]}`.toLowerCase() : "";
}
export function xprinterFiles(html) {
  return [...String(html).matchAll(/<li[^>]*data-title="([^"]*)"[\s\S]*?value="([^"]+)"[\s\S]*?<\/li>/gi)]
    .map((m) => ({ title: decode(m[1]), url: decode(m[2]) }));
}
async function xprinter(dev) {
  const base = "https://www.xprintertech.com";
  const html = await getText(`${base}/download`);
  const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>\s*([^<]{2,40}?)\s*<\/a>/gi)]
    .map((m) => ({ href: new URL(decode(m[1]), base).href, text: m[2].trim() })).filter((l) => /^XP|^[A-Z]{1,3}\d/i.test(l.text));
  const want = xprinterModel(dev);
  const order = [];
  const exact = want && links.find((l) => norm(l.text) === want);
  if (exact) order.push(exact);
  // моделі на сайті немає (або вона безіменна) — драйвер серії: чековий (58 / 76 / 80 мм) чи етикетковий
  const receipt = RECEIPT.test(deviceText(dev)) && !/\d{3}B\b/i.test(deviceText(dev));
  for (const alt of receipt ? ["xpq80c", "xp58iih", "xpq801k"] : ["xp365b", "xp420b", "xp460b"]) {
    const l = links.find((x) => norm(x.text) === alt);
    if (l && !order.includes(l)) order.push(l);
  }
  for (const link of order) {
    const files = xprinterFiles(await getText(link.href, `${base}/download`));
    const f = files.find((x) => /windows/i.test(x.title) && !/sdk|opos|nxp|virtual|com\b|tool/i.test(x.title));
    if (f) return [{ vendor: "Xprinter", url: new URL(f.url).href, referer: link.href, title: `${link.text}: ${f.title}`,
      signers: ["Seagull Software", "Zhuhai Hena", "Xprinter"] }];
  }
  return [];
}

// Rongta: сторінки «Download» на rongtatech.com — у кожного драйвера список «Applicable Model»
export function rongtaFiles(html) {
  const out = [];
  // посилання — у прихованому блоці (dowload_text_data) або в href кнопки
  for (const m of String(html).matchAll(/([\s\S]*?)(https:\/\/file\.globalso\.com\/file_manage\/[^"'<>\s]+?\.(?:zip|rar|exe))/gi)) {
    const text = unhtml(m[1]).slice(-900);
    if (out.some((o) => o.url === m[2])) continue;
    out.push({ text, url: decode(m[2]) });
  }
  return out;
}
async function rongta(dev) {
  const tokens = [...new Set([...deviceText(dev).matchAll(/\b(RP|RPP|ACE\s?[A-Z]|[A-Z]{1,2})-?(\d{2,4}[A-Z]?)\b/gi)].map((m) => norm(m[1] + m[2])))].filter(Boolean);
  if (!tokens.length) return [];
  for (const p of ["/download/", "/download/2/", "/download/3/"]) {
    let html;
    try { html = await getText(`https://www.rongtatech.com${p}`); } catch { break; }
    for (const f of rongtaFiles(html)) {
      if (!/windows/i.test(f.text) || /mac|linux|chrome/i.test(f.text.slice(-200).split("Applicable")[0])) continue;
      const list = (f.text.split(/Applicable\s+Model/i).pop() || "").split(/[\/,\s]+/).map(norm).filter(Boolean);
      if (tokens.some((t) => list.includes(t))) return [{ vendor: "Rongta", url: f.url, referer: `https://www.rongtatech.com${p}`, title: `Rongta: ${path.basename(new URL(f.url).pathname)}`, signers: ["Rongta"] }];
    }
  }
  return [];
}

const SITES = [
  [/xprinter|\bxp-?\d/i, xprinter],
  [/rongta|\brpp?-?\d{2,3}|\bace\s?[a-z]\d/i, rongta],
];
// Безіменний чековий принтер (POS-80, «Printer POS-58») — найчастіше плата Xprinter
export async function findVendorDriver(dev, log = null) {
  const text = deviceText(dev);
  const sites = SITES.filter(([re]) => re.test(text)).map(([, f]) => f);
  if (!sites.length && RECEIPT.test(text)) sites.push(xprinter);
  for (const site of sites) {
    try { const r = await site(dev); if (r.length) return r; } catch (e) { log?.warn?.("принтери: сайт виробника", e.message); }
  }
  return [];
}

// --- Пакет --------------------------------------------------------------------------------------------------------
// CAB усередині інсталятора (Seagull та ін.): «MSCF», розмір — cbCabinet, версія 1.3
export function cabFrom(buf) {
  const sig = Buffer.from("MSCF\0\0\0\0", "latin1");
  for (let i = buf.indexOf(sig); i >= 0; i = buf.indexOf(sig, i + 1)) {
    if (i + 36 > buf.length) break;
    const size = buf.readUInt32LE(i + 8);
    if (size > 64 && i + size <= buf.length && buf[i + 24] === 3 && buf[i + 25] === 1) return buf.subarray(i, i + size);
  }
  return null;
}
// ZIP усередині самостійного інсталятора (.exe з архівом після заглушки). Початок архіву — із запису кінця архіву (EOCD):
// його позиція − розмір − зсув центрального каталогу (у заглушці теж трапляються байти «PK\3\4»)
export function zipFrom(buf) {
  if (buf[0] !== 0x4d || buf[1] !== 0x5a) return null;
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (eocd < 0 || eocd + 22 > buf.length) return null;
  const start = eocd - buf.readUInt32LE(eocd + 12) - buf.readUInt32LE(eocd + 16);
  if (start <= 0 || buf.readUInt32LE(start) !== 0x04034b50) return null;
  return buf.subarray(start, eocd + 22 + buf.readUInt16LE(eocd + 20));
}
const isZip = (buf) => buf[0] === 0x50 && buf[1] === 0x4b;

// Моделі з .inf: [{ name, ids[] }] — розділи моделей із [Manufacturer]
export function infModels(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/;.*$/, "").trim());
  const sections = new Map();
  let cur = null;
  for (const l of lines) {
    const head = /^\[(.+)\]$/.exec(l);
    if (head) { cur = head[1].trim().toLowerCase(); if (!sections.has(cur)) sections.set(cur, []); continue; }
    if (cur && l) sections.get(cur).push(l);
  }
  const strings = new Map((sections.get("strings") || []).map((l) => l.split("=").map((s) => s.trim().replace(/^"|"$/g, ""))).filter((x) => x.length === 2).map(([k, v]) => [k.toLowerCase(), v]));
  const str = (s) => s.replace(/%([^%]+)%/g, (_, k) => strings.get(k.toLowerCase()) ?? _).replace(/^"|"$/g, "");
  const secs = new Set();
  for (const l of sections.get("manufacturer") || []) {
    const [base, ...decor] = (l.split("=")[1] || "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!base) continue;
    secs.add(base.toLowerCase());
    for (const d of decor) secs.add(`${base}.${d}`.toLowerCase());
  }
  const byName = new Map();
  for (const s of secs) for (const l of sections.get(s) || []) {
    const eq = l.indexOf("=");
    if (eq < 0) continue;
    const name = str(l.slice(0, eq).trim());
    const ids = l.slice(eq + 1).split(",").slice(1).map((x) => x.trim().toUpperCase()).filter((x) => x.includes("\\"));
    const m = byName.get(name) || { name, ids: [] };
    for (const id of ids) if (!m.ids.includes(id)) m.ids.push(id);
    byName.set(name, m);
  }
  return [...byName.values()];
}
const fits = (own, id) => own.some((x) => x === id || (x.startsWith(id) && "&\\".includes(x[id.length])));
// Модель із .inf для пристрою: за кодом обладнання (exact), інакше — та сама модель у назві («XP-365B» → «Xprinter XP-D365B»:
// однакові цифри й літера моделі), найкоротша назва
export function pickInfModel(dev, models) {
  const own = (dev?.ids || []).map((x) => String(x).toUpperCase());
  const byId = models.find((m) => m.ids.some((id) => fits(own, id)));
  if (byId) return { model: byId.name, exact: true };
  const core = (s) => [...String(s).matchAll(/\b[a-z]{0,5}[-\s]?([a-z]?\d{2,4}[a-z]{0,2})\b/gi)].map((m) => m[1].toLowerCase().replace(/^[a-z](?=\d)/, ""));
  const want = new Set(core(deviceText(dev)).filter((c) => /\d{3}/.test(c)));
  const same = models.filter((m) => core(m.name).some((c) => want.has(c))).sort((a, b) => a.name.length - b.name.length);
  if (same.length) return { model: same[0].name, exact: false };
  // безіменний чековий (POS-80, «Printer POS-58») — модель тієї самої ширини стрічки, звичайної роздільності
  const width = /(?:\b(?:pos|xp|rp|zj|gp)[-\s]?|\b)(58|76|80)(?:\s?mm|\b)/i.exec(deviceText(dev))?.[1];
  if (!width || !RECEIPT.test(deviceText(dev))) return null;
  const w = models.filter((m) => new RegExp(`\\b(?:pos|xp|rp)?[-\\s]?${width}\\b(?!\\s*\\(?\\d{3}\\s*dpi)`, "i").test(m.name) && !/dpi/i.test(m.name))
    .sort((a, b) => a.name.length - b.name.length);
  return w.length ? { model: w[0].name, exact: false } : null;
}

const expandCab = (cab, dir) => new Promise((ok, fail) => {
  const p = spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "expand.exe"), [cab, "-F:*", dir], { windowsHide: true });
  p.on("error", fail); p.on("close", (c) => (c === 0 ? ok() : fail(new Error(`expand: код ${c}`))));
});
const expandZip = (zip, dir) => runPs(`Expand-Archive -LiteralPath ${q(zip)} -DestinationPath ${q(dir)} -Force`, 300000);
async function signer(file) {
  const s = JSON.parse((await runPs(`$s = Get-AuthenticodeSignature -LiteralPath ${q(file)}
[pscustomobject]@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress`)) || "{}");
  return { status: s.status || "", subject: s.subject || "" };
}
const signedBy = (s, list) => s.status === "Valid" && (list || []).some((n) => s.subject.toLowerCase().includes(String(n).toLowerCase()));

export async function prepareVendorPackage(buf, dev, site, log = null) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-vendor-"));
  const out = (data, ext, extra) => {
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const file = path.join(os.tmpdir(), `ebox-driver-${sha256.slice(0, 12)}${ext}`);
    fs.writeFileSync(file, data);
    return { file, sha256, title: site.title, vendor: site.vendor, ...extra };
  };
  const fromDir = (dir) => {
    const infs = walk(dir).filter((f) => /\.inf$/i.test(f));
    const models = infs.flatMap((f) => infModels(readInfText(fs.readFileSync(f))));
    const wizard = walk(dir).some((f) => /^driverwizard\.exe$/i.test(path.basename(f)));
    return { infs, models, wizard };
  };
  try {
    let exe = buf, exeName = "setup.exe";
    if (isZip(buf)) {
      const z = path.join(work, "z");
      fs.writeFileSync(path.join(work, "pkg.zip"), buf);
      await expandZip(path.join(work, "pkg.zip"), z);
      const d = fromDir(z);
      if (d.infs.length && !d.wizard) {
        const pick = pickInfModel(dev, d.models);
        if (!pick) throw new Error(`у драйвері виробника немає моделі «${dev.name}»`);
        return out(buf, ".zip", { method: "inf", ...pick });
      }
      const big = walk(z).filter((f) => /\.exe$/i.test(f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
      if (!big) throw new Error("в архіві виробника немає ні .inf, ні інсталятора");
      exeName = path.basename(big);
      exe = fs.readFileSync(big);
    }
    // інсталятор — лише з підписом самого виробника (або Seagull, який робить їм драйвери)
    const exeFile = path.join(work, exeName);
    fs.writeFileSync(exeFile, exe);
    const sig = await signer(exeFile);
    log?.info?.("принтери: інсталятор виробника", exeName, sig.status, sig.subject.replace(/,.*$/, ""));
    if (!signedBy(sig, site.signers)) throw new Error(`інсталятор «${exeName}» без підпису виробника (${sig.status} ${sig.subject.replace(/,.*$/, "")})`.trim());
    const cab = cabFrom(exe);
    const sfx = !cab && zipFrom(exe);
    if (cab || sfx) {
      const c = path.join(work, "c");
      fs.mkdirSync(c);
      if (cab) { fs.writeFileSync(path.join(work, "pkg.cab"), cab); await expandCab(path.join(work, "pkg.cab"), c); }
      else { fs.writeFileSync(path.join(work, "pkg.zip"), sfx); await expandZip(path.join(work, "pkg.zip"), c); }
      const d = fromDir(c);
      if (d.infs.length) {
        const pick = pickInfModel(dev, d.models);
        if (!pick) throw new Error(`у драйвері виробника немає моделі «${dev.name}»`);
        return out(cab || sfx, cab ? ".cab" : ".zip", { method: d.wizard ? "seagull" : "inf", ...pick });
      }
    }
    // лише інсталятор: тихий режим, який він сам підтримує
    const head = exe.subarray(0, Math.min(exe.length, 4e6)).toString("latin1");
    const args = /Inno Setup/.test(head) ? ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"] : /Nullsoft/.test(head) ? ["/S"] : null;
    if (!args) throw new Error(`інсталятор «${exeName}» не має тихого режиму — встановіть його вручну`);
    return out(exe, ".exe", { method: "installer", args, signers: site.signers, model: "", exact: false });
  } finally { fs.rm(work, { recursive: true, force: true }, () => {}); }
}
const readInfText = (b) => (b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("latin1"));

// Завантажити пакет із сайту виробника (з Referer — деякі сховища без нього не віддають файл)
export async function downloadVendor(site) {
  const r = await fetch(site.url, { headers: { ...UA, ...(site.referer ? { Referer: site.referer } : {}) }, signal: AbortSignal.timeout(900000) });
  if (!r.ok) throw new Error(`сайт виробника: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
