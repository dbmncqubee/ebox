// Профіль: особисті дані, пароль, пристрої (сеанси), фото, ключ КЕП, платежі.
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { config } from "../config.js";
import { db } from "../db.js";
import { enc, lookup, checkPassword, hashPassword, token } from "../lib/crypto.js";
import { requireUser, badRequest, invalid, formErrors } from "../lib/http.js";
import { t } from "../lib/i18n.js";
import { kyiv } from "../lib/time.js";
import { publicUser, getUser } from "../lib/model.js";
import * as access from "../services/billing/access.js";
import { recoverCard } from "../services/billing/service.js";
import { ready as liqpayReady } from "../services/billing/liqpay.js";
import { plansWithPrices, PERIODS, TRIAL_PLAN } from "../../../shared/data.js";
import { keyInfo } from "../services/prro/keys.js";
import { personForm, checkPerson } from "./auth.js";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 + 1 } });

function device(ua) {
  const browser = [["Edg/", "Edge"], ["OPR/", "Opera"], ["YaBrowser", "Yandex"], ["Electron/", "EBox для ПК"], ["Firefox/", "Firefox"],
    ["Chrome/", "Chrome"], ["Safari/", "Safari"]].find(([k]) => ua.includes(k))?.[1] || "";
  const system = [["Windows", "Windows"], ["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Mac OS X", "macOS"],
    ["CrOS", "ChromeOS"], ["Linux", "Linux"]].find(([k]) => ua.includes(k))?.[1] || "";
  return [browser, system].filter(Boolean).join(" · ");
}

router.get("/", async (req, res) => {
  const user = requireUser(req);
  const sessions = (await db("user_sessions").where({ user_id: user.id }).orderBy("last_seen", "desc"))
    .map((s) => ({ id: s.id, current: s.token === req.sessionToken, device: device(s.user_agent || ""),
      mobile: /mobile|android|iphone|ipad/i.test(s.user_agent || ""), ip: s.ip,
      last_seen: kyiv(s.last_seen), created: kyiv(s.created_at, "%d.%m.%Y") }))
    .sort((a, b) => b.current - a.current);
  const kepLocked = !!(await db("prro_shifts").where({ key_user_id: user.id }).whereNull("closed_at").first());
  res.json({ ok: true, user: publicUser(user), since: kyiv(user.created_at, "%d.%m.%Y"), sessions,
    kep: { key: await keyInfo(user.id), locked: kepLocked } });
});

router.get("/billing", async (req, res) => {
  const user = requireUser(req);
  let sub = await access.subscription(user.id);
  if (!sub?.card_mask) { await recoverCard(user.id); sub = await access.subscription(user.id); }
  const ownStores = await db("stores").where({ owner_id: user.id }).orderBy("id").select("id", "name", "address");
  const working = ownStores.length ? [...await access.workingStoreIds(user.id)] : [];
  const payments = (await db("billing_payments").where({ user_id: user.id }).orderBy("id", "desc").limit(24)).map((p) => ({
    kind: p.kind, plan_id: p.plan_id, stores: p.stores ?? null, amount: Number(p.amount).toFixed(2), status: p.status, reference: p.reference,
    failure: p.failure, time: kyiv(p.paid_at || p.created_at),
  }));
  const mask = access.cardMaskPlain(sub);
  const bankNames = { pb: "ПриватБанк", privatbank: "ПриватБанк", monobank: "monobank", universal: "monobank",
    oschadbank: "Ощадбанк", abank: "А-Банк", pumb: "ПУМБ", raiffeisen: "Райффайзен" };
  res.json({
    ok: true, billing_on: access.enabled(), card_on: liqpayReady(), plans: plansWithPrices(), periods: PERIODS,
    trial_days: config.TRIAL_DAYS, trial_plan: TRIAL_PLAN, trial_free: !(sub && sub.trial_used),
    sub: sub && {
      plan_id: sub.plan_id, status: sub.status, auto_renew: sub.auto_renew, active: access.isActive(sub, true), stores: sub.stores ?? null,
      period_end: sub.period_end_d ? kyiv(sub.period_end_d, "%d.%m.%Y") : null,
      card: mask ? { last: access.cardLast(sub), brand: sub.card_brand, linked: !!sub.card_token,
        bank: sub.card_bank ? bankNames[String(sub.card_bank).toLowerCase()] || sub.card_bank : null } : null,
      has_token: !!sub.card_token,
    },
    store_limit: access.limits(sub).stores, own_stores: ownStores, working, payments,
    support_email: config.SUPPORT_EMAIL,
  });
});

router.post("/", async (req, res) => {
  const user = requireUser(req);
  const f = personForm(req.body || {});
  const [errors, err] = formErrors();
  checkPerson(f, err);
  if (!errors.email && f.email !== user.email && await db("users").where({ email: lookup(f.email) }).first()) err("email", "err.email_taken");
  if (Object.keys(errors).length) return invalid(res, errors);
  await db("users").where({ id: user.id }).update({ first_name: enc(f.first_name), last_name: enc(f.last_name),
    middle_name: enc(f.middle_name), email: lookup(f.email) });
  res.json({ ok: true, message: t("flash.profile_saved"), user: publicUser(await getUser(user.id)) });
});

router.post("/password", async (req, res) => {
  const user = requireUser(req);
  const { current_password: cur = "", new_password: pw = "", new_password2: pw2 = "" } = req.body || {};
  const [errors, err] = formErrors();
  if (!cur) err("current_password", "err.required");
  else if (!checkPassword(cur, user.password_hash)) err("current_password", "err.wrong_password");
  if (!pw) err("new_password", "err.required");
  else if (pw.length < 8) err("new_password", "err.password_len");
  if (!pw2) err("new_password2", "err.required");
  else if (pw !== pw2) err("new_password2", "err.password_match");
  if (Object.keys(errors).length) return invalid(res, errors);
  await db("users").where({ id: user.id }).update({ password_hash: hashPassword(pw) });
  res.json({ ok: true, message: t("flash.password_changed") });
});

// Вихід з іншого пристрою — щоразу з паролем
router.post("/sessions/:id/end", async (req, res) => {
  const user = requireUser(req);
  const s = await db("user_sessions").where({ id: Number(req.params.id), user_id: user.id }).first();
  if (!s) return res.status(404).json({ ok: false, error: t("sessions.not_found"), gone: true });
  if (s.token === req.sessionToken) return badRequest(res, t("sessions.not_found"));
  if (!checkPassword(req.body?.password || "", user.password_hash)) {
    return res.status(403).json({ ok: false, error: t("sessions.wrong_password") });
  }
  await db("user_sessions").where({ id: s.id }).del();
  res.json({ ok: true, message: t("sessions.ended") });
});

// --- фото профілю: браузер сам обрізає до квадрата 512×512, тут — перевірка й збереження ---
const avatarDir = () => { const d = path.join(config.STORAGE_DIR, "media", "avatars"); fs.mkdirSync(d, { recursive: true }); return d; };
function imageExt(buf) {
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return ".webp";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  return null;
}
async function dropAvatar(user) {
  if (user.avatar) fs.rmSync(path.join(avatarDir(), path.basename(user.avatar)), { force: true });
  await db("users").where({ id: user.id }).update({ avatar: null });
}
router.post("/avatar", upload.single("avatar"), async (req, res) => {
  const user = requireUser(req);
  const buf = req.file?.buffer || Buffer.alloc(0);
  if (buf.length > 5 * 1024 * 1024) return badRequest(res, t("avatar.too_big"));
  const ext = imageExt(buf);
  if (!ext) return badRequest(res, t("avatar.bad_file"));
  const name = `${user.id}-${token(6).replace(/[^a-z0-9]/gi, "").slice(0, 12)}${ext}`;
  fs.writeFileSync(path.join(avatarDir(), name), buf);
  await dropAvatar(user);
  await db("users").where({ id: user.id }).update({ avatar: name });
  res.json({ ok: true, url: `/media/avatars/${name}`, message: t("avatar.saved") });
});
router.post("/avatar/delete", async (req, res) => {
  const user = requireUser(req);
  await dropAvatar(user);
  res.json({ ok: true, message: t("avatar.deleted") });
});

export default router;
