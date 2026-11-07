// Логіка підписки: прив'язка картки й оплата через LiqPay, callback, автопродовження.
import { config } from "../../config.js";
import { db, insert, nowSql, parseSql } from "../../db.js";
import { token, vaultEncrypt } from "../../lib/crypto.js";
import { kyiv } from "../../lib/time.js";
import * as liqpay from "./liqpay.js";
import { PLANS, PERIODS, MAX_PREPAID_MONTHS, TRIAL_PLAN, totalPrice, businessStores } from "../../../../shared/data.js";
import { subscription, subFromRow, inGrace, cardTokenPlain, cardMaskPlain, LIFETIME_PLAN } from "./access.js";

const PERIOD_MS = 30 * 86400000;
const WORDS = { 1: "1 місяць", 3: "3 місяці", 6: "6 місяців", 12: "12 місяців" };
export const BillingError = liqpay.LiqPayError;
export class SetupError extends Error {}

export const plan = (id) => PLANS.find((p) => p.id === id && p.price) || null;
const callbackUrl = () => config.PUBLIC_URL + "/billing/liqpay/callback";
const ref = () => "EBX-" + token(9).replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase();

async function subscriptionFor(userId, trx = db) {
  let sub = await subscription(userId, trx);
  if (!sub) {
    await insert(trx, "subscriptions", { user_id: userId, plan_id: "none", status: "new", auto_renew: true, months: 1,
      trial_used: false, created_at: nowSql() });
    sub = await subscription(userId, trx);
  }
  return sub;
}
const upd = (sub, fields) => db("subscriptions").where({ id: sub.id }).update(fields);
const updPay = (id, fields) => db("billing_payments").where({ id }).update(fields);

// stores — для «Бізнесу»: за скільки магазинів (інші тарифи — null)
async function newPayment(userId, p, kind, months = 1, stores = null) {
  const reference = ref();
  const n = p.custom ? businessStores(stores) : null;
  const id = await insert(db, "billing_payments", { user_id: userId, plan_id: p.id, kind, months, stores: n,
    amount: totalPrice(p, months, n).toFixed(2), reference, status: "created", created_at: nowSql() });
  return db("billing_payments").where({ id }).first();
}

export async function grantLifetime(userId) {
  const sub = await subscriptionFor(userId);
  await upd(sub, { plan_id: LIFETIME_PLAN, status: "active", months: 1, period_end: "2999-12-31 00:00:00.000", trial_used: true, auto_renew: false });
}
export async function revokeLifetime(userId) {
  const sub = await subscription(userId);
  if (!sub || sub.plan_id !== LIFETIME_PLAN) return false;
  await upd(sub, { plan_id: "none", status: "new", period_end: null });
  return true;
}

// Безкоштовний тиждень — лише «Старт», один раз і лише з прив'язаною карткою
export async function startTrial(userId) {
  const sub = await subscriptionFor(userId);
  if (!sub.card_mask) throw new SetupError("bill.need_card");
  if (sub.trial_used || sub.status !== "new") throw new SetupError("bill.trial_used");
  const end = new Date(Date.now() + config.TRIAL_DAYS * 86400000);
  await upd(sub, { plan_id: TRIAL_PLAN, status: "trial", period_end: nowSql(end), months: 1, trial_used: true });
  return kyiv(end, "%d.%m.%Y");
}

async function checkPlan(userId, planId, months, stores = null) {
  const cur = await subscription(userId);
  if (cur && cur.plan_id === LIFETIME_PLAN) throw new BillingError("У вас безстроковий повний доступ — оплачувати нічого не потрібно.");
  const p = plan(planId);
  if (!p) throw new BillingError("Такого тарифу немає.");
  if (!(months in PERIODS)) throw new BillingError("Такого періоду оплати немає.");
  if (p.custom) {
    // «Бізнес»: не менше магазинів, ніж уже є у власника
    const have = Number((await db("stores").where({ owner_id: userId }).count({ n: "id" }).first()).n);
    if (businessStores(stores) < have) throw new BillingError(`У вас уже ${have} магазинів — оберіть не менше ${have}.`);
  }
  const sub = await subscriptionFor(userId);
  if (sub.status === "active" && sub.plan_id === planId && (!p.custom || businessStores(sub.stores) === businessStores(stores)) && sub.period_end_d) {
    const newEnd = Math.max(sub.period_end_d.getTime(), Date.now()) + PERIOD_MS * months;
    if (newEnd > Date.now() + PERIOD_MS * MAX_PREPAID_MONTHS) {
      throw new BillingError(`Підписку вже оплачено наперед до ${kyiv(sub.period_end_d, "%d.%m.%Y")}. ` +
        `Оплатити можна не більше ніж на ${MAX_PREPAID_MONTHS - 1} міс. наперед.`);
    }
  }
  return [p, sub];
}

function widget(pay, description) {
  const [data, signature] = liqpay.encode({
    action: "pay", amount: Number(pay.amount).toFixed(2), order_id: pay.reference, description, recurringbytoken: "1",
    server_url: callbackUrl(), result_url: `${config.PUBLIC_URL}/billing/return?ref=${encodeURIComponent(pay.reference)}`,
  });
  return { mode: "widget", ref: pay.reference, data, signature };
}

// Прив'язка картки: перевірочний платіж 1 ₴ → токен картки, 1 ₴ одразу повертаємо
export async function bindCard(userId) {
  await subscriptionFor(userId);
  const reference = ref();
  await insert(db, "billing_payments", { user_id: userId, plan_id: "card", kind: "verify", months: 1, amount: "1.00",
    reference, status: "created", created_at: nowSql() });
  return widget({ amount: 1, reference }, "Прив'язка картки до EBox (1 ₴ буде повернено)");
}

// Оплата тарифу. Є токен картки → списуємо в один клік; немає → віджет LiqPay у нашому вікні.
export async function checkout(userId, planId, months = 1, ip = null, stores = null) {
  const [p, sub] = await checkPlan(userId, planId, months, stores);
  await db("billing_payments").where({ user_id: userId, status: "created" }).update({ status: "expired" });
  let pay = await newPayment(userId, p, "checkout", months, stores);
  const description = `Підписка EBox «${p.name}»${p.custom ? `, ${businessStores(stores)} магазинів` : ""}, ${WORDS[months]}`;
  const tok = cardTokenPlain(sub);
  let notice = sub.card_mask && !tok ? "bill.token_missing" : null;
  if (tok) {
    let res = null;
    try { res = await liqpay.payToken(tok, pay.amount, pay.reference, description, callbackUrl(), ip); }
    catch (e) { console.warn("LiqPay paytoken:", e.message, "— показуємо віджет"); notice = "bill.token_off"; }
    if (res && res.result === "error") {
      await updPay(pay.id, { status: "expired", failure: String(res.err_code || "paytoken").slice(0, 255) });
      pay = await newPayment(userId, p, "checkout", months, stores);
      res = null; notice = "bill.token_off";
    }
    if (res) {
      if (res.payment_id) await updPay(pay.id, { invoice_id: String(res.payment_id) });
      const after = await applyPayment({ ...res, order_id: pay.reference });
      if (after?.status === "success") return { mode: "done", ref: pay.reference };
      if (res.redirect_to) return { mode: "redirect", ref: pay.reference, url: res.redirect_to };
      if (after?.status === "processing") return { mode: "wait", ref: pay.reference };
      await updPay(pay.id, { status: "expired", failure: String(after?.failure || "token declined").slice(0, 255) });
      pay = await newPayment(userId, p, "checkout", months, stores);
      notice = "bill.token_declined";
    }
  }
  const res = widget(pay, description);
  if (notice) res.notice = notice;
  return res;
}

const amountOk = (pay, data) => {
  if (data.amount === undefined || data.amount === null || data.amount === "") return true;
  return Math.abs(Number(data.amount) - Number(pay.amount)) < 0.01;
};

// Картка з відповіді LiqPay → підписка. Платіж, створений ДО відв'язки картки, картку не повертає.
async function saveCard(sub, data, pay) {
  if (pay && sub.card_unlinked_d && parseSql(pay.created_at) <= sub.card_unlinked_d) return false;
  const tok = data.card_token;
  const mask = String(data.sender_card_mask2 || "").trim();
  if (!tok && !mask) return false;
  const curMask = cardMaskPlain(sub);
  const fields = {};
  if (tok) { fields.card_token = vaultEncrypt(tok); fields.card_mask = (mask || curMask) ? vaultEncrypt(mask || curMask) : null; }
  else if (sub.card_token && (curMask || "") !== mask) return false;
  else fields.card_mask = vaultEncrypt(mask);
  const kind = String(data.sender_card_type || "").toLowerCase();
  fields.card_brand = { visa: "visa", mc: "mastercard", mastercard: "mastercard", prostir: "prostir" }[kind]
    || (mask.startsWith("4") ? "visa" : "25".includes(mask[0] || "x") ? "mastercard" : sub.card_brand);
  fields.card_bank = String(data.sender_card_bank || "").slice(0, 40) || sub.card_bank;
  await upd(sub, fields);
  return true;
}

// Стан платежу (callback, status або відповідь paytoken) → платіж і підписка. Повторні виклики безпечні.
export async function applyPayment(data) {
  const reference = data.order_id || data.reference;
  let pay = reference ? await db("billing_payments").where({ reference }).first() : null;
  if (!pay) return null;
  const status = data.status || "";
  if (data.payment_id && !pay.invoice_id) {
    await updPay(pay.id, { invoice_id: String(data.payment_id) }).catch(() => {});
  }
  let sub = await subscriptionFor(pay.user_id);
  const setPay = async (f) => { await updPay(pay.id, f); pay = { ...pay, ...f }; };
  if (["success", "refunded"].includes(pay.status)) {
    if (liqpay.SUCCESS.has(status) || (pay.kind === "verify" && liqpay.REFUNDED.has(status))) await saveCard(sub, data, pay);
    if (liqpay.REFUNDED.has(status) && pay.kind === "verify") await setPay({ status: "refunded" });
    return pay;
  }
  if (liqpay.SUCCESS.has(status)) {
    if (!amountOk(pay, data)) {
      await setPay({ status: "failure", failure: `Сума ${data.amount} ₴ не збігається з рахунком` });
      try { await liqpay.refund(pay.reference, data.amount); } catch { /* */ }
      return pay;
    }
    await setPay({ status: "success", paid_at: nowSql() });
    await saveCard(sub, data, pay);
    sub = await subscription(pay.user_id);
    if (pay.kind !== "verify") {
      // той самий тариф (і для «Бізнесу» — та сама кількість магазинів) — продовжуємо; інший — з сьогодні
      const same = sub.status === "active" && sub.plan_id === pay.plan_id && (sub.stores ?? null) === (pay.stores ?? null);
      const cont = same || (pay.kind === "renewal" && sub.status === "trial");
      let start = cont ? Math.max(sub.period_end_d?.getTime() || Date.now(), Date.now()) : Date.now();
      if (inGrace(sub) && sub.plan_id === pay.plan_id) start = sub.period_end_d.getTime();
      await upd(sub, { plan_id: pay.plan_id, status: "active", period_end: nowSql(new Date(start + PERIOD_MS * (pay.months || 1))),
        months: pay.months || 1, stores: pay.stores ?? null, trial_used: true });
    } else {
      try { await liqpay.refund(pay.reference, pay.amount); await setPay({ status: "refunded" }); } catch { /* */ }
    }
  } else if (liqpay.FAILURE.has(status)) {
    await setPay({ status: "failure", failure: String(data.err_description || data.err_code || status).slice(0, 255) });
    if (pay.kind === "renewal" && ["active", "trial"].includes(sub.status)) await upd(sub, { status: "past_due" });
  } else if (status) {
    await setPay({ status: "processing" });
  }
  return pay;
}

// Не чекаємо callback — питаємо LiqPay про стан платежу
export async function refresh(pay) {
  if (["created", "processing"].includes(pay.status)) {
    try {
      const res = await liqpay.status(pay.reference);
      if (res.status && res.err_code !== "payment_not_found") await applyPayment({ ...res, order_id: pay.reference });
    } catch { /* */ }
  }
  return db("billing_payments").where({ id: pay.id }).first();
}

// 1 ₴ пройшов, а картки на сайті немає — питаємо LiqPay про останню прив'язку й дописуємо картку
export async function recoverCard(userId) {
  const sub = await subscription(userId);
  if (!liqpay.ready() || (sub && sub.card_mask)) return false;
  const since = Date.now() - 3 * 86400000;
  const pays = await db("billing_payments").where({ user_id: userId, kind: "verify" })
    .whereIn("status", ["success", "refunded", "processing", "created"]).orderBy("id", "desc").limit(3);
  for (const pay of pays) {
    const created = parseSql(pay.created_at).getTime();
    if (created < since || (sub?.card_unlinked_d && created <= sub.card_unlinked_d.getTime())) continue;
    let res;
    try { res = await liqpay.status(pay.reference); } catch { continue; }
    if ((liqpay.SUCCESS.has(res.status) || liqpay.REFUNDED.has(res.status)) && res.err_code !== "payment_not_found") {
      await applyPayment({ ...res, order_id: pay.reference });
      if ((await subscription(userId))?.card_mask) return true;
    }
  }
  return false;
}

// Відв'язати картку: токен стираємо. Пробний період з карткою — закінчується одразу.
export async function unlinkCard(userId) {
  const sub = await subscription(userId);
  if (!sub) return;
  const f = { card_token: null, card_mask: null, card_brand: null, card_bank: null, card_unlinked_at: nowSql(), auto_renew: false };
  if (sub.status === "trial") Object.assign(f, { status: "canceled", period_end: nowSql() });
  await upd(sub, f);
  await db("billing_payments").where({ user_id: userId }).whereIn("status", ["created", "processing"]).update({ status: "expired" });
}

// Автосписання для підписок, що закінчуються протягом доби (щодня: npm run billing-renew)
export async function renewDue() {
  const done = { charged: 0, failed: 0, skipped: 0 };
  if (!liqpay.ready()) return done;
  const soon = Date.now() + 86400000;
  const subs = (await db("subscriptions").whereIn("status", ["active", "trial", "past_due"]).where({ auto_renew: true })).map(subFromRow);
  for (const sub of subs) {
    const tok = cardTokenPlain(sub);
    if (!tok || !sub.period_end_d || sub.period_end_d.getTime() > soon) { done.skipped++; continue; }
    if (sub.status === "past_due") {
      const last = await db("billing_payments").where({ user_id: sub.user_id, kind: "renewal" }).orderBy("id", "desc").first();
      if (!inGrace(sub) || (last && parseSql(last.created_at).getTime() > Date.now() - 20 * 3600000)) { done.skipped++; continue; }
    }
    const p = plan(sub.plan_id);
    if (!p) { done.skipped++; continue; }
    const months = sub.months in PERIODS ? sub.months : 1;
    const pay = await newPayment(sub.user_id, p, "renewal", months, sub.stores);
    try {
      const res = await liqpay.payToken(tok, pay.amount, pay.reference, `Продовження підписки EBox «${p.name}»${p.custom ? `, ${businessStores(sub.stores)} магазинів` : ""}, ${WORDS[months]}`, callbackUrl());
      const after = await applyPayment({ ...res, order_id: pay.reference });
      if (after?.status === "failure") { await upd(sub, { status: "past_due" }); done.failed++; }
      else done.charged++;
    } catch (e) {
      await updPay(pay.id, { status: "failure", failure: String(e.message).slice(0, 255) });
      await upd(sub, { status: "past_due" });
      done.failed++;
    }
  }
  return done;
}
