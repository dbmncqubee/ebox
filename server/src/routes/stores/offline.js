// Каса без зв'язку (програма для ПК): дані для роботи офлайн і прийом того, що каса зробила без сервера.
//   GET  /offline/state  — ціни й правила продажу кожного товару, шаблон чека, реквізити ПРРО; касі, що видає фіскальні
//                          чеки без зв'язку (де відкрито зміну, інакше — перша каса магазину), — ще й ланцюжок номерів,
//                          офлайн-сесія ДПС і ключ зміни
//   POST /offline/sync   — операції з каси по черзі: товари (нові, зміни, видалення), клієнти, категорії, постачальники,
//                          документи «Запасів», продажі (з офлайн-документами ПРРО), повернення. Кожна має uid —
//                          повтор (обірвався зв'язок під час синхронізації) не виконується вдруге
// Залишки: каса надсилає не «скільки лишилось», а що продано, — сервер сам віднімає продане всіма касами. Якщо
// без зв'язку продали більше, ніж було (кілька кас), залишок іде в мінус, а в журнал пишеться розбіжність.
import { db, insert, nowSql, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { D, ZERO, cents, num, sql2 } from "../../lib/money.js";
import { enc, lookup } from "../../lib/crypto.js";
import { normalizePhone, formatPhone } from "../../../../shared/phones.js";
import { loadProducts, isService, SERVICE_STOCK, qtyFor, priceUah, promoPrice, recipeNeeds, takeStock, nextNumber, addQty } from "../../lib/model.js";
import { removeProduct } from "./products.js";
import { postStockDoc } from "./stock.js";
import { ingest, postDraft, dropDraft, draftJson } from "./stockDrafts.js";
import { customerFromRow, splitName, encName } from "../../lib/customers.js";
import { needsStamps, isAlcohol } from "../../lib/excise.js";
import { validateProduct, applyProduct, nextProductNumber, setStockLevel, refreshRecipes } from "../../lib/productForm.js";
import * as bonuses from "../../lib/bonus.js";
import * as activity from "../../lib/activity.js";
import { checkToken } from "./workstations.js";
import { receiptTemplate } from "./print.js";
import { Prro, PrroError, settingsRow } from "../../services/prro/service.js";
import { vatCode } from "../../../../shared/vat.js";
import { UNITS } from "../../../../shared/data.js";
import { makeReturn, returnLookup } from "./sales.js";
import { receiptFromRow } from "../../lib/receipts.js";
import { customerCreate, customerUpdate, customerDelete, customerOf } from "./customers.js";
import { supplierCreate } from "./suppliers.js";
import { categoryTree, saveCategory } from "../../services/categories.js";
import { listSuppliers } from "../../lib/suppliers.js";
import { offlineTillId } from "../../lib/offlineTill.js";

const { router, get, post } = namedRouter();
const MAX_OPS = 200;
// час операції з каси (ISO) → для бази; не з майбутнього і не старший за 40 днів
function opTime(at) {
  const d = new Date(String(at || ""));
  const now = Date.now();
  return Number.isFinite(d.getTime()) && d.getTime() <= now + 5 * 60000 && d.getTime() > now - 40 * 86400000 ? nowSql(d) : nowSql();
}

// каса цього ПК (прив'язка програми до магазину) — за її токеном
const tillOf = (store, src) => (src?.workstation ? checkToken(store, src.workstation.id, src.workstation.token) : null);
const cashierOf = (op, user) => String(op.cashier || user.short_name).slice(0, 150);

// Чеки продажу за 15 днів (строк повернення — 14) у вигляді вікна «Повернення»: каса без зв'язку знаходить чек за номером
get("/offline/receipts", async (req, res) => {
  const store = await getStore(req, { perm: "returns" });
  const since = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 19).replace("T", " ");
  const rows = await db("receipts").where({ store_id: store.id, kind: "sale" }).where("created_at", ">=", since).orderBy("id", "desc").limit(3000);
  // повернення всіх цих чеків — одним запитом (а не окремим на кожен із до 3000 чеків)
  const rets = new Map();
  for (const c of rows.length ? await db("receipts").whereIn("parent_id", rows.map((r) => r.id)).where({ kind: "return" }).orderBy("id") : []) {
    if (!rets.has(c.parent_id)) rets.set(c.parent_id, []);
    rets.get(c.parent_id).push(receiptFromRow(c));
  }
  const out = [];
  for (const r of rows) out.push({ ...(await returnLookup(receiptFromRow(r), rets.get(r.id) || [])), offline_number: r.offline_number || null, eb_number: String(r.number) });
  res.json({ ok: true, receipts: out });
});

get("/offline/state", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "sell" });
  // каса цього ПК — не обов'язково: без зв'язку продають у будь-якому магазині, де людина може продавати;
  // фіскальні чеки без зв'язку — лише одна каса: де відкрито зміну (інакше перша каса магазину)
  const ws = req.query.ws ? await tillOf(store, { workstation: { id: req.query.ws, token: req.query.token } }) : null;
  if (req.query.ws && !ws) return badRequest(res, t("offline.err_till"));
  // правила продажу кожного товару — ті самі, що в /sell: ціна каталогу й акційна, ПДВ, акциз, склад виробу
  const vat = bool(store.vat_payer), rex = bool(store.retail_excise);
  const seeCost = store.can(user, "see_cost");
  const sale = {};
  for (const p of await loadProducts(db, { network_id: store.network_id })) {
    const promo = promoPrice(p, store);
    sale[p.id] = { number: p.number, sku: p.sku, name: p.name, unit: p.unit, catalog: priceUah(p, store).toFixed(2), promo: promo ? promo.toFixed(2) : null,
      stock: num(isService(p) ? SERVICE_STOCK : qtyFor(p, store)), uktzed: p.uktzed || "", rexcise: !!(p.uktzed && rex), vat: vat ? vatCode(p.vat, store.vat_rate) : "",
      stamps: !!(p.excise && needsStamps(p.uktzed)), alcohol: isAlcohol(p.uktzed), recipe: p.is_recipe ? recipeNeeds(p, 1).map(([c, n]) => [c.id, num(n)]) : null,
      bonus: { mode: p.bonus_mode, value: num(p.bonus_value), when: p.bonus_when },
      // ціни картки — для документів «Запасів» без зв'язку (закупівля — лише тому, хто бачить собівартість)
      prices: { buy: seeCost ? { price: D(p.purchase_price).toFixed(2), currency: p.purchase_currency } : null,
        sale: { price: D(p.sale_price).toFixed(2), currency: p.sale_currency } } };
  }
  const cfg = await settingsRow(store.id);
  let lease = null;
  const offTill = await offlineTillId(cfg, store.id);
  if (ws && cfg.mode !== "off" && offTill === ws.id) {
    try { lease = await (await Prro.load(store, user)).offlineLease(); }
    catch (e) { if (!(e instanceof PrroError)) throw e; }
  }
  res.json({
    ok: true, at: new Date().toISOString(), store_id: store.id, ws: ws ? { id: ws.id, name: ws.name } : null,
    user: { id: user.id, short_name: user.short_name },
    store: { name: store.name, address: store.address, alc: bool(store.alc_limit) ? { from: store.alc_from, to: store.alc_to } : null },
    can: Object.fromEntries(["sell", "product_add", "product_edit", "product_delete", "fiscal_choice", "see_cost", "stock_docs", "stock_income", "stock_transfer", "stock_writeoff",
      "stock_inventory"].map((k) => [k, store.can(user, k)]).concat([["discount", store.can(user, "sell_discount")]])),
    prro: { mode: cfg.mode, offline_till: offTill, lease,
      fp: cfg.mode !== "off" ? { org_name: cfg.org_name, point_name: cfg.point_name, point_addr: cfg.point_addr, tin: cfg.tin, ipn: cfg.ipn, fiscal_num: cfg.fiscal_num } : null },
    template: await receiptTemplate(store.id), sale,
    units: Object.fromEntries(UNITS.map((u) => [u, t("unit." + u)])),
  });
});

// Хто продав: касир з операції, якщо він і досі може продавати в цьому магазині, інакше — той, хто синхронізує
async function sellerOf(store, op, fallback) {
  const id = Number(op.user_id);
  if (!id || id === fallback.id) return fallback;
  const u = await db("users").where({ id }).first();
  return u && store.hasAccess(u) && store.can(u, "sell") ? u : fallback;
}

// Новий товар, створений без зв'язку. Товар із тим самим артикулом (штрихкодом) уже є — беремо його, дубль не створюємо.
async function syncProduct(store, user, op) {
  const body = op.body || {};
  const sku = String(body.sku || "").trim();
  if (sku) {
    const twin = await db("products").where({ network_id: store.network_id, sku }).first("id");
    if (twin) return { product_id: twin.id, linked: true };
  }
  const number = await nextProductNumber(db, store.network_id);
  const v = await validateProduct(db, { ...body, on_conflict: "" }, { store, number, seeCost: store.can(user, "see_cost") });
  if (v.errors) throw formError(body, v);
  const { f, recipe } = v;
  let id;
  await db.transaction(async (trx) => {
    id = await insert(trx, "products", { network_id: store.network_id, number, sku: f.effectiveSku, name: f.name, created_at: opTime(op.at),
      purchase_price: "0", sale_price: "0", bonus_value: "0", promo_value: "0" });
    await applyProduct(trx, id, f, recipe, store.primaryWarehouse, store);
    if (f.kind !== "recipe" && f.quantity !== null && f.quantity !== undefined) await setStockLevel(trx, id, store.primaryWarehouse.id, f.quantity, null);
    await activity.log(trx, store.id, user, "product.create", { name: f.name, sku: f.effectiveSku });
  });
  return { product_id: id };
}

// Товар (з тимчасовим id — уже справжній) або null, якщо його тим часом видалили
async function productOf(store, ids, raw) {
  const pid = ids.get(String(raw)) ?? Number(raw);
  return Number.isInteger(pid) ? (await loadProducts(db, { id: pid, network_id: store.network_id }))[0] || null : null;
}
const formError = (body, v, key = "offline.err_product") => {
  const first = Object.values(v.errors)[0];
  return new PrroError(t(key, { name: body.name || "—", error: Array.isArray(first) ? first[0] : String(first || "") }));
};

// Зміна картки без зв'язку. Кількість — не «скільки стало», а на скільки змінили (qty_delta): інші каси тим часом продавали.
async function syncEdit(store, user, op, ids) {
  const product = await productOf(store, ids, op.product_id);
  if (!product) return { product_id: null, gone: true };      // тим часом видалили — змінювати нічого
  const wh = store.warehouse(op.wh ? Number(op.wh) : null);
  // кількість із картки не потрібна (лише різниця) — і могла бути в мінусі, якщо без зв'язку продали більше
  const { quantity, ...body } = op.body || {};
  const v = await validateProduct(db, { ...body, on_conflict: "" }, { store, product, number: product.number, seeCost: store.can(user, "see_cost") });
  if (v.errors) throw formError(body, v, "offline.err_edit");
  const { f, recipe } = v;
  const before = activity.productSnapshot(product, wh.id);
  await db.transaction(async (trx) => {
    await applyProduct(trx, product.id, f, recipe, wh, store);
    const delta = D(String(op.qty_delta || 0));
    if (f.kind !== "recipe" && !delta.isNaN() && !delta.isZero()) await addQty(trx, product.id, wh.id, delta);
    await refreshRecipes(trx, store, [product.id]);
    const [after] = await loadProducts(trx, [product.id]);
    const changes = activity.diff(before, activity.productSnapshot(after, wh.id));
    if (changes.length) await activity.log(trx, store.id, user, "product.edit", { name: after.name, changes });
  });
  return { product_id: product.id };
}

// Документ «Запасів» без зв'язку (прихід, списання, інвентаризація)
async function syncStock(store, user, op, ids) {
  const body = { ...(op.body || {}), lines: (op.body?.lines || []).map((l) => ({ ...l, id: ids.get(String(l.id)) ?? l.id })) };
  const r = await postStockDoc(store, user, body, { offline: true });
  if (r.error || r.errors) throw new PrroError(r.error || Object.values(r.errors)[0][0]);
  return { doc_id: r.id, oversold: r.oversold };
}

// Спільний незавершений документ «Запасів», у якому працювали без зв'язку: дії пачкою (злиття з розбіжностями —
// stockDrafts.js), потім «видалити» чи «провести», якщо їх натиснули без зв'язку. Не провівся (розбіжності, документ
// тим часом змінили) — це не помилка черги: документ лишається незавершеним, а причина — у відповіді (note)
async function syncDraft(store, user, op, ids) {
  const ops = (op.ops || []).map((o) => (o && o.id !== undefined ? { ...o, id: ids.get(String(o.id)) ?? o.id } : o));
  let uid = String(op.draft || "");
  const out = {};
  if (ops.length) {
    const r = await ingest(store, user, uid, { kind: op.dkind, head: op.head, base: op.base, src: op.src, ops }, { offline: true });
    if (r.error) throw new PrroError(r.error);
    if (r.draft) uid = r.draft.uid;
    out.moved = !!r.moved;
  }
  if (!out.moved && op.drop) {
    const r = await dropDraft(store, user, uid, { base: op.base, src: op.src, offline: true });
    if (r.error) out.note = r.error;
  }
  if (!out.moved && op.post) {
    const r = await postDraft(store, user, uid, { offline: true, rest: op.rest === "zero" ? "zero" : "" });
    if (r.error || r.errors) out.note = r.error || Object.values(r.errors)[0][0];
    else Object.assign(out, { doc_id: r.id, number: r.number, oversold: r.oversold });
  }
  const d = await db("stock_drafts").where({ uid, store_id: store.id }).first();
  out.draft = d ? await draftJson(store, user, d) : null;
  return out;
}

// Продаж без зв'язку: рядки чека — як їх продала каса (і як підписано в офлайн-документі ПРРО), товари — з бази мережі
async function syncSale(store, user, op, ids, prro) {
  const lines = [];
  // товари рядків — одним запитом (лише товари цієї мережі)
  const pidOf = (ln) => ids.get(String(ln.product_id)) ?? Number(ln.product_id);
  const want = [...new Set((op.lines || []).map(pidOf).filter((pid) => Number.isInteger(pid)))];
  const byId = new Map((want.length ? await loadProducts(db, want) : []).filter((p) => p.network_id === store.network_id).map((p) => [p.id, p]));
  for (const ln of op.lines || []) {
    const pid = pidOf(ln);
    const p = Number.isInteger(pid) ? byId.get(pid) || null : null;
    if (!p) throw new PrroError(t("offline.err_missing", { name: ln.name || "—" }));
    const qty = D(String(ln.qty)), price = cents(D(String(ln.price)));
    if (qty.isNaN() || qty.lte(0) || price.isNaN() || price.lt(0)) throw new PrroError(t("err.bad_request"));
    const row = { ...ln, product_id: p.id, qty: qty.toString(), price: price.toFixed(2), sum: cents(price.times(qty)).toFixed(2) };
    if (p.is_recipe) row.recipe = recipeNeeds(p, 1).map(([c, n]) => ({ product_id: c.id, qty: num(n) }));
    else delete row.recipe;
    lines.push({ row, p, qty });
  }
  if (!lines.length) throw new PrroError(t("err.cart_empty"));
  const total = lines.reduce((a, l) => a.plus(D(l.row.sum)), ZERO);
  if (op.total !== undefined && !D(String(op.total)).eq(total)) throw new PrroError(t("offline.err_total"));
  const payment = ["cash", "card", "mixed"].includes(op.payment) ? op.payment : "cash";
  const cashPart = payment === "mixed" ? cents(D(String(op.cash_part || 0))) : null;
  const cashGiven = payment === "cash" && op.cash_given ? cents(D(String(op.cash_given))) : null;
  const change = cashGiven && cashGiven.gt(total) ? cashGiven.minus(total) : cashGiven ? ZERO : null;
  const network = store.network;
  const phone = normalizePhone(op.phone);
  let customer = phone ? customerFromRow(await db("customers").where({ network_id: network.id, phone: lookup(phone) }).first()) : null;
  // бонуси без зв'язку лише нараховуються (баланс могли змінити на іншій касі) — рахуємо тут, за правилами мережі
  const earned = phone ? bonuses.compute(network, lines.map((l) => ({ product: l.p, sum: D(l.row.sum), qty: l.qty })), total) : ZERO;
  const fiscalDocs = op.fiscal?.docs || [];
  const tx = op.card_tx || {};
  const clip = (v, n) => String(v ?? "").trim().slice(0, n) || null;
  const ws = op.ws || null;
  // чек уже збережено попередньою спробою (обірвалось на документах ПРРО) — лише доприймаємо документи
  const saved = await db("receipts").where({ store_id: store.id, offline_uid: String(op.uid) }).first("id");
  let receiptId = saved?.id, number;
  const oversold = [];
  if (!saved) await db.transaction(async (trx) => {
    if (phone && !customer) {
      const id = await insert(trx, "customers", { network_id: network.id, phone: lookup(phone), ...encName(splitName(String(op.customer_name || ""))),
        note: enc(""), bonus_balance: "0", created_at: nowSql() });
      customer = customerFromRow(await trx("customers").where({ id }).first());
      await activity.log(trx, store.id, user, "customer.add", { phone: formatPhone(phone), name: customer.full_name || "—" });
    }
    // продане — віднімаємо (виріб — його інгредієнтами); залишок може піти в мінус — це розбіжність
    const need = new Map();
    for (const l of lines) {
      for (const [comp, n] of l.p.is_recipe ? recipeNeeds(l.p, l.qty) : [[l.p, l.qty]]) if (!isService(comp)) need.set(comp.id, [comp, (need.get(comp.id)?.[1] || ZERO).plus(n)]);
    }
    const freshById = new Map((need.size ? await loadProducts(trx, [...need.keys()]) : []).map((p) => [p.id, p]));
    for (const [comp, n] of need.values()) {
      const fresh = freshById.get(comp.id);
      const before = qtyFor(fresh, store);
      await takeStock(trx, fresh, store, n);
      if (before.minus(n).lt(0)) oversold.push({ name: fresh.name, sold: num(n), had: num(before) });
    }
    number = await nextNumber(trx, "receipts", { store_id: store.id });
    const row = {
      store_id: store.id, number, user_id: user.id, cashier: cashierOf(op, user), payment,
      fiscal_status: fiscalDocs.length ? "offline" : "none", total: sql2(total), cash_given: cashGiven && sql2(cashGiven), change: change && sql2(change),
      cash_part: cashPart && sql2(cashPart), bonus_earned: sql2(earned), bonus_spent: "0", items_json: JSON.stringify(lines.map((l) => l.row)), kind: "sale",
      created_at: opTime(op.at), offline_uid: String(op.uid), offline_number: fiscalDocs.length ? null : String(op.offline_number || "").slice(0, 24) || null,
      ...(ws ? { workstation_id: ws.id, workstation_name: ws.name } : {}),
      card_rrn: clip(tx.rrn, 32), card_auth: clip(tx.auth, 16), card_pan: clip(tx.pan, 24), card_tid: clip(tx.tid, 16), card_bank: clip(tx.bank, 40),
    };
    if (customer) Object.assign(row, { customer_id: customer.id, customer_phone: lookup(customer.phone), customer_name: enc(customer.short_name) });
    receiptId = await insert(trx, "receipts", row);
    if (customer && !earned.isZero()) {
      await bonuses.applyChange(trx, customer, earned, "earn", store.id, receiptId);
      await trx("receipts").where({ id: receiptId }).update({ bonus_balance_after: sql2(customer.bonus_balance) });
    }
    await activity.log(trx, store.id, user, "sale.offline", { number: op.offline_number || number, total: activity.money(total), payment });
    for (const o of oversold) await activity.log(trx, store.id, user, "offline.oversold", o);
  });
  // офлайн-документи ПРРО (разом із «Початком офлайн сесії», якщо цей чек — перший у сесії)
  if (fiscalDocs.length) {
    if (!prro) throw new PrroError(t("offline.err_prro_off"));
    await prro.acceptOffline(fiscalDocs, { receiptId, cashier: cashierOf(op, user) });
  }
  return { receipt_id: receiptId, oversold };
}

// --- клієнти, категорії, постачальники й повернення без зв'язку ---
const same = (a, b) => String(a || "").trim().toLocaleLowerCase("uk") === String(b || "").trim().toLocaleLowerCase("uk");
const firstErr = (errors) => { const v = Object.values(errors || {})[0]; return Array.isArray(v) ? v[0] : String(v || ""); };
async function syncCustomer(store, user, op, maps) {
  const cid = (raw) => maps.cust.get(String(raw)) ?? Number(raw);
  if (op.action === "create") {
    if (!store.can(user, "customer_add")) throw new PrroError(t("err.forbidden"));
    const r = await customerCreate(store, user, op.body);
    if (!r.error) return { customer_id: r.id };
    // той самий телефон уже додали (інша каса чи сайт) — прив'язуємо до наявного клієнта
    const phone = normalizePhone(op.body?.phone);
    const twin = phone ? await db("customers").where({ network_id: store.network_id, phone: lookup(phone) }).first("id") : null;
    if (twin) return { customer_id: twin.id, linked: true };
    throw new PrroError(r.error);
  }
  const c = await customerOf(store, cid(op.customer_id));
  if (!c) return { customer_id: null, gone: true };            // тим часом видалили
  if (op.action === "delete") {
    if (!store.can(user, "customer_delete")) throw new PrroError(t("err.forbidden"));
    await customerDelete(store, user, c);
    return { customer_id: c.id };
  }
  if (!store.can(user, "customer_edit") && !store.can(user, "bonus_balance")) throw new PrroError(t("err.forbidden"));
  const r = await customerUpdate(store, user, c, op.body);
  if (r.error) throw new PrroError(r.error);
  return { customer_id: c.id };
}
async function syncCategory(store, user, op, maps) {
  if (!store.can(user, "product_add") && !store.can(user, "product_edit")) throw new PrroError(t("err.forbidden"));
  const id = op.action === "edit" ? maps.cat.get(String(op.category_id)) ?? Number(op.category_id) : null;
  const parent = op.body?.parent_id ? maps.cat.get(String(op.body.parent_id)) ?? Number(op.body.parent_id) : null;
  const body = { name: op.body?.name, parent_id: parent };
  let r;
  await db.transaction(async (trx) => {
    r = await saveCategory(store.network_id, body, id, trx);
    if (r.category) await activity.log(trx, store.id, user, id ? "category.edited" : "category.created", { name: r.category.path });
  });
  if (r.category) return { category_id: r.category.id };
  // така категорія вже є (додали на іншій касі) — нова з каси стає нею
  if (!id) {
    const twin = (await categoryTree(store.network_id)).find((c) => (c.parent_id || null) === (parent || null) && same(c.name, body.name));
    if (twin) return { category_id: twin.id, linked: true };
  }
  throw new PrroError(firstErr(r.errors));
}
async function syncSupplier(store, user, op) {
  if (!store.can(user, "product_add") && !store.can(user, "product_edit")) throw new PrroError(t("err.forbidden"));
  const r = await supplierCreate(store, user, op.body || {});
  if (r.supplier) return { supplier_id: r.supplier.id };
  const twin = (await listSuppliers(store.network_id)).find((x) => same(x.name, op.body?.name));
  if (twin) return { supplier_id: twin.id, linked: true };
  throw new PrroError(firstErr(r.errors));
}
// повернення: чек — серверний (receipt_id) або продаж, зроблений без зв'язку (sale_uid — уже на сервері: offline_ops)
async function syncReturn(store, user, op) {
  if (!store.can(user, "returns")) throw new PrroError(t("err.forbidden"));
  let receiptId = Number(op.receipt_id) || null;
  if (!receiptId && op.sale_uid) receiptId = (await db("offline_ops").where({ store_id: store.id, uid: String(op.sale_uid) }).first())?.ref_id || null;
  if (!receiptId) throw new PrroError(t("offline.err_return_sale"));
  const r = await makeReturn(store, user, { receipt_id: receiptId, items: op.items || [] });
  if (r.error) throw new PrroError(r.error);
  return { receipt_id: r.receipt_id };
}

post("stores.offline_sync", "/offline/sync", async (req, res) => {
  const me = requireUser(req);
  const store = await getStore(req, { perm: "sell" });
  const data = req.body || {};
  const ws = data.workstation ? await tillOf(store, data) : null;
  if (data.workstation && !ws) return badRequest(res, t("offline.err_till"));
  const ops = Array.isArray(data.ops) ? data.ops.slice(0, MAX_OPS) : [];
  const cfg = await settingsRow(store.id);
  const prro = cfg.mode !== "off" ? await Prro.load(store, me) : null;
  const ids = new Map();        // тимчасовий id товару з каси → справжній
  const maps = { cust: new Map(), cat: new Map(), sup: new Map() };   // те саме для клієнтів, категорій, постачальників
  const TEMP = { customer: [maps.cust, "customer_id"], category: [maps.cat, "category_id"], supplier: [maps.sup, "supplier_id"] };
  // посилання в картці товару й документі запасів на категорію / постачальника, створених без зв'язку
  const ref = (map, v) => (v === undefined || v === null || v === "" ? v : map.get(String(v)) ?? v);
  const remap = (b) => (!b ? b : { ...b,
    ...("category_id" in b ? { category_id: ref(maps.cat, b.category_id) } : {}),
    ...(Array.isArray(b.extra_categories) ? { extra_categories: b.extra_categories.map((x) => ref(maps.cat, x)) } : {}),
    ...("supplier_id" in b ? { supplier_id: ref(maps.sup, b.supplier_id) } : {}) });
  const results = [];
  let fiscal = false;
  for (const op of ops) {
    const uid = String(op?.uid || "").slice(0, 40);
    if (!uid) { results.push({ uid, ok: false, error: t("err.bad_request") }); continue; }
    const done = await db("offline_ops").where({ store_id: store.id, uid }).first();
    if (done) {
      if (op.kind === "product" && op.temp_id) ids.set(String(op.temp_id), done.ref_id);
      if (TEMP[op.kind] && op.temp_id) TEMP[op.kind][0].set(String(op.temp_id), done.ref_id);
      results.push({ uid, ok: true, repeat: true, ...(op.kind === "product" ? { product_id: done.ref_id } : { receipt_id: done.ref_id }) });
      continue;
    }
    try {
      const user = await sellerOf(store, op, me);
      if (op.body) op.body = remap(op.body);
      let r;
      if (op.kind === "product") {
        if (!store.can(user, "product_add")) throw new PrroError(t("err.forbidden"));
        r = await syncProduct(store, user, op);
        if (op.temp_id) ids.set(String(op.temp_id), r.product_id);
      } else if (op.kind === "sale") {
        r = await syncSale(store, user, { ...op, ws }, ids, prro);
        fiscal ||= !!op.fiscal?.docs?.length;
      } else if (op.kind === "edit") {
        if (!store.can(user, "product_edit")) throw new PrroError(t("err.forbidden"));
        r = await syncEdit(store, user, op, ids);
      } else if (op.kind === "delete") {
        if (!store.can(user, "product_delete")) throw new PrroError(t("err.forbidden"));
        const p = await productOf(store, ids, op.product_id);
        if (p) await removeProduct(store, user, p);              // уже видалили на іншій касі — нічого не робимо
        r = { product_id: p?.id || null };
      } else if (op.kind === "customer") {
        r = await syncCustomer(store, user, op, maps);
      } else if (op.kind === "category") {
        r = await syncCategory(store, user, op, maps);
      } else if (op.kind === "supplier") {
        r = await syncSupplier(store, user, op);
      } else if (op.kind === "return") {
        r = await syncReturn(store, user, op);
      } else if (op.kind === "draft") {
        r = await syncDraft(store, user, op, ids);
      } else if (op.kind === "stock") {
        if (!store.can(user, "stock_" + op.body?.kind)) throw new PrroError(t("err.forbidden"));
        r = await syncStock(store, user, op, ids);
      } else throw new PrroError(t("err.bad_request"));
      if (TEMP[op.kind] && op.temp_id && r[TEMP[op.kind][1]]) TEMP[op.kind][0].set(String(op.temp_id), r[TEMP[op.kind][1]]);
      await insert(db, "offline_ops", { store_id: store.id, uid, kind: op.kind,
        ref_id: r.product_id || r.receipt_id || r.doc_id || r.customer_id || r.category_id || r.supplier_id || null, created_at: nowSql() });
      results.push({ uid, ok: true, ...r });
    } catch (e) {
      if (!(e instanceof PrroError) && e?.status === undefined) console.error(new Date().toISOString(), "offline sync", e);
      results.push({ uid, ok: false, error: e.message || t("err.bad_request") });
      // операції далі можуть залежати від цієї (товар → продаж) — зупиняємось, каса спробує пізніше
      break;
    }
  }
  // офлайн-документи — до податкової одразу, не чекаючи наступного чека (відповідь касі — не чекаючи податкової)
  if (fiscal && prro) prro.deliverOffline().catch((e) => console.error(new Date().toISOString(), "offline package", e?.message || e));
  res.json({ ok: true, results, ids: Object.fromEntries(ids),
    cat_ids: Object.fromEntries(maps.cat), sup_ids: Object.fromEntries(maps.sup), cust_ids: Object.fromEntries(maps.cust) });
});

export default router;
