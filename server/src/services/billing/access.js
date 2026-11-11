// Доступ за підпискою: обов'язковий старт (картка + тариф), пробний тиждень, ліміти тарифу і «лише перегляд».
//
// Життєвий цикл: new → trial (7 днів «Старту», картка прив'язана) → active (автосписання за токеном) →
// past_due (списання не пройшло: ще GRACE_DAYS днів повна робота) → лише перегляд.
// Відв'язали картку під час пробного періоду — він закінчується одразу.
// Платить власник магазину. Без підписки дані НЕ зникають: магазин — лише для перегляду.
import { config } from "../../config.js";
import { db, parseSql, bool } from "../../db.js";
import { PLANS, FULL_LIMITS, LIFETIME_LIMITS, TRIAL_PLAN, plansWithPrices, businessStores } from "../../../../shared/data.js";
import { kyiv } from "../../lib/time.js";
import { t } from "../../lib/i18n.js";
import { vaultDecrypt } from "../../lib/crypto.js";
import { userStores } from "../../lib/model.js";
import { ready as liqpayReady } from "./liqpay.js";

export const LIFETIME_PLAN = "lifetime";
// Що можна без активної підписки (вимога закону про ПРРО): закрити зміну й дослати чеки
const ALLOWED_WHEN_EXPIRED = new Set(["prro.shift_close", "prro.retry", "prro.retry_all", "stores.log_client_event",
  "stores.workstation_ping"]);
const FEATURE_ENDPOINTS = {
  warehouses: new Set(["stores.warehouse_create"]),
  customers: new Set(["stores.customer_create", "stores.bonus_settings", "stores.customers_import"]),
  // продажі онлайн: підключити й вести Prom / Rozetka / Нову пошту (відключити — можна завжди)
  online: new Set(["stores.channel_save", "stores.channel_sync", "stores.channel_export", "stores.channel_offers_bulk", "stores.channel_match",
    "stores.orders_sync", "stores.np_key", "stores.np_save", "stores.np_ttn", "stores.np_point", "stores.np_track"]),
};

export const enabled = () => config.BILLING_ENABLED;

export function subFromRow(r) {
  if (!r) return null;
  return { ...r, auto_renew: bool(r.auto_renew), trial_used: bool(r.trial_used), period_end_d: parseSql(r.period_end),
    card_unlinked_d: parseSql(r.card_unlinked_at) };
}
export async function subscription(userId, trx = db) {
  return subFromRow(await trx("subscriptions").where({ user_id: userId }).first());
}
const needsSetupSub = (sub) => !sub || sub.status === "new";
export const needsSetup = (sub) => enabled() && needsSetupSub(sub);

function graceEnd(sub) {
  if (!sub || sub.status !== "past_due" || !sub.period_end_d) return null;
  return new Date(sub.period_end_d.getTime() + config.GRACE_DAYS * 86400000);
}
export const inGrace = (sub) => { const g = graceEnd(sub); return !!g && g > new Date(); };
export function isActive(sub, force = false) {
  if (!enabled() && !force) return true;
  if (!sub || needsSetupSub(sub)) return false;
  if (["trial", "active"].includes(sub.status) && sub.period_end_d && sub.period_end_d > new Date()) return true;
  return inGrace(sub);
}
export function state(sub) {
  if (!sub || needsSetupSub(sub)) return "setup";
  if (sub.plan_id === LIFETIME_PLAN && sub.status === "active") return "active";
  if (inGrace(sub)) return "grace";
  if (!isActive(sub, true)) return "expired";
  return sub.status === "trial" ? "trial" : "active";
}
export function limits(sub) {
  if (sub && sub.plan_id === LIFETIME_PLAN && sub.status === "active") return LIFETIME_LIMITS;
  if (!enabled()) return FULL_LIMITS;
  const start = PLANS.find((p) => p.id === TRIAL_PLAN);
  // пробний період — це «Старт» з його лімітами (1 магазин, 2 продавці, без продажів онлайн); без тарифу — так само
  if (!sub || sub.status === "trial") return start.limits;
  const plan = PLANS.find((p) => p.id === sub.plan_id);
  if (!plan) return start.limits;
  // «Бізнес» — стільки магазинів, скільки оплачено
  return plan.custom ? { ...plan.limits, stores: businessStores(sub.stores) } : plan.limits;
}
// Чи можна мережі (за підпискою її власника) користуватися можливістю: «online» — продажі онлайн
export async function networkHas(networkId, feature, trx = db) {
  if (!enabled()) return true;
  const net = await trx("networks").where({ id: networkId }).first("owner_id");
  if (!net) return false;
  const sub = await subscription(net.owner_id, trx);
  return isActive(sub) && limits(sub).features.includes(feature);
}
function daysLeft(sub) {
  const end = sub && sub.status === "past_due" ? graceEnd(sub) : sub?.period_end_d;
  if (!end) return null;
  return Math.max(Math.ceil((end - new Date()) / 86400000), 0);
}

// Магазини власника, що працюють у межах тарифу (решта — лише перегляд). sub — підписка власника, якщо її вже прочитали
export async function workingStoreIds(ownerId, trx = db, sub = undefined) {
  const stores = await trx("stores").select("id", "billing_paused").where({ owner_id: ownerId }).orderBy("id");
  const lim = limits(sub === undefined ? await subscription(ownerId, trx) : sub).stores;
  if (lim === null || stores.length <= lim) return new Set(stores.map((s) => s.id));
  const ordered = [...stores].sort((a, b) => (bool(a.billing_paused) - bool(b.billing_paused)) || a.id - b.id);
  return new Set(ordered.slice(0, lim).map((s) => s.id));
}
export async function storeActive(store, trx = db) {
  if (!enabled()) return true;
  if (!store) return false;
  const sub = await subscription(store.owner_id, trx);
  return isActive(sub) && (await workingStoreIds(store.owner_id, trx, sub)).has(store.id);
}
const subPublic = (sub) => sub && ({
  plan_id: sub.plan_id, status: sub.status, auto_renew: sub.auto_renew, months: sub.months, trial_used: sub.trial_used, stores: sub.stores ?? null,
  period_end: sub.period_end_d ? kyiv(sub.period_end_d, "%d.%m.%Y") : null,
  card_token: !!sub.card_token, card_mask: !!sub.card_mask,
});
export async function storeState(store, user, trx = db) {
  const sub = await subscription(store.owner_id, trx);
  const subOk = isActive(sub);
  const active = !enabled() || (subOk && (await workingStoreIds(store.owner_id, trx, sub)).has(store.id));
  return { enabled: enabled(), active, sub: subPublic(sub), days_left: daysLeft(sub), state: state(sub), features: limits(sub).features,
    paused: subOk && !active, is_owner: !!user && store.owner_id === user.id, setup: needsSetup(sub) };
}
export async function myState(user, trx = db) {
  const sub = user ? await subscription(user.id, trx) : null;
  const owns = !!user && !!(await trx("stores").where({ owner_id: user.id }).first("id"));
  return { enabled: enabled(), sub: subPublic(sub), state: state(sub), days_left: daysLeft(sub), owns,
    trial_total: sub && sub.status === "trial" ? config.TRIAL_DAYS : null, plans: plansWithPrices(), card_on: liqpayReady(),
    grace_days: config.GRACE_DAYS, autorenew: !!(sub && sub.auto_renew && sub.card_token),
    card_last: sub ? cardLast(sub) : "", trial_days: config.TRIAL_DAYS };
}
// маска й токен картки зберігаються зашифрованими; не розшифровується — null
const vaultText = (v) => { try { return v ? vaultDecrypt(v).toString() : null; } catch { return null; } };
export const cardMaskPlain = (sub) => vaultText(sub?.card_mask);
export const cardTokenPlain = (sub) => vaultText(sub?.card_token);
export function cardLast(sub) {
  const mask = cardMaskPlain(sub) || "";
  return mask.includes("*") ? mask.split("*").pop() : mask.slice(-4);
}

// Магазини користувача, де зараз лише перегляд
export async function readonlyStoreIds(user, trx = db) {
  if (!enabled() || !user) return [];
  const out = [];
  const working = new Map();      // власник → магазини, що працюють (у кількох магазинів часто той самий власник)
  for (const s of (await userStores(user, trx)).sort((a, b) => a.id - b.id)) {
    let set = working.get(s.owner_id);
    if (!set) {
      const sub = await subscription(s.owner_id, trx);
      set = isActive(sub) ? await workingStoreIds(s.owner_id, trx, sub) : new Set();
      working.set(s.owner_id, set);
    }
    if (!set.has(s.id)) out.push(s.id);
  }
  return out;
}

// Перевірка перед кожним запитом, що змінює дані. Повертає null або {status, error, billing}
export async function guard(name, user, storeId, trx = db) {
  if (!enabled() || !user) return null;
  const deny = (error) => ({ status: 402, error, billing: true });
  if (name === "stores.create") {
    const sub = await subscription(user.id, trx);
    if (needsSetup(sub)) return deny(t("bill.setup_required"));
    if (!isActive(sub)) return deny(t("bill.blocked_own"));
    const lim = limits(sub).stores;
    if (lim !== null) {
      const n = Number((await trx("stores").where({ owner_id: user.id }).count({ n: "id" }).first()).n);
      if (n >= lim) return deny(t("bill.limit_stores", { n: lim }));
    }
    return null;
  }
  if (!storeId) return null;
  const store = await trx("stores").where({ id: storeId }).first();
  if (!store) return null;
  const sub = await subscription(store.owner_id, trx);
  const owner = store.owner_id === user.id;
  if (isActive(sub) && !(await workingStoreIds(store.owner_id, trx, sub)).has(store.id) && !ALLOWED_WHEN_EXPIRED.has(name)) {
    return deny(t(owner ? "bill.store_paused" : "bill.blocked_staff"));
  }
  if (!isActive(sub)) {
    if (ALLOWED_WHEN_EXPIRED.has(name)) return null;
    if (needsSetupSub(sub)) return deny(t(owner ? "bill.setup_required" : "bill.blocked_staff"));
    return deny(t(owner ? "bill.blocked_own" : "bill.blocked_staff"));
  }
  const lim = limits(sub);
  if (name === "stores.member_add" && lim.members !== null) {
    const n = Number((await trx("store_members").where({ store_id: store.id }).count({ n: "id" }).first()).n);
    if (n >= lim.members) return deny(t("bill.limit_members", { n: lim.members }));
  }
  for (const [feature, eps] of Object.entries(FEATURE_ENDPOINTS)) {
    if (eps.has(name) && !lim.features.includes(feature)) return deny(t("bill.limit_feature_" + feature));
  }
  return null;
}
