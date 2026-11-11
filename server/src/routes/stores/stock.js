// «Запаси»: прихід, переміщення між складами, списання, інвентаризація. Прихід, списання й інвентаризація проводяться
// одразу (залишок змінюється) і далі лише переглядаються.
// Переміщення — у два кроки, з підтвердженням іншої сторони:
//   «Відправити товар» — товар одразу знімається зі складу «звідки» й іде «у дорогу» (transit); «куди» його приймає:
//     вказує, скільки прийшло (менше — нестача, видно обом), і товар додається на склад «куди».
//   «Запросити товар» — запит (requested) на склад «звідки»; там правлять кількість (скільки є) і відправляють —
//     далі як вище; або відхиляють з причиною.
//   Скасувати: запит — той, хто просив; відправлене, ще не прийняте, — відправник (товар повертається на його склад).
// Діяти за склад може власник або учасник із правом «Переміщення між складами» в магазині цього складу; склади мережі
// (не магазинів) — з магазину, де людина бачить склади. Обидві сторони свої — можна відправити й одразу прийняти.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest, invalid } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { D, ZERO, num, sql2, formatMoney, uaQty as qtyUk } from "../../lib/money.js";
import { toUah } from "../../lib/currency.js";
import { kyiv, kyivToUtc } from "../../lib/time.js";
import { loadProducts, stockRow, setQty, nextNumber } from "../../lib/model.js";
import { supplierById } from "../../lib/suppliers.js";
import * as activity from "../../lib/activity.js";
import { WHOLE_UNITS } from "../../../../shared/data.js";

const { router, get, post } = namedRouter();
const KINDS = ["income", "transfer", "writeoff", "inventory"];
const PERM = { income: "stock_income", transfer: "stock_transfer", writeoff: "stock_writeoff", inventory: "stock_inventory" };
const CUR = (c) => (c === "USD" ? "USD" : "UAH");
const sign = (d) => (d.isZero() ? 0 : d.gt(0) ? 1 : -1);
const nameOf = (user) => user.short_name || user.handle || "";
const dec = (v) => { const s = String(v ?? "").trim().replace(",", "."); return s === "" ? null : /^\d+(\.\d+)?$/.test(s) ? D(s) : D(NaN); };

// Склади, за які людина діє з цього магазину: склади магазину, а також склади мережі (не магазинів), якщо вона бачить склади
export function placesOf(store, user) {
  const own = store.warehouses.map((w) => w.id);
  const shared = store.can(user, "warehouses") ? store.netWarehouses.filter((w) => !w.is_store).map((w) => w.id) : [];
  return new Set([...own, ...shared]);
}
const canTransfer = (store, user, whId) => store.can(user, "stock_transfer") && placesOf(store, user).has(whId);
// стан переміщення (давні, проведені одразу, — «прийнято»)
const statusOf = (d) => (d.kind === "transfer" ? d.status || "received" : "");
// Що людина може зробити з переміщенням зараз
function transferActs(store, user, d) {
  const st = statusOf(d);
  const from = canTransfer(store, user, d.warehouse_id), to = canTransfer(store, user, d.to_warehouse_id);
  return { send: st === "requested" && from, reject: st === "requested" && from, receive: st === "transit" && to,
    cancel: (st === "requested" && to) || (st === "transit" && from) };
}

function docJson(store, d, extra = {}) {
  const isStore = (id) => !!store.netWarehouses.find((w) => w.id === id)?.is_store;
  return { id: d.id, kind: d.kind, number: d.number, time: kyiv(d.created_at), date: kyiv(d.created_at, "%d.%m.%Y"), clock: kyiv(d.created_at, "%H:%M"),
    warehouse: d.warehouse_name, to_warehouse: d.to_warehouse_name || "", to_is_store: isStore(d.to_warehouse_id), is_store: isStore(d.warehouse_id),
    supplier: d.supplier_name, comment: d.comment, author: d.author, status: statusOf(d),
    sent: d.sent_at ? { time: kyiv(d.sent_at), by: d.sent_by } : null, received: d.received_at ? { time: kyiv(d.received_at), by: d.received_by } : null,
    reply: d.reply || "", total: formatMoney(D(d.total)), total_sign: sign(D(d.total)), ...extra };
}
// переміщення «чекає на вас»: у дорозі на ваш склад або запит на ваш склад
const waitsFor = (store, user, d) => { const a = transferActs(store, user, d); return a.receive || a.send; };

// Журнал одного виду документів. Магазин — документи магазину й його складів (і переміщення, що прийшли на них);
// ?wh= — сторінка складу мережі (/warehouses/:id/stock): документи цього складу, хоч би через який магазин їх провели
get("/stock", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : "income";
  const whQ = req.query.wh ? store.netWarehouses.find((w) => w.id === Number(req.query.wh)) : null;
  if (req.query.wh && !whQ) fail(404, t("err.bad_request"));
  const mine = whQ ? [whQ.id] : store.warehouseIds;
  const docs = await db("stock_documents").where({ network_id: store.network_id, kind })
    .where((q) => {
      if (!whQ) q.where("store_id", store.id);
      q.orWhereIn("warehouse_id", mine.length ? mine : [0]).orWhereIn("to_warehouse_id", mine.length ? mine : [0]);
    })
    .orderBy("created_at", "desc").orderBy("id", "desc").limit(500);
  const counts = new Map((docs.length ? await db("stock_document_lines").whereIn("doc_id", docs.map((d) => d.id)).select("doc_id").count({ n: "id" }).groupBy("doc_id") : [])
    .map((r) => [r.doc_id, Number(r.n)]));
  // постачальники останніх приходів — для вибору одним дотиком на телефоні
  const recentSup = kind === "income" ? [...new Set((await db("stock_documents").where({ store_id: store.id, kind: "income" }).whereNotNull("supplier_id")
    .orderBy("created_at", "desc").limit(40).select("supplier_id")).map((r) => r.supplier_id))].slice(0, 4) : [];
  const here = new Set(mine);
  // прийняті з нестачею (прийняли менше, ніж відправили)
  const shortIds = kind === "transfer" && docs.length
    ? new Set((await db("stock_document_lines").whereIn("doc_id", docs.map((d) => d.id)).whereNotNull("got_qty").whereRaw("got_qty < qty").distinct("doc_id")).map((r) => r.doc_id))
    : new Set();
  res.json({
    ok: true, kind, recent_suppliers: recentSup,
    docs: docs.map((d) => docJson(store, d, { positions: counts.get(d.id) || 0,
      ...(kind === "transfer" ? { dir: here.has(d.to_warehouse_id) && !here.has(d.warehouse_id) ? "in" : "out", waits: waitsFor(store, user, d), short: shortIds.has(d.id) } : {}) })),
    can: Object.fromEntries(KINDS.map((k) => [k, store.can(user, PERM[k])])), see_cost: store.can(user, "see_cost"),
    // звідки: склади магазину (або лише цей склад); куди переміщувати — будь-який склад мережі (і склади інших магазинів)
    warehouses: (whQ ? [whQ] : store.warehouses).map((w) => ({ id: w.id, name: w.name, is_store: w.is_store })), rate: store.rate.toFixed(2),
    targets: store.netWarehouses.map((w) => ({ id: w.id, name: w.name, is_store: w.is_store, stores: store.whStoreNames(w) })),
  });
});

// Скільки переміщень чекає на людину (у дорозі на її склад, запити на її склад) — лічильник біля «Запаси»
export async function transfersWaiting(store, user) {
  if (!store.can(user, "stock_transfer")) return 0;
  const mine = [...placesOf(store, user)];
  if (!mine.length) return 0;
  const rows = await db("stock_documents").where({ network_id: store.network_id, kind: "transfer" }).whereIn("status", ["requested", "transit"])
    .where((q) => q.whereIn("warehouse_id", mine).orWhereIn("to_warehouse_id", mine)).select("warehouse_id", "to_warehouse_id", "status", "kind");
  return rows.filter((d) => waitsFor(store, user, d)).length;
}

// Документ, який людина може бачити з цього магазину: свій або переміщення на / з її складу
async function docFor(store, user, docId) {
  const d = await db("stock_documents").where({ id: Number(docId), network_id: store.network_id }).first();
  if (!d) fail(404, t("err.bad_request"));
  const places = placesOf(store, user);
  if (d.store_id !== store.id && !places.has(d.warehouse_id) && !places.has(d.to_warehouse_id)) fail(404, t("err.bad_request"));
  return d;
}

// Один документ — для вікна перегляду
get("/stock/:docId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const d = await docFor(store, user, req.params.docId);
  const seeCost = store.can(user, "see_cost");
  const lines = await db("stock_document_lines").where({ doc_id: d.id }).orderBy("id");
  // склад «звідки» зараз (для відправлення за запитом — скільки є)
  const have = d.kind === "transfer" && statusOf(d) === "requested"
    ? new Map((await db("stock").where({ warehouse_id: d.warehouse_id }).whereIn("product_id", lines.map((l) => l.product_id).filter(Boolean))).map((r) => [r.product_id, D(r.quantity)]))
    : null;
  res.json({ ok: true, doc: docJson(store, d, { see_cost: seeCost, acts: d.kind === "transfer" ? transferActs(store, user, d) : null, lines: lines.map((l) => {
    const qty = D(l.qty), diff = D(l.after).minus(D(l.before));
    const got = l.got_qty != null ? D(l.got_qty) : null;
    return { id: l.id, name: l.name, sku: l.sku, unit: unitLabel(l.unit), whole: WHOLE_UNITS.has(l.unit), qty: qtyUk(qty), qty_raw: Number(num(qty)),
      before: qtyUk(l.before), after: qtyUk(l.after),
      to_before: l.to_before != null ? qtyUk(l.to_before) : null, to_after: l.to_after != null ? qtyUk(l.to_after) : null,
      req: l.req_qty != null ? qtyUk(l.req_qty) : null, req_raw: l.req_qty != null ? Number(num(l.req_qty)) : null,
      got: got ? qtyUk(got) : null, short: got && got.lt(qty) ? qtyUk(qty.minus(got)) : null,
      have: have ? Number(num(have.get(l.product_id) || ZERO)) : null,
      diff: (diff.gt(0) ? "+" : "") + qtyUk(diff), diff_sign: sign(diff),
      buy: seeCost && l.buy_price != null ? formatMoney(D(l.buy_price), l.buy_currency) : null,
      sale: l.sale_price != null ? formatMoney(D(l.sale_price), l.sale_currency) : null,
      sum: seeCost && l.cost_uah != null ? formatMoney(D(l.cost_uah).times(d.kind === "inventory" ? diff : qty)) : null };
  }) }) });
});

// Провести документ. lines: income [{id, qty, buy_price, buy_currency, sale_price, sale_currency}], writeoff / transfer [{id, qty}],
// inventory [{id, qty}] (фактично). Переміщення: warehouse_id — звідки, to_warehouse_id — куди; request — запит на склад «звідки»
post("stores.stock_doc", "/stock", async (req, res) => {
  const user = requireUser(req);
  const body = req.body || {};
  const kind = KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) return badRequest(res, t("err.bad_request"));
  const store = await getStore(req, { perm: PERM[kind] });
  const r = await postStockDoc(store, user, body);
  if (r.errors) return invalid(res, r.errors);
  if (r.error) return badRequest(res, r.error, r.line !== undefined ? { line: r.line } : {});
  res.json({ ok: true, id: r.id, number: r.number, message: r.message });
});

// Проведення документа — і з сайту, і з каси без зв'язку (offline: те, що каса вже провела в себе, — списання може
// піти в мінус, якщо інші каси тим часом продали; розбіжність — у журнал). Повертає {id, number, message, oversold}
// або {error, line} / {errors}.
export async function postStockDoc(store, user, body, { offline = false } = {}) {
  const kind = KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) return { error: t("err.bad_request") };
  const seeCost = store.can(user, "see_cost"), canPrice = store.can(user, "product_edit");
  // склад документа — склад магазину чи склад мережі (сторінка складу ходить через магазин тієї ж мережі)
  const wh = store.netWarehouses.find((w) => String(w.id) === String(body.warehouse_id)) || store.primaryWarehouse;
  if (!wh) return { error: t("err.bad_request") };
  const to = kind === "transfer" ? store.netWarehouses.find((w) => String(w.id) === String(body.to_warehouse_id)) || null : null;
  const request = kind === "transfer" && !!body.request;
  if (kind === "transfer") {
    if (!to || to.id === wh.id) return { errors: { to: [t("doc.err_to")] } };
    // відправляти — лише зі свого складу; просити — лише на свій
    if (!canTransfer(store, user, request ? to.id : wh.id)) return { error: t("err.forbidden") };
  }
  const comment = String(body.comment || "").trim().slice(0, 255);
  if (kind === "writeoff" && !comment) return { errors: { comment: [t("doc.err_reason")] } };
  // дата й час документа (за Києвом) — можна вказати минулі, наприклад дату накладної; майбутні — ні
  let when = new Date();
  if (body.date) {
    when = kyivToUtc(body.date, body.time || "00:00");
    if (!when) return { errors: { date: [t("err.bad_request")] } };
    if (when.getTime() > Date.now() + 5 * 60 * 1000) return { errors: { date: [t("doc.err_future")] } };
  }
  const supplier = kind === "income" && body.supplier_id ? await supplierById(store.network_id, body.supplier_id) : null;
  if (kind === "income" && body.supplier_id && !supplier && !offline) return { error: t("err.bad_request") };

  // рядки: перевірка чисел і товарів
  const raw = Array.isArray(body.lines) ? body.lines.slice(0, 1000) : [];
  if (!raw.length) return { error: t("doc.err_empty") };
  const ids = [...new Set(raw.map((l) => Number(l.id)))];
  const products = new Map((await loadProducts(db, ids)).filter((p) => p.network_id === store.network_id && !p.is_recipe && p.unit !== "service").map((p) => [p.id, p]));
  const lines = [];
  for (const [i, l] of raw.entries()) {
    const p = products.get(Number(l.id));
    // без зв'язку товар могли тим часом видалити на іншій касі — цей рядок пропускаємо
    if (!p) { if (offline) continue; return { error: t("err.product_missing") }; }
    const qty = dec(l.qty);
    const errAt = (key) => ({ error: `${p.name}: ${t(key)}`, line: i });
    if (qty === null || qty.isNaN()) return errAt("err.number");
    if (kind !== "inventory" && qty.lte(0)) return errAt("doc.err_qty");
    if (WHOLE_UNITS.has(p.unit) && !qty.isInteger()) return errAt("err.whole_number");
    const line = { p, qty };
    if (kind === "income") {
      const buy = seeCost ? dec(l.buy_price) : null, sale = canPrice ? dec(l.sale_price) : null;
      if ((buy && buy.isNaN()) || (sale && sale.isNaN())) return errAt("err.number");
      Object.assign(line, { buy, buyCur: CUR(l.buy_currency), sale, saleCur: CUR(l.sale_currency) });
    }
    lines.push(line);
  }
  if (!lines.length) return { error: t("doc.err_empty") };
  if (new Set(lines.map((l) => l.p.id)).size !== lines.length) return { error: t("doc.err_dup") };

  let doc;
  const oversold = [];
  try { await db.transaction(async (trx) => {
    const number = await nextNumber(trx, "stock_documents", { store_id: store.id, kind });
    const id = await insert(trx, "stock_documents", { network_id: store.network_id, store_id: store.id, warehouse_id: wh.id, warehouse_name: wh.name,
      kind, number, supplier_id: supplier?.id || null, supplier_name: supplier?.name || "", comment,
      to_warehouse_id: to?.id || null, to_warehouse_name: to?.name || "", total: "0", user_id: user.id,
      author: nameOf(user), created_at: nowSql(when),
      ...(kind === "transfer" ? (request ? { status: "requested" } : { status: "transit", sent_at: nowSql(), sent_by: nameOf(user) }) : {}) });
    let total = ZERO;
    for (const l of lines) {
      const { p } = l;
      const costUah = toUah(kind === "income" && l.buy ? l.buy : D(p.purchase_price), kind === "income" && l.buy ? l.buyCur : p.purchase_currency, store.rate);
      // запит: залишки не змінюються, лише перелік — скільки просять
      if (request) {
        total = total.plus(costUah.times(l.qty));
        await insert(trx, "stock_document_lines", { doc_id: id, product_id: p.id, sku: p.sku, name: p.name, unit: p.unit,
          qty: l.qty.toFixed(3), req_qty: l.qty.toFixed(3), before: "0", after: "0", cost_uah: sql2(costUah) });
        continue;
      }
      const row = await stockRow(trx, p.id, wh.id);
      const before = D(row.quantity);
      let after;
      if (kind === "income") after = before.plus(l.qty);
      else if (kind === "writeoff" || kind === "transfer") {
        if (l.qty.gt(before)) {
          if (!offline) throw Object.assign(new Error(), { userError: `${p.name}: ${t("doc.err_not_enough", { qty: qtyUk(before), unit: unitLabel(p.unit) })}` });
          oversold.push({ name: p.name, sold: num(l.qty), had: num(before) });
        }
        after = before.minus(l.qty);
      } else after = l.qty;
      // переміщення: товар знімається зі складу «звідки» й іде у дорогу — на склад «куди» потрапить, коли там приймуть
      await setQty(trx, row.id, after);
      // ціни картки: прихід записує нові ціни закупівлі й продажу (якщо їх указали)
      const patch = {};
      if (kind === "income") {
        if (l.buy) Object.assign(patch, { purchase_price: sql2(l.buy), purchase_currency: l.buyCur });
        if (l.sale) Object.assign(patch, { sale_price: sql2(l.sale), sale_currency: l.saleCur });
        if (Object.keys(patch).length) await trx("products").where({ id: p.id }).update(patch);
      }
      const amount = kind === "inventory" ? after.minus(before) : l.qty;
      total = total.plus(costUah.times(amount));
      await insert(trx, "stock_document_lines", { doc_id: id, product_id: p.id, sku: p.sku, name: p.name, unit: p.unit,
        qty: l.qty.toFixed(3), before: before.toFixed(3), after: after.toFixed(3),
        buy_price: kind === "income" && l.buy ? sql2(l.buy) : null, buy_currency: kind === "income" && l.buy ? l.buyCur : null,
        sale_price: kind === "income" && l.sale ? sql2(l.sale) : null, sale_currency: kind === "income" && l.sale ? l.saleCur : null,
        cost_uah: sql2(costUah) });
    }
    await trx("stock_documents").where({ id }).update({ total: sql2(kind === "writeoff" ? total.negated() : total) });
    await activity.log(trx, store.id, user, request ? "stock.transfer_request" : "stock." + kind,
      { number, count: lines.length, warehouse: wh.name, ...(to ? { to: to.name } : {}) });
    for (const o of oversold) await activity.log(trx, store.id, user, "offline.oversold", o);
    doc = { id, number };
  }); } catch (e) { if (e.userError) return { error: e.userError }; throw e; }
  return { id: doc.id, number: doc.number, message: t(request ? "doc.saved_request" : "doc.saved_" + kind, { n: doc.number }), oversold };
}

// ---------- Дії з переміщенням ----------
// Кількість у рядках дії: {line_id: qty}; не вказано — як у документі. Повертає Map(line_id → Decimal) або {error}
function qtyMap(body, lines, max) {
  const raw = Object.fromEntries((Array.isArray(body.lines) ? body.lines : []).map((l) => [String(l.id), l.qty]));
  const out = new Map();
  for (const l of lines) {
    const v = raw[String(l.id)] === undefined ? D(l.qty) : dec(raw[String(l.id)]);
    if (v === null || v.isNaN() || v.lt(0)) return { error: `${l.name}: ${t("err.number")}` };
    if (WHOLE_UNITS.has(l.unit) && !v.isInteger()) return { error: `${l.name}: ${t("err.whole_number")}` };
    if (max && v.gt(D(l.qty))) return { error: `${l.name}: ${t("doc.err_more_than_sent", { qty: qtyUk(l.qty), unit: unitLabel(l.unit) })}` };
    out.set(l.id, v);
  }
  return out;
}
// Перехід стану: лише якщо документ досі в очікуваному стані (двоє натиснули одночасно — спрацює одне)
async function claim(trx, d, from, patch) {
  const n = await trx("stock_documents").where({ id: d.id, status: from }).update(patch);
  if (!n) throw Object.assign(new Error(), { userError: t("doc.err_changed") });
}
async function act(req, res, name, fn) {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const d = await docFor(store, user, req.params.docId);
  if (d.kind !== "transfer") return badRequest(res, t("err.bad_request"));
  if (!transferActs(store, user, d)[name]) return badRequest(res, t("doc.err_changed"));
  const lines = await db("stock_document_lines").where({ doc_id: d.id }).orderBy("id");
  try {
    let message;
    await db.transaction(async (trx) => { message = await fn({ trx, store, user, d, lines }); });
    res.json({ ok: true, message });
  } catch (e) { if (e.userError) return badRequest(res, e.userError); throw e; }
}

// Відправити за запитом: кількість — скільки є (0 — не відправляємо); товар знімається зі складу «звідки»
post("stores.transfer_send", "/stock/:docId/send", (req, res) => act(req, res, "send", async ({ trx, store, user, d, lines }) => {
  const qty = qtyMap(req.body || {}, lines, false);
  if (qty.error) throw Object.assign(new Error(), { userError: qty.error });
  if (![...qty.values()].some((v) => v.gt(0))) throw Object.assign(new Error(), { userError: t("doc.err_send_empty") });
  await claim(trx, d, "requested", { status: "transit", sent_at: nowSql(), sent_by: nameOf(user) });
  let total = ZERO;
  for (const l of lines) {
    const n = qty.get(l.id);
    if (!l.product_id || n.lte(0)) { await trx("stock_document_lines").where({ id: l.id }).update({ qty: "0" }); continue; }
    const row = await stockRow(trx, l.product_id, d.warehouse_id);
    const before = D(row.quantity);
    if (n.gt(before)) throw Object.assign(new Error(), { userError: `${l.name}: ${t("doc.err_not_enough", { qty: qtyUk(before), unit: unitLabel(l.unit) })}` });
    await setQty(trx, row.id, before.minus(n));
    await trx("stock_document_lines").where({ id: l.id }).update({ qty: n.toFixed(3), before: before.toFixed(3), after: before.minus(n).toFixed(3) });
    total = total.plus(D(l.cost_uah || 0).times(n));
  }
  await trx("stock_documents").where({ id: d.id }).update({ total: sql2(total) });
  await activity.log(trx, store.id, user, "stock.transfer_send", { number: d.number, warehouse: d.warehouse_name, to: d.to_warehouse_name });
  return t("doc.sent_ok", { n: d.number });
}));

// Прийняти: скільки прийшло (не більше відправленого); менше — нестача
post("stores.transfer_receive", "/stock/:docId/receive", (req, res) => act(req, res, "receive", async ({ trx, store, user, d, lines }) => {
  const sent = lines.filter((l) => D(l.qty).gt(0));
  const qty = qtyMap(req.body || {}, sent, true);
  if (qty.error) throw Object.assign(new Error(), { userError: qty.error });
  await claim(trx, d, "transit", { status: "received", received_at: nowSql(), received_by: nameOf(user) });
  let short = 0;
  for (const l of sent) {
    const n = qty.get(l.id);
    if (n.lt(D(l.qty))) short++;
    if (!l.product_id) { await trx("stock_document_lines").where({ id: l.id }).update({ got_qty: n.toFixed(3) }); continue; }
    const row = await stockRow(trx, l.product_id, d.to_warehouse_id);
    const before = D(row.quantity);
    await setQty(trx, row.id, before.plus(n));
    await trx("stock_document_lines").where({ id: l.id }).update({ got_qty: n.toFixed(3), to_before: before.toFixed(3), to_after: before.plus(n).toFixed(3) });
  }
  await activity.log(trx, store.id, user, short ? "stock.transfer_short" : "stock.transfer_receive", { number: d.number, warehouse: d.warehouse_name, to: d.to_warehouse_name, count: short });
  return t(short ? "doc.received_short" : "doc.received_ok", { n: d.number, count: short });
}));

// Відхилити запит (з причиною)
post("stores.transfer_reject", "/stock/:docId/reject", (req, res) => act(req, res, "reject", async ({ trx, store, user, d }) => {
  const reply = String(req.body?.reason || "").trim().slice(0, 255);
  await claim(trx, d, "requested", { status: "rejected", reply, received_at: nowSql(), received_by: nameOf(user) });
  await activity.log(trx, store.id, user, "stock.transfer_reject", { number: d.number, warehouse: d.warehouse_name, to: d.to_warehouse_name });
  return t("doc.rejected_ok", { n: d.number });
}));

// Скасувати: запит — той, хто просив; відправлене — відправник, і товар повертається на склад «звідки»
post("stores.transfer_cancel", "/stock/:docId/cancel", (req, res) => act(req, res, "cancel", async ({ trx, store, user, d, lines }) => {
  const reply = String(req.body?.reason || "").trim().slice(0, 255);
  const st = statusOf(d);
  await claim(trx, d, st, { status: "canceled", reply, received_at: nowSql(), received_by: nameOf(user) });
  if (st === "transit") {
    for (const l of lines) {
      if (!l.product_id || D(l.qty).lte(0)) continue;
      const row = await stockRow(trx, l.product_id, d.warehouse_id);
      await setQty(trx, row.id, D(row.quantity).plus(D(l.qty)));
    }
  }
  await activity.log(trx, store.id, user, "stock.transfer_cancel", { number: d.number, warehouse: d.warehouse_name, to: d.to_warehouse_name });
  return t("doc.canceled_ok", { n: d.number });
}));

export default router;
