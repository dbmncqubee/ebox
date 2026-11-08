// Публічна частина: дані головної сторінки (тарифи, юридична інформація) і завантаження програми EBox для ПК.
// Файли програми кладуть у storage/downloads/desktop/ (див. desktop/README.md):
//   інсталятор для Windows EBox-Setup-<версія>.exe, .blockmap і latest.yml.
// Програма на ПК сама перевіряє latest.yml, завантажує нову версію й ставить її (desktop/src/updater.js).
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { config } from "../config.js";
import { safeEqual } from "../lib/crypto.js";
import { enabled as billingEnabled } from "../services/billing/access.js";
import { PLANS, PERIODS, TRIAL_PLAN, plansWithPrices } from "../../../shared/data.js";
import { badRequest } from "../lib/http.js";

const router = express.Router();
const desktopDir = () => path.join(config.STORAGE_DIR, "downloads", "desktop");

// поле з latest.yml (version, path, sha512, releaseDate)
const ymlField = (yml, key) => new RegExp(`^${key}:\\s*'?([^'\\n]+?)'?\\s*$`, "m").exec(yml)?.[1];
// Збірка для Windows: latest.yml і адреса завантаження
const KINDS = {
  win: { feed: "latest.yml", url: "/download/desktop/latest", file: /^EBox-Setup-[\d.]+\.exe$/ },
};
// Остання версія програми з latest.yml: {version, file, size_mb, date, url}
let cache = {};
function desktopRelease(kind = "win") {
  const k = KINDS[kind];
  if (cache[kind] && Date.now() - cache[kind].at < 30000) return cache[kind].value;
  let value = null;
  try {
    const yml = fs.readFileSync(path.join(desktopDir(), k.feed), "utf8");
    const [version, file, date] = ["version", "path", "releaseDate"].map((f) => ymlField(yml, f));
    if (version && file && k.file.test(file) && fs.existsSync(path.join(desktopDir(), file))) {
      const size = fs.statSync(path.join(desktopDir(), file)).size;
      value = { version, file, size_mb: Math.max(1, Math.round(size / 1048576)), date: date ? date.slice(0, 10) : "", url: k.url };
    }
  } catch { value = null; }
  cache[kind] = { at: Date.now(), value };
  return value;
}

function legalInfo() {
  return {
    name: config.LEGAL_NAME, tax_id: config.LEGAL_TAX_ID, address: config.LEGAL_ADDRESS, email: config.LEGAL_EMAIL,
    phone: config.LEGAL_PHONE, updated: config.LEGAL_UPDATED, site: config.PUBLIC_URL.replace(/^https?:\/\//, ""),
    // [назва, ціна за місяць, «Бізнес»: за магазин і від скількох магазинів]
    plans: PLANS.filter((p) => p.price).map((p) => (p.custom ? [p.name, p.custom.per_store, p.custom.min] : [p.name, p.price])), periods: PERIODS, trial_days: config.TRIAL_DAYS,
  };
}

router.get("/", (req, res) => {
  res.json({ ok: true, plans: plansWithPrices(), periods: PERIODS, billing_on: billingEnabled(), trial_days: config.TRIAL_DAYS, trial_plan: TRIAL_PLAN,
    desktop: desktopRelease("win"), legal: legalInfo(), support_email: config.SUPPORT_EMAIL, year: new Date().getFullYear() });
});

// Файли сайту, які програма для ПК тримає в себе, щоб каса відкривалась і без зв'язку: сторінка, збірка (assets),
// картинки. version — щоб не качати те саме вдруге (змінюється з кожною збіркою сайту)
const APP_DIRS = ["assets", "img", "brands"];
router.get("/app", (req, res) => {
  const pub = config.PUBLIC_DIR, index = path.join(pub, "index.html");
  if (!fs.existsSync(index)) return res.status(503).json({ ok: false });
  const files = ["/index.html"];
  for (const dir of APP_DIRS) {
    const walk = (rel) => {
      for (const e of fs.readdirSync(path.join(pub, rel), { withFileTypes: true })) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) walk(r);
        else if (!/\.(br|gz|map)$/.test(e.name)) files.push("/" + r);
      }
    };
    if (fs.existsSync(path.join(pub, dir))) walk(dir);
  }
  const version = crypto.createHash("sha256").update(fs.readFileSync(index)).update(files.join("\n")).digest("hex").slice(0, 16);
  res.json({ ok: true, version, files });
});
export default router;

// --- /download ---
export const downloadRoutes = express.Router();
// Остання версія: інсталятор для Windows
const latest = (kind) => (req, res) => {
  const rel = desktopRelease(kind);
  if (!rel) return res.status(404).send(`Програма для Windows ще не опублікована на сервері.`);
  res.set("Cache-Control", "no-store");
  res.download(path.join(desktopDir(), rel.file), rel.file);
};
downloadRoutes.get("/desktop/latest", latest("win"));
downloadRoutes.get("/desktop", (req, res) => res.redirect("/download/desktop/latest"));
// Для автооновлення: latest.yml та інсталятор (.blockmap)
downloadRoutes.use("/desktop", (req, res, next) => {
  if (req.path.endsWith(".yml")) res.set("Cache-Control", "no-store");
  next();
}, (req, res, next) => express.static(desktopDir(), { index: false, fallthrough: true })(req, res, next),
// немає такого файлу (зокрема старі посилання на збірки, яких більше немає) — 404, а не сторінка сайту
(req, res, next) => (req.method === "GET" || req.method === "HEAD" ? res.status(404).send("Not found") : next()));

// --- Каталог драйверів принтерів для програми на ПК (desktop/src/printer-drivers.js) ---
// storage/downloads/printer-drivers/: catalog.json {items: [{name, ids: ["USB\\VID_…&PID_…", "USBPRINT\\…"], file, sha256}]}
// (або {kind: "vendor", url, referer?, signer?, vendor?, driver?, ids, sha256} — інсталятор лише на сайті виробника)
// і пакети .zip (папка драйвера з .inf). Додає їх desktop/scripts/printer-driver-pack.mjs — за тим самим токеном публікації.
const driversDir = () => path.join(config.STORAGE_DIR, "downloads", "printer-drivers");
const DRIVER_FILE = /^(catalog\.json|[a-z0-9][a-z0-9._-]{0,80}\.zip)$/i;
downloadRoutes.get("/printer-drivers/catalog.json", (req, res) => {
  res.set("Cache-Control", "no-store");
  const f = path.join(driversDir(), "catalog.json");
  if (!fs.existsSync(f)) return res.json({ items: [] });
  res.type("json").send(fs.readFileSync(f));
});
downloadRoutes.use("/printer-drivers", (req, res, next) => express.static(driversDir(), { index: false, fallthrough: true })(req, res, next),
  (req, res, next) => (req.method === "GET" || req.method === "HEAD" ? res.status(404).send("Not found") : next()));
downloadRoutes.put("/printer-drivers/publish/:name", publishAuth, express.raw({ type: () => true, limit: "80mb" }), (req, res) => {
  const name = req.params.name;
  if (!DRIVER_FILE.test(name)) return badRequest(res, "Недозволена назва файлу.");
  if (name === "catalog.json") {
    let cat;
    try { cat = JSON.parse(req.body.toString("utf8")); } catch { return badRequest(res, "catalog.json — не JSON."); }
    // kind: "vendor" — драйвер, який EBox не роздає (ліцензія виробника): лише офіційне https-посилання виробника,
    // sha256 інсталятора й коди обладнання; програма завантажує його сама з сайту виробника
    const vendor = (it) => it.kind === "vendor" && /^https:\/\/[^\s]+$/i.test(String(it.url || "")) && !it.file && it.ids.length;
    const ok = Array.isArray(cat?.items) && cat.items.every((it) => it && /^[0-9a-f]{64}$/i.test(String(it.sha256)) && Array.isArray(it.ids)
      && (vendor(it) || (typeof it.file === "string" && DRIVER_FILE.test(it.file) && it.file !== "catalog.json"
        // пакет «драйвер друку» без коду обладнання підбирається за назвою драйвера (модель / ширина стрічки)
        && (it.ids.length || (it.kind === "spool" && typeof it.driver === "string" && it.driver.trim())))));
    if (!ok) return badRequest(res, "catalog.json: items[] із file (.zip), sha256 і ids[] (або kind: spool з driver, або kind: vendor з url).");
  }
  fs.mkdirSync(driversDir(), { recursive: true });
  const tmp = path.join(driversDir(), `.${name}.tmp`);
  fs.writeFileSync(tmp, req.body);
  fs.renameSync(tmp, path.join(driversDir(), name));       // каталог підміняється цілим, не напівзаписаним
  res.json({ ok: true, size: req.body.length });
});

// --- Публікація нової версії програми (npm run release у desktop/ або GitHub Actions) ---
// Файли йдуть частинами по 16 МБ (будь-який хостинг пропустить), потім сервер звіряє latest.yml з інсталятором
// (розмір і sha512) і лише тоді підміняє версію. Доступ — за токеном DESKTOP_UPLOAD_TOKEN (не задано — вимкнено).
const ALLOWED = /^(latest\.yml|EBox-Setup-[\d.]+\.exe(\.blockmap)?)$/;
const incoming = () => path.join(desktopDir(), ".incoming");
function publishAuth(req, res, next) {
  const token = config.DESKTOP_UPLOAD_TOKEN;
  const got = String(req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(404).json({ ok: false, error: "Публікацію вимкнено: задайте DESKTOP_UPLOAD_TOKEN на сервері." });
  if (!got || !safeEqual(got, token)) return res.status(403).json({ ok: false, error: "Невірний токен публікації." });
  next();
}
// Місце на диску (том Railway невеликий): лишаємо тільки збірку, на яку вказує latest.yml. Старі інсталятори
// (по 100+ МБ) — геть; .blockmap попередньої версії Windows лишається (маленький, з ним оновлення качають лише різницю).
function pruneDesktop() {
  const dir = desktopDir();
  if (!fs.existsSync(dir)) return 0;
  let freed = 0;
  // збірок для Linux більше немає — їхні архіви й latest-linux.yml прибираємо
  for (const f of fs.readdirSync(dir)) {
    if (!/^(latest-linux\.yml|EBox-[\d.]+-linux-x64\.tar\.gz)$/.test(f)) continue;
    freed += fs.statSync(path.join(dir, f)).size;
    fs.rmSync(path.join(dir, f), { force: true });
  }
  for (const kind of Object.keys(KINDS)) {
    const k = KINDS[kind];
    let cur = null;
    try { cur = ymlField(fs.readFileSync(path.join(dir, k.feed), "utf8"), "path"); } catch { cur = null; }
    if (!cur) continue;                       // ще нічого не опубліковано — нічого й не чіпаємо
    for (const f of fs.readdirSync(dir)) {
      if (!k.file.test(f) || f === cur) continue;
      freed += fs.statSync(path.join(dir, f)).size;
      fs.rmSync(path.join(dir, f), { force: true });
    }
  }
  cache = {};
  return freed;
}
try { pruneDesktop(); } catch (e) { console.error("prune desktop", e?.message || e); }     // під час запуску сервера
downloadRoutes.post("/desktop/publish/start", publishAuth, (req, res) => {
  fs.rmSync(incoming(), { recursive: true, force: true });
  // перед завантаженням нової версії звільняємо місце: на диску лишаються лише поточні збірки
  const freed = pruneDesktop();
  fs.mkdirSync(incoming(), { recursive: true });
  res.json({ ok: true, freed_mb: Math.round(freed / 1048576) });
});
downloadRoutes.put("/desktop/publish/file/:name", publishAuth, express.raw({ type: () => true, limit: "20mb" }), (req, res) => {
  const name = req.params.name;
  if (!ALLOWED.test(name)) return badRequest(res, "Недозволена назва файлу.");
  if (!fs.existsSync(incoming())) return res.status(409).json({ ok: false, error: "Спершу /publish/start." });
  const file = path.join(incoming(), name);
  const offset = Number(req.query.offset) || 0;
  const have = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (offset !== have) return res.status(409).json({ ok: false, error: `Очікувався зсув ${have}.`, size: have });
  try { fs.appendFileSync(file, req.body); }
  catch (e) {
    // диск заповнений: шматок міг записатися частково — обрізаємо до початку частини, щоб повтор пішов з того самого місця
    try { fs.truncateSync(file, have); } catch { /* файл міг не створитися */ }
    if (e.code === "ENOSPC") return res.status(507).json({ ok: false, error: "На сервері закінчилося місце (том STORAGE_DIR). Збільште том на Railway або видаліть зайві файли й спробуйте ще раз.", size: have });
    throw e;
  }
  res.json({ ok: true, size: have + req.body.length });
});
downloadRoutes.post("/desktop/publish/finish", publishAuth, async (req, res) => {
  const dir = incoming();
  try {
    const feeds = Object.entries(KINDS).filter(([, k]) => fs.existsSync(path.join(dir, k.feed)));
    if (!feeds.length) throw new Error("Немає latest.yml.");
    const done = [];
    for (const [kind, k] of feeds) {
      const yml = fs.readFileSync(path.join(dir, k.feed), "utf8");
      const [version, file, sha] = ["version", "path", "sha512"].map((f) => ymlField(yml, f));
      if (!version || !file || !sha || !k.file.test(file)) throw new Error(`${k.feed} без version / path / sha512.`);
      const full = path.join(dir, file);
      if (!fs.existsSync(full)) throw new Error(`Немає файлу ${file}.`);
      const real = await new Promise((resolve, reject) => {
        const h = crypto.createHash("sha512");
        fs.createReadStream(full).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("base64"))).on("error", reject);
      });
      if (real !== sha) throw new Error(`${file} пошкоджено під час завантаження (sha512 не збігається). Спробуйте ще раз.`);
      done.push({ kind, k, version, file });
    }
    // спершу інсталятор, latest.yml — останнім: програми побачать нову версію, коли все вже на місці
    const ymls = new Set(Object.values(KINDS).map((k) => k.feed));
    for (const f of fs.readdirSync(dir).filter((f) => !ymls.has(f))) fs.renameSync(path.join(dir, f), path.join(desktopDir(), f));
    for (const { k } of done) fs.renameSync(path.join(dir, k.feed), path.join(desktopDir(), k.feed));
    fs.rmSync(dir, { recursive: true, force: true });
    // старі інсталятори прибираємо одразу (лишаються тільки поточні); старі .blockmap — крім попереднього
    pruneDesktop();
    for (const { k, file } of done) {
      if (k !== KINDS.win) continue;
      const maps = fs.readdirSync(desktopDir()).filter((f) => /^EBox-Setup-[\d.]+\.exe\.blockmap$/.test(f) && f !== `${file}.blockmap`)
        .sort((a, b) => fs.statSync(path.join(desktopDir(), b)).mtimeMs - fs.statSync(path.join(desktopDir(), a)).mtimeMs);
      for (const f of maps.slice(1)) fs.rmSync(path.join(desktopDir(), f), { force: true });
    }
    cache = {};
    res.json({ ok: true, version: done[0].version, file: done.map((d) => d.file).join(", ") });
  } catch (e) {
    badRequest(res, e.message);
  }
});
