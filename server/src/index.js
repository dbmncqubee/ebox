// EBox — сервер. Запуск: npm start (див. README.md / DEPLOY.md)
import fs from "node:fs";
import path from "node:path";
import express from "express";
import compression from "compression";
import cookieParser from "cookie-parser";
import { config } from "./config.js";
import { db, migrate } from "./db.js";
import { HttpError, badRequest } from "./lib/http.js";
import { t } from "./lib/i18n.js";
import { publicUser } from "./lib/model.js";
import { refreshNbu } from "./lib/currency.js";
import { photoThumb } from "./lib/photos.js";
import authRoutes, { loadUser, THEMES } from "./routes/auth.js";
import profileRoutes from "./routes/profile.js";
import storeRoutes from "./routes/stores/index.js";
import warehouseRoutes from "./routes/warehouses.js";
import prroRoutes, { keyRoutes } from "./routes/prro.js";
import billingRoutes, { billingPublic } from "./routes/billing.js";
import siteRoutes, { downloadRoutes } from "./routes/site.js";
import publicApi from "./routes/publicApi.js";
import { bumpStore } from "./lib/changes.js";
import { myState, readonlyStoreIds } from "./services/billing/access.js";
import { renewDue } from "./services/billing/service.js";
import { startAutoClose } from "./services/prro/autoclose.js";
import { startChannelSync } from "./services/channels/sync.js";
import { buildFeed, feedPhoto } from "./services/channels/export.js";
import { accountFromRow } from "./services/channels/orders.js";
import { startNpSync } from "./services/delivery/ttn.js";
import { kyiv, kyivToday } from "./lib/time.js";

const app = express();
if (config.TRUST_PROXY) app.set("trust proxy", true);
app.disable("x-powered-by");
// Стиснення відповідей (API, сторінка): списки товарів у JSON — у кілька разів менші. Файли сайту стиснуті заздалегідь
// (нижче), фото, архіви й програма для ПК і так стиснуті — їх не чіпаємо.
const SKIP_GZIP = /^\/(assets|media|download|feeds\/prom\/[^/]+\/img)\//;
app.use(compression({ threshold: 1024, filter: (req, res) => !SKIP_GZIP.test(req.path) && compression.filter(req, res) }));

// Один адрес сайту — як у PUBLIC_URL. www.ebox.org.ua ↔ ebox.org.ua переадресовуються завжди.
// FORCE_PUBLIC_HOST=1 (вмикати, коли домен уже працює) — ще й технічна адреса *.up.railway.app веде на домен.
const PUBLIC = new URL(config.PUBLIC_URL);
const OTHER = PUBLIC.hostname.startsWith("www.") ? PUBLIC.hostname.slice(4) : "www." + PUBLIC.hostname;
// Адреси, під якими прийшов запит: Host і X-Forwarded-Host (хостинг може підставити свою технічну адресу в одне з них).
// Переадресовуємо, лише якщо ЖОДНА з них не є PUBLIC_URL — інакше можна зациклитись (ERR_TOO_MANY_REDIRECTS).
const hostsOf = (req) => [req.hostname, req.get("x-forwarded-host"), req.get("host")]
  .flatMap((h) => String(h || "").split(","))
  .map((h) => h.trim().toLowerCase().replace(/:\d+$/, ""))
  .filter(Boolean);
app.use((req, res, next) => {
  const hosts = hostsOf(req);
  if (hosts.includes(PUBLIC.hostname)) return next();
  const force = process.env.FORCE_PUBLIC_HOST === "1" && !req.path.startsWith("/download/desktop/publish") && req.path !== "/api/site";
  // www → без www — постійна (301); технічна адреса хостингу → домен — тимчасова (302): браузери її не запам'ятовують
  // Cache-Control: браузер і програма не запам'ятовують 301 «назавжди» — інакше після зміни налаштувань домену
  // старий запам'ятований 301 у протилежний бік дає нескінченне коло (ERR_TOO_MANY_REDIRECTS)
  if (hosts.includes(OTHER)) { res.set("Cache-Control", "public, max-age=3600"); return res.redirect(301, config.PUBLIC_URL + req.originalUrl); }
  if (force) return res.redirect(302, config.PUBLIC_URL + req.originalUrl);
  next();
});
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false, limit: "2mb" }));
app.use(cookieParser());

// Розробка: React на іншому порту (Vite) — дозволяємо запити з cookie
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && config.DEV_ORIGINS.includes(origin)) {
    res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Requested-With", "Access-Control-Allow-Methods": "GET,POST,DELETE" });
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  next();
});

app.use(loadUser);

// збірка сайту (час створення index.html): змінилась після оновлення — відкриті сторінки перезавантажуються самі (web/src/lib/build.js)
const BUILD = (() => { try { return String(Math.round(fs.statSync(path.join(config.PUBLIC_DIR, "index.html")).mtimeMs)); } catch { return ""; } })();
// Захист від підробки запитів: зміни даних — лише з нашої сторінки (заголовок X-Requested-With чужий сайт не надішле).
// Публічне API (/api/v1) — за ключем у заголовку, а не cookie: підробка запиту там неможлива, перевірка не потрібна.
app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || req.path.startsWith("/v1/")) return next();
  if (req.get("x-requested-with") !== "fetch") return res.status(403).json({ ok: false, error: t("err.forbidden") });
  next();
});
// Сеанс завершили з іншого пристрою — будь-який запит API відповідає 401
app.use("/api", (req, res, next) => {
  if (req.sessionEnded && req.path !== "/auth/login" && req.path !== "/auth/register") {
    return res.status(401).json({ ok: false, session_ended: true, redirect: "/login?ended=1" });
  }
  res.set("Cache-Control", "no-store");
  if (BUILD) res.set("X-EBox-Build", BUILD);
  next();
});

app.use("/api/auth", authRoutes);

app.get("/api/me", async (req, res) => {
  if (!req.user) return res.json({ ok: true, user: null, theme: THEMES.includes(req.cookies.theme) ? req.cookies.theme : "auto" });
  const u = req.user;
  // незалежні запити — разом
  const [ro, owned, billing] = await Promise.all([readonlyStoreIds(u), db("stores").where({ owner_id: u.id }).select("id"), myState(u)]);
  res.json({ ok: true, user: publicUser(u), theme: u.theme, billing, readonly: ro, owned: owned.map((s) => s.id) });
});

app.post("/api/settings", async (req, res) => {
  const theme = req.body?.theme;
  if (!THEMES.includes(theme)) return badRequest(res);
  if (req.user) await db("users").where({ id: req.user.id }).update({ theme });
  res.cookie("theme", theme, { maxAge: 365 * 86400000, sameSite: "lax", httpOnly: false, path: "/" });
  res.json({ ok: true });
});

// Успішна зміна в магазині — сигнал власним сайтам магазину оновити каталог (lib/changes.js, /api/v1/changes)
app.use("/api/stores/:storeId", (req, res, next) => {
  // дії в незавершеному документі «Запасів» каталог не змінюють (зміниться, коли документ проведуть); кошик продавця — теж
  if (req.method !== "GET" && !/^\/stock\/drafts\/[^/]+\/(ops|drop)$/.test(req.path) && req.path !== "/cart-sync") res.on("finish",() => { if (res.statusCode < 400) bumpStore(Number(req.params.storeId)).catch(() => {}); });
  next();
});
app.use("/api/warehouses", (req, res, next) => {
  if (req.method !== "GET" && req.user) {
    res.on("finish", async () => {
      if (res.statusCode >= 400) return;
      for (const s of await db("stores").where({ owner_id: req.user.id }).select("id").catch(() => [])) bumpStore(s.id).catch(() => {});
    });
  }
  next();
});

app.use("/api/profile", profileRoutes);
app.use("/api/prro", keyRoutes);
app.use("/api/stores", storeRoutes);
app.use("/api/warehouses", warehouseRoutes);
app.use("/api/stores/:storeId/prro", prroRoutes);
app.use("/api/billing", billingRoutes);
app.use("/billing", billingPublic);      // повернення з LiqPay і callback (без /api)
app.use("/api/site", siteRoutes);
app.use("/download", downloadRoutes);
app.use("/api/v1", publicApi);           // публічне API магазину — за ключем (налаштування магазину → «API»)

app.use("/api", (req, res) => res.status(404).json({ ok: false, error: t("err.bad_request") }));

// Фото товарів і профілю
const media = path.join(config.STORAGE_DIR, "media");
fs.mkdirSync(media, { recursive: true });
app.get("/media/thumbs/:productId/:file", async (req, res, next) => {
  try {
    const file = await photoThumb(req.params.productId, req.params.file);
    if (!file) return res.status(404).type("text/plain").send("Not found");
    res.set("Cache-Control", "public, max-age=604800").sendFile(file);
  } catch (e) { next(e); }
});
app.use("/media", express.static(media, { maxAge: "7d", fallthrough: false }));

// Файл товарів для Prom (вигрузка товарів EBox) і фото до нього — за секретним посиланням, без входу
app.get("/feeds/prom/:file", async (req, res, next) => {
  try {
    const m = /^([a-f0-9]{40})\.xml$/.exec(req.params.file);
    const row = m && await db("channel_accounts").where({ feed_token: m[1] }).first();
    if (!row) return res.status(404).type("text/plain").send("Not found");
    res.set("Cache-Control", "no-store").type("application/xml; charset=utf-8").send(await buildFeed(accountFromRow(row)));
  } catch (e) { next(e); }
});
app.get("/feeds/prom/:token/img/:file", async (req, res, next) => {
  try {
    const ph = await feedPhoto(req.params.token, req.params.file);
    if (!ph) return res.status(404).type("text/plain").send("Not found");
    res.set("Cache-Control", "public, max-age=86400").type(ph.type).sendFile(ph.file);
  } catch (e) { next(e); }
});

// Сайт (React-збірка): файли з хешем у назві — довгий кеш, сторінки — завжди свіжі
const pub = config.PUBLIC_DIR;
// заздалегідь стиснуті файли сайту (.br / .gz поруч з оригіналом — їх робить збірка): віддаємо без стискання на льоту
const ASSETS = path.join(pub, "assets");
app.use("/assets", (req, res, next) => {
  const file = path.join(ASSETS, path.normalize(decodeURIComponent(req.path)));
  if (!file.startsWith(ASSETS + path.sep)) return next();
  const accept = String(req.get("accept-encoding") || "");
  for (const [enc, ext] of [["br", ".br"], ["gzip", ".gz"]]) {
    if (!accept.includes(enc) || !fs.existsSync(file + ext)) continue;
    res.set({ "Content-Encoding": enc, Vary: "Accept-Encoding", "Cache-Control": "public, max-age=31536000, immutable" });
    res.type(path.extname(file));
    return res.sendFile(file + ext);
  }
  next();
});
app.use(express.static(pub, {
  index: false,
  setHeaders: (res, file) => {
    if (/[\\/]assets[\\/]/.test(file)) res.set("Cache-Control", "public, max-age=31536000, immutable");
  },
}));
app.get(/.*/, (req, res) => {
  const index = path.join(pub, "index.html");
  if (!fs.existsSync(index)) return res.status(503).send("Сайт ще не зібрано: cd web && npm run build");
  res.set("Cache-Control", "no-store");
  res.sendFile(index);
});

// Помилки → JSON (для API) або текст
app.use((err, req, res, next) => {    // Express розпізнає обробник помилок за чотирма параметрами
  if (err instanceof HttpError) return res.status(err.status).json({ ok: false, error: err.message, ...err.extra });
  if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ ok: false, error: t("err.too_long") });
  console.error(new Date().toISOString(), req.method, req.originalUrl, err);
  res.status(500).json({ ok: false, error: "Помилка на сервері. Спробуйте ще раз." });
});

await migrate();
refreshNbu();

// Автопродовження підписок — раз на день о 06:00 за Києвом, у цьому ж процесі (окремий cron не потрібен).
// Вимкнути: RENEW_IN_PROCESS=0 (тоді — npm run billing-renew за розкладом).
if (process.env.RENEW_IN_PROCESS !== "0") {
  let lastDay = "";
  setInterval(async () => {
    const day = kyivToday();
    if (kyiv(new Date(), "%H") !== "06" || day === lastDay) return;
    lastDay = day;
    try { console.log(new Date().toISOString(), "автопродовження:", JSON.stringify(await renewDue())); }
    catch (e) { console.error("автопродовження:", e); }
  }, 10 * 60000).unref();
}
startAutoClose();               // автозакриття змін ПРРО в обраний власником час
startChannelSync();             // замовлення, залишки й ціни майданчиків (Prom)
startNpSync();                  // стан посилок Нової пошти
const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`EBox: http://${config.HOST === "0.0.0.0" ? "127.0.0.1" : config.HOST}:${config.PORT}  (база: ${config.DATABASE_URL ? "MySQL" : "SQLite"})`);
});
// Зупинка (Railway під час нового розгортання надсилає SIGTERM): дочекатися поточних запитів, закрити базу й вийти
// спокійно — без помилок у журналі. Якщо запити не закінчились за 10 с — вийти все одно.
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.once(sig, () => {
    console.log(`EBox: зупинка (${sig})`);
    setTimeout(() => process.exit(0), 10000).unref();
    server.close(() => db.destroy().finally(() => process.exit(0)));
    server.closeIdleConnections?.();
  });
}
