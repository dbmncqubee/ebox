// Вхід, реєстрація, вихід, перевірка сеансу. Сеанс — запис у user_sessions (видно в профілі, звідти можна вийти).
import express from "express";
import { db, insert, nowSql, parseSql } from "../db.js";
import { enc, lookup, hashPassword, checkPassword, token as newToken } from "../lib/crypto.js";
import { getUser, publicUser } from "../lib/model.js";
import { t } from "../lib/i18n.js";
import { badRequest, invalid, formErrors, textRule, EMAIL_RE } from "../lib/http.js";

const COOKIE = "ebox_session";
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
  res.cookie(COOKIE, `${user.id}:${tok}`, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: YEARS5, path: "/" });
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
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true, message: t("flash.logged_out") });
});

// Сторінка раз на кілька секунд перевіряє, чи сеанс ще живий
router.get("/ping", (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.sessionEnded) return res.status(401).json({ ok: false, session_ended: true, redirect: "/login?ended=1" });
  res.json({ ok: !!req.user, redirect: req.user ? null : "/login" });
});

export default router;
