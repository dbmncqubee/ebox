// Товари магазину: таблиця порціями, пошук, картка (створення / зміна / видалення), фото.
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { db, insert, nowSql, parseSql, bool } from "../../db.js";
import { kyivDate } from "../../lib/time.js";
import { namedRouter, getStore, requireUser, fail, ids as parseIds, invalid } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { D, num, formatMoney } from "../../lib/money.js";
import { toUah } from "../../lib/currency.js";
import { loadProducts, productRow, cartData, qtyAt, qtyFor, stockRow, setQty } from "../../lib/model.js";
import { findIds, skuMatch } from "../../lib/search.js";
import * as activity from "../../lib/activity.js";
import { validateProduct, applyProduct, refreshRecipes, recostRecipes, freeSku, nextProductNumber, skuFor, conflictProduct, nextPlu } from "../../lib/productForm.js";
import { scaleScan } from "../../lib/scale.js";
import { ALLOWED_EXT, MAX_PHOTO_SIZE, savePhoto, photoUrl, photoDir, removeProductPhotos } from "../../lib/photos.js";
import { ownOffers, deleteOffers } from "../../services/channels/export.js";
import { WHOLE_UNITS } from "../../../../shared/data.js";
import { categoryTree, withDescendants, whereInCategories } from "../../services/categories.js";
import { paramsOf } from "../../lib/params.js";
import { parseVariantBody, saveVariants, VariantError } from "../../services/variants.js";

const { router, get, post, del } = namedRouter();
// Помилка блоку «Варіанти»: показуємо під ним, картка не зберігається (транзакція відкотилась)
const variantFail = (res, e) => {
  if (e instanceof VariantError) { invalid(res, { variant_options: [t(e.variantKey)] }); return true; }
  return false;
};
const PRODUCT_PAGE = 50;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_SIZE + 1, files: 30 } });

const OFFLINE_ROWS = 5000;
// Склад, з яким зараз працюємо: ?wh= або основний склад магазину
export const whOf = (store, req, arg = "wh") => store.warehouse(req.query[arg] ? Number(req.query[arg]) : null);
const whView = (req) => req.query.wh !== undefined && req.query.wh !== "" && Number.isFinite(Number(req.query.wh));

// Товари мережі за списком id — у тому самому порядку
async function productsByIds(trx, store, list) {
  if (!list.length) return [];
  const found = new Map((await loadProducts(trx, list)).filter((p) => p.network_id === store.network_id).map((p) => [p.id, p]));
  return list.filter((i) => found.has(i)).map((i) => found.get(i));
}
async function productOr404(trx, store, id) {
  const [p] = await loadProducts(trx, { id: Number(id), network_id: store.network_id });
  if (!p) fail(404, t("err.bad_request"));
  return p;
}

// Товари категорії (разом з її підкатегоріями); "none" — без категорії
async function inCategory(networkId, ids, cat) {
  if (!cat || !ids.length) return ids;
  let q = db("products").where({ network_id: networkId });
  if (cat === "none") q = q.whereNull("category_id");
  else q = whereInCategories(q, [...withDescendants(await categoryTree(networkId), Number(cat))]);
  const keep = new Set((await q.select("id")).map((r) => r.id));
  return ids.filter((id) => keep.has(id));
}

// Фільтри й сортування (вікно «Фільтри» на сторінці товарів): name — назва містить усі слова, ціна продажу від / до
// (price_cur=USD — у доларах, рахуємо за курсом магазину; інакше в гривнях), дата додавання від / до,
// sort = name | price_asc | price_desc | new | old (порожньо — як знайшов пошук: спершу збіги, далі за номером)
const SORTS = new Set(["name", "price_asc", "price_desc", "new", "old"]);
const numOr = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return String(v ?? "").trim() !== "" && Number.isFinite(n) ? n : null; };
const dayOr = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
async function refine(store, ids, qy) {
  let pf = numOr(qy.price_from), pt = numOr(qy.price_to); const df = dayOr(qy.date_from), dt = dayOr(qy.date_to);
  const sort = SORTS.has(qy.sort) ? qy.sort : "";
  const words = String(qy.name || "").toLocaleLowerCase("uk").split(/\s+/).filter(Boolean).slice(0, 10);
  // вкладка «Товари» / «Послуги» (послуга — одиниця «посл»); скан артикула шукає по всіх, щоб послуга знаходилась і з вкладки «Товари»
  const kind = !qy.scan && (qy.kind === "goods" || qy.kind === "services") ? qy.kind : "";
  if (!ids.length || (pf === null && pt === null && !df && !dt && !sort && !words.length && !kind)) return ids;
  const keep = new Set(ids);
  const rate = Number(store.rate) || 0;
  if (qy.price_cur === "USD") { if (pf !== null) pf *= rate; if (pt !== null) pt *= rate; }
  const rows = (await db("products").where({ network_id: store.network_id }).select("id", "name", "sale_price", "sale_currency", "created_at", "unit"))
    .filter((r) => keep.has(r.id) && (!kind || (kind === "services") === (r.unit === "service")))
    .map((r) => ({ id: r.id, name: r.name, price: Number(r.sale_price) * (r.sale_currency === "USD" ? rate : 1), day: kyivDate(parseSql(r.created_at)), at: String(r.created_at) }))
    .filter((r) => (pf === null || r.price >= pf) && (pt === null || r.price <= pt) && (!df || r.day >= df) && (!dt || r.day <= dt)
      && (!words.length || ((n) => words.every((w) => n.includes(w)))(String(r.name || "").toLocaleLowerCase("uk"))));
  if (!sort) { const ok = new Set(rows.map((r) => r.id)); return ids.filter((id) => ok.has(id)); }
  const by = {
    name: (a, b) => a.name.localeCompare(b.name, "uk"),
    price_asc: (a, b) => a.price - b.price || a.id - b.id, price_desc: (a, b) => b.price - a.price || a.id - b.id,
    new: (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id), old: (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id - b.id),
  }[sort];
  return rows.sort(by).map((r) => r.id);
}

// Лише те, що можна продати зараз (сторінка «Продаж»): є залишок на складах магазину, або послуга чи техкарта (без складу)
async function inStock(store, ids) {
  if (!ids.length) return ids;
  const have = new Set((await db("stock").whereIn("warehouse_id", store.warehouseIds).where("quantity", ">", 0).distinct("product_id")).map((r) => r.product_id));
  const free = new Set((await db("products").where({ network_id: store.network_id }).where((q) => q.where("unit", "service").orWhere("is_recipe", true)).select("id")).map((r) => r.id));
  return ids.filter((id) => have.has(id) || free.has(id));
}

// Порція рядків таблиці: ?q= пошук, ?cat= категорія, фільтри (refine), ?offset=, ?ids=1,2, ?scan=1 (точний збіг артикула → sku_id),
// ?instock=1 — лише в наявності (сторінка «Продаж»; скан шукає серед усіх — щоб сказати «немає в наявності», а не «не знайдено»)
get("/products/rows", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const wh = whOf(store, req);
  let chunk, next = null, total;
  // скан: артикул не знайдено, а це етикетка ваг — у таблиці лише цей товар, а кошику — вага з етикетки
  const q0 = String(req.query.q || "").trim();
  const skuId = req.query.scan && q0 ? await skuMatch(store.network_id, q0) : null;
  const scale = req.query.scan && q0 && !skuId ? await scaleScan(store, q0) : null;
  if (scale?.id) {
    chunk = [scale.id];
    total = 1;
  } else if (req.query.ids) {
    chunk = parseIds(req.query.ids, PRODUCT_PAGE);
    total = chunk.length;
  } else {
    const q = String(req.query.q || "").trim().slice(0, 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    let all = await refine(store, await inCategory(store.network_id, await findIds(store.network_id, q), String(req.query.cat || "")), req.query);
    // «Продаж» — лише те, що є; «Продавати без залишку» — усі товари
    if (req.query.instock && !req.query.scan && !bool(store.sell_negative)) all = await inStock(store, all);
    total = all.length;
    // all=1 — увесь каталог одним списком: його зберігає програма для ПК, щоб продавати без зв'язку
    const page = req.query.all ? OFFLINE_ROWS : PRODUCT_PAGE;
    chunk = all.slice(offset, offset + page);
    if (offset + page < total) next = offset + page;
  }
  const products = await productsByIds(db, store, chunk);
  const out = { ok: true, rows: products.map((p) => productRow(p, store, user, wh, whView(req))), next, total };
  if (req.query.scan && q0) out.sku_id = skuId;
  if (scale) out.scale = scale;
  if (req.query.meta) {
    out.next_sku = skuFor(await nextProductNumber(db, store.network_id));
    out.next_plu = await nextPlu(db, store.network_id);
    out.wh = { id: wh.id, name: wh.name, is_store: wh.is_store };
    out.wh_view = whView(req);
  }
  res.json(out);
});

// Підказки для характеристик у картці: назви, які вже є в товарах мережі (спершу — з тієї самої категорії), і їхні
// найчастіші значення — щоб «Об'єм» і «В'язкість» писалися однаково, як фільтри на Prom
get("/products/param-names", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { anyOf: ["product_add", "product_edit"] });
  const cat = Number(req.query.cat) || null;
  const rows = await db("products").where({ network_id: store.network_id }).whereNotNull("params").select("params", "category_id");
  const names = new Map(), sections = new Map();
  for (const r of rows) for (const [n, v, s] of paramsOf(r)) {
    if (s) sections.set(s, (sections.get(s) || 0) + 1);
    const key = n.toLocaleLowerCase("uk");
    const it = names.get(key) || { name: n, n: 0, here: 0, values: new Map(), sections: new Set() };
    it.n++; if (cat && r.category_id === cat) it.here++;
    it.sections.add((s || "").toLocaleLowerCase("uk"));
    it.values.set(v, (it.values.get(v) || 0) + 1);
    names.set(key, it);
  }
  const list = [...names.values()].sort((a, b) => b.here - a.here || b.n - a.n || a.name.localeCompare(b.name, "uk")).slice(0, 300)
    .map((it) => ({ name: it.name, sections: [...it.sections], values: [...it.values.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([v]) => v) }));
  res.json({ ok: true, names: list, sections: [...sections.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([s]) => s) });
});

// Дані для кошика про товари, яких ще немає на сторінці
get("/products/cart", async (req, res) => {
  const store = await getStore(req, { perm: "sell" });
  const list = await productsByIds(db, store, parseIds(req.query.ids, 200));
  res.json({ ok: true, items: list.map((p) => cartData(p, store)) });
});

// Пошук товарів: склад виробу (інгредієнти) або рядки документа «Запасів» (?doc=1&wh= — залишок складу й ціни картки)
get("/products/find", async (req, res) => {
  const user = requireUser(req);
  const doc = !!req.query.doc;
  const store = await getStore(req, { anyOf: doc ? ["stock_income", "stock_transfer", "stock_writeoff", "stock_inventory"] : ["product_add", "product_edit"] });
  const wh = doc ? whOf(store, req) : null;
  const q = String(req.query.q || "");
  let list = req.query.ids ? parseIds(req.query.ids, 200) : (await findIds(store.network_id, q)).slice(0, 20);
  // точний артикул чи код (і той самий штрихкод як UPC-A / EAN-13 з нулем попереду) — завжди першим
  const exact = !req.query.ids && q.trim() ? await skuMatch(store.network_id, q.trim()) : null;
  if (exact) list = [exact, ...list.filter((id) => id !== exact)].slice(0, 20);
  const items = await findItems(store, user, list, wh);
  res.json({ ok: true, items });
});
// Товари для пошуку й рядків документа (wh — склад документа: його залишок і ціни картки; без wh — залишок магазину).
// Документ складу — лише товари: послуг (одиниця «посл») на складі не буває
export async function findItems(store, user, list, wh = null) {
  const seeCost = store.can(user, "see_cost");
  return (await productsByIds(db, store, list)).filter((p) => !p.is_recipe && !(wh && p.unit === "service")).map((p) => ({
    id: p.id, name: p.name, sku: p.sku, code: p.code || "", unit: unitLabel(p.unit), whole: WHOLE_UNITS.has(p.unit), unit_code: p.unit,
    qty: num(wh ? qtyAt(p, wh.id) : qtyFor(p, store)),
    cost: seeCost ? toUah(p.purchase_price, p.purchase_currency, store.rate).toFixed(2) : null,
    ...(wh ? { buy: seeCost ? { price: D(p.purchase_price).toFixed(2), currency: p.purchase_currency } : null,
      sale: { price: D(p.sale_price).toFixed(2), currency: p.sale_currency } } : {}),
  }));
}

// Що показати у вікні вибору: чий це артикул і який вільний запропонувати
async function skuConflict(store, sku, twin) {
  const [p] = twin ? await loadProducts(db, [twin.id]) : [null];
  return {
    sku, suggest: await freeSku(db, store.network_id),
    name: p ? p.name : "",
    price: p ? formatMoney(toUah(p.sale_price, p.sale_currency, store.rate)) : "",
    qty: p ? num(qtyFor(p, store)) : "",
    unit: p ? unitLabel(p.unit) : "",
  };
}

// Помилки картки: артикул зайнятий → 409 з вікном вибору; інакше — помилки полів
const rejectForm = async (res, v, store, sku) =>
  (v.skuTaken ? res.status(409).json({ ok: false, conflict: await skuConflict(store, sku, v.twin) }) : invalid(res, v.errors));

// Кількість із картки — пишемо залишок обраного складу напряму
async function setStock(trx, wh, productId, qty) {
  if (qty === null || qty === undefined) return;
  const row = await stockRow(trx, productId, wh.id);
  if (!D(qty).eq(D(row.quantity))) await setQty(trx, row.id, qty);
}

post("stores.product_create", "/products", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_add" });
  const wh = whOf(store, req);
  const number = await nextProductNumber(db, store.network_id);
  const v = await validateProduct(db, req.body || {}, { store, number, seeCost: store.can(user, "see_cost") });
  if (v.errors) return rejectForm(res, v, store, String(req.body.sku || "").trim() || skuFor(number));
  const { f, recipe } = v;
  const vp = parseVariantBody(req.body);
  if (vp.error) return invalid(res, { variant_options: [t(vp.error)] });
  let id;
  try { await db.transaction(async (trx) => {
    const twin = f.on_conflict === "replace" ? await conflictProduct(trx, store, f.effectiveSku, null) : null;
    if (twin) {                         // «Замінити»: пишемо поверх товару з тим самим артикулом
      const [before] = await loadProducts(trx, [twin.id]);
      const snapBefore = activity.productSnapshot(before, wh.id);
      await applyProduct(trx, twin.id, f, recipe, wh, store);
      if (f.kind !== "recipe") await setStock(trx, wh, twin.id, f.quantity);
      await refreshRecipes(trx, store, [twin.id]);
      const [after] = await loadProducts(trx, [twin.id]);
      const changes = activity.diff(snapBefore, activity.productSnapshot(after, wh.id));
      await activity.log(trx, store.id, user, "product.replace", { name: after.name, sku: after.sku, changes: changes.length ? changes : "—" });
      id = twin.id;
      await saveVariants(trx, { store, user, wh, productId: id, variant: vp.variant });
      return;
    }
    id = await insert(trx, "products", { network_id: store.network_id, number, sku: f.effectiveSku, name: f.name, created_at: nowSql(),
      purchase_price: "0", sale_price: "0", bonus_value: "0", promo_value: "0" });
    await applyProduct(trx, id, f, recipe, wh, store);
    await activity.log(trx, store.id, user, "product.create", { name: f.name, sku: f.effectiveSku });
    if (f.kind !== "recipe") await setStock(trx, wh, id, f.quantity);
    await saveVariants(trx, { store, user, wh, productId: id, variant: vp.variant });
  }); } catch (e) { if (variantFail(res, e)) return; throw e; }
  res.json({ ok: true, id, message: t("flash.product_created") });
});

post("stores.product_edit", "/products/:productId/edit", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_edit" });
  const product = await productOr404(db, store, req.params.productId);
  const wh = whOf(store, req);
  const v = await validateProduct(db, req.body || {}, { store, product, number: product.number, seeCost: store.can(user, "see_cost") });
  if (v.errors) return rejectForm(res, v, store, String(req.body.sku || "").trim() || skuFor(product.number));
  const { f, recipe } = v;
  const before = activity.productSnapshot(product, wh.id);
  const vp = parseVariantBody(req.body);
  if (vp.error) return invalid(res, { variant_options: [t(vp.error)] });
  try { await db.transaction(async (trx) => {
    const twin = f.on_conflict === "replace" ? await conflictProduct(trx, store, f.effectiveSku, product) : null;
    if (twin) {                         // артикул забираємо собі, сусіду видаємо вільний
      const sku = await freeSku(trx, store.network_id);
      await trx("products").where({ id: twin.id }).update({ sku });
      await activity.log(trx, store.id, user, "product.sku_moved", { name: twin.name, sku });
    }
    await applyProduct(trx, product.id, f, recipe, wh, store);
    if (f.kind !== "recipe") await setStock(trx, wh, product.id, f.quantity);
    await refreshRecipes(trx, store, [product.id]);
    const [after] = await loadProducts(trx, [product.id]);
    const changes = activity.diff(before, activity.productSnapshot(after, wh.id));
    if (changes.length) await activity.log(trx, store.id, user, "product.edit", { name: after.name, changes });
    await saveVariants(trx, { store, user, wh, productId: product.id, variant: vp.variant });
  }); } catch (e) { if (variantFail(res, e)) return; throw e; }
  res.json({ ok: true, id: product.id, message: t("flash.product_saved") });
});

post("stores.product_delete", "/products/:productId/delete", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_delete" });
  const product = await productOr404(db, store, req.params.productId);
  await removeProduct(store, user, product);
  res.json({ ok: true, message: t("flash.product_deleted") });
});

// Видалення товару — і з сайту, і з каси без зв'язку
export async function removeProduct(store, user, product) {
  const onProm = await ownOffers(product.id);            // товари на Prom, які створив EBox, — видалимо й там
  await db.transaction(async (trx) => {
    await activity.log(trx, store.id, user, "product.delete", { name: product.name, sku: product.sku });
    // прибрати з техкарт виробів і перерахувати їхню собівартість
    const recipeIds = [...new Set((await trx("recipe_items").where({ component_id: product.id })).map((r) => r.product_id))];
    await trx("recipe_items").where({ component_id: product.id }).del();
    await recostRecipes(trx, store, recipeIds);
    await trx("products").where({ id: product.id }).del();
  });
  removeProductPhotos(product.id);
  // товар, який EBox вигрузив на Prom, — видалити й там (у фоні)
  if (onProm.length) deleteOffers(onProm).catch(() => {});
}

// ---------- Фото ----------
get("/products/:productId/photos", async (req, res) => {
  const store = await getStore(req);
  const p = await productOr404(db, store, req.params.productId);
  const photos = await db("product_photos").where({ product_id: p.id }).orderBy("order").orderBy("id");
  res.json({ ok: true, photos: photos.map((x) => ({ id: x.id, url: photoUrl(p.id, x.filename) })) });
});

post("stores.product_photos_upload", "/products/:productId/photos", upload.array("photos", 30), async (req, res) => {
  const store = await getStore(req, { perm: "product_edit" });
  const p = await productOr404(db, store, req.params.productId);
  const files = req.files || [];
  if (!files.length) return res.json({ ok: false, error: t("err.required") });
  const added = [];
  for (const f of files) {
    const ext = path.extname(f.originalname || "").toLowerCase();
    if (!ALLOWED_EXT.has(ext) || f.size > MAX_PHOTO_SIZE) continue;
    added.push(await savePhoto(db, p.id, f.buffer, ext));
  }
  res.json({ ok: true, photos: added });
});

del("stores.product_photo_delete", "/products/:productId/photos/:photoId", async (req, res) => {
  const store = await getStore(req, { perm: "product_edit" });
  const p = await productOr404(db, store, req.params.productId);
  const photo = await db("product_photos").where({ id: Number(req.params.photoId), product_id: p.id }).first();
  if (!photo) fail(404, t("err.bad_request"));
  fs.rmSync(path.join(photoDir(p.id), path.basename(photo.filename)), { force: true });
  await db("product_photos").where({ id: photo.id }).del();
  res.json({ ok: true });
});

export default router;
