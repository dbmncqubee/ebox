// «Запаси»: прихід, переміщення між складами, списання, інвентаризація. Документ проводиться одразу (залишок змінюється) і далі лише переглядається.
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

function docJson(store, d, extra = {}) {
  return { id: d.id, kind: d.kind, number: d.number, time: kyiv(d.created_at), date: kyiv(d.created_at, "%d.%m.%Y"), clock: kyiv(d.created_at, "%H:%M"),
    warehouse: d.warehouse_name, to_warehouse: d.to_warehouse_name || "", to_is_store: !!store.netWarehouses.find((w) => w.id === d.to_warehouse_id)?.is_store, is_store: !!store.netWarehouses.find((w) => w.id === d.warehouse_id)?.is_store, supplier: d.supplier_name, comment: d.comment, author: d.author,
    total: formatMoney(D(d.total)), total_sign: sign(D(d.total)), ...extra };
}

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
  res.json({
    ok: true, kind, recent_suppliers: recentSup, docs: docs.map((d) => docJson(store, d, { positions: counts.get(d.id) || 0 })),
    can: Object.fromEntries(KINDS.map((k) => [k, store.can(user, PERM[k])])), see_cost: store.can(user, "see_cost"),
    // звідки: склади магазину (або лише цей склад); куди переміщувати — будь-який склад мережі (і склади інших магазинів)
    warehouses: (whQ ? [whQ] : store.warehouses).map((w) => ({ id: w.id, name: w.name, is_store: w.is_store })), rate: store.rate.toFixed(2),
    targets: store.netWarehouses.map((w) => ({ id: w.id, name: w.name, is_store: w.is_store, stores: store.whStoreNames(w) })),
  });
});

// Один документ — для вікна перегляду
get("/stock/:docId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const d = await db("stock_documents").where({ id: Number(req.params.docId), store_id: store.id }).first();
  if (!d) fail(404, t("err.bad_request"));
  const seeCost = store.can(user, "see_cost");
  const lines = await db("stock_document_lines").where({ doc_id: d.id }).orderBy("id");
  res.json({ ok: true, doc: docJson(store, d, { see_cost: seeCost, lines: lines.map((l) => {
    const qty = D(l.qty), diff = D(l.after).minus(D(l.before));
    return { name: l.name, sku: l.sku, unit: unitLabel(l.unit), qty: qtyUk(qty), before: qtyUk(l.before), after: qtyUk(l.after),
      to_before: l.to_before != null ? qtyUk(l.to_before) : null, to_after: l.to_after != null ? qtyUk(l.to_after) : null,
      diff: (diff.gt(0) ? "+" : "") + qtyUk(diff), diff_sign: sign(diff),
      buy: seeCost && l.buy_price != null ? formatMoney(D(l.buy_price), l.buy_currency) : null,
      sale: l.sale_price != null ? formatMoney(D(l.sale_price), l.sale_currency) : null,
      sum: seeCost && l.cost_uah != null ? formatMoney(D(l.cost_uah).times(d.kind === "inventory" ? diff : qty)) : null };
  }) }) });
});

// Провести документ. lines: income [{id, qty, buy_price, buy_currency, sale_price, sale_currency}], writeoff / transfer [{id, qty}],
// inventory [{id, qty}] (фактично). Переміщення: warehouse_id — звідки, to_warehouse_id — куди (інший склад цього магазину)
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
  if (kind === "transfer" && (!to || to.id === wh.id)) return { errors: { to: [t("doc.err_to")] } };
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
  const dec = (v) => { const s = String(v ?? "").trim().replace(",", "."); return s === "" ? null : /^\d+(\.\d+)?$/.test(s) ? D(s) : D(NaN); };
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
      author: user.short_name || user.handle || "", created_at: nowSql(when) });
    let total = ZERO;
    for (const l of lines) {
      const { p } = l;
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
      await setQty(trx, row.id, after);
      // переміщення: що зняли зі складу «звідки» — додається на склад «куди»
      let toBefore = null, toAfter = null;
      if (kind === "transfer") {
        const row2 = await stockRow(trx, p.id, to.id);
        toBefore = D(row2.quantity); toAfter = toBefore.plus(l.qty);
        await setQty(trx, row2.id, toAfter);
      }
      // ціни картки: прихід записує нові ціни закупівлі й продажу (якщо їх указали)
      const patch = {};
      if (kind === "income") {
        if (l.buy) Object.assign(patch, { purchase_price: sql2(l.buy), purchase_currency: l.buyCur });
        if (l.sale) Object.assign(patch, { sale_price: sql2(l.sale), sale_currency: l.saleCur });
        if (Object.keys(patch).length) await trx("products").where({ id: p.id }).update(patch);
      }
      const buyPrice = kind === "income" && l.buy ? l.buy : D(p.purchase_price);
      const buyCur = kind === "income" && l.buy ? l.buyCur : p.purchase_currency;
      const costUah = toUah(buyPrice, buyCur, store.rate);
      const amount = kind === "inventory" ? after.minus(before) : l.qty;
      total = total.plus(costUah.times(amount));
      await insert(trx, "stock_document_lines", { doc_id: id, product_id: p.id, sku: p.sku, name: p.name, unit: p.unit,
        qty: l.qty.toFixed(3), before: before.toFixed(3), after: after.toFixed(3),
        to_before: toBefore ? toBefore.toFixed(3) : null, to_after: toAfter ? toAfter.toFixed(3) : null,
        buy_price: kind === "income" && l.buy ? sql2(l.buy) : null, buy_currency: kind === "income" && l.buy ? l.buyCur : null,
        sale_price: kind === "income" && l.sale ? sql2(l.sale) : null, sale_currency: kind === "income" && l.sale ? l.saleCur : null,
        cost_uah: sql2(costUah) });
    }
    await trx("stock_documents").where({ id }).update({ total: sql2(kind === "writeoff" ? total.negated() : total) });
    await activity.log(trx, store.id, user, "stock." + kind, { number, count: lines.length, warehouse: wh.name, ...(to ? { to: to.name } : {}) });
    for (const o of oversold) await activity.log(trx, store.id, user, "offline.oversold", o);
    doc = { id, number };
  }); } catch (e) { if (e.userError) return { error: e.userError }; throw e; }
  return { id: doc.id, number: doc.number, message: t("doc.saved_" + kind, { n: doc.number }), oversold };
}

export default router;
