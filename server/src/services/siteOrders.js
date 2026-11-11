// Власний сайт магазину (публічне API /api/v1): бонуси покупця, розрахунок кошика з бонусами, замовлення.
//   quote        — що в кошику: ціни EBox (з акціями), скільки бонусів є, скільки можна списати, скільки нарахується
//   createOrder  — замовлення «Сайт №…» у «Замовленнях» EBox: товар відкладено в магазині ключа, бонуси списано одразу
//   cancelOrder  — покупець скасував на сайті (лише нове): резерв знято, бонуси повернуто
// Бонуси нараховуються, коли замовлення виконане (services/channels/orders.js → awardOrder), — за правилами програми мережі,
// як за чек у касі; скасували — списані повертаються (refundSpent), після повернення товару нараховані знімаються.
import { db, insert, nowSql, parseSql } from "../db.js";
import { config } from "../config.js";
import { enc, dec, lookup } from "../lib/crypto.js";
import { D, ZERO, cents, sql2, sql3, num, Decimal } from "../lib/money.js";
import { customerFromRow } from "../lib/customers.js";
import { photoUrl } from "../lib/photos.js";
import * as bonuses from "../lib/bonus.js";
import { loadProducts, priceUah, promoPrice } from "../lib/model.js";
import { normalizePhone } from "../../../shared/phones.js";
import { WHOLE_UNITS } from "../../../shared/data.js";
import * as ord from "./channels/orders.js";
import { bump } from "../lib/changes.js";

export class SiteError extends Error {
  constructor(code, message, field, status = 400) { super(message); this.code = code; this.field = field; this.status = status; }
}
const bad = (message, field) => new SiteError("bad_request", message, field);
const n2 = (d) => Number(cents(d).toFixed(2));
const MAX_LINES = 200;

function parseMoney(v, field) {
  const d = D(v);
  if (d.isNaN() || d.lt(0)) throw bad(`${field} — невід'ємне число.`, field);
  return cents(d);
}

// Клієнт мережі за телефоном (null — ще не купував)
export async function customerByPhone(networkId, phone, trx = db) {
  return customerFromRow(await trx("customers").where({ network_id: networkId, phone: lookup(phone) }).first());
}

export function program(network) {
  return {
    enabled: !!network.bonus_enabled,
    mode: network.bonus_mode,                       // percent — % від суми; fixed — сума за замовлення
    value: n2(D(network.bonus_value)),
    min_total: n2(D(network.bonus_min_total)),
    max_per_order: n2(D(network.bonus_max)),         // 0 — без стелі
    rate: 1,                                         // 1 бонус = 1 ₴ під час списання
  };
}

export async function quote(store, body = {}) {
  const net = store.network;
  const enabled = !!net.bonus_enabled;
  const raw = Array.isArray(body.items) ? body.items : [];
  if (!raw.length || raw.length > MAX_LINES) throw bad(`items — від 1 до ${MAX_LINES} рядків {id, qty}.`, "items");
  const want = new Map();
  for (const it of raw) {
    const id = Number(it?.id), qty = D(it?.qty);
    if (!Number.isInteger(id) || id <= 0 || qty.isNaN() || qty.lte(0)) throw bad("Кожен рядок items — {id, qty} з додатною кількістю.", "items");
    want.set(id, (want.get(id) || ZERO).plus(qty));
  }
  const products = new Map((await loadProducts(db, [...want.keys()])).filter((p) => p.network_id === store.network_id).map((p) => [p.id, p]));
  const lines = [];
  let total = ZERO;
  for (const [id, qty] of want) {
    const p = products.get(id);
    if (!p) throw new SiteError("not_found", `Товар ${id} не знайдено.`, "items", 404);
    if (WHOLE_UNITS.has(p.unit) && !qty.isInteger()) throw bad(`«${p.name}» продається лише цілими одиницями.`, "items");
    const price = cents(promoPrice(p, store) ?? priceUah(p, store));
    const sum = cents(price.times(qty));
    total = total.plus(sum);
    lines.push({ product: p, qty, price, sum });
  }

  const phone = body.phone ? normalizePhone(body.phone) : null;
  if (body.phone && !phone) throw bad("Телефон — 10 цифр у форматі 0XXXXXXXXX (можна з +38).", "phone");
  const customer = phone ? await customerByPhone(net.id, phone) : null;
  const balance = customer ? cents(D(customer.bonus_balance)) : ZERO;

  let spend = ZERO;
  if (![undefined, null, "", 0, "0"].includes(body.bonus_spend)) {
    spend = parseMoney(body.bonus_spend, "bonus_spend");
    if (spend.gt(0)) {
      if (!enabled) throw new SiteError("bonus_disabled", "Бонусна програма магазину вимкнена.", "bonus_spend");
      if (!phone) throw bad("Щоб списати бонуси, потрібен телефон покупця.", "phone");
      if (spend.gt(balance)) throw new SiteError("bonus_not_enough", `На рахунку лише ${balance.toFixed(2)} бонусів.`, "bonus_spend");
      if (spend.gt(total)) throw new SiteError("bonus_above_total", "Бонусами не можна оплатити більше за суму замовлення.", "bonus_spend");
    }
  }
  // як у касі: нарахування — від суми товарів за правилами програми й товарів
  const earn = enabled ? bonuses.compute(net, lines, total) : ZERO;
  return { enabled, phone, customer, balance, total, spend, max_spend: enabled ? Decimal.min(balance, total) : ZERO, earn, due: total.minus(spend), lines };
}

export const quoteJson = (q) => ({
  bonus_enabled: q.enabled,
  customer: q.customer ? { found: true, name: q.customer.full_name || "", balance: n2(q.balance) } : { found: false, balance: 0 },
  items: q.lines.map((l) => ({ id: l.product.id, sku: l.product.sku, name: l.product.name, qty: Number(num(l.qty)), price: n2(l.price), sum: n2(l.sum) })),
  total: n2(q.total),
  bonus: { balance: n2(q.balance), max_spend: n2(q.max_spend), spend: n2(q.spend), earn: n2(q.earn) },
  due: n2(q.due),
});

async function firstPhotos(ids) {
  const out = new Map();
  if (!ids.length) return out;
  for (const ph of await db("product_photos").whereIn("product_id", ids).orderBy("order").orderBy("id").select("product_id", "filename")) {
    if (!out.has(ph.product_id)) out.set(ph.product_id, config.PUBLIC_URL + photoUrl(ph.product_id, ph.filename));
  }
  return out;
}

const s = (v, max) => String(v ?? "").trim().slice(0, max);

// body: {external_id, customer:{name, phone, email?}, items:[{id, qty}], bonus_spend?, comment?,
//        delivery:{name?, provider?: "nova_poshta", type?: "warehouse"|"courier"|"pickup", city?, city_ref?, warehouse?, warehouse_ref?, address?, cost?},
//        payment:{name?, status?: "paid"|"pending"|""}}
export async function createOrder(store, body = {}) {
  const extId = s(body.external_id, 40);
  if (!extId) throw bad("external_id — номер замовлення на сайті (до 40 знаків), щоб повтор запиту не створив дубль.", "external_id");
  const dup = await db("orders").where({ network_id: store.network_id, source: "site", remote_id: extId }).first();
  if (dup) return { order: dup, created: false };

  const c = body.customer || {};
  const phone = normalizePhone(c.phone);
  if (!phone) throw bad("customer.phone — телефон покупця (0XXXXXXXXX, можна з +38).", "customer.phone");
  const name = s(c.name, 150);
  if (!name) throw bad("customer.name — ім'я покупця.", "customer.name");
  const q = await quote(store, { items: body.items, phone, bonus_spend: body.bonus_spend });
  // знижка сайту (промокод) у гривнях — зменшує суму до сплати (і накладений платіж ТТН)
  const discount = body.discount ? parseMoney(body.discount, "discount") : ZERO;
  if (discount.gt(q.due)) throw bad("discount — не більше за суму до сплати.", "discount");

  const d = body.delivery || {}, pay = body.payment || {};
  const np = d.provider === "nova_poshta";
  const type = ["warehouse", "courier", "pickup"].includes(d.type) ? d.type : np ? "warehouse" : "";
  const address = [d.city && `м. ${s(d.city, 160)}`, type === "courier" ? s(d.address, 255) : s(d.warehouse, 255)].filter(Boolean).join(", ");
  const photos = await firstPhotos(q.lines.map((l) => l.product.id));
  const lineRows = q.lines.map((l) => ({
    product_id: l.product.id, remote_product_id: String(l.product.id), sku: s(l.product.sku, 64), name: s(l.product.name, 255),
    image: photos.get(l.product.id) || "", unit: l.product.unit, qty: sql3(l.qty), price: sql2(l.price), sum: sql2(l.sum),
  }));
  const now = nowSql();
  let id;

  await db.transaction(async (trx) => {
    // бонуси — свіжий баланс у транзакції: два одночасні замовлення не спишуть більше, ніж є
    let customerRow = null;
    if (q.spend.gt(0)) {
      customerRow = await trx("customers").where({ id: q.customer.id }).first();
      if (D(customerRow.bonus_balance).lt(q.spend)) throw new SiteError("bonus_not_enough", "Бонусів на рахунку вже недостатньо.", "bonus_spend");
    }
    const short = !(await ord.coversAll(trx, store, lineRows));
    id = await insert(trx, "orders", {
      network_id: store.network_id, store_id: store.id, account_id: null, source: "site", remote_id: extId,
      status: "new", stock_state: "reserved", short,
      customer_name: enc(name), customer_phone: enc(phone), customer_email: enc(s(c.email, 200)), customer_note: enc(s(body.comment, 1000)),
      delivery_name: s(d.name, 160), delivery_provider: np ? "nova_poshta" : s(d.provider, 20), delivery_address: enc(address),
      delivery_type: type === "courier" ? "W2D" : type === "warehouse" ? "W2W" : "", delivery_wh: s(d.warehouse_ref, 40),
      ...(np && d.city_ref && d.warehouse_ref && type === "warehouse"
        ? { np_city_ref: s(d.city_ref, 40), np_city: s(d.city, 160), np_wh_ref: s(d.warehouse_ref, 40), np_wh: s(d.warehouse, 255) } : {}),
      payment_name: s(pay.name, 160), payment_status: ["paid", "pending"].includes(pay.status) ? pay.status : "",
      total: sql2(q.due.minus(discount)), discount: sql2(discount), delivery_cost: sql2(d.cost ? parseMoney(d.cost, "delivery.cost") : ZERO),
      bonus_spent: sql2(q.spend), bonus_spent_customer_id: customerRow?.id ?? null,
      remote_created_at: now, created_at: now, updated_at: now,
    });
    for (const l of lineRows) await insert(trx, "order_lines", { ...l, order_id: id });
    await ord.event(trx, id, "received", { source: "сайту", store: store.name });
    if (customerRow) {
      await bonuses.applyChange(trx, customerRow, q.spend.neg(), "spend", store.id);
      await ord.event(trx, id, "bonus_spent", { name, amount: q.spend.toFixed(2) });
    }
  });
  bump(store.network_id);                              // резерв — наявність змінилась
  return { order: await db("orders").where({ id }).first(), created: true };
}

// Сума товарів замовлення: до сплати + оплачене бонусами + знижка сайту
const goods = (o) => D(o.total).plus(D(o.bonus_spent)).plus(D(o.discount));

// Оплачено на сайті (LiqPay тощо) після створення замовлення — EBox не створить на нього накладений платіж
export async function markPaid(o, { amount, transaction_id } = {}) {
  if (o.status === "canceled") throw new SiteError("conflict", "Замовлення скасовано.", "status", 409);
  if (o.payment_status === "paid") return o;
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: o.id }).update({ payment_status: "paid", updated_at: nowSql() });
    await ord.event(trx, o.id, "site_paid", { amount: amount ? cents(D(amount)).toFixed(2) : D(o.total).toFixed(2), tx: s(transaction_id, 60) });
  });
  return db("orders").where({ id: o.id }).first();
}

// Стан замовлення для сайту (без внутрішніх полів EBox)
export async function orderJson(o) {
  const lines = await db("order_lines").where({ order_id: o.id }).orderBy("id");
  let expected = null;
  // ще не виконане: скільки бонусів нарахується (за правилами, що діють зараз)
  if (!["done", "canceled"].includes(o.status) && !o.bonus_customer_id) {
    const net = await db("networks").where({ id: o.network_id }).first();
    if (net?.bonus_enabled) {
      // для бонусів потрібні лише правила товару (bonus_*) — без повного завантаження товарів
      const ids = lines.filter((l) => l.product_id).map((l) => l.product_id);
      const prods = new Map((ids.length ? await db("products").whereIn("id", ids).select("id", "bonus_mode", "bonus_value", "bonus_when") : []).map((p) => [p.id, p]));
      expected = bonuses.compute(net, lines.map((l) => ({ product: prods.get(l.product_id) || null, sum: l.sum, qty: l.qty })), goods(o));
    }
  }
  return {
    id: o.id, external_id: o.remote_id, status: o.status,
    created_at: parseSql(o.created_at)?.toISOString() || null, updated_at: parseSql(o.updated_at)?.toISOString() || null,
    items: lines.map((l) => ({ id: l.product_id, sku: l.sku, name: l.name, qty: Number(num(l.qty)), price: n2(l.price), sum: n2(l.sum) })),
    total: n2(goods(o)), discount: n2(o.discount), due: n2(o.total),
    bonus: {
      spent: n2(o.bonus_spent),
      refunded: D(o.bonus_spent).gt(0) && !o.bonus_spent_customer_id,
      earned: n2(o.bonus_earned),
      expected: expected === null ? null : n2(expected),
    },
    delivery: { ttn: o.ttn || null, status: o.np_status || o.delivery_status || null, eta: o.np_eta || null, received_on: o.received_on || null, return_until: ord.returnUntil(o) },
    payment: { name: o.payment_name, status: o.payment_status },
    cancel_reason: o.cancel_reason || null,
    customer: { name: dec(o.customer_name) || "", phone: dec(o.customer_phone) || "" },
  };
}

// Покупець скасував на сайті — лише поки замовлення нове (прийняте вже в роботі — скасовує магазин)
export async function cancelOrder(o, reason) {
  if (o.status !== "new") throw new SiteError("conflict", "Замовлення вже в роботі — скасувати його може лише магазин.", "status", 409);
  await db.transaction(async (trx) => {
    if (!(await trx("orders").where({ id: o.id, status: "new" }).update({ status: "canceled", stock_state: "none",
      cancel_reason: `Покупець скасував на сайті${reason ? `: ${s(reason, 200)}` : ""}`, updated_at: nowSql() }))) return;
    await ord.event(trx, o.id, "canceled", { reason: "покупець скасував на сайті", text: s(reason, 200) });
    await ord.refundSpent(trx, o);
  });
  bump(o.network_id);
  return db("orders").where({ id: o.id }).first();
}
