// Налаштування магазину → «Таблиці»: вивантаження й завантаження товарів і клієнтів.
// Товари з фото — ZIP: таблиця + папка «фото» з оригіналами; завантажити можна і ZIP, і саму таблицю.
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import archiver from "archiver";
import unzipper from "unzipper";
import { config } from "../../config.js";
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, contentDisposition, safeName, badRequest } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { sql2, formatMoney, num } from "../../lib/money.js";
import { kyivToday } from "../../lib/time.js";
import { loadProducts, qtyAt } from "../../lib/model.js";
import { customerFromRow, upsertCustomer } from "../../lib/customers.js";
import * as activity from "../../lib/activity.js";
import { refreshRecipes, recostRecipes, setRecipe, freeSku, nextPlu, insertProduct, setStockLevel } from "../../lib/productForm.js";
import { savePhoto, sniffExt, imageExt, photoDir, MAX_PHOTO_SIZE } from "../../lib/photos.js";
import { buildProducts, parseProducts, buildCustomers, parseCustomers, normPath } from "../../lib/xlsx.js";
import { categoryTree, categoryByPath } from "../../services/categories.js";
import { setProductSupplier } from "../../lib/suppliers.js";
import { whOf } from "./products.js";
import { WEIGHT_UNITS } from "../../../../shared/scale.js";
import { WHOLE_UNITS } from "../../../../shared/data.js";

const { router, get, post } = namedRouter();
// файл — на диск (ZIP із фото буває великим), після обробки видаляється
const TMP = path.join(config.STORAGE_DIR, "tmp");
const upload = multer({ dest: TMP, limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Завантажений файл: XLSX — сама таблиця; ZIP — перша таблиця в ньому + файли архіву (фото) за шляхом.
// → {xlsx: Buffer|null, file(шлях) → Promise<Buffer|null>}
async function readUpload(file) {
  const head = Buffer.alloc(4);
  const fd = fs.openSync(file.path, "r");
  try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (!isZip) return { xlsx: fs.readFileSync(file.path), file: async () => null };
  const dir = await unzipper.Open.file(file.path);
  const entries = dir.files.filter((f) => f.type === "File");
  // сама таблиця — теж ZIP (у ній є [Content_Types].xml): тоді це XLSX, не архів
  if (entries.some((f) => f.path === "[Content_Types].xml")) return { xlsx: fs.readFileSync(file.path), file: async () => null };
  const sheet = entries.find((f) => /\.xlsx$/i.test(f.path) && !path.basename(f.path).startsWith("~$"));
  const byPath = new Map(entries.map((f) => [normPath(f.path), f]));
  const find = (p) => {
    if (byPath.has(p)) return byPath.get(p);
    for (const [k, f] of byPath) if (k.endsWith("/" + p)) return f;       // архів перепакували разом із папкою
    return null;
  };
  return {
    xlsx: sheet ? await sheet.buffer() : null,
    file: async (p) => { const f = find(p); return f && f.uncompressedSize <= MAX_PHOTO_SIZE ? f.buffer() : null; },
  };
}
const dropUpload = (req) => { if (req.file?.path) fs.rm(req.file.path, { force: true }, () => {}); };

function sendXlsx(res, buf, title, asciiPrefix) {
  const day = kyivToday();
  res.set({ "Content-Type": XLSX, "Content-Disposition": contentDisposition(`${safeName(title, asciiPrefix)} - ${day}.xlsx`, `${asciiPrefix} - ${day}.xlsx`) });
  res.send(buf);
}

// Вкладка «Таблиці»
get("/tables", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const can = (p) => store.can(user, p);
  const linked = new Set(store.warehouseIds);
  const whs = store.netWarehouses.filter((w) => !w.is_store)
    .sort((a, b) => (linked.has(a.id) ? 0 : 1) - (linked.has(b.id) ? 0 : 1) || a.name.localeCompare(b.name, "uk"))
    .map((w) => ({ id: w.id, name: w.name, linked: linked.has(w.id) }));
  res.json({ ok: true, warehouses: whs, can_export: can("product_export"), can_import: can("product_import"),
    can_customers: can("customers"), can_customers_import: can("customer_add") || can("customer_edit"),
    can_look: store.isOwner(user) });    // вигляд таблиці товарів — налаштовує власник
});

// Товари: є фото — ZIP (таблиця + папка «фото» з оригіналами), немає — сама таблиця
get("/products/export", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_export" });
  const wh = whOf(store, req);
  const products = await loadProducts(db, { network_id: store.network_id });
  products.sort((a, b) => a.number - b.number);
  const photos = new Map();
  if (products.length) {
    for (const ph of await db("product_photos").whereIn("product_id", products.map((p) => p.id)).orderBy("id")) {
      photos.set(ph.product_id, [...(photos.get(ph.product_id) || []), ph]);
    }
  }
  const cats = new Map((await categoryTree(store.network_id)).map((c) => [c.id, c.path]));
  const { buf, files } = await buildProducts(products, wh, store.can(user, "see_cost"), photos, cats);
  await activity.log(db, store.id, user, "products.export", { count: products.length });
  const title = wh.is_store ? store.name : `${store.name} - ${wh.name}`;
  const have = files.filter(([, id, name]) => fs.existsSync(path.join(photoDir(id), name)));
  if (!have.length) return sendXlsx(res, buf, title, "products");
  // ZIP потоком: фото читаються з диска по одному, без стиснення (JPEG / PNG / WebP уже стиснуті)
  const day = kyivToday();
  res.set({ "Content-Type": "application/zip", "Content-Disposition": contentDisposition(`${safeName(title, "products")} - ${day}.zip`, `products - ${day}.zip`) });
  const zip = archiver("zip", { store: true });
  zip.on("error", (e) => { console.error("EBox: архів товарів:", e.message); res.destroy(e); });
  zip.pipe(res);
  zip.append(buf, { name: `${safeName(title, "products")}.xlsx` });
  for (const [name, id, file] of have) zip.file(path.join(photoDir(id), file), { name });
  await zip.finalize();
});

// Завантажити таблицю: артикул є — оновлюємо товар, немає — створюємо
post("stores.products_import", "/products/import", upload.single("file"), async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_import" });
  if (!req.file?.originalname) return badRequest(res, t("xlsx.no_file"));
  try { await importProducts(req, res, user, store); } finally { dropUpload(req); }
});
async function importProducts(req, res, user, store) {
  let up;
  try { up = await readUpload(req.file); } catch { return badRequest(res, t("xlsx.bad_file")); }
  if (!up.xlsx) return badRequest(res, t("xlsx.bad_file"));
  const catalog = await loadProducts(db, { network_id: store.network_id });
  const { rows, errors, images } = await parseProducts(up.xlsx, catalog);
  if (errors.length) {
    if (errors.length === 1) return badRequest(res, errors[0]);
    return badRequest(res, t("xlsx.has_errors"), { details: errors.slice(0, 20) });
  }
  if (!rows.length) return badRequest(res, t("xlsx.empty"));
  const wh = whOf(store, req);
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  const canAdd = store.can(user, "product_add"), canEdit = store.can(user, "product_edit"), seeCost = store.can(user, "see_cost");

  // Рядки, чий артикул уже зайнятий. Поки користувач не сказав, що з ними робити, нічого не пишемо.
  const clashes = rows.filter((r) => r.sku && bySku.has(r.sku));
  const action = String(req.body?.action || "");
  const picked = new Set(String(req.body?.selected || "").split(",").filter(Boolean));
  if (clashes.length && !["replace", "new", "skip"].includes(action)) {
    return res.json({ ok: true, needs_choice: true, new_count: rows.length - clashes.length, conflicts: clashes.map((r) => {
      const old = bySku.get(r.sku);
      return { sku: r.sku, name: r.name, price: formatMoney(r.sale_price || 0, r.sale_currency), qty: num(r.quantity || 0), unit: unitLabel(r.unit),
        old_name: old.name, old_price: formatMoney(old.sale_price, old.sale_currency), old_qty: num(qtyAt(old, wh.id)), old_unit: unitLabel(old.unit) };
    }) });
  }

  let created = 0, updated = 0, skipped = 0, recipesSet = 0, forbidden = false;
  const rowToProduct = new Map(), catCache = new Map(), supCache = new Map();
  const catsBefore = (await db("categories").where({ network_id: store.network_id }).count({ n: "id" }).first()).n;
  // постачальник за назвою (без регістру); немає — додаємо в довідник
  const supplierId = async (trx, name) => {
    const key = name.toLocaleLowerCase("uk");
    if (supCache.has(key)) return supCache.get(key);
    const all = await trx("suppliers").where({ network_id: store.network_id }).select("id", "name");
    let s = all.find((x) => x.name.toLocaleLowerCase("uk") === key);
    const id = s ? s.id : await insert(trx, "suppliers", { network_id: store.network_id, name, phone: "", email: "", note: "", created_at: nowSql() });
    supCache.set(key, id);
    return id;
  };
  try {
    await db.transaction(async (trx) => {
      const imported = [];
      const createdSkus = new Set();
      for (let row of rows) {
        let clash = row.sku ? bySku.get(row.sku) : null;
        if (clash) {
          const choice = picked.has(row.sku) ? action : "skip";      // не позначено — лишаємо як є
          if (choice === "skip") { skipped++; continue; }
          if (choice === "new") { row = { ...row, sku: await freeSku(trx, store.network_id) }; clash = null; }
        }
        let id;
        if (!clash) {
          if (!canAdd) throw Object.assign(new Error("forbidden"), { forbidden: true });
          const p = await insertProduct(trx, store.network_id, row.name, row.sku);
          id = p.id;
          bySku.set(p.sku, { ...p, is_recipe: false, unit: row.unit });
          created++; createdSkus.add(p.sku);
        } else {
          if (!canEdit) throw Object.assign(new Error("forbidden"), { forbidden: true });
          id = clash.id; updated++;
        }
        const willBeRecipe = (clash && clash.is_recipe) || !!row.recipe;
        const upd = { name: row.name, sale_price: sql2(row.sale_price), sale_currency: row.sale_currency, unit: row.unit, description: row.description };
        if (row.uktzed !== undefined) upd.uktzed = row.uktzed;
        if (row.market_price !== undefined) Object.assign(upd, { market_price: row.market_price === null ? null : sql2(row.market_price), market_currency: row.market_currency });
        if (row.code !== undefined) {
          upd.code = row.code;
          // той самий код уже в іншого товару (рядок став новим товаром) — не дублюємо
          if (upd.code && await trx("products").where({ network_id: store.network_id, code: upd.code }).whereNot("id", id).first()) upd.code = "";
        }
        if (row.excise !== undefined) upd.excise = row.excise && !willBeRecipe;
        if (row.plu !== undefined) {
          upd.plu = willBeRecipe ? null : row.plu;
          // той самий код ваг уже в іншого товару (наприклад, рядок став новим товаром) — не дублюємо
          if (upd.plu && await trx("products").where({ network_id: store.network_id, plu: upd.plu }).whereNot("id", id).first()) upd.plu = null;
        }
        if (seeCost && !willBeRecipe) Object.assign(upd, { purchase_price: sql2(row.purchase_price), purchase_currency: row.purchase_currency });
        // категорія за шляхом (бракує — створюється разом із підкатегоріями), характеристики, акція, бонуси
        if (row.category !== undefined) upd.category_id = row.category ? await categoryByPath(store.network_id, row.category, trx, catCache) : null;
        if (row.params !== undefined) upd.params = row.params.length ? JSON.stringify(row.params) : null;
        if (row.promo_mode !== undefined) Object.assign(upd, { promo_mode: row.promo_mode, promo_value: sql2(row.promo_value), promo_scope: row.promo_scope || "both", promo_from: row.promo_from, promo_to: row.promo_to });
        if (row.bonus_mode !== undefined) Object.assign(upd, { bonus_mode: row.bonus_mode, bonus_value: sql2(row.bonus_value) });
        await trx("products").where({ id }).update(upd);
        if (row.supplier !== undefined) await setProductSupplier(trx, store.network_id, id, row.supplier ? await supplierId(trx, row.supplier) : null);
        // ваговий товар без коду ваг — код призначаємо сам (як і в картці)
        if (!willBeRecipe && WEIGHT_UNITS.has(row.unit) && !(await trx("products").where({ id }).first("plu"))?.plu) {
          await trx("products").where({ id }).update({ plu: await nextPlu(trx, store.network_id) });
        }
        imported.push(id);
        rowToProduct.set(row._xlsx_row, { id });
        if (willBeRecipe) continue;                          // у виробу немає власного залишку
        // кількість і мінімум — у залишок обраного складу
        await setStockLevel(trx, id, wh.id, row.quantity, row.min_stock);
      }
      await refreshRecipes(trx, store, imported);
      // Склад виробів із рядків таблиці
      const byNum = new Map((await trx("products").where({ network_id: store.network_id }).select("id", "number", "sku")).map((p) => [p.number, p]));
      const bySkuNow = new Map([...byNum.values()].map((p) => [p.sku, p]));
      for (const r of rows) {
        if (!r.recipe || !rowToProduct.has(r._xlsx_row)) continue;
        const target = rowToProduct.get(r._xlsx_row);
        const prod = await trx("products").where({ id: target.id }).first();
        if (!canEdit && !createdSkus.has(prod.sku)) throw Object.assign(new Error("forbidden"), { forbidden: true });
        const comps = [];
        for (const [[kind, val], q] of r.recipe) {
          const comp = kind === "num" ? byNum.get(val) : bySkuNow.get(val);
          if (comp && comp.id !== prod.id) comps.push([comp, q]);
        }
        if (!comps.length) continue;
        await setRecipe(trx, prod.id, comps.map(([c, qty]) => ({ id: c.id, qty })));
        await trx("products").where({ id: prod.id }).update({ is_recipe: true, unit: WHOLE_UNITS.has(prod.unit) ? prod.unit : "pcs" });
        await recostRecipes(trx, store, [prod.id]);
        recipesSet++;
      }
      await activity.log(trx, store.id, user, "products.import", { created, updated });
    });
  } catch (e) {
    if (e.forbidden) forbidden = true; else throw e;
  }
  if (forbidden) return res.status(403).json({ ok: false, error: t("err.forbidden") });

  // Фото з архіву (колонка «Фото»): знайшли файли — вони заміняють фото товару в тому ж порядку
  let photos = 0;
  for (const row of rows) {
    const target = rowToProduct.get(row._xlsx_row);
    if (!target || !row.images?.length) continue;
    const bufs = [];
    for (const p of row.images) {
      const buf = await up.file(p);
      if (buf && imageExt(buf)) bufs.push(buf);
    }
    if (!bufs.length) continue;
    await db("product_photos").where({ product_id: target.id }).del();
    fs.rmSync(photoDir(target.id), { recursive: true, force: true });
    for (const buf of bufs) { await savePhoto(db, target.id, buf, imageExt(buf)); photos++; }
  }
  // Зображення, вбудовані в саму таблицю (вставлені в клітинки)
  for (const [r, list] of images) {
    const target = rowToProduct.get(r);
    if (!target) continue;
    for (const buf of list) { await savePhoto(db, target.id, buf, sniffExt(buf)); photos++; }
  }
  const newCats = (await db("categories").where({ network_id: store.network_id }).count({ n: "id" }).first()).n - catsBefore;
  let message = t("xlsx.done", { created, updated });
  if (newCats > 0) message += " · " + t("xlsx.cats_added", { count: newCats });
  if (recipesSet) message += " · " + t("xlsx.recipes_done", { count: recipesSet });
  if (skipped) message += " · " + t("xlsx.skipped", { count: skipped });
  if (photos) message += " · " + t("xlsx.photos_added", { count: photos });
  res.json({ ok: true, message });
}

get("/customers/export", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "customers" });
  const items = (await db("customers").where({ network_id: store.network_id }).orderBy("id")).map(customerFromRow);
  const buf = await buildCustomers(items);
  await activity.log(db, store.id, user, "customers.export", { count: items.length });
  sendXlsx(res, buf, `${store.name} - ${t("nav.customers")}`, "customers");
});

// Клієнти з таблиці: телефон уже є — оновлюємо ПІБ і нотатку (і бонуси, якщо є право), немає — додаємо
post("stores.customers_import", "/customers/import", upload.single("file"), async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: ["customer_add", "customer_edit"] });
  if (!req.file?.originalname) return badRequest(res, t("xlsx.no_file"));
  let up;
  try { up = await readUpload(req.file); } catch { up = { xlsx: null }; } finally { dropUpload(req); }
  if (!up.xlsx) return badRequest(res, t("xlsx.bad_file"));
  const { rows, errors } = await parseCustomers(up.xlsx);
  if (errors.length) return badRequest(res, errors.length > 1 ? t("xlsx.has_errors") : errors[0], { details: errors.slice(0, 20) });
  if (!rows.length) return badRequest(res, t("tables.no_customers"));
  const canAdd = store.can(user, "customer_add"), canEdit = store.can(user, "customer_edit"), canBonus = store.can(user, "bonus_balance");
  const n = { created: 0, updated: 0, skipped: 0 };
  await db.transaction(async (trx) => {
    for (const r of rows) n[await upsertCustomer(trx, store.network_id, r, { add: canAdd, edit: canEdit, bonus: canBonus })]++;
    await activity.log(trx, store.id, user, "customers.import", { created: n.created, updated: n.updated });
  });
  let message = t("tables.customers_done", n);
  if (n.skipped) message += " · " + t("xlsx.skipped", { count: n.skipped });
  res.json({ ok: true, message });
});

export default router;
