// Варіанти товару: модель із будь-якими властивостями (колір, розмір, об'єм…). Кожен варіант — звичайний товар, тож
// залишки, продажі, прихід і штрихкоди працюють як завжди, а кількість рахується окремо для кожного поєднання.
// Заповнюються у вікні товару. Властивість може впливати на фото (photos) і ціну (price): розмір зазвичай не впливає, колір — на фото.
import { db, insert, nowSql } from "../db.js";
import { D, sql3 } from "../lib/money.js";
import { loadProducts, stockRow, setQty } from "../lib/model.js";
import * as activity from "../lib/activity.js";
import { insertProduct, freeSku } from "../lib/productForm.js";
import { setExtraCategories } from "./categories.js";
import { setProductSupplier } from "../lib/suppliers.js";
import { donorIds } from "../lib/variantPhotos.js";
import { WHOLE_UNITS } from "../../../shared/data.js";

const MAX_OPTIONS = 3, MAX_VALUES = 50, MAX_COMBOS = 300;
const NAME_MAX = 60, VALUE_MAX = 60;

// Спільне для всіх варіантів моделі; ціни — лише для варіантів із тим самим значенням властивості, від якої залежить ціна
const PRICE_FIELDS = ["sale_price", "sale_currency", "market_price", "market_currency", "promo_mode", "promo_value", "promo_scope", "promo_from", "promo_to"];
const SHARED_FIELDS = ["purchase_price", "purchase_currency", "unit", "description", "uktzed", "excise", "vat", "category_id", "params", "bonus_mode", "bonus_value", "bonus_when"];

const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");
const same = (a, b) => String(a ?? "").toLocaleLowerCase("uk") === String(b ?? "").toLocaleLowerCase("uk");

// Помилка поля варіантів: транзакція відкочується, форма показує текст під блоком
export class VariantError extends Error {
  constructor(key) { super(key); this.variantKey = key; }
}

// Властивості з форми → {options} або {error: ключ тексту}. Значення без повторів, порожні рядки пропускаємо.
function parseOptions(raw) {
  let list = raw;
  try { if (typeof list === "string") list = JSON.parse(list); } catch { return { error: "err.bad_request" }; }
  if (!Array.isArray(list) || !list.length) return { error: "variant.err_no_options" };
  if (list.length > MAX_OPTIONS) return { error: "variant.err_many_options" };
  const options = [];
  for (const o of list) {
    const name = clean(o?.name);
    if (!name) return { error: "variant.err_option_name" };
    if (name.length > NAME_MAX) return { error: "err.too_long" };
    if (options.some((x) => same(x.name, name))) return { error: "variant.err_option_dup" };
    const values = [];
    for (const v of Array.isArray(o.values) ? o.values : []) {
      const value = clean(v);
      if (!value) continue;
      if (value.length > VALUE_MAX) return { error: "err.too_long" };
      if (!values.some((x) => same(x, value))) values.push(value);
    }
    if (!values.length) return { error: "variant.err_no_values" };
    if (values.length > MAX_VALUES) return { error: "variant.err_many_values" };
    options.push({ name, values, photos: !!o.photos, price: !!o.price });
  }
  if (comboCount(options) > MAX_COMBOS) return { error: "variant.err_many_combos" };
  return { options };
}

export const optionsOf = (group) => (typeof group.options === "string" ? JSON.parse(group.options) : group.options);
export const valsOf = (row) => (typeof row.vals === "string" ? JSON.parse(row.vals) : row.vals);
export const valsKey = (vals) => JSON.stringify(vals.map((v) => String(v).toLocaleLowerCase("uk")));

// Усі поєднання значень: [[Чорний, S], [Чорний, M], …]
const combos = (options) => options.reduce((acc, o) => acc.flatMap((a) => o.values.map((v) => [...a, v])), [[]]);
const comboCount = (options) => options.reduce((n, o) => n * o.values.length, 1);
const variantName = (groupName, vals) => [groupName, ...vals].join(" ").slice(0, 200);

export async function groupOf(trx, networkId, id) {
  return trx("variant_groups").where({ network_id: networkId, id: Number(id) || 0 }).first();
}

// Поля варіантів із тіла форми товару → {variant} (null — поля немає) або {error}
export function parseVariantBody(body) {
  if (body?.variant_options === undefined || body.variant_options === null) return { variant: null };
  const { options, error } = parseOptions(body.variant_options);
  if (error) return { error };
  const name = clean(body.variant_name);
  if (name.length > 150) return { error: "err.too_long" };
  const stock = [];
  for (const c of Array.isArray(body.variant_stock) ? body.variant_stock : []) {
    const s = String(c?.qty ?? "").trim().replace(",", ".");
    const qty = s ? D(s) : D(0);
    if (qty.isNaN() || qty.lt(0) || !Array.isArray(c?.vals)) return { error: "err.number" };
    stock.push({ vals: c.vals.map(clean), qty });
  }
  return { variant: { name, options, stock } };
}

// Копія товару під нове поєднання: усе, крім артикула, коду й назви. Фото не копіюємо: варіант без своїх бере їх у сусіда.
async function cloneVariant(trx, store, user, wh, source, group, vals) {
  const name = variantName(group.name, vals);
  const p = await insertProduct(trx, store.network_id, name, await freeSku(trx, store.network_id));
  const copy = {};
  for (const k of [...PRICE_FIELDS, ...SHARED_FIELDS]) copy[k] = source[k];
  await trx("products").where({ id: p.id }).update(copy);
  if (source.extra_categories?.length) await setExtraCategories(trx, p.id, source.extra_categories);
  if (source.supplier) await setProductSupplier(trx, store.network_id, p.id, source.supplier.id);
  const row = await stockRow(trx, p.id, wh.id);
  await trx("stock").where({ id: row.id }).update({ quantity: sql3(0) });
  await trx("product_variants").insert({ product_id: p.id, group_id: group.id, vals: JSON.stringify(vals) });
  await activity.log(trx, store.id, user, "product.create", { name, sku: p.sku });
  return p.id;
}

// Спільні поля товару — на всю модель. Ціни — лише варіантам із тим самим значенням властивості, від якої залежить ціна.
async function spread(trx, options, product, links) {
  const mine = links.find((l) => l.product_id === product.id);
  const priceAxes = options.map((o, i) => (o.price ? i : -1)).filter((i) => i >= 0);
  const others = links.filter((l) => l.product_id !== product.id);
  const mineVals = priceAxes.length && others.length ? valsOf(mine) : [];     // значення моделі — один раз, а не на кожен варіант
  for (const l of others) {
    const vals = valsOf(l);
    const samePrice = priceAxes.every((i) => same(vals[i], mineVals[i]));
    const upd = {};
    for (const k of SHARED_FIELDS) upd[k] = product[k];
    if (samePrice) for (const k of PRICE_FIELDS) upd[k] = product[k];
    await trx("products").where({ id: l.product_id }).update(upd);
    await setExtraCategories(trx, l.product_id, product.extra_categories || []);
  }
}

// Після збереження картки: створити модель чи оновити наявну, поширити спільні поля, записати залишки поєднань.
// Товар, що редагується, в новій моделі стає першим поєднанням.
export async function saveVariants(trx, { store, user, wh, productId, variant }) {
  const link = await trx("product_variants").where({ product_id: productId }).first();
  if (!link && !variant) return;
  const [product] = await loadProducts(trx, [productId]);
  if (product.is_recipe) {
    if (variant) throw new VariantError("variant.err_recipe");
    return;
  }
  let group, options;
  if (link) {
    group = await trx("variant_groups").where({ id: link.group_id }).first();
    options = optionsOf(group);
  } else {
    const name = variant.name || product.name;
    const id = await insert(trx, "variant_groups", { network_id: store.network_id, name, options: JSON.stringify(variant.options), created_at: nowSql() });
    group = { id, name };
    options = variant.options;
    const first = combos(options)[0];
    await trx("product_variants").insert({ product_id: productId, group_id: id, vals: JSON.stringify(first) });
    await trx("products").where({ id: productId }).update({ name: variantName(name, first) });
  }
  let links = await trx("product_variants").where({ group_id: group.id }).orderBy("id");
  if (variant) {
    if (links.length && options.length !== variant.options.length) throw new VariantError("variant.err_axis_locked");
    for (const l of links) {
      const vals = valsOf(l);
      if (variant.options.some((o, i) => !o.values.some((v) => same(v, vals[i])))) throw new VariantError("variant.err_value_used");
    }
    const name = variant.name || group.name;
    options = variant.options;
    await trx("variant_groups").where({ id: group.id }).update({ name, options: JSON.stringify(options) });
    if (name !== group.name) {
      for (const l of links) await trx("products").where({ id: l.product_id }).update({ name: variantName(name, valsOf(l)) });
    }
    group = { ...group, name };
    // поєднання, яких ще немає, — нові товари за зразком цього
    const have = new Set(links.map((l) => valsKey(valsOf(l))));
    for (const vals of combos(options)) {
      if (!have.has(valsKey(vals))) await cloneVariant(trx, store, user, wh, product, group, vals);
    }
    links = await trx("product_variants").where({ group_id: group.id }).orderBy("id");
  }
  const [fresh] = await loadProducts(trx, [productId]);
  await spread(trx, options, fresh, links);
  if (!variant) return;
  const byKey = new Map(links.map((l) => [valsKey(valsOf(l)), l.product_id]));
  const whole = WHOLE_UNITS.has(fresh.unit);
  for (const c of variant.stock) {
    const id = byKey.get(valsKey(c.vals));
    if (!id) continue;
    if (whole && !c.qty.isInteger()) throw new VariantError("err.whole_number");
    const row = await stockRow(trx, id, wh.id);
    if (!D(row.quantity).eq(c.qty)) await setQty(trx, row.id, c.qty);
  }
}

// Варіанти товарів: Map(id товару → {group_id, name, options, values: [{name, value}]}) і склад моделей
export async function variantsOf(productIds, trx = db) {
  const info = new Map(), members = new Map();
  if (!productIds.length) return { info, members };
  const links = [];
  for (let i = 0; i < productIds.length; i += 500) {
    links.push(...await trx("product_variants").whereIn("product_id", productIds.slice(i, i + 500)));
  }
  const groupIds = [...new Set(links.map((l) => l.group_id))];
  if (!groupIds.length) return { info, members };
  const groups = new Map((await trx("variant_groups").whereIn("id", groupIds)).map((g) => [g.id, { ...g, options: optionsOf(g) }]));
  for (const l of links) {
    const g = groups.get(l.group_id);
    const vals = valsOf(l);
    info.set(l.product_id, { group_id: g.id, name: g.name, options: g.options,
      values: g.options.map((o, i) => ({ name: o.name, value: vals[i] ?? "" })) });
  }
  for (const m of await trx("product_variants").whereIn("group_id", groupIds).orderBy("product_id")) {
    if (!members.has(m.group_id)) members.set(m.group_id, []);
    members.get(m.group_id).push({ product_id: m.product_id, vals: valsOf(m) });
  }
  return { info, members };
}

// Сусіди, у яких шукати фото для варіанта: ті самі значення властивостей із фото (той самий колір)
export function photoDonors(productId, variant, members) {
  return donorIds(productId, variant.options, members.get(variant.group_id) || []);
}
