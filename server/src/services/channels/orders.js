// Замовлення з майданчиків: прийом, вибір магазину, резерв, списання і повернення товару.
// Стан товару замовлення (orders.stock_state):
//   reserved — товар відкладено в магазині (з продажу на майданчику він уже вирахуваний, зі складу — ще ні)
//   written  — списано документом «Списання» в момент відправлення
//   returned — повернуто на склад документом «Прихід» (скасування після відправлення)
//   none     — не впливає на залишки (історія до підключення, скасоване до відправлення)
import { db, insert, nowSql } from "../../db.js";
import { enc, dec, lookup, vaultDecrypt } from "../../lib/crypto.js";
import { t } from "../../lib/i18n.js";
import { D, ZERO, sql2, sql3, num } from "../../lib/money.js";
import { splitName, encName } from "../../lib/customers.js";
import * as bonuses from "../../lib/bonus.js";
import { normalizePhone } from "../../../../shared/phones.js";
import { kyiv, kyivToday, addDays } from "../../lib/time.js";
import { toUah } from "../../lib/currency.js";
import { Store, loadProducts, qtyFor, recipeNeeds, takeStock, stockRow, setQty, nextNumber } from "../../lib/model.js";
import * as activity from "../../lib/activity.js";
import { PROM_CARRIERS, PROM_CANCEL } from "./prom.js";
import { adapter, sourceName } from "./adapters.js";
import { npStage } from "../delivery/novaposhta.js";
import { bump } from "../../lib/changes.js";

export { label as orderLabel };
export const OPEN = ["new", "accepted"];
export const SYSTEM = { id: null, short_name: "EBox" };          // дії, зроблені синхронізацією (у журналі — «EBox»)
// 14 днів на повернення — від дня отримання, не враховуючи його самого (пошта затрималась чи покупець забрав пізніше — термін не згорає).
// Посилку Нової пошти з ТТН дату ставить стан посилки (delivery/ttn.js), усе інше отримане — день «Виконано»
export const RETURN_DAYS = 14;
export const returnUntil = (o) => (o.received_on ? addDays(o.received_on, RETURN_DAYS) : null);
const receivedNow = (o) => (o.received_on || (o.delivery_provider === "nova_poshta" && o.ttn) ? {} : { received_on: kyivToday() });
export { sourceName };

// ---------- підключення ----------
export function accountFromRow(r) {
  if (!r) return null;
  let storeIds = [];
  try { storeIds = JSON.parse(r.store_ids_json || "[]").map(Number).filter(Number.isInteger); } catch { /* порожньо */ }
  return { ...r, enabled: !!Number(r.enabled), manage: r.manage === undefined ? true : !!Number(r.manage), bonus: !!Number(r.bonus || 0),
    price_kind: r.price_kind === "main" ? "main" : "market", store_ids: storeIds };
}
export const clientFor = (acc) => adapter(acc.kind).client(vaultDecrypt(acc.token_enc).toString());
// Магазини, які продають через підключення: за пріоритетом; лише магазини цієї мережі
export async function accountStores(acc, trx = db) {
  const net = (await trx("stores").where({ network_id: acc.network_id }).orderBy("created_at").orderBy("id").select("id")).map((s) => s.id);
  const want = acc.route_mode === "stock" ? acc.store_ids : [acc.store_id];
  const ids = want.filter((id) => net.includes(id));
  return ids.length ? ids : net.slice(0, 1);
}

// ---------- потреба в товарі ----------
// Рядки замовлень → Map(product_id → [товар, кількість]); вироби розкладаються на складники
async function needsOf(trx, lines) {
  const ids = [...new Set(lines.filter((l) => l.product_id).map((l) => l.product_id))];
  const products = new Map((await loadProducts(trx, ids)).map((p) => [p.id, p]));
  const out = new Map();
  const add = (p, q) => out.set(p.id, [p, (out.get(p.id)?.[1] || ZERO).plus(q)]);
  for (const l of lines) {
    const p = products.get(l.product_id);
    if (!p) continue;
    if (p.is_recipe) for (const [c, n] of recipeNeeds(p, l.qty)) add(c, n);
    else add(p, D(l.qty));
  }
  return out;
}
// Відкладене відкритими замовленнями магазинів: Map(product_id → кількість)
export async function reservedIn(trx, storeIds, exceptOrderId = null) {
  if (!storeIds.length) return new Map();
  let q = trx("order_lines as l").join("orders as o", "o.id", "l.order_id")
    .whereIn("o.store_id", storeIds).where("o.stock_state", "reserved").whereNotNull("l.product_id").select("l.product_id", "l.qty");
  if (exceptOrderId) q = q.whereNot("o.id", exceptOrderId);
  const needs = await needsOf(trx, await q);
  return new Map([...needs].map(([id, [, n]]) => [id, n]));
}
// Чи вистачає в магазині товару для рядків (з урахуванням інших резервів): [скільки рядків повністю, чи всі]
async function coverage(trx, store, lines, exceptOrderId) {
  const needs = await needsOf(trx, lines);
  const reserved = await reservedIn(trx, [store.id], exceptOrderId);
  let ok = 0;
  for (const [id, [p, n]] of needs) if (qtyFor(p, store).minus(reserved.get(id) || ZERO).gte(n)) ok++;
  return [ok, ok === needs.size && lines.every((l) => l.product_id)];
}

// Магазин для замовлення: fixed — заданий; stock — перший, де є все; немає такого — де є найбільше (з позначкою «не вистачає»)
async function route(trx, acc, lines) {
  const ids = await accountStores(acc, trx);
  let best = null;
  for (const id of ids) {
    const store = await Store.load(id, trx);
    if (!store) continue;
    const [ok, all] = await coverage(trx, store, lines);
    if (all) return { store, short: false };
    if (!best || ok > best.ok) best = { store, ok };
    if (acc.route_mode !== "stock") break;
  }
  return best ? { store: best.store, short: true } : { store: null, short: true };
}
async function recheckShort(trx, order) {
  if (!order.store_id || !OPEN.includes(order.status)) return;
  const store = await Store.load(order.store_id, trx);
  const lines = await trx("order_lines").where({ order_id: order.id });
  const [, all] = await coverage(trx, store, lines, order.id);
  await trx("orders").where({ id: order.id }).update({ short: !all });
}

// ---------- товари майданчика ↔ товари EBox ----------
// Зіставлення: external_id або артикул (sku) майданчика = артикул товару EBox, а якщо такого немає — його код товару
export async function autoMatch(trx, networkId, offer) {
  // товар, який вигрузив сам EBox: id у файлі товарів — «EB» + номер товару EBox
  const own = /^EB(\d+)$/.exec(String(offer.external_id || "").trim());
  if (own) {
    const p = await trx("products").where({ network_id: networkId, id: Number(own[1]) }).first("id");
    if (p) return p.id;
  }
  const keys = [offer.external_id, offer.sku].map((s) => String(s || "").trim()).filter(Boolean);
  if (!keys.length) return null;
  const p = await trx("products").where({ network_id: networkId }).whereIn("sku", keys).first("id")
    || await trx("products").where({ network_id: networkId }).whereIn("code", keys).first("id");
  return p?.id || null;
}
// Товар майданчика за його id (немає — створюємо з даних рядка замовлення і зіставляємо)
async function offerFor(trx, acc, line) {
  if (!line.remote_product_id) return null;
  let offer = await trx("channel_offers").where({ account_id: acc.id, remote_id: line.remote_product_id }).first();
  if (!offer) {
    const row = { account_id: acc.id, remote_id: line.remote_product_id, external_id: line.external_id || "", sku: line.sku || "",
      name: line.name || "", image: line.image || "", price: sql2(line.price), updated_at: nowSql() };
    const pid = await autoMatch(trx, acc.network_id, row);
    const id = await insert(trx, "channel_offers", { ...row, product_id: pid, match: pid ? "auto" : "" });
    offer = await trx("channel_offers").where({ id }).first();
  }
  return offer;
}
// Зіставили товар вручну — відкриті замовлення з ним отримують товар і перевіряють залишок
export async function applyOfferMatch(trx, acc, offer) {
  const orders = await trx("orders").where({ account_id: acc.id }).whereIn("status", OPEN).select("id");
  if (!orders.length) return;
  await trx("order_lines").whereIn("order_id", orders.map((o) => o.id)).where({ remote_product_id: offer.remote_id })
    .update({ product_id: offer.product_id });
  for (const o of await trx("orders").whereIn("id", orders.map((x) => x.id))) await recheckShort(trx, o);
}

// ---------- історія ----------
export async function event(trx, orderId, kind, params = {}, user = SYSTEM) {
  await insert(trx, "order_events", { order_id: orderId, kind, params_json: JSON.stringify(params), user_name: user?.short_name || "", created_at: nowSql() });
}
const label = (o) => `${sourceName(o.source)} №${o.remote_id}`;

// ---------- рух товару ----------
// Списання при відправленні: документ «Списання» в журналі «Запаси» магазину; вироби — складниками
async function writeOff(trx, order, user) {
  // спершу — позначка (атомарно): дві одночасні дії (працівник і обмін з Prom) не спишуть товар двічі
  if (!(await trx("orders").where({ id: order.id, stock_state: "reserved" }).update({ stock_state: "written" }))) return;
  const store = await Store.load(order.store_id, trx);
  const lines = await trx("order_lines").where({ order_id: order.id });
  const needs = await needsOf(trx, lines);
  if (!store || !store.primaryWarehouse) return;
  const wh = store.primaryWarehouse;
  const number = await nextNumber(trx, "stock_documents", { store_id: store.id, kind: "writeoff" });
  const docId = await insert(trx, "stock_documents", { network_id: store.network_id, store_id: store.id, warehouse_id: wh.id, warehouse_name: wh.name,
    kind: "writeoff", number, comment: t("ord.doc_sale", { order: label(order) }).slice(0, 255), total: "0", user_id: user?.id ?? null,
    author: user?.short_name || "EBox", created_at: nowSql() });
  let total = ZERO;
  for (const [, [p, n]] of needs) {
    const before = qtyFor(p, store);
    await takeStock(trx, p, store, n);
    const cost = toUah(p.purchase_price, p.purchase_currency, store.rate);
    total = total.plus(cost.times(n));
    await insert(trx, "stock_document_lines", { doc_id: docId, product_id: p.id, sku: p.sku, name: p.name, unit: p.unit,
      qty: sql3(n), before: sql3(before), after: sql3(before.minus(n)), cost_uah: sql2(cost) });
  }
  await trx("stock_documents").where({ id: docId }).update({ total: sql2(total.negated()) });
  await trx("orders").where({ id: order.id }).update({ stock_doc_id: docId, short: false });
  await activity.log(trx, store.id, user || SYSTEM, "order.written", { order: label(order), number });
  bump(store.network_id);
}
// ---------- клієнти й бонуси ----------
// Замовлення виконане: покупця (телефон + ім'я з замовлення) — у базу клієнтів мережі, якщо його там ще немає, і бонуси
// за правилами програми (відсоток чи сума, мінімальна сума чека, стеля, правила товарів) — як за чек у магазині.
// Лише якщо в налаштуваннях підключення (Prom / Rozetka) ввімкнено «Бонуси покупцям», а бонусна програма мережі
// працює; одне замовлення — один раз.
// Замовлення з власного сайту (source = site) — завжди, коли працює бонусна програма мережі.
async function awardOrder(trx, order) {
  const o = await trx("orders").where({ id: order.id }).first();
  if (!o || o.bonus_customer_id) return;
  if (o.source !== "site") {
    const acc = o.account_id ? await trx("channel_accounts").where({ id: o.account_id }).first("bonus") : null;
    if (!acc || !Number(acc.bonus)) return;
  }
  const net = await trx("networks").where({ id: o.network_id }).first();
  if (!net?.bonus_enabled) return;
  const phone = normalizePhone(dec(o.customer_phone) || "");
  if (!phone) return;
  let row = await trx("customers").where({ network_id: o.network_id, phone: lookup(phone) }).first();
  let added = false;
  if (!row) {
    const id = await insert(trx, "customers", { network_id: o.network_id, phone: lookup(phone), bonus_balance: "0", created_at: nowSql(),
      ...encName(splitName(dec(o.customer_name) || "")), note: enc(t("ord.client_note", { source: sourceName(o.source) })) });
    row = await trx("customers").where({ id }).first();
    added = true;
  }
  const lines = await trx("order_lines").where({ order_id: o.id });
  const ids = [...new Set(lines.map((l) => l.product_id).filter(Boolean))];
  const prods = new Map(ids.length ? (await trx("products").whereIn("id", ids).select("id", "bonus_mode", "bonus_value", "bonus_when")).map((p) => [p.id, p]) : []);
  // як у касі: бонуси — від суми товарів (частина, оплачена бонусами, теж рахується)
  const earned = bonuses.compute(net, lines.map((l) => ({ product: prods.get(l.product_id) || null, sum: l.sum, qty: l.qty })), D(o.total).plus(D(o.bonus_spent)).plus(D(o.discount)));
  if (earned.gt(0)) await bonuses.applyChange(trx, row, earned, "order", o.store_id);
  await trx("orders").where({ id: o.id }).update({ bonus_customer_id: row.id, bonus_earned: sql2(earned) });
  const name = [dec(row.last_name), dec(row.first_name)].filter(Boolean).join(" ") || phone;
  if (added) await event(trx, o.id, "client_added", { name });
  if (earned.gt(0)) await event(trx, o.id, "bonus", { name, amount: earned.toFixed(2) });
}
// Товар повернули — нараховані за замовлення бонуси знімаються (не більше, ніж лишилось на рахунку)
async function revertOrderBonus(trx, order) {
  const o = await trx("orders").where({ id: order.id }).first();
  if (!o?.bonus_customer_id || D(o.bonus_earned).lte(0)) return;
  const row = await trx("customers").where({ id: o.bonus_customer_id }).first();
  await trx("orders").where({ id: o.id }).update({ bonus_earned: "0.00" });
  if (!row) return;
  const back = D(o.bonus_earned).gt(D(row.bonus_balance)) ? D(row.bonus_balance) : D(o.bonus_earned);
  if (back.gt(0)) {
    await bonuses.applyChange(trx, row, back.neg(), "revert", o.store_id);
    await event(trx, o.id, "bonus_revert", { amount: back.toFixed(2) });
  }
}

// Замовлення з сайту скасовано — списані на ньому бонуси повертаються клієнту (один раз: позначка — bonus_spent_customer_id)
export async function refundSpent(trx, order) {
  const o = await trx("orders").where({ id: order.id }).first();
  if (!o?.bonus_spent_customer_id || D(o.bonus_spent).lte(0)) return;
  if (!(await trx("orders").where({ id: o.id, bonus_spent_customer_id: o.bonus_spent_customer_id }).update({ bonus_spent_customer_id: null }))) return;
  const row = await trx("customers").where({ id: o.bonus_spent_customer_id }).first();
  if (!row) return;
  await bonuses.applyChange(trx, row, D(o.bonus_spent), "refund", o.store_id);
  await event(trx, o.id, "bonus_refund", { amount: D(o.bonus_spent).toFixed(2) });
}

// Чи вистачає в магазині товару на всі рядки (з урахуванням інших резервів)
export async function coversAll(trx, store, lines) {
  return (await coverage(trx, store, lines))[1];
}

// Повернення на склад (скасоване після відправлення): документ «Прихід» на основний склад магазину
async function returnStock(trx, order, user) {
  if (!(await trx("orders").where({ id: order.id, stock_state: "written" }).update({ stock_state: "returned" }))) return;
  await revertOrderBonus(trx, order);
  const store = await Store.load(order.store_id, trx);
  const wh = store?.primaryWarehouse;
  if (!wh) return;
  const needs = await needsOf(trx, await trx("order_lines").where({ order_id: order.id }));
  const number = await nextNumber(trx, "stock_documents", { store_id: store.id, kind: "income" });
  const docId = await insert(trx, "stock_documents", { network_id: store.network_id, store_id: store.id, warehouse_id: wh.id, warehouse_name: wh.name,
    kind: "income", number, comment: t("ord.doc_return", { order: label(order) }).slice(0, 255), total: "0", user_id: user?.id ?? null,
    author: user?.short_name || "EBox", created_at: nowSql() });
  let total = ZERO;
  for (const [, [p, n]] of needs) {
    const row = await stockRow(trx, p.id, wh.id);
    const before = D(row.quantity);
    await setQty(trx, row.id, before.plus(n));
    const cost = toUah(p.purchase_price, p.purchase_currency, store.rate);
    total = total.plus(cost.times(n));
    await insert(trx, "stock_document_lines", { doc_id: docId, product_id: p.id, sku: p.sku, name: p.name, unit: p.unit,
      qty: sql3(n), before: sql3(before), after: sql3(before.plus(n)), cost_uah: sql2(cost) });
  }
  await trx("stock_documents").where({ id: docId }).update({ total: sql2(total) });
  await activity.log(trx, store.id, user || SYSTEM, "order.returned", { order: label(order), number });
  bump(store.network_id);
}

// ---------- прийом з майданчика ----------
const sameLines = (a, b) => JSON.stringify(a.map((l) => [l.remote_product_id, num(l.qty)]).sort()) === JSON.stringify(b.map((l) => [l.remote_product_id, num(l.qty)]).sort());

// Записати замовлення майданчика (нове або зміни). initial — перше завантаження: завершені раніше замовлення — лише історія.
export async function upsertRemote(trx, acc, raw, { initial = false } = {}) {
  const o = adapter(acc.kind).mapOrder(raw);
  if (!o) return null;
  const now = nowSql();
  const common = {
    remote_status: o.remote_status, remote_status_name: o.remote_status_name,
    customer_name: enc(o.customer.name), customer_phone: enc(o.customer.phone), customer_email: enc(o.customer.email), customer_note: enc(o.customer.note),
    delivery_name: o.delivery_name, delivery_provider: o.delivery_provider, delivery_address: enc(o.delivery_address), delivery_status: o.delivery_status,
    delivery_type: o.delivery_type, delivery_wh: o.delivery_wh,
    payment_name: o.payment_name, payment_status: o.payment_status, total: sql2(o.total), delivery_cost: sql2(o.delivery_cost),
    cancel_reason: o.cancel_reason, updated_at: now,
  };
  const lines = [];
  for (const l of o.lines) {
    const offer = await offerFor(trx, acc, l);
    lines.push({ product_id: offer?.product_id || null, remote_product_id: l.remote_product_id, sku: l.sku, name: l.name, image: l.image, unit: l.unit,
      qty: sql3(l.qty), price: sql2(l.price), sum: sql2(l.sum) });
  }
  const old = await trx("orders").where({ account_id: acc.id, remote_id: o.remote_id }).first();

  if (!old) {
    const status = o.status || "accepted";            // власний статус продавця — замовлення вже в роботі
    const { store, short } = await route(trx, acc, lines);
    const history = ["done", "canceled"].includes(status);
    const id = await insert(trx, "orders", { ...common, network_id: acc.network_id, store_id: store?.id || null, account_id: acc.id, source: acc.kind,
      remote_id: o.remote_id, status, ttn: o.ttn, stock_state: OPEN.includes(status) && store ? "reserved" : "none", short: history ? false : short,
      remote_created_at: o.created ? nowSql(o.created) : now, created_at: now });
    for (const l of lines) await insert(trx, "order_lines", { ...l, order_id: id });
    await event(trx, id, "received", { source: sourceName(acc.kind), store: store?.name || "" });
    bump(acc.network_id);                              // новий резерв — інша наявність на сайтах
    // замовлення завершили на майданчику між двома перевірками — товар усе одно пішов
    if (status === "done" && !initial && store) {
      await writeOff(trx, await trx("orders").where({ id }).first(), SYSTEM);
      await awardOrder(trx, { id });
    }
    return { id, created: true };
  }

  const patch = { ...common };
  if (o.ttn && !old.ttn) patch.ttn = o.ttn;
  await trx("orders").where({ id: old.id }).update(patch);
  // склад замовлення змінили на майданчику (поки товар ще не списано) — беремо новий
  const oldLines = await trx("order_lines").where({ order_id: old.id });
  if (!["written", "returned"].includes(old.stock_state) && !sameLines(oldLines, lines)) {
    await trx("order_lines").where({ order_id: old.id }).del();
    for (const l of lines) await insert(trx, "order_lines", { ...l, order_id: old.id });
    await event(trx, old.id, "lines_changed", { source: sourceName(acc.kind) });
  }
  if (old.remote_status !== o.remote_status) await event(trx, old.id, "remote_status", { source: sourceName(acc.kind), name: o.remote_status_name || o.remote_status });
  await followRemote(trx, { ...old, ...patch }, o.status);
  const cur = await trx("orders").where({ id: old.id }).first();
  await recheckShort(trx, cur);
  return { id: old.id, created: false };
}

// Стан змінився на майданчику — наш стан і товар слідом (лише вперед: старий стан не повертає зроблене)
async function followRemote(trx, order, status) {
  if (!status || status === order.status) return;
  if (status === "canceled" && order.status !== "canceled") {
    await trx("orders").where({ id: order.id }).update({ status: "canceled", ...(order.stock_state === "reserved" ? { stock_state: "none" } : {}) });
    if (order.stock_state === "written") await event(trx, order.id, "canceled_after_ship", {});
    bump(order.network_id);
  } else if (status === "done" && !["done", "canceled"].includes(order.status)) {
    await trx("orders").where({ id: order.id }).update({ status: "done", ...receivedNow(order) });
    if (order.stock_state === "reserved" && order.store_id) await writeOff(trx, order, SYSTEM);
    await awardOrder(trx, order);
  } else if (status === "accepted" && order.status === "new") {
    await trx("orders").where({ id: order.id }).update({ status: "accepted" });
  }
}

// ---------- дії працівника ----------
export class OrderError extends Error {}
// Причини скасування, які розуміє майданчик замовлення
export const reasonsOf = (o) => (o.account_id ? adapter(o.source).reasons : PROM_CANCEL);
const need = (cond, key, params) => { if (!cond) throw new OrderError(t(key, params)); };

export async function remote(order) {
  if (!order.account_id) return null;
  const acc = accountFromRow(await db("channel_accounts").where({ id: order.account_id }).first());
  return acc ? { acc, api: clientFor(acc), ad: adapter(acc.kind) } : null;
}

// Що можна зробити із замовленням зараз
export function actionsOf(o) {
  const open = OPEN.includes(o.status);
  return {
    accept: o.status === "new",
    ship: open && !!o.store_id,
    complete: (open && !!o.store_id) || o.status === "shipped",
    cancel: open || o.status === "shipped",
    assign: open && ["reserved", "none"].includes(o.stock_state),
    return: o.status === "canceled" && o.stock_state === "written",
  };
}

export async function accept(order, user) {
  need(actionsOf(order).accept, "ord.err_state");
  const r = await remote(order);
  const rs = r ? await r.ad.accept(r.api, order) : undefined;
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ status: "accepted", remote_status: rs ?? order.remote_status, updated_at: nowSql() });
    await event(trx, order.id, "accepted", {}, user);
    await activity.log(trx, order.store_id, user, "order.accepted", { order: label(order) });
  });
}

export async function cancel(order, user, { reason, text }) {
  need(actionsOf(order).cancel, "ord.err_state");
  need(reasonsOf(order).includes(reason), "ord.err_reason");
  need(reason !== "another" || String(text || "").trim(), "ord.err_reason_text");
  const r = await remote(order);
  const rs = r ? await r.ad.cancel(r.api, order, reason, text) : undefined;
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ status: "canceled", remote_status: rs ?? order.remote_status,
      cancel_reason: t("ord.reason." + reason) + (text ? `: ${String(text).slice(0, 200)}` : ""),
      ...(order.stock_state === "reserved" ? { stock_state: "none" } : {}), updated_at: nowSql() });
    await event(trx, order.id, "canceled", { reason: t("ord.reason." + reason), text: text || "" }, user);
    await refundSpent(trx, order);
    if (order.store_id) await activity.log(trx, order.store_id, user, "order.canceled", { order: label(order) });
  });
}

// Відправлено: ТТН (необов'язково) іде на майданчик, товар списується. push = false — ТТН уже на майданчику (створена з EBox)
export async function ship(order, user, { ttn, carrier, push = true }) {
  need(actionsOf(order).ship, "ord.err_state");
  ttn = String(ttn || "").replace(/\s+/g, "");
  // Prom приймає номер декларації лише з цифр; інший перевізник — літери й цифри
  need(!ttn || (PROM_CARRIERS.includes(carrier) ? /^\d{6,20}$/ : /^[0-9A-Za-z-]{4,40}$/).test(ttn), "ord.err_ttn");
  const r = await remote(order);
  let rs;
  if (r) {
    if (order.status === "new") rs = await r.ad.accept(r.api, order);
    if (push) rs = (await r.ad.shipped(r.api, order, ttn, carrier)) ?? rs;
  }
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ status: "shipped", ...(ttn ? { ttn, delivery_provider: carrier || order.delivery_provider } : {}),
      ...(rs ? { remote_status: rs } : {}), updated_at: nowSql() });
    await event(trx, order.id, "shipped", { ttn: ttn ? t("ord.ttn_short", { ttn }) : "" }, user);
    if (order.stock_state === "reserved") await writeOff(trx, order, user);
    await activity.log(trx, order.store_id, user, "order.shipped", { order: label(order), ttn: ttn || "—" });
  });
}

export async function complete(order, user) {
  need(actionsOf(order).complete, "ord.err_state");
  const r = await remote(order);
  const rs = r ? await r.ad.done(r.api, order) : undefined;
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ status: "done", remote_status: rs ?? order.remote_status, ...receivedNow(order), updated_at: nowSql() });
    await event(trx, order.id, "done", {}, user);
    if (order.stock_state === "reserved") await writeOff(trx, order, user);
    await awardOrder(trx, order);
    await activity.log(trx, order.store_id, user, "order.done", { order: label(order) });
  });
}

// Передати замовлення іншому магазину мережі (поки товар не списано)
export async function assign(order, user, store) {
  need(actionsOf(order).assign, "ord.err_state");
  need(store && store.network_id === order.network_id, "err.bad_request");
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ store_id: store.id, stock_state: "reserved", updated_at: nowSql() });
    await event(trx, order.id, "assigned", { store: store.name }, user);
    await recheckShort(trx, await trx("orders").where({ id: order.id }).first());
    await activity.log(trx, store.id, user, "order.assigned", { order: label(order), store: store.name });
  });
}

export async function giveBack(order, user) {
  need(actionsOf(order).return, "ord.err_state");
  await db.transaction(async (trx) => {
    await returnStock(trx, order, user);
    await event(trx, order.id, "returned", {}, user);
  });
}

// ---------- для сторінки ----------
export function orderJson(o, { stores = [], lines, events } = {}) {
  const store = stores.find((s) => s.id === o.store_id);
  const out = {
    id: o.id, source: o.source, source_name: sourceName(o.source), remote_id: o.remote_id, title: label(o),
    status: o.status, stock_state: o.stock_state,
    // назва стану на майданчику — лише власного статусу продавця (стандартні збігаються з нашими)
    remote_status_name: adapter(o.source).showRemoteName(o) ? o.remote_status_name : "",
    short: !!Number(o.short),
    store_id: o.store_id, store_name: store?.name || "",
    customer: { name: dec(o.customer_name) || "", phone: dec(o.customer_phone) || "", email: dec(o.customer_email) || "", note: dec(o.customer_note) || "" },
    delivery: { name: o.delivery_name, provider: o.delivery_provider, address: dec(o.delivery_address) || "", ttn: o.ttn, status: o.delivery_status,
      // Нова пошта: стан посилки (етап — для кольору позначки), помилка автоматичної ТТН
      np_status: o.np_status || "", np_stage: o.np_status_code === null || o.np_status_code === undefined ? null : npStage(o.np_status_code), np_error: !!o.np_error,
      received_on: o.received_on || null, return_until: returnUntil(o) },
    payment: { name: o.payment_name, status: o.payment_status },
    total: D(o.total).toFixed(2), delivery_cost: D(o.delivery_cost).toFixed(2), cancel_reason: o.cancel_reason,
    bonus: { spent: D(o.bonus_spent || 0).toFixed(2), earned: D(o.bonus_earned || 0).toFixed(2) }, discount: D(o.discount || 0).toFixed(2),
    created: kyiv(o.remote_created_at || o.created_at), stock_doc_id: o.stock_doc_id,
    actions: actionsOf(o),
  };
  if (lines) out.lines = lines;
  if (events) out.events = events;
  return out;
}
