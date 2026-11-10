// Модель даних: користувачі, магазини, товари і їхні розрахунки (залишки, ціни, акції, вироби).
import { db, bool } from "../db.js";
import { dec, unlookup } from "./crypto.js";
import { D, ZERO, cents, num, formatMoney, Decimal } from "./money.js";
import { normalizePerms, PERMISSIONS, WHOLE_UNITS } from "../../../shared/data.js";
import { storeRate, toUah } from "./currency.js";
import { kyivToday } from "./time.js";
import { unitLabel } from "./i18n.js";
import { buildBits } from "../../../shared/barcode.js";
import { WEIGHT_UNITS } from "../../../shared/scale.js";
import { isAlcohol, needsStamps } from "../../../shared/excise.js";
import { photoUrl } from "./photos.js";
import { donorIds } from "./variantPhotos.js";
import { paramsOf } from "./params.js";

// ПІБ людини (користувач, клієнт): повне «Прізвище Ім'я По батькові» й коротке «Прізвище І. П.»
export function withNames(o) {
  o.full_name = [o.last_name, o.first_name, o.middle_name].filter(Boolean).join(" ");
  const initials = [o.first_name, o.middle_name].filter(Boolean).map((p) => p[0] + ".").join(" ");
  o.short_name = `${o.last_name} ${initials}`.trim() || o.first_name || "";
  return o;
}
// дата з бази («2026-10-22» чи «2026-10-22 00:00:00») → «2026-10-22»
const day = (v) => (v ? String(v).slice(0, 10) : null);

// ---------------- Користувач ----------------
export function userFromRow(r) {
  if (!r) return null;
  const u = {
    id: r.id, username: r.username, avatar: r.avatar, theme: r.theme || "auto", created_at: r.created_at,
    password_hash: r.password_hash,
    first_name: dec(r.first_name) || "", last_name: dec(r.last_name) || "", middle_name: dec(r.middle_name) || "",
    email: unlookup(r.email) || "",
  };
  withNames(u);
  u.initials = ((u.first_name[0] || "") + (u.last_name[0] || "")).toUpperCase();
  u.handle = u.username ? "@" + u.username : "";
  u.avatar_url = u.avatar ? `/media/avatars/${u.avatar}` : null;
  return u;
}
// Магазини користувача (рядки stores): свої (нові — першими) і ті, де він учасник
export async function userStores(user, trx = db) {
  const own = await trx("stores").where({ owner_id: user.id }).orderBy("created_at", "desc");
  const member = await trx("stores").join("store_members", "stores.id", "store_members.store_id")
    .where("store_members.user_id", user.id).select("stores.*");
  return [...new Map([...own, ...member].map((s) => [s.id, s])).values()];
}
export async function getUser(id, trx = db) {
  return userFromRow(await trx("users").where({ id }).first());
}
export const publicUser = (u) => u && ({
  id: u.id, username: u.username, handle: u.handle, first_name: u.first_name, last_name: u.last_name,
  middle_name: u.middle_name, full_name: u.full_name, short_name: u.short_name, initials: u.initials,
  avatar_url: u.avatar_url, email: u.email, theme: u.theme, created_at: u.created_at,
});

// ---------------- Магазин ----------------
export class Store {
  static async load(id, trx = db) {
    const row = await trx("stores").where({ id }).first();
    if (!row) return null;
    const s = new Store();
    Object.assign(s, row);
    s.billing_paused = bool(row.billing_paused);
    s.network = await trx("networks").where({ id: row.network_id }).first();
    s.network.bonus_enabled = bool(s.network.bonus_enabled);
    s.netWarehouses = (await trx("warehouses").where({ network_id: row.network_id }).orderBy("id"))
      .map((w) => ({ ...w, is_store: bool(w.is_store) }));
    s.netStores = await trx("stores").select("id", "name", "address", "created_at").where({ network_id: row.network_id }).orderBy("created_at").orderBy("id");
    const links = await trx("store_warehouses").whereIn("warehouse_id", s.netWarehouses.map((w) => w.id));
    s.links = links;
    for (const w of s.netWarehouses) w.store_ids = links.filter((l) => l.warehouse_id === w.id).map((l) => l.store_id);
    const mine = new Set(links.filter((l) => l.store_id === row.id).map((l) => l.warehouse_id));
    s.warehouses = s.netWarehouses.filter((w) => mine.has(w.id));
    const members = await trx("store_members").where({ store_id: row.id }).orderBy("created_at").orderBy("id");
    const users = members.length ? await trx("users").whereIn("id", members.map((m) => m.user_id)) : [];
    s.members = members.map((m) => ({
      id: m.id, user_id: m.user_id, prro_key_id: m.prro_key_id, created_at: m.created_at,
      perms: normalizePerms(JSON.parse(m.perms_json || "{}")),
      discount_json: m.discount_json || null,
      user: userFromRow(users.find((u) => u.id === m.user_id)),
    }));
    s.owner = await getUser(row.owner_id, trx);
    s.rate = storeRate(s);
    return s;
  }
  get warehouseIds() { return this.warehouses.map((w) => w.id); }
  get primaryWarehouse() { return this.warehouses.find((w) => w.is_store) || this.warehouses[0] || null; }
  get extraWarehouses() { return this.warehouses.filter((w) => !w.is_store); }
  get isChain() { return this.netStores.length > 1; }
  warehouse(whId) {
    return this.netWarehouses.find((w) => w.id === Number(whId)) || this.primaryWarehouse;
  }
  whStoreNames(w) { return this.netStores.filter((s) => w.store_ids.includes(s.id)).map((s) => s.name).join(", "); }
  isOwner(user) { return !!user && user.id === this.owner_id; }
  memberFor(user) { return user ? this.members.find((m) => m.user_id === user.id) || null : null; }
  hasAccess(user) { return this.isOwner(user) || !!this.memberFor(user); }
  can(user, perm) {
    if (this.isOwner(user)) return true;
    const m = this.memberFor(user);
    return !!(m && m.perms[perm]);
  }
  canMap(user) {
    return Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, this.can(user, k)]));
  }
}

export async function nextNumber(trx, table, where, col = "number") {
  const r = await trx(table).where(where).max({ m: col }).first();
  return Number(r?.m || 0) + 1;
}

// ---------------- Товари ----------------
// Завантажити товари з їхніми залишками, складом виробу й кількістю фото
// Великі списки (тисячі товарів — вигрузка, обмін з майданчиком) читаємо шматками: у запиті не більше CHUNK id
const CHUNK = 5000;
async function inChunks(ids, read) {
  const out = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await read(ids.slice(i, i + CHUNK))));
  return out;
}
// рядки за товаром: Map(product_id → [рядки])
const groupBy = (rows, key = "product_id") => {
  const m = new Map();
  for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
};
export async function loadProducts(trx, where) {
  if (Array.isArray(where)) return hydrate(trx, await inChunks(where.length ? where : [0], (ids) => trx("products").whereIn("id", ids)));
  return hydrate(trx, await trx("products").where(where));
}
// Залишки, склад виробу, фото й постачальник — кожне одним запитом і словником за товаром (а не пошуком по всіх рядках
// для кожного товару: на 10 000 товарів це була секунда процесора)
export async function hydrate(trx, rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const stocks = groupBy(await inChunks(ids, (c) => trx("stock").whereIn("product_id", c)));
  const recipeRows = await inChunks(ids, (c) => trx("recipe_items").whereIn("product_id", c).orderBy("position").orderBy("id"));
  const recipe = groupBy(recipeRows);
  const photos = new Map((await inChunks(ids, (c) => trx("product_photos").select("product_id").count({ n: "id" }).whereIn("product_id", c).groupBy("product_id")))
    .map((x) => [x.product_id, Number(x.n)]));
  // перше фото товару — для вигляду «Картки»
  const firstPhoto = new Map();
  for (const ph of await inChunks(ids, (c) => trx("product_photos").whereIn("product_id", c).orderBy("order").orderBy("id").select("product_id", "filename"))) {
    if (!firstPhoto.has(ph.product_id)) firstPhoto.set(ph.product_id, ph.filename);
  }
  // варіант без своїх фото показує фото моделі (див. lib/variantPhotos.js): id товару → {від кого, файл, скільки фото}
  const inherited = new Map();
  const noPhoto = ids.filter((id) => !firstPhoto.has(id));
  const links = noPhoto.length ? await inChunks(noPhoto, (c) => trx("product_variants").whereIn("product_id", c)) : [];
  if (links.length) {
    const groupIds = [...new Set(links.map((l) => l.group_id))];
    const groups = new Map((await inChunks(groupIds, (c) => trx("variant_groups").whereIn("id", c))).map((g) => [g.id, JSON.parse(g.options)]));
    const members = groupBy(await inChunks(groupIds, (c) => trx("product_variants").whereIn("group_id", c).orderBy("product_id")), "group_id");
    const allIds = [...new Set([...members.values()].flat().map((m) => m.product_id))];
    const first = new Map(), count = new Map();
    for (const ph of await inChunks(allIds, (c) => trx("product_photos").whereIn("product_id", c).orderBy("order").orderBy("id").select("product_id", "filename"))) {
      if (!first.has(ph.product_id)) first.set(ph.product_id, ph.filename);
      count.set(ph.product_id, (count.get(ph.product_id) || 0) + 1);
    }
    for (const l of links) {
      const list = (members.get(l.group_id) || []).map((m) => ({ product_id: m.product_id, vals: JSON.parse(m.vals) }));
      const from = donorIds(l.product_id, groups.get(l.group_id) || [], list).find((id) => first.has(id));
      if (from) inherited.set(l.product_id, { from, file: first.get(from), n: count.get(from) });
    }
  }
  const sups = new Map();
  for (const x of await inChunks(ids, (c) => trx("product_supplier_links as l").join("suppliers as s", "s.id", "l.supplier_id").whereIn("l.product_id", c).select("l.product_id", "s.id", "s.name"))) {
    if (!sups.has(x.product_id)) sups.set(x.product_id, { id: x.id, name: x.name });
  }
  // назва основної категорії — для етикетки
  const catIds = [...new Set(rows.map((r) => r.category_id).filter(Boolean))];
  const catNames = new Map(catIds.length ? (await inChunks(catIds, (c) => trx("categories").whereIn("id", c).select("id", "name"))).map((c) => [c.id, c.name]) : []);
  const extraCats = groupBy(await inChunks(ids, (c) => trx("product_categories").whereIn("product_id", c).orderBy("position").orderBy("id").select("product_id", "category_id")));
  const compIds = [...new Set(recipeRows.map((r) => r.component_id))];
  const comps = compIds.length ? await inChunks(compIds, (c) => trx("products").whereIn("id", c)) : [];
  const compStocks = groupBy(compIds.length ? await inChunks(compIds, (c) => trx("stock").whereIn("product_id", c)) : []);
  const compMap = new Map(comps.map((c) => [c.id, { ...prod(c), stocks: compStocks.get(c.id) || [] }]));
  return rows.map((r) => {
    const p = prod(r);
    p.stocks = stocks.get(r.id) || [];
    p.recipe_items = (recipe.get(r.id) || [])
      .map((x) => ({ id: x.id, qty: D(x.qty), position: x.position, component: compMap.get(x.component_id) }))
      .filter((x) => x.component);
    const shared = inherited.get(r.id);
    p.photo_count = shared ? shared.n : photos.get(r.id) || 0;
    p.photo = shared ? photoUrl(shared.from, shared.file) : firstPhoto.has(r.id) ? photoUrl(r.id, firstPhoto.get(r.id)) : null;
    p.photo_from = shared ? shared.from : null;
    p.supplier = sups.get(r.id) || null;
    p.extra_categories = (extraCats.get(r.id) || []).map((x) => x.category_id);
    p.category_name = r.category_id ? catNames.get(r.category_id) || "" : "";
    return p;
  });
}
function prod(r) {
  return { ...r, is_recipe: bool(r.is_recipe), excise: bool(r.excise), uktzed: r.uktzed || "", code: r.code || "", plu: r.plu ? Number(r.plu) : null, description: r.description || "" };
}

export const qtyAt = (p, whId) => D(p.stocks.find((s) => s.warehouse_id === whId)?.quantity);
export const minAt = (p, whId) => {
  const s = p.stocks.find((x) => x.warehouse_id === whId);
  return s && s.min_stock !== null && s.min_stock !== undefined ? D(s.min_stock) : D(1);
};
export function qtyFor(p, store) {
  const ids = new Set(store.warehouseIds);
  return p.stocks.filter((s) => ids.has(s.warehouse_id)).reduce((a, s) => a.plus(D(s.quantity)), ZERO);
}
const minFor = (p, store) => (store.primaryWarehouse ? minAt(p, store.primaryWarehouse.id) : D(1));
const networkQty = (p) => p.stocks.reduce((a, s) => a.plus(D(s.quantity)), ZERO);
const stockByWarehouse = (p, store) => store.netWarehouses.map((w) => [w, qtyAt(p, w.id)]);

export function recipeCost(p, store) {
  let total = ZERO;
  for (const it of p.recipe_items) total = total.plus(D(it.qty).times(toUah(it.component.purchase_price, it.component.purchase_currency, store.rate)));
  return cents(total);
}
function canMake(p, store) {
  if (!p.recipe_items.length) return ZERO;
  let n = null;
  for (const it of p.recipe_items) {
    const need = D(it.qty);
    if (need.lte(0)) continue;
    const k = qtyFor(it.component, store).div(need).floor();
    n = n === null ? k : Decimal.min(n, k);
  }
  return n === null ? ZERO : Decimal.max(n, 0);
}
// послуга (одиниця «посл») — без складу: продається без залишку, нічого не списується
export const isService = (p) => p.unit === "service" && !p.is_recipe;
export const SERVICE_STOCK = D(999999);
export const available = (p, store) => (p.is_recipe ? canMake(p, store) : isService(p) ? SERVICE_STOCK : qtyFor(p, store));
export const recipeNeeds = (p, qty) => p.recipe_items.filter((it) => !D(it.qty).isZero()).map((it) => [it.component, D(it.qty).times(D(qty))]);
function recipeJson(p, store, seeCost = true) {
  return p.recipe_items.map((it) => {
    const c = it.component;
    return { id: c.id, name: c.name, sku: c.sku, unit: c.unit, unit_label: unitLabel(c.unit), qty: num(it.qty),
      cost: seeCost ? toUah(c.purchase_price, c.purchase_currency, store.rate).toFixed(2) : null };
  });
}

// --- акція ---
function promoActive(p, today = kyivToday()) {
  if (!["percent", "price"].includes(p.promo_mode) || D(p.promo_value).isZero()) return false;
  const from = day(p.promo_from), to = day(p.promo_to);
  if (from && today < from) return false;
  if (to && today > to) return false;
  return true;
}
// --- ціни ---
// Дві ціни: основна (sale_price) — за нею продає магазин; додаткова (market_price; null — така сама, як основна) — лише для
// майданчиків: яку вивантажувати, обирають у підключенні (channel_accounts.price_kind). Кожна — у ₴ або $.
// Акція (відсоток чи акційна ціна) діє на ту ціну, за якою продають.
export const hasMarket = (p) => p.market_price !== null && p.market_price !== undefined;
export const priceOf = (p, store, kind) => (kind === "market" && hasMarket(p)
  ? toUah(p.market_price, p.market_currency || "UAH", store.rate) : toUah(p.sale_price, p.sale_currency, store.rate));
export const priceUah = (p, store) => priceOf(p, store, "main");
// На яку ціну акція (promo_scope): додаткова ціна така сама, як основна — лише both (обидві); окрема додаткова — main (лише
// основна, магазин) чи market (лише додаткова, майданчики): одна акційна ціна на дві різні ціни не має сенсу.
const promoScope = (p) => (!hasMarket(p) ? "both" : p.promo_scope === "market" ? "market" : "main");
export function promoPrice(p, store, kind = "main") {
  if (!promoActive(p)) return null;
  const scope = promoScope(p);
  if (scope !== "both" && scope !== kind) return null;
  const base = priceOf(p, store, kind);
  // акційна ціна — у валюті тієї ціни, на яку акція (додаткова може бути в $, а основна — в ₴)
  const cur = kind === "market" && hasMarket(p) ? p.market_currency || "UAH" : p.sale_currency;
  const price = p.promo_mode === "percent"
    ? cents(base.times(D(100).minus(D(p.promo_value))).div(100))
    : toUah(p.promo_value, cur, store.rate);
  return price.gte(0) && price.lt(base) ? price : null;
}
const sellPrice = (p, store) => promoPrice(p, store) ?? priceUah(p, store);
function promoBadge(p, store, kind = "main") {
  const promo = promoPrice(p, store, kind);
  if (promo === null) return "";
  const base = priceOf(p, store, kind);
  const pct = base.isZero() ? ZERO : base.minus(promo).div(base).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
  return `−${pct.toFixed(0)}%`;
}

export function cartData(p, store) {
  const promo = promoPrice(p, store);
  return {
    id: p.id, name: p.name, sku: p.sku,
    price: (promo ?? priceUah(p, store)).toFixed(2),
    base_price: promo !== null ? priceUah(p, store).toFixed(2) : null,
    promo: promoBadge(p, store),
    stock: num(available(p, store)),
    whole: WHOLE_UNITS.has(p.unit),
    bonus: { mode: p.bonus_mode, value: num(p.bonus_value), when: p.bonus_when },
    unitLabel: unitLabel(p.unit),
    excise: !!p.excise && needsStamps(p.uktzed),               // кошик: сканувати акцизну марку на кожну одиницю
    weighed: WEIGHT_UNITS.has(p.unit) && !p.is_recipe,       // продається на вагу: у кошик — через вікно ваги
    alcohol: isAlcohol(p.uktzed),                             // години продажу алкоголю (налаштування магазину)
  };
}
function labelData(p, store) {
  return {
    id: p.id, name: p.name, sku: p.sku, unit: unitLabel(p.unit), unit_key: p.unit,
    // ваговий товар: ціна за кг (г) і код на вагах — для етикетки з вагою
    weighed: WEIGHT_UNITS.has(p.unit) && !p.is_recipe, plu: p.plu || null,
    price: sellPrice(p, store).toFixed(2),
    old_price: promoPrice(p, store) !== null ? priceUah(p, store).toFixed(2) : null,
    // решта даних товару — для будь-якого елемента етикетки (порожнє поле на етикетці не друкується)
    code: p.code || "", uktzed: p.uktzed || "", description: (p.description || "").trim(),
    category: p.category_name || "", supplier: p.supplier?.name || "", params: paramsOf(p),
    promo_to: promoPrice(p, store) !== null && p.promo_to ? day(p.promo_to).split("-").reverse().join(".") : "",
    bc: `/api/stores/${store.id}/barcode/${encodeURIComponent(p.sku)}.png`,
    modules: barcodeModules(p.sku),
  };
}
const barcodeModules = (sku) => buildBits(sku).length + 20;

function formData(p, wh, seeCost, store) {
  const data = {
    sku: p.sku, code: p.code || "", name: p.name,
    purchase_price: num(p.purchase_price), purchase_currency: p.purchase_currency,
    sale_price: num(p.sale_price), sale_currency: p.sale_currency,
    market_same: !hasMarket(p), market_price: hasMarket(p) ? num(p.market_price) : "", market_currency: p.market_currency || "UAH",
    quantity: wh ? num(qtyAt(p, wh.id)) : "0", unit: p.unit,
    min_stock: wh ? num(minAt(p, wh.id)) : "1",
    bonus_mode: p.bonus_mode, bonus_value: num(p.bonus_value), bonus_when: p.bonus_when,
    description: p.description || "",
    uktzed: p.uktzed || "", excise: !!p.excise, plu: p.plu ? String(p.plu) : "", vat: p.vat || "",
    promo_mode: p.promo_mode || "none", promo_value: num(p.promo_value), promo_scope: promoScope(p),
    promo_from: day(p.promo_from) || "", promo_to: day(p.promo_to) || "",
    kind: p.is_recipe ? "recipe" : "product",
    supplier_id: p.supplier ? String(p.supplier.id) : "",
    category_id: p.category_id ? String(p.category_id) : "",
    extra_categories: (p.extra_categories || []).map(String),
    params: JSON.stringify(paramsOf(p)),
    recipe: p.is_recipe && store ? JSON.stringify(recipeJson(p, store, seeCost)) : "[]",
  };
  if (!seeCost) { delete data.purchase_price; delete data.purchase_currency; }
  return data;
}

// Рядок таблиці товарів — усе, що потрібно сторінці для показу (ті самі правила, що й у шаблоні)
export function productRow(p, store, user, wh, whView) {
  const can = (perm) => store.can(user, perm);
  const canCost = can("see_cost");
  const canSell = can("sell") && !whView;
  let qty, low = false, min = null;
  if (p.is_recipe) qty = canMake(p, store);
  else {
    qty = whView ? qtyAt(p, wh.id) : qtyFor(p, store);
    min = whView ? minAt(p, wh.id) : minFor(p, store);
    low = !isService(p) && qty.lte(min);
  }
  const money = (amount, cur) => ({ uah: formatMoney(toUah(amount, cur, store.rate)), orig: cur !== "UAH" ? formatMoney(amount, cur) : null });
  const promo = promoPrice(p, store);
  const row = {
    id: p.id, number: p.number, sku: p.sku, code: p.code || "", uktzed: p.uktzed || "", plu: p.plu ? Number(p.plu) : null, name: p.name, is_recipe: p.is_recipe, excise: !!p.excise, unit: p.unit, unit_label: unitLabel(p.unit),
    qty: num(qty), qty_positive: isService(p) || qty.gt(0), service: isService(p), low, min: min !== null ? num(min) : null,
    purchase: canCost ? money(p.purchase_price, p.purchase_currency) : null,
    // основна ціна (за нею продає магазин); додаткова (для майданчиків) — окремо
    sale: money(p.sale_price, p.sale_currency),
    market: hasMarket(p) ? money(p.market_price, p.market_currency) : null,
    // акція лише на додаткову ціну (майданчики): у магазині її немає — показуємо рядочком під ціною
    market_promo: promoScope(p) === "market" && promoPrice(p, store, "market") !== null
      ? { price: formatMoney(promoPrice(p, store, "market")), badge: promoBadge(p, store, "market") } : null,
    promo: promo !== null ? { price: formatMoney(promo), badge: promoBadge(p, store), until: day(p.promo_to) } : null,
    description: (p.description || "").trim() ? p.description : "",
    photo_count: p.photo_count, photo: p.photo, photo_from: p.photo_from || null, category_id: p.category_id || null, extra_categories: p.extra_categories || [], params: paramsOf(p),
  };
  if (store.isChain && !p.is_recipe) {
    row.network_qty = num(networkQty(p));
    row.network_title = stockByWarehouse(p, store).map(([w, n]) => `${w.name}: ${num(n).replace(".", ",")}`).join(" · ");
  }
  if (canSell) row.cart = cartData(p, store);
  if (can("product_edit")) row.form = formData(p, wh, canCost, store);
  row.can_delete = can("product_delete");
  row.label = labelData(p, store);
  return row;
}

// Списати кількість зі складів магазину: спершу основний, потім інші
export async function takeStock(trx, p, store, qty) {
  let left = D(qty);
  for (const w of store.warehouses) {
    if (left.lte(0)) break;
    const row = await stockRow(trx, p.id, w.id);
    const take = Decimal.min(left, D(row.quantity));
    if (take.gt(0)) {
      await setQty(trx, row.id, D(row.quantity).minus(take));
      left = left.minus(take);
    }
  }
  if (left.gt(0)) {
    const row = await stockRow(trx, p.id, store.primaryWarehouse.id);
    await setQty(trx, row.id, D(row.quantity).minus(left));
  }
}
export async function stockRow(trx, productId, whId) {
  let row = await trx("stock").where({ product_id: productId, warehouse_id: whId }).first();
  if (!row) {
    await trx("stock").insert({ product_id: productId, warehouse_id: whId, quantity: "0", min_stock: "1" });
    row = await trx("stock").where({ product_id: productId, warehouse_id: whId }).first();
  }
  return row;
}
export async function setQty(trx, stockId, qty) {
  await trx("stock").where({ id: stockId }).update({ quantity: D(qty).toFixed(3) });
}
export async function addQty(trx, productId, whId, delta) {
  const row = await stockRow(trx, productId, whId);
  await setQty(trx, row.id, D(row.quantity).plus(D(delta)));
}

