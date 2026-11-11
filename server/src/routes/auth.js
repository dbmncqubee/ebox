// Вхід, реєстрація, вихід, перевірка сеансу. Сеанс — запис у user_sessions (видно в профілі, звідти можна вийти).
import express from "express";
import { db, insert, nowSql, parseSql } from "../db.js";
import { enc, lookup, hashPassword, checkPassword, token as newToken } from "../lib/crypto.js";
import { getUser, publicUser } from "../lib/model.js";
import { t } from "../lib/i18n.js";
import { badRequest, invalid, formErrors, textRule, EMAIL_RE } from "../lib/http.js";

const COOKIE = "ebox_session";
// Кілька профілів в одному браузері (як у Gmail / Discord): ebox_accounts — усі сеанси цього браузера «id:токен,id:токен»,
// ebox_session — той, яким працюємо зараз. «Додати профіль» — вхід ще одним обліковим записом (список росте),
// перемкнутися — ebox_session = інший сеанс зі списку; «Вийти» — завершує поточний і переходить на наступний профіль
const LIST = "ebox_accounts";
const MAX_ACCOUNTS = 8;
const ENTRY_RE = /^\d+:[A-Za-z0-9_-]+$/;
const cookieOpts = (req) => ({ httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: YEARS5, path: "/" });
// записи списку + поточний сеанс (раніше списку не було — поточний теж у ньому)
function readList(req) {
  const out = String(req.cookies?.[LIST] || "").split(",").filter((x) => ENTRY_RE.test(x));
  const cur = String(req.cookies?.[COOKIE] || "");
  if (ENTRY_RE.test(cur) && !out.includes(cur)) out.unshift(cur);
  return out;
}
const writeList = (req, res, list) => (list.length ? res.cookie(LIST, list.slice(0, MAX_ACCOUNTS).join(","), cookieOpts(req)) : res.clearCookie(LIST, { path: "/" }));
// лише живі сеанси (не завершені з іншого пристрою чи в «Безпеці»)
async function liveList(req) {
  const list = readList(req);
  if (!list.length) return [];
  const rows = await db("user_sessions").whereIn("token", list.map((x) => x.split(":")[1])).select("user_id", "token");
  const ok = new Set(rows.map((r) => `${r.user_id}:${r.token}`));
  return list.filter((x) => ok.has(x));
}
const YEARS5 = 5 * 365 * 24 * 3600 * 1000;
const TOUCH_EVERY = 5 * 60 * 1000;
const USERNAME_RE = /^[a-z][a-z0-9_.]{3,19}$/;
const RESERVED = new Set(["admin", "root", "ebox", "support", "system", "owner", "help", "info", "mono", "privat"]);
export const THEMES = ["auto", "light", "dark"];
export const normalizeUsername = (v) => String(v || "").trim().replace(/^@+/, "").toLowerCase();
// ПІБ і пошта з форми (реєстрація, профіль) і їх перевірка; err(поле, ключ_помилки)
export const personForm = (b) => ({ first_name: String(b.first_name || "").trim(), last_name: String(b.last_name || "").trim(),
  middle_name: String(b.middle_name || "").trim(), email: String(b.email || "").trim().toLowerCase() });
export function checkPerson(f, err) {
  textRule(err, "first_name", f.first_name, 64);
  textRule(err, "last_name", f.last_name, 64);
  textRule(err, "middle_name", f.middle_name, 64, false);
  textRule(err, "email", f.email, 255);
  if (f.email && !EMAIL_RE.test(f.email)) err("email", "err.email");
}

// Хто зараз увійшов (кожен запит)
export async function loadUser(req, res, next) {
  req.user = null;
  const raw = req.cookies?.[COOKIE];
  if (raw) {
    const [uid, tok] = String(raw).split(":");
    const s = tok ? await db("user_sessions").where({ token: tok }).first() : null;
    if (!s || String(s.user_id) !== uid) {
      req.sessionEnded = true;                       // сеанс завершили з іншого пристрою
      res.clearCookie(COOKIE, { path: "/" });
    } else {
      if (Date.now() - parseSql(s.last_seen) > TOUCH_EVERY) {
        await db("user_sessions").where({ id: s.id }).update({ last_seen: nowSql() });
      }
      req.user = await getUser(s.user_id);
      req.sessionToken = tok;
    }
  }
  next();
}

async function startSession(req, res, user) {
  const tok = newToken(32);
  await insert(db, "user_sessions", {
    user_id: user.id, token: tok, user_agent: String(req.get("user-agent") || "").slice(0, 255),
    ip: String(req.get("x-real-ip") || req.ip || "").slice(0, 45), created_at: nowSql(), last_seen: nowSql(),
  });
  const entry = `${user.id}:${tok}`;
  res.cookie(COOKIE, entry, cookieOpts(req));
  // той самий обліковий запис уже є в списку — старий сеанс замінюємо новим
  const list = readList(req);
  const old = list.filter((x) => x.split(":")[0] === String(user.id)).map((x) => x.split(":")[1]);
  if (old.length) await db("user_sessions").where({ user_id: user.id }).whereIn("token", old).del();
  writeList(req, res, [entry, ...list.filter((x) => x.split(":")[0] !== String(user.id))]);
}

const router = express.Router();

router.post("/login", async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const errors = {};
  if (!email) errors.email = [t("err.required")];
  else if (!EMAIL_RE.test(email)) errors.email = [t("err.email")];
  if (!password) errors.password = [t("err.required")];
  if (Object.keys(errors).length) return invalid(res, errors);
  const row = await db("users").where({ email: lookup(email) }).first();
  if (!row || !checkPassword(password, row.password_hash)) {
    return badRequest(res, t("err.bad_credentials"));
  }
  const user = await getUser(row.id);
  await startSession(req, res, user);
  res.json({ ok: true, user: publicUser(user) });
});

router.post("/register", async (req, res) => {
  const b = req.body || {};
  const f = { ...personForm(b), username: normalizeUsername(b.username), password: String(b.password || ""), password2: String(b.password2 || "") };
  const [errors, err] = formErrors();
  for (const k of ["username", "password", "password2"]) if (!f[k]) err(k, "err.required");
  checkPerson(f, err);
  if (f.username && !USERNAME_RE.test(f.username)) err("username", "err.username_format");
  else if (f.username && (RESERVED.has(f.username) || await db("users").where({ username: f.username }).first())) err("username", "err.username_taken");
  if (!errors.email && f.email && await db("users").where({ email: lookup(f.email) }).first()) err("email", "err.email_taken");
  if (f.password && f.password.length < 8) err("password", "err.password_len");
  if (f.password2 && f.password !== f.password2) err("password2", "err.password_match");
  if (Object.keys(errors).length) return invalid(res, errors);
  const theme = THEMES.includes(req.cookies?.theme) ? req.cookies.theme : "auto";
  const id = await insert(db, "users", {
    first_name: enc(f.first_name), last_name: enc(f.last_name), middle_name: enc(f.middle_name),
    email: lookup(f.email), username: f.username, password_hash: hashPassword(f.password), theme, created_at: nowSql(),
  });
  const user = await getUser(id);
  await startSession(req, res, user);
  res.json({ ok: true, user: publicUser(user), message: t("flash.registered") });
});

router.post("/logout", async (req, res) => {
  if (req.user && req.sessionToken) await db("user_sessions").where({ user_id: req.user.id, token: req.sessionToken }).del();
  // вихід з поточного профілю: якщо в браузері є інші — працюємо далі першим із них
  const rest = (await liveList(req)).filter((x) => !(req.user && x.startsWith(`${req.user.id}:`)));
  writeList(req, res, rest);
  if (rest.length) {
    res.cookie(COOKIE, rest[0], cookieOpts(req));
    return res.json({ ok: true, switched: true, message: t("flash.logged_out") });
  }
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true, message: t("flash.logged_out") });
});

// Профілі цього браузера (меню профілю внизу бічної панелі)
router.get("/accounts", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const list = await liveList(req);
  if (list.length !== readList(req).length) writeList(req, res, list);
  const accounts = [];
  for (const x of list) {
    const u = await getUser(Number(x.split(":")[0]));
    if (u) accounts.push({ ...publicUser(u), current: !!req.user && req.user.id === u.id });
  }
  res.json({ ok: true, accounts });
});

// Перейти на інший профіль цього браузера
router.post("/switch", async (req, res) => {
  const id = String(Number(req.body?.id) || "");
  const entry = (await liveList(req)).find((x) => x.split(":")[0] === id);
  if (!entry) return badRequest(res, t("err.bad_request"));
  res.cookie(COOKIE, entry, cookieOpts(req));
  res.json({ ok: true });
});

// Сторінка раз на кілька секунд перевіряє, чи сеанс ще живий
router.get("/ping", (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.sessionEnded) return res.status(401).json({ ok: false, session_ended: true, redirect: "/login?ended=1" });
  res.json({ ok: !!req.user, redirect: req.user ? null : "/login" });
});

export default router;
