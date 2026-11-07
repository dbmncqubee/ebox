// Картка товару: перевірка полів і запис у БД (ті самі правила, що були у формі на сервері).
import { config } from "../config.js";
import { D, ZERO, sql2, sql3 } from "./money.js";
import { t } from "./i18n.js";
import { insert, nowSql, bool } from "../db.js";
import { stockRow, loadProducts, recipeCost, nextNumber } from "./model.js";
import { supplierById, setProductSupplier } from "./suppliers.js";
import { UNITS, WHOLE_UNITS, DEFAULT_UNIT } from "../../../shared/data.js";
import { normUktzed, validUktzed, exciseLookup, needsStamps, UKTZED_DICT } from "./excise.js";
import { WEIGHT_UNITS, MAX_PLU, scaleCfg } from "../../../shared/scale.js";
import { categoryIdOf, setExtraCategories } from "../services/categories.js";

const MAX_EXTRA_CATEGORIES = 10;
import { parseParams } from "./params.js";
import { VAT_RATES } from "../../../shared/vat.js";

export const skuFor = (number) => String(config.SKU_BASE + BigInt(number));

export const nextProductNumber = (trx, networkId) => nextNumber(trx, "products", { network_id: networkId });
// Вільний артикул за схемою SKU_BASE + номер — коли артикул зайнятий
export async function freeSku(trx, networkId) {
  const taken = new Set((await trx("products").where({ network_id: networkId }).select("sku")).map((r) => r.sku));
  let n = await nextProductNumber(trx, networkId);
  while (taken.has(skuFor(n))) n++;
  return skuFor(n);
}

// Новий товар (порожня картка) з наступним номером; артикул — свій або EBox → {id, sku, number}
export async function insertProduct(trx, networkId, name, sku = "") {
  const number = await nextProductNumber(trx, networkId);
  sku = sku || skuFor(number);
  const id = await insert(trx, "products", { network_id: networkId, number, sku, name, created_at: nowSql(),
    purchase_price: "0", sale_price: "0", bonus_value: "0", promo_value: "0" });
  return { id, sku, number };
}
// Залишок і мінімум товару на складі (null — не змінювати). → чи щось записано
export async function setStockLevel(trx, productId, whId, qty, min) {
  const set = {};
  if (qty !== null && qty !== undefined) set.quantity = sql3(qty);
  if (min !== null && min !== undefined) set.min_stock = sql3(min);
  if (!Object.keys(set).length) return false;
  const row = await trx("stock").where({ product_id: productId, warehouse_id: whId }).first();
  if (row) await trx("stock").where({ id: row.id }).update(set);
  else await trx("stock").insert({ product_id: productId, warehouse_id: whId, quantity: set.quantity ?? "0", min_stock: set.min_stock ?? "0" });
  return true;
}

// Код товару на вагах: найменший вільний у мережі (1, 2, 3…)
export async function nextPlu(trx, networkId) {
  const taken = new Set((await trx("products").where({ network_id: networkId }).whereNotNull("plu").select("plu")).map((r) => Number(r.plu)));
  let n = 1;
  while (taken.has(n)) n++;
  return n;
}
// Товар з цим кодом ваг (крім product) — щоб код не повторювався в мережі
async function pluOwner(trx, networkId, plu, productId = null) {
  let q = trx("products").where({ network_id: networkId, plu });
  if (productId) q = q.whereNot("id", productId);
  return q.first();
}
// "" → null; не ціле 1…999999 → NaN
export function parsePlu(v) {
  const s = (v === undefined || v === null ? "" : String(v)).trim().replace(/\.0$/, "");
  if (!s) return null;
  return /^\d{1,6}$/.test(s) && Number(s) > 0 ? Number(s) : NaN;
}

const str = (v) => (v === undefined || v === null ? "" : String(v)).trim();
// Число з поля: "" → null, не число → NaN
function dec(v) {
  const s = str(v).replace(",", ".");
  if (!s) return null;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return D(NaN);
  return D(s);
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

// body — поля картки. Повертає {errors} або {f, recipe}.
export async function validateProduct(trx, body, { store, product = null, number, seeCost = true }) {
  const f = {
    sku: str(body.sku), name: str(body.name), code: str(body.code), hasCodeField: body.code !== undefined,
    purchase_price: dec(body.purchase_price), purchase_currency: body.purchase_currency === "USD" ? "USD" : "UAH",
    sale_price: dec(body.sale_price), sale_currency: body.sale_currency === "USD" ? "USD" : "UAH",
    // додаткова ціна: «така сама, як основна» (market_same) або своя — у ₴ чи $; немає полів — не змінюється
    hasMarketField: body.market_same !== undefined || body.market_price !== undefined,
    market_same: body.market_same === undefined ? !str(body.market_price) : [true, "1", "true", "on"].includes(body.market_same),
    market_price: dec(body.market_price), market_currency: body.market_currency === "USD" ? "USD" : "UAH",
    quantity: dec(body.quantity), unit: str(body.unit) || DEFAULT_UNIT, min_stock: dec(body.min_stock),
    description: str(body.description),
    plu: parsePlu(body.plu),
    uktzed: normUktzed(body.uktzed), excise: body.excise === true || body.excise === "1" || body.excise === "true",
    // ставка ПДВ товару: "" — як у магазині; немає поля — не змінюється
    vat: VAT_RATES[str(body.vat)] ? str(body.vat) : "", hasVatField: body.vat !== undefined,
    bonus_mode: str(body.bonus_mode) || "inherit", bonus_value: dec(body.bonus_value), bonus_when: str(body.bonus_when) || "always",
    promo_mode: str(body.promo_mode) || "none", promo_value: dec(body.promo_value),
    promo_scope: ["main", "market", "both"].includes(str(body.promo_scope)) ? str(body.promo_scope) : "both",
    promo_from: str(body.promo_from), promo_to: str(body.promo_to),
    supplier_id: str(body.supplier_id), hasSupplierField: body.supplier_id !== undefined,
    category_id: str(body.category_id), hasCategoryField: body.category_id !== undefined,
    extra_categories: body.extra_categories, hasExtraField: body.extra_categories !== undefined,
    params: body.params, hasParamsField: body.params !== undefined, on_conflict: str(body.on_conflict), kind: str(body.kind) || "product", recipe: body.recipe ?? "[]",
  };
  const errors = {};
  const err = (k, key) => { if (!errors[k]) errors[k] = [t(key)]; };
  if (f.sku && !/^\d{1,32}$/.test(f.sku)) err("sku", "err.digits_only");
  if (!f.name) err("name", "err.required"); else if (f.name.length > 200) err("name", "err.too_long");
  // код товару — необов'язковий; якщо є — до 64 знаків і без повторів у мережі (за ним товар знаходять у таблицях і на майданчиках)
  if (f.code.length > 64) err("code", "err.too_long");
  else if (f.code && /[\u0000-\u001f]/.test(f.code)) err("code", "err.bad_request");
  else if (f.code) {
    let q = trx("products").where({ network_id: store.network_id, code: f.code });
    if (product) q = q.whereNot("id", product.id);
    const twin = await q.first("name");
    if (twin) errors.code = [t("product.err_code_taken", { code: f.code, name: twin.name })];
  }
  // додаткова ціна — не обов'язкова: перемикач вимкнено, а поле порожнє — на майданчиках та сама, що й основна
  if (f.hasMarketField && !f.market_same && f.market_price === null) f.market_same = true;
  for (const k of ["purchase_price", "sale_price", "quantity", "min_stock", "bonus_value", "promo_value", ...(f.market_same ? [] : ["market_price"])]) {
    if (f[k] === null) continue;
    if (f[k].isNaN()) err(k, "err.number");
    else if (f[k].lt(0)) err(k, "err.not_negative");
  }
  if (!UNITS.includes(f.unit)) err("unit", "err.bad_request");
  if (f.supplier_id) {
    const sup = await supplierById(store.network_id, f.supplier_id, trx);
    if (!sup) err("supplier_id", "err.bad_request"); else f.supplier = sup;
  }
  if (f.description.length > 2000) err("description", "err.too_long");
  if (f.hasParamsField) {
    const pr = parseParams(f.params);
    if (pr.error === "dup") errors.params = [t("param.err_dup", { name: pr.name })];
    else if (pr.error === "section") err("params", "param.err_section");
    else if (pr.error) err("params", "param.err_half");
    else f.params = pr.list;
  }
  if (f.hasCategoryField) {
    const c = await categoryIdOf(store.network_id, f.category_id, trx);
    if (c.error) err("category_id", "cat.err_parent"); else f.category_id = c.id;
  }
  // додаткові категорії: без повторів і без основної; основної немає — перша додаткова стає основною
  if (f.hasExtraField) {
    let list = f.extra_categories;
    try { if (typeof list === "string") list = JSON.parse(list || "[]"); } catch { list = null; }
    if (!Array.isArray(list) || list.length > MAX_EXTRA_CATEGORIES) err("extra_categories", "err.bad_request");
    else {
      const ids = [];
      for (const v of list) {
        if (v === "" || v === null) continue;
        const c = await categoryIdOf(store.network_id, v, trx);
        if (c.error) { err("extra_categories", "cat.err_parent"); break; }
        if (!ids.includes(c.id)) ids.push(c.id);
      }
      f.extra_categories = ids;
      if (f.hasCategoryField && !errors.category_id) {
        if (!f.category_id && ids.length) f.category_id = ids.shift();
        f.extra_categories = ids.filter((id) => id !== f.category_id);
      }
    }
  }
  // код на вагах — лише для вагових товарів (кг, г); виріб з ваг не продається
  if (f.kind === "recipe" || !WEIGHT_UNITS.has(f.unit)) f.plu = null;
  if (Number.isNaN(f.plu)) err("plu", "scale.err_plu");
  else if (f.plu && f.plu > MAX_PLU(scaleCfg(store).plu_len)) err("plu", "scale.err_plu_long");
  else if (f.plu) {
    const owner = await pluOwner(trx, store.network_id, f.plu, product?.id);
    if (owner) errors.plu = [t("scale.err_plu_taken", { plu: f.plu, name: owner.name })];
  }
  // ваговий товар без коду — EBox призначає сам (щоб етикетку з вагою можна було надрукувати одразу)
  else if (f.plu === null && f.kind !== "recipe" && WEIGHT_UNITS.has(f.unit)) f.plu = await nextPlu(trx, store.network_id);
  if (f.uktzed && !validUktzed(f.uktzed)) err("uktzed", "excise.err_uktzed");
  if (f.kind === "recipe") f.excise = false;              // виріб не має своєї марки — марки в інгредієнтів не скануються
  if (f.excise && !f.uktzed) err("uktzed", "excise.err_uktzed_required");
  // підакцизний — лише з кодом із переліку підакцизних товарів (ПКУ, ст. 215)
  if (f.excise && f.uktzed && !errors.uktzed && exciseLookup(UKTZED_DICT, f.uktzed).status === "none") err("uktzed", "excise.err_not_excise");
  // марка — на кожну одиницю (алкоголь, тютюн), тож поштучно; пальне чи електроенергія — у своїх одиницях
  if (f.excise && needsStamps(f.uktzed) && !WHOLE_UNITS.has(f.unit)) err("excise", "excise.err_whole_unit");
  if (f.promo_from && !isDate(f.promo_from)) err("promo_from", "err.bad_request");
  if (f.promo_to && !isDate(f.promo_to)) err("promo_to", "err.bad_request");
  if (!errors.quantity && f.quantity !== null && WHOLE_UNITS.has(f.unit) && !f.quantity.isInteger()) err("quantity", "err.whole_number");
  if (Object.keys(errors).length) return { errors };

  // акція: відсоток 0–99,99; акційна ціна — нижча за ту ціну, на яку акція; «до» не раніше «з»;
  // на обидві ціни — лише коли додаткова така сама, як основна
  const pv = f.promo_value || ZERO;
  if (f.promo_mode === "percent" && !(pv.gt(0) && pv.lt(100))) return { errors: { promo_value: [t("promo.err_percent")] } };
  // на яку ціну: однакові ціни — лише обидві; окрема додаткова — основна чи додаткова (обидві → основна)
  const ownMarket = f.hasMarketField ? !f.market_same : product?.market_price !== null && product?.market_price !== undefined;
  f.promo_scope = !ownMarket ? "both" : f.promo_scope === "market" ? "market" : "main";
  const promoBase = f.promo_scope === "market" && ownMarket ? (f.hasMarketField ? f.market_price : D(product.market_price)) : f.sale_price;
  if (f.promo_mode === "price" && (pv.isZero() || (promoBase !== null && pv.gte(promoBase)))) {
    return { errors: { promo_value: [t("promo.err_price")] } };
  }
  if (f.promo_from && f.promo_to && f.promo_to < f.promo_from) return { errors: { promo_to: [t("promo.err_dates")] } };

  let recipe = [];
  if (f.kind === "recipe") {
    const r = await checkRecipe(trx, f.recipe, store, product);
    if (r.error) return { errors: { recipe: [t(r.error)] } };
    recipe = r.items;
  }
  f.effectiveSku = f.sku || skuFor(number);
  const twin = await conflictProduct(trx, store, f.effectiveSku, product);
  if (f.on_conflict !== "replace" && twin) return { errors: { sku: [t("err.sku_taken")] }, skuTaken: true, twin };
  f.seeCost = seeCost;
  return { f, recipe, twin };
}

async function checkRecipe(trx, raw, store, product) {
  let items;
  try {
    const list = typeof raw === "string" ? JSON.parse(raw || "[]") : raw;
    items = list.map((it) => {
      const id = Number(it.id), qty = D(String(it.qty));
      if (!Number.isInteger(id) || qty.isNaN()) throw new Error();
      return [id, qty];
    });
  } catch { return { error: "err.bad_request" }; }
  const merged = new Map();
  for (const [id, qty] of items) {
    if (qty.lte(0)) return { error: "recipe.err_qty" };
    merged.set(id, (merged.get(id) || ZERO).plus(qty));
  }
  if (!merged.size) return { error: "recipe.err_empty" };
  const found = new Map((await trx("products").where({ network_id: store.network_id }).whereIn("id", [...merged.keys()])).map((p) => [p.id, p]));
  for (const id of merged.keys()) {
    const p = found.get(id);
    if (!p || bool(p.is_recipe) || (product && p.id === product.id)) return { error: "recipe.err_component" };
  }
  return { items: [...merged.entries()].map(([id, qty]) => ({ id, qty })) };
}

export async function conflictProduct(trx, store, sku, product) {
  let q = trx("products").where({ network_id: store.network_id, sku });
  if (product) q = q.whereNot("id", product.id);
  return q.first();
}

// Каталожні поля — спільні для мережі, мінімум — обраного складу. Кількість тут не змінюється.
export async function applyProduct(trx, productId, f, recipe, wh, store) {
  const isRecipe = f.kind === "recipe";
  let unit = f.unit;
  const upd = {
    sku: f.effectiveSku, name: f.name,
    sale_price: sql2(f.sale_price || 0), sale_currency: f.sale_currency,
    is_recipe: isRecipe, description: f.description, uktzed: f.uktzed, excise: f.excise, plu: f.plu,
    bonus_mode: ["inherit", "none", "percent", "fixed"].includes(f.bonus_mode) ? f.bonus_mode : "inherit",
    bonus_value: sql2(f.bonus_value || 0),
    bonus_when: ["always", "min"].includes(f.bonus_when) ? f.bonus_when : "always",
  };
  if (f.hasVatField) upd.vat = f.vat;
  const mode = ["none", "percent", "price"].includes(f.promo_mode) ? f.promo_mode : "none";
  Object.assign(upd, { promo_mode: mode, promo_value: mode !== "none" ? sql2(f.promo_value || 0) : "0.00", promo_scope: f.promo_scope,
    promo_from: mode !== "none" && f.promo_from ? f.promo_from : null, promo_to: mode !== "none" && f.promo_to ? f.promo_to : null });
  if (f.hasMarketField) Object.assign(upd, { market_price: f.market_same ? null : sql2(f.market_price), market_currency: f.market_currency });
  if (f.hasCategoryField) upd.category_id = f.category_id;
  if (f.hasExtraField) await setExtraCategories(trx, productId, f.extra_categories);
  if (f.hasParamsField) upd.params = f.params.length ? JSON.stringify(f.params) : null;
  if (f.hasCodeField) upd.code = f.code;
  if (f.seeCost) { upd.purchase_price = sql2(f.purchase_price || 0); upd.purchase_currency = f.purchase_currency; }
  await setRecipe(trx, productId, isRecipe ? recipe : []);
  if (isRecipe && !WHOLE_UNITS.has(unit)) unit = "pcs";
  upd.unit = unit;
  await trx("products").where({ id: productId }).update(upd);
  // собівартість виробу рахується з інгредієнтів (у гривні), вручну не вводиться
  if (isRecipe) await recostRecipes(trx, store, [productId]);
  // постачальник: поле є лише у формі з цим полем (старі клієнти його не шлють — не чіпаємо)
  if (f.hasSupplierField) await setProductSupplier(trx, store.network_id, productId, f.supplier ? f.supplier.id : null);
  const st = await stockRow(trx, productId, wh.id);
  await trx("stock").where({ id: st.id }).update({ min_stock: sql3(f.min_stock !== null ? f.min_stock : 1) });
}

// Склад виробу: [{id, qty}] замість попереднього (порожній — виріб без складу)
export async function setRecipe(trx, productId, items) {
  await trx("recipe_items").where({ product_id: productId }).del();
  let pos = 0;
  for (const it of items) await insert(trx, "recipe_items", { product_id: productId, component_id: it.id, qty: D(it.qty).toFixed(4), position: pos++ });
}
// Собівартість виробів — з їхніх інгредієнтів
export async function recostRecipes(trx, store, recipeIds) {
  for (const p of await loadProducts(trx, recipeIds)) {
    await trx("products").where({ id: p.id }).update({ purchase_price: recipeCost(p, store).toFixed(2), purchase_currency: "UAH" });
  }
}
// Змінилася закупівля інгредієнтів — перерахувати собівартість виробів, де вони є
export async function refreshRecipes(trx, store, ids) {
  ids = [...new Set(ids.filter(Boolean))];
  if (!ids.length) return;
  const rids = (await trx("recipe_items").join("products", "products.id", "recipe_items.product_id")
    .whereIn("recipe_items.component_id", ids).where("products.network_id", store.network_id).distinct("products.id")).map((r) => r.id);
  await recostRecipes(trx, store, rids);
}
