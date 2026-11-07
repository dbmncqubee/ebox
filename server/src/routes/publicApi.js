// Публічне API магазину (/api/v1) — для свого інтернет-магазину, 1С, телеграм-бота тощо: товари з цінами, акціями,
// залишками по складах, фото й характеристиками; категорії; короткий список залишків і цін для частої синхронізації.
// Для власного сайту також: бонуси покупця (баланс, історія, розрахунок кошика) і замовлення (створення, стан, скасування
// покупцем) — services/siteOrders.js; замовлення з'являються в «Замовленнях» як «Сайт №…». Доступ — ключем з налаштувань магазину → «API» (Authorization: Bearer ebox_…); ключ прив'язаний до
// магазину: ціни — у гривнях за курсом магазину, залишки — склади магазину мінус відкладене замовленнями.
// Відповіді: {ok: true, …} або {ok: false, error: {code, message}} з HTTP-кодом 400 / 401 / 402 / 404 / 429.
// Опис для людей — web/src/pages/stores/settings/ApiTab.jsx (вкладка «API»).
import express from "express";
import { db, nowSql, parseSql } from "../db.js";
import { config } from "../config.js";
import { D, ZERO, cents } from "../lib/money.js";
import { unitLabel } from "../lib/i18n.js";
import { Store, loadProducts, available, qtyAt, priceUah, priceOf, hasMarket, promoPrice } from "../lib/model.js";
import { findIds } from "../lib/search.js";
import { paramsOf } from "../lib/params.js";
import { photoUrl } from "../lib/photos.js";
import { categoryTree, withDescendants, whereInCategories } from "../services/categories.js";
import { reservedIn } from "../services/channels/orders.js";
import { variantsOf, photoDonors } from "../services/variants.js";
import { enabled as billingEnabled, storeActive } from "../services/billing/access.js";
import { hashToken } from "./stores/apiTokens.js";
import * as site from "../services/siteOrders.js";
import * as changes from "../lib/changes.js";
import { npSettings, npClient } from "../services/delivery/ttn.js";
import { NpError } from "../services/delivery/novaposhta.js";
import { networkHas } from "../services/billing/access.js";
import { normalizePhone } from "../../../shared/phones.js";

const router = express.Router();
export const LIMITS = { per_minute: 300, page: 100, page_max: 500, stock_max: 5000, ids_max: 500 };
const SITE = () => config.PUBLIC_URL.replace(/\/+$/, "");

const fail = (res, status, code, message, extra = {}) => res.status(status).json({ ok: false, error: { code, message, ...extra } });
const n2 = (d) => Number(cents(d).toFixed(2));
const n3 = (d) => Number(D(d).toDecimalPlaces(3).toString());

// --- ключ і обмеження частоти ---
const hits = new Map();          // id ключа → {minute, n}
router.use(async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    const auth = String(req.get("authorization") || "");
    const token = (/^Bearer\s+(\S+)$/i.exec(auth)?.[1] || req.get("x-api-key") || "").trim();
    if (!token) return fail(res, 401, "unauthorized", "Потрібен ключ API: заголовок Authorization: Bearer <ключ>.");
    const row = await db("api_tokens").where({ token_hash: hashToken(token) }).first();
    if (!row) return fail(res, 401, "unauthorized", "Невірний або видалений ключ API.");
    const minute = Math.floor(Date.now() / 60000);
    const h = hits.get(row.id);
    if (h && h.minute === minute && h.n >= LIMITS.per_minute) {
      res.set("Retry-After", String(60 - Math.floor((Date.now() / 1000) % 60)));
      return fail(res, 429, "rate_limited", `Забагато запитів: не більше ${LIMITS.per_minute} на хвилину для одного ключа.`);
    }
    hits.set(row.id, h && h.minute === minute ? { minute, n: h.n + 1 } : { minute, n: 1 });
    const store = await Store.load(row.store_id);
    if (!store) return fail(res, 401, "unauthorized", "Магазин цього ключа видалено.");
    if (billingEnabled() && !(await storeActive(store))) return fail(res, 402, "payment_required", "Підписку магазину не сплачено — API недоступне.");
    db("api_tokens").where({ id: row.id }).update({ last_used_at: nowSql(), requests: db.raw("requests + 1") }).catch(() => {});
    req.apiStore = store;
    next();
  } catch (e) { next(e); }
});

// --- товар у відповіді ---
async function context(store, products) {
  const ids = products.map((p) => p.id);
  const photos = new Map();
  for (let i = 0; i < ids.length; i += 1000) {
    for (const ph of await db("product_photos").whereIn("product_id", ids.slice(i, i + 1000)).orderBy("order").orderBy("id").select("product_id", "filename")) {
      if (!photos.has(ph.product_id)) photos.set(ph.product_id, []);
      photos.get(ph.product_id).push(SITE() + photoUrl(ph.product_id, ph.filename));
    }
  }
  const tree = new Map((await categoryTree(store.network_id)).map((c) => [c.id, c]));
  // варіанти: без своїх фото показуємо фото сусіда з тим самим значенням властивості (напр. того самого кольору)
  const { info: variants, members } = await variantsOf(ids);
  const donors = new Map([...variants].map(([id, v]) => [id, photoDonors(id, v, members)]));
  const need = [...new Set([...donors].filter(([id]) => !photos.has(id)).flatMap(([, list]) => list))].filter((id) => !photos.has(id));
  for (let i = 0; i < need.length; i += 1000) {
    for (const ph of await db("product_photos").whereIn("product_id", need.slice(i, i + 1000)).orderBy("order").orderBy("id").select("product_id", "filename")) {
      if (!photos.has(ph.product_id)) photos.set(ph.product_id, []);
      photos.get(ph.product_id).push(SITE() + photoUrl(ph.product_id, ph.filename));
    }
  }
  return { photos, tree, reserved: await reservedIn(db, [store.id]), variants, donors };
}
// Варіант товару в API: модель, усі її властивості та значення цього товару
function variantJson(v) {
  return { group_id: v.group_id, name: v.name, options: v.options.map((o) => ({ name: o.name, values: o.values, photos: !!o.photos, price: !!o.price })), values: v.values };
}
function photosOf(p, ctx) {
  const own = ctx.photos.get(p.id);
  if (own?.length) return own;
  for (const id of ctx.donors.get(p.id) || []) if (ctx.photos.get(id)?.length) return ctx.photos.get(id);
  return [];
}
// ціна, акція й наявність — однаково для повного товару й короткого рядка залишків
function offer(p, store, ctx) {
  const catalog = priceUah(p, store), promo = promoPrice(p, store);
  const qty = available(p, store), reserved = p.is_recipe ? ZERO : ctx.reserved.get(p.id) || ZERO;
  const free = qty.minus(reserved);
  return {
    price: n2(promo ?? catalog), old_price: promo !== null ? n2(catalog) : null, currency: "UAH",
    quantity: n3(free.gt(0) ? free : ZERO), reserved: n3(reserved), in_stock: free.gt(0),
    promo: promo !== null ? { price: n2(promo), percent: catalog.isZero() ? 0 : Number(catalog.minus(promo).div(catalog).times(100).toFixed(0)),
      from: p.promo_from ? String(p.promo_from).slice(0, 10) : null, to: p.promo_to ? String(p.promo_to).slice(0, 10) : null } : null,
  };
}
function productJson(p, store, ctx) {
  const cat = p.category_id ? ctx.tree.get(p.category_id) : null;
  return {
    id: p.id, sku: p.sku, code: p.code || null, name: p.name, description: p.description || "",
    unit: p.unit, unit_name: unitLabel(p.unit),
    category: cat ? { id: cat.id, name: cat.name, path: cat.path } : null,
    // усі категорії товару: основна першою, далі додаткові
    categories: [p.category_id, ...(p.extra_categories || [])].map((id) => ctx.tree.get(id)).filter(Boolean)
      .map((c) => ({ id: c.id, name: c.name, path: c.path })),
    ...offer(p, store, ctx),
    base_price: { amount: n2(D(p.sale_price)), currency: p.sale_currency },
    market_price: hasMarket(p) ? n2(priceOf(p, store, "market")) : null,
    warehouses: p.is_recipe ? [] : store.warehouses.map((w) => ({ id: w.id, name: w.name, quantity: n3(qtyAt(p, w.id)) })),
    photos: photosOf(p, ctx),
    params: paramsOf(p).map(([name, value, group]) => ({ name, value, ...(group ? { group } : {}) })),
    variant: ctx.variants.has(p.id) ? variantJson(ctx.variants.get(p.id)) : null,
    uktzed: p.uktzed || null, excise: !!p.excise, is_recipe: !!p.is_recipe,
    created_at: parseSql(p.created_at)?.toISOString() || null,
  };
}

// --- фільтри списку → id товарів у порядку id ---
const bad = (res, field, message) => fail(res, 400, "bad_request", message, { field });
async function selectIds(store, q, res) {
  let query = db("products").where({ network_id: store.network_id });
  if (q.ids !== undefined) {
    const ids = String(q.ids).split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length || ids.length > LIMITS.ids_max) return bad(res, "ids", `ids — від 1 до ${LIMITS.ids_max} чисел через кому.`);
    query = query.whereIn("id", ids);
  }
  if (q.sku !== undefined) query = query.where({ sku: String(q.sku).trim() });
  if (q.code !== undefined) query = query.where({ code: String(q.code).trim() });
  if (q.category_id !== undefined) {
    const cat = Number(q.category_id);
    if (!Number.isInteger(cat) || cat <= 0) return bad(res, "category_id", "category_id — число.");
    // товар з кількома категоріями видно в кожній з них
    query = whereInCategories(query, [...withDescendants(await categoryTree(store.network_id), cat)]);
  }
  let ids = (await query.orderBy("id").select("id")).map((r) => r.id);
  if (q.q !== undefined && String(q.q).trim()) {
    const keep = new Set(ids);
    ids = (await findIds(store.network_id, String(q.q).slice(0, 200))).filter((id) => keep.has(id));
  }
  return ids;
}
function paging(q, res, max) {
  const limit = q.limit === undefined ? LIMITS.page : Number(q.limit);
  const page = q.page === undefined ? 1 : Number(q.page);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) { bad(res, "limit", `limit — від 1 до ${max}.`); return null; }
  if (!Number.isInteger(page) || page < 1) { bad(res, "page", "page — з 1."); return null; }
  return { limit, page };
}
// сторінка товарів (in_stock=1 — лише ті, що є в наявності: тоді рахуємо наявність усіх відібраних)
async function pageOf(store, ids, q, pg) {
  let ctxAll = null;
  if (q.in_stock === "1" || q.in_stock === "true") {
    ctxAll = { reserved: await reservedIn(db, [store.id]) };
    const all = await loadProducts(db, ids);
    const ok = new Set(all.filter((p) => offer(p, store, ctxAll).in_stock).map((p) => p.id));
    ids = ids.filter((id) => ok.has(id));
  }
  const total = ids.length, pages = Math.max(1, Math.ceil(total / pg.limit));
  const chunk = ids.slice((pg.page - 1) * pg.limit, pg.page * pg.limit);
  const byId = new Map((await loadProducts(db, chunk)).map((p) => [p.id, p]));
  return { products: chunk.map((id) => byId.get(id)).filter(Boolean), meta: { total, page: pg.page, limit: pg.limit, pages } };
}

// --- маршрути ---
router.get("/store", async (req, res) => {
  const s = req.apiStore;
  res.json({ ok: true, store: { id: s.id, name: s.name, address: s.address || "", currency: "UAH", usd_rate: Number(s.rate.toFixed(4)),
    warehouses: s.warehouses.map((w) => ({ id: w.id, name: w.name, is_store: !!w.is_store })) }, limits: LIMITS });
});

router.get("/categories", async (req, res) => {
  const tree = await categoryTree(req.apiStore.network_id);
  res.json({ ok: true, items: tree.map((c) => ({ id: c.id, name: c.name, parent_id: c.parent_id, path: c.path, depth: c.depth, products: c.n })) });
});

router.get("/products", async (req, res) => {
  const store = req.apiStore;
  const pg = paging(req.query, res, LIMITS.page_max);
  if (!pg) return;
  const ids = await selectIds(store, req.query, res);
  if (!Array.isArray(ids)) return;
  const { products, meta } = await pageOf(store, ids, req.query, pg);
  const ctx = await context(store, products);
  res.json({ ok: true, items: products.map((p) => productJson(p, store, ctx)), ...meta });
});

const one = async (req, res, where) => {
  const store = req.apiStore;
  const [p] = await loadProducts(db, { network_id: store.network_id, ...where });
  if (!p) return fail(res, 404, "not_found", "Товар не знайдено.");
  res.json({ ok: true, item: productJson(p, store, await context(store, [p])) });
};
router.get("/products/sku/:sku", (req, res) => one(req, res, { sku: String(req.params.sku) }));
router.get("/products/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return fail(res, 404, "not_found", "Товар не знайдено.");
  return one(req, res, { id });
});

// Залишки й ціни — коротко, до 5000 за запит: для частої синхронізації (раз на кілька хвилин)
router.get("/stock", async (req, res) => {
  const store = req.apiStore;
  const pg = paging({ ...req.query, limit: req.query.limit ?? "1000" }, res, LIMITS.stock_max);
  if (!pg) return;
  const ids = await selectIds(store, req.query, res);
  if (!Array.isArray(ids)) return;
  const { products, meta } = await pageOf(store, ids, req.query, pg);
  const ctx = { reserved: await reservedIn(db, [store.id]) };
  res.json({ ok: true, items: products.map((p) => {
    const o = offer(p, store, ctx);
    return { id: p.id, sku: p.sku, code: p.code || null, quantity: o.quantity, in_stock: o.in_stock, price: o.price, old_price: o.old_price };
  }), ...meta });
});

// --- миттєве оновлення сайту ---
// «Довгий» запит: ?since=<версія з попередньої відповіді>&wait=25. Є зміни після since — відповідь одразу,
// немає — чекаємо до wait секунд (до 30). Перший запит (без since) — одразу поточна версія.
// Змінилась версія — сайт перечитує каталог (/products, /categories).
router.get("/changes", async (req, res) => {
  const net = req.apiStore.network_id;
  const since = String(req.query.since || "");
  const wait = Math.min(30, Math.max(0, Number(req.query.wait) || 25)) * 1000;
  let closed = false;
  req.on("close", () => { closed = true; });
  const v = since ? await changes.waitChange(net, since, wait) : changes.version(net);
  if (!closed) res.json({ ok: true, version: v, changed: !!since && v !== since });
});

// --- доставка: Нова пошта, підключена до магазину в EBox (налаштування магазину → «Продажі онлайн» → Нова пошта) ---
// Сайт показує покупцю способи доставки й оплати за цими налаштуваннями та шукає міста й відділення
// через ключ НП магазину (сайту свій ключ не потрібен). payer — хто платить за доставку (Recipient — покупець,
// Sender — магазин); cod — накладений платіж: none (лише передоплата) | money | control.
async function npOf(store) {
  const s = await npSettings(store.network_id);
  return s && (await networkHas(store.network_id, "online")) ? s : null;
}
const npFail = (res, e) => (e instanceof NpError ? fail(res, 502, "np_error", e.message) : null);

router.get("/delivery", async (req, res, next) => {
  try {
    const store = req.apiStore;
    const s = await npOf(store);
    res.json({
      ok: true,
      novaposhta: s ? { connected: true, payer: s.payer, cod: s.cod } : { connected: false },
      pickup: store.address ? { address: store.address } : null,
    });
  } catch (e) { next(e); }
});

router.get("/delivery/np/cities", async (req, res, next) => {
  try {
    const s = await npOf(req.apiStore);
    if (!s) return fail(res, 404, "np_not_connected", "Нову пошту не підключено до магазину в EBox.");
    const q = String(req.query.q || "").trim();
    if (q.length < 2) return res.json({ ok: true, items: [] });
    res.json({ ok: true, items: await npClient(s).cities(q) });
  } catch (e) { if (!npFail(res, e)) next(e); }
});

router.get("/delivery/np/warehouses", async (req, res, next) => {
  try {
    const s = await npOf(req.apiStore);
    if (!s) return fail(res, 404, "np_not_connected", "Нову пошту не підключено до магазину в EBox.");
    const cityRef = String(req.query.city_ref || "").trim();
    if (!cityRef) return bad(res, "city_ref", "city_ref — місто з /delivery/np/cities.");
    res.json({ ok: true, items: await npClient(s).warehouses(cityRef, { q: String(req.query.q || "").trim(), limit: 100 }) });
  } catch (e) { if (!npFail(res, e)) next(e); }
});

// --- бонуси покупця ---
const siteErr = (res, e) => fail(res, e.status, e.code, e.message, e.field ? { field: e.field } : {});
const wrapSite = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (e) { if (e instanceof site.SiteError) siteErr(res, e); else next(e); }
};

// Правила бонусної програми мережі (для тексту «бонусами можна оплатити…», «нараховуємо 5%»)
router.get("/bonus/program", (req, res) => res.json({ ok: true, program: site.program(req.apiStore.network) }));

// Баланс покупця за телефоном: ?phone=0671234567
router.get("/bonus/balance", wrapSite(async (req, res) => {
  const store = req.apiStore;
  const phone = normalizePhone(req.query.phone);
  if (!phone) return bad(res, "phone", "phone — телефон покупця (0XXXXXXXXX, можна з +38).");
  const c = await site.customerByPhone(store.network_id, phone);
  res.json({ ok: true, enabled: !!store.network.bonus_enabled, phone, found: !!c, name: c?.full_name || "",
    balance: c ? n2(D(c.bonus_balance)) : 0 });
}));

// Історія бонусів покупця: ?phone=…&limit=50
router.get("/bonus/history", wrapSite(async (req, res) => {
  const store = req.apiStore;
  const phone = normalizePhone(req.query.phone);
  if (!phone) return bad(res, "phone", "phone — телефон покупця (0XXXXXXXXX, можна з +38).");
  const c = await site.customerByPhone(store.network_id, phone);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const rows = c ? await db("bonus_entries").where({ customer_id: c.id }).orderBy("id", "desc").limit(limit) : [];
  res.json({ ok: true, found: !!c, balance: c ? n2(D(c.bonus_balance)) : 0,
    items: rows.map((r) => ({ kind: r.kind, amount: n2(D(r.amount)), at: parseSql(r.created_at)?.toISOString() || null })) });
}));

// Розрахунок кошика: {items:[{id, qty}], phone?, bonus_spend?} → ціни EBox, сума, бонуси (є / можна списати / спишеться / нарахується)
router.post("/bonus/calc", wrapSite(async (req, res) => {
  res.json({ ok: true, ...site.quoteJson(await site.quote(req.apiStore, req.body || {})) });
}));

// --- замовлення з сайту ---
router.post("/orders", wrapSite(async (req, res) => {
  const { order, created } = await site.createOrder(req.apiStore, req.body || {});
  res.status(created ? 201 : 200).json({ ok: true, created, order: await site.orderJson(order) });
}));

const siteOrder = async (req) => {
  const store = req.apiStore;
  const q = db("orders").where({ network_id: store.network_id, source: "site" });
  const o = req.params.id !== undefined ? await q.where({ id: Number(req.params.id) || 0 }).first()
    : await q.where({ remote_id: String(req.query.external_id || "") }).first();
  if (!o) throw new site.SiteError("not_found", "Замовлення не знайдено.", null, 404);
  return o;
};
router.get("/orders", wrapSite(async (req, res) => {
  if (req.query.external_id === undefined) return bad(res, "external_id", "external_id — номер замовлення на сайті.");
  res.json({ ok: true, order: await site.orderJson(await siteOrder(req)) });
}));
router.get("/orders/:id", wrapSite(async (req, res) => res.json({ ok: true, order: await site.orderJson(await siteOrder(req)) })));
router.post("/orders/:id/paid", wrapSite(async (req, res) => {
  const o = await site.markPaid(await siteOrder(req), req.body || {});
  res.json({ ok: true, order: await site.orderJson(o) });
}));
router.post("/orders/:id/cancel", wrapSite(async (req, res) => {
  const o = await site.cancelOrder(await siteOrder(req), req.body?.reason);
  res.json({ ok: true, order: await site.orderJson(o) });
}));

router.use((req, res) => fail(res, 404, "not_found", "Немає такого методу API. Опис — у налаштуваннях магазину → «API»."));
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  console.error(new Date().toISOString(), "api v1", err);
  fail(res, 500, "server_error", "Помилка сервера. Спробуйте ще раз.");
});

export default router;
