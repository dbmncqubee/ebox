// Оплата підписки через LiqPay: віджет у нашому вікні, оплата в один клік за токеном, callback.
import express from "express";
import { db } from "../db.js";
import { requireUser, badRequest } from "../lib/http.js";
import { t } from "../lib/i18n.js";
import * as service from "../services/billing/service.js";
import * as liqpay from "../services/billing/liqpay.js";
import { enabled, limits, subscription, needsSetup } from "../services/billing/access.js";

const router = express.Router();

const safeNext = (n, def) => {
  n = String(n || "").trim();
  return n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") ? n : def;
};
const paid = (pay) => ["success", "refunded"].includes(pay.status);
function answer(res, r, doneUrl) {
  const out = { ok: true, done_url: doneUrl, status_url: `/api/billing/status/${encodeURIComponent(r.ref)}`, ...r };
  if (r.notice) out.notice = t(r.notice);
  if (r.mode === "done") out.message = t("bill.paid_ok");
  res.json(out);
}

router.post("/trial", async (req, res) => {
  const user = requireUser(req);
  try {
    const until = await service.startTrial(user.id);
    res.json({ ok: true, message: t("bill.trial_started", { n: until }), redirect: "/stores" });
  } catch (e) {
    if (e instanceof service.SetupError) return badRequest(res, t(e.message));
    throw e;
  }
});

router.post("/checkout/:planId", async (req, res) => {
  const user = requireUser(req);
  if (!enabled() || !liqpay.ready()) return badRequest(res, t("bill.not_ready"));
  const months = Number(req.body?.months || 1);
  const wasSetup = needsSetup(await subscription(user.id));
  const done = safeNext(req.body?.next, wasSetup ? "/stores" : "/profile?tab=billing");
  try {
    const ip = String(req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim() || null;
    const stores = req.body?.stores == null ? null : Number(req.body.stores);
    answer(res, await service.checkout(user.id, req.params.planId, months, ip, stores), done);
  } catch (e) {
    if (e instanceof service.BillingError || e instanceof service.SetupError) return badRequest(res, e.message);
    throw e;
  }
});

router.post("/card", async (req, res) => {
  const user = requireUser(req);
  if (!liqpay.ready()) return badRequest(res, t("bill.not_ready"));
  try { answer(res, await service.bindCard(user.id), safeNext(req.body?.next, "/profile?tab=billing")); }
  catch (e) { if (e instanceof service.BillingError) return badRequest(res, e.message); throw e; }
});

router.post("/card/delete", async (req, res) => {
  const user = requireUser(req);
  await service.unlinkCard(user.id);
  res.json({ ok: true, message: t("bill.card_removed") });
});

// Тариф дозволяє менше магазинів, ніж є: власник обирає, які працюють
router.post("/stores", async (req, res) => {
  const user = requireUser(req);
  const lim = limits(await subscription(user.id)).stores;
  const keep = new Set((req.body?.stores || []).map(Number));
  if (lim !== null && keep.size > lim) return badRequest(res, t("bill.stores_too_many", { n: lim }));
  for (const s of await db("stores").where({ owner_id: user.id }).select("id")) {
    await db("stores").where({ id: s.id }).update({ billing_paused: !keep.has(s.id) });
  }
  res.json({ ok: true, message: t("bill.stores_saved") });
});

router.post("/autorenew", async (req, res) => {
  const user = requireUser(req);
  const sub = await subscription(user.id);
  const on = !!req.body?.on;
  if (sub) await db("subscriptions").where({ id: sub.id }).update({ auto_renew: on });
  res.json({ ok: true, message: t(sub && on ? "bill.autorenew_on" : "bill.autorenew_off") });
});

// Вікно оплати опитує стан
router.get("/status/:ref", async (req, res) => {
  const user = requireUser(req);
  let pay = await db("billing_payments").where({ reference: req.params.ref, user_id: user.id }).first();
  if (!pay) return res.status(404).json({ ok: false });
  pay = await service.refresh(pay);
  const out = { ok: true, status: pay.status, kind: pay.kind, failure: pay.failure || "" };
  if (paid(pay)) out.message = t(pay.kind === "verify" ? "bill.card_bound" : "bill.paid_ok");
  res.json(out);
});

export default router;

// --- без /api: повернення з LiqPay (3-D Secure, result_url) і callback ---
export const billingPublic = express.Router();

billingPublic.get("/return", async (req, res) => {
  let msg = "", kind = "success";
  if (req.user) {
    let pay = await db("billing_payments").where({ reference: String(req.query.ref || ""), user_id: req.user.id }).first();
    if (pay) {
      pay = await service.refresh(pay);
      if (pay.kind === "verify" && paid(pay)) msg = t("bill.card_bound");
      else if (pay.status === "success") msg = t("bill.paid_ok");
      else if (["failure", "expired"].includes(pay.status)) { msg = t("bill.paid_fail", { reason: pay.failure || "" }); kind = "error"; }
      else msg = t("bill.paid_wait");
    }
  }
  const q = new URLSearchParams({ tab: "billing", ...(msg ? { flash: msg, flash_kind: kind } : {}) });
  res.redirect(`/profile?${q}`);
});

billingPublic.post("/liqpay/callback", async (req, res) => {
  const data = req.body?.data || "", sign = req.body?.signature || "";
  if (!liqpay.verify(data, sign)) {
    console.warn("LiqPay callback: невірний підпис (перевірте LIQPAY_PRIVATE_KEY)");
    return res.status(400).send("bad signature");
  }
  let payload;
  try { payload = liqpay.decode(data); } catch { return res.status(400).send("bad data"); }
  console.info("LiqPay callback:", payload.order_id, payload.status, payload.card_token ? "токен так" : "токен ні");
  await service.applyPayment(payload);
  res.send("ok");
});
