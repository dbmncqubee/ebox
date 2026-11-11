// Налаштування магазину → «Таблиці» → «Перенести з іншої програми» (1С, BAS…): товари з цінами й залишками по складах,
// постачальники, клієнти. Три кроки: файл → перевірка (що знайшлося, зіставлення колонок можна поправити) → перенесення.
// Розібраний файл тримаємо в пам'яті сервера 1 годину (за токеном), щоб не завантажувати його на кожну зміну зіставлення.
import crypto from "node:crypto";
import multer from "multer";
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, badRequest, fail } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { sql2, formatMoney, num, uaNum } from "../../lib/money.js";
import { upsertCustomer } from "../../lib/customers.js";
import { lookup } from "../../lib/crypto.js";
import { formatPhone } from "../../../../shared/phones.js";
import * as activity from "../../lib/activity.js";
import { refreshRecipes, nextPlu, insertProduct, setStockLevel } from "../../lib/productForm.js";
import { supplierName, setProductSupplier } from "../../lib/suppliers.js";
import { categoryByPath } from "../../services/categories.js";
import { guard } from "../../services/billing/access.js";
import { readTable, detect, columnsOf, extract, dedupeCustomers, fieldsOf } from "../../lib/migrate.js";
import { WEIGHT_UNITS } from "../../../../shared/scale.js";
import { imageExt, savePhoto, MAX_PHOTO_SIZE } from "../../lib/photos.js";

const { router, post } = namedRouter();
// defParamCharset: назви файлів кирилицею («Остатки.xlsx») — без «кракозябр»
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 }, defParamCharset: "utf8" });

const TTL = 60 * 60 * 1000;
const cache = new Map();          // токен → {at, user, store, kind, file, sheets}
function remember(entry) {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > TTL) cache.delete(k);
  while (cache.size >= 30) cache.delete(cache.keys().next().value);
  const token = crypto.randomBytes(16).toString("hex");
  cache.set(token, { ...entry, at: now });
  return token;
}
function recall(req, store, user) {
  const e = cache.get(String(req.body?.token || ""));
  if (!e || e.store !== store.id || e.user !== user.id) fail(400, t("mig.err_expired"));
  e.at = Date.now();
  return e;
}

const KIND_PERM = { products: { perm: "product_import" }, customers: { anyOf: ["customer_add", "customer_edit"] } };
const kindOf = (v) => (v === "customers" ? "customers" : "products");

// зіставлення з клієнта: {поле: номер колонки}, лише відомі поля й колонки
function cleanMap(raw, kind, width) {
  const known = new Set(fieldsOf(kind).map((d) => d.f));
  const map = {};
  for (const [f, c] of Object.entries(raw || {})) {
    const n = Number(c);
    if (known.has(f) && c !== "" && c !== null && Number.isInteger(n) && n >= 0 && n < width) map[f] = n;
  }
  return map;
}
// аркуш, обраний на сторінці (або перший)
const sheetIndex = (e, v) => Math.min(Math.max(0, Number(v) || 0), e.sheets.length - 1);
// чи можна створювати склади (право й тариф)
const canCreateWh = async (store, user) => store.can(user, "warehouse_manage") && !(await guard("stores.warehouse_create", user, store.id));
const nameKey = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
// картинки з рядка товару в xlsx (у рядку може бути кілька) — лише справжні фото, до 5
const PHOTOS_PER_PRODUCT = 5;
const photosOf = (sheet, it) => (sheet.images?.get(it.row - 1) || []).filter((b) => b.length <= MAX_PHOTO_SIZE && imageExt(b)).slice(0, PHOTOS_PER_PRODUCT);

// Склад за назвою з файлу: склад мережі, сам магазин або новий (якщо можна створювати склади)
function warehouseIndex(store) {
  const idx = new Map();
  for (const w of store.netWarehouses) {
    if (w.is_store) {
      for (const sid of w.store_ids) { const s = store.netStores.find((x) => x.id === sid); if (s) idx.set(nameKey(s.name), w); }
    } else idx.set(nameKey(w.name), w);
  }
  return idx;
}

// Що вийде: розібрані рядки, скільки нових / оновиться, помилки й приклад
async function previewPayload(token, e, store, user, sel) {
  const sheets = e.sheets;
  const si = sheetIndex(e, sel.sheet);
  const rows = sheets[si].rows;
  let header, map;
  if (sel.header === undefined || sel.header === null || sel.header === "") ({ header, map } = detect(rows, e.kind));
  else {
    header = Math.min(Math.max(0, Number(sel.header) || 0), Math.max(0, rows.length - 1));
    map = sel.map ? cleanMap(sel.map, e.kind, 200) : detect([rows[header]], e.kind).map;
  }
  const ex = extract(rows, header, map, e.kind);
  if (e.kind === "customers") dedupeCustomers(ex);
  const req = fieldsOf(e.kind).find((d) => d.req)?.f;
  const out = {
    ok: true, token, kind: e.kind, file: e.file, sheets: sheets.map((s) => s.name), sheet: si, header,
    head_rows: rows.slice(0, 40).map((r, i) => ({ i, text: r.map((c) => String(c ?? "").trim()).filter(Boolean).slice(0, 5).join(" · ").slice(0, 90) }))
      .filter((r) => r.text),
    columns: columnsOf(rows, header), map,
    fields: fieldsOf(e.kind).map((d) => ({ f: d.f, label: t(`mig.f.${d.f}`), req: !!d.req })),
    missing: req && !(req in map) ? t("mig.f." + req) : null,
    skipped: ex.skipped, warnings: ex.warnings, errors: ex.errors.slice(0, 30), error_count: ex.errors.length,
  };
  let exists;
  if (e.kind === "products") {
    // для «вже є» потрібні лише артикул і назва — без повного завантаження каталогу
    const catalog = await db("products").where({ network_id: store.network_id }).select("sku", "name");
    const bySku = new Set(catalog.map((p) => p.sku)), byName = new Set(catalog.map((p) => nameKey(p.name)));
    exists = (it) => (it.sku && bySku.has(it.sku)) || byName.has(nameKey(it.name));
    const seeCost = store.can(user, "see_cost");
    out.sample = ex.items.slice(0, 8).map((it) => ({
      name: it.name, sku: it.sku, unit: unitLabel(it.unit), exists: exists(it),
      sale: it.sale_price !== null ? formatMoney(it.sale_price, it.sale_currency) : "", purchase: seeCost && it.purchase_price !== null ? formatMoney(it.purchase_price, it.purchase_currency) : "",
      qty: it.stock.filter((s) => s.qty !== null).map((s) => `${num(s.qty).replace(".", ",")} ${unitLabel(it.unit)}${s.name ? ` · ${s.name}` : ""}`).join("; "),
    }));
    // склади з файлу: які вже є, які будуть нові
    const idx = warehouseIndex(store);
    const names = new Map();
    for (const it of ex.items) for (const s of it.stock) if (s.name) names.set(nameKey(s.name), s.name);
    const canCreate = await canCreateWh(store, user);
    out.warehouses = [...names.entries()].map(([k, n]) => ({ name: n, exists: idx.has(k), will_create: !idx.has(k) && canCreate }));
    out.targets = [store.primaryWarehouse, ...store.netWarehouses.filter((w) => !w.is_store)].filter(Boolean)
      .map((w) => ({ id: w.id, name: w.is_store ? `${store.name} · ${t("mig.store_itself")}` : w.name }));
    out.see_cost = seeCost;
    out.photos = ex.items.filter((it) => photosOf(sheets[si], it).length).length;
  } else {
    const phones = new Set((await db("customers").where({ network_id: store.network_id }).select("phone")).map((c) => c.phone));
    exists = (c) => phones.has(lookup(c.phone));
    out.sample = ex.items.slice(0, 8).map((c) => ({ phone: formatPhone(c.phone), name: [c.last_name, c.first_name, c.middle_name].filter(Boolean).join(" "),
      bonus: c.bonus_balance !== null ? uaNum(c.bonus_balance) : "", note: c.note, exists: exists(c) }));
  }
  out.total = ex.items.length;
  out.update = ex.items.filter(exists).length;
  out.create = out.total - out.update;
  return out;
}

// 1) файл → токен і перший погляд (рядок заголовків і колонки знайдено автоматично)
post("stores.migrate_preview", "/migrate/file", upload.single("file"), async (req, res) => {
  const user = requireUser(req);
  const kind = kindOf(req.body?.kind);
  const store = await getStore(req, KIND_PERM[kind]);
  if (!req.file?.buffer) return badRequest(res, t("xlsx.no_file"));
  const read = await readTable(req.file.buffer, req.file.originalname || "");
  if (read.error) return badRequest(res, read.error);
  // аркуш, де знайшлося найбільше: у книзі 1С бувають службові аркуші
  let best = 0, bestScore = -1;
  read.sheets.forEach((s, i) => { const d = detect(s.rows, kind); const n = Object.keys(d.map).length + ("name" in d.map ? 2 : 0); if (n > bestScore) { bestScore = n; best = i; } });
  const token = remember({ user: user.id, store: store.id, kind, file: req.file.originalname || "", sheets: read.sheets });
  res.json(await previewPayload(token, cache.get(token), store, user, { sheet: best }));
});

// 2) інший аркуш / рядок заголовків / зіставлення колонок → перерахувати
post("stores.migrate_preview", "/migrate/preview", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const e = recall(req, store, user);
  await getStore(req, KIND_PERM[e.kind]);
  res.json(await previewPayload(req.body.token, e, store, user, req.body));
});

// 3) перенести
post("stores.migrate_products", "/migrate/products", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "product_import" });
  const e = recall(req, store, user);
  if (e.kind !== "products") return badRequest(res, t("err.bad_request"));
  const sheet = e.sheets[sheetIndex(e, req.body.sheet)], rows = sheet.rows;
  const header = Math.max(0, Number(req.body.header) || 0);
  const map = cleanMap(req.body.map, "products", 200);
  if (!("name" in map)) return badRequest(res, t("mig.err_need", { field: t("mig.f.name") }));
  const ex = extract(rows, header, map, "products");
  if (!ex.items.length) return badRequest(res, t("mig.err_nothing"));
  const mode = req.body.existing === "skip" ? "skip" : "update";
  const target = store.warehouse(req.body.target ? Number(req.body.target) : null);
  const canAdd = store.can(user, "product_add"), canEdit = store.can(user, "product_edit"), seeCost = store.can(user, "see_cost");
  const canWh = await canCreateWh(store, user);
  const stats = { created: 0, updated: 0, skipped: 0, warehouses: 0, suppliers: 0, stock: 0, photos: 0 };
  const withPhotos = [];                 // [id товару, [картинки]] — фото пишемо після транзакції (це файли на диску)

  await db.transaction(async (trx) => {
    const catalog = await trx("products").where({ network_id: store.network_id }).select("id", "sku", "name", "plu", "is_recipe");
    const bySku = new Map(catalog.map((p) => [p.sku, p])), byName = new Map();
    for (const p of catalog) if (!byName.has(nameKey(p.name))) byName.set(nameKey(p.name), p);
    const whIdx = warehouseIndex(store);
    const suppliers = new Map((await trx("suppliers").where({ network_id: store.network_id })).map((s) => [nameKey(s.name), s.id]));
    const touched = [];

    const warehouseFor = async (name) => {
      if (!name) return target;
      const k = nameKey(name);
      if (whIdx.has(k)) return whIdx.get(k);
      if (!canWh) return target;                                      // створювати склади не можна — у обраний
      const id = await insert(trx, "warehouses", { network_id: store.network_id, name: name.slice(0, 120), address: "", is_store: false, created_at: nowSql() });
      await insert(trx, "store_warehouses", { store_id: store.id, warehouse_id: id });
      const w = { id, name, is_store: false, store_ids: [store.id] };
      whIdx.set(k, w); stats.warehouses++;
      await activity.log(trx, store.id, user, "warehouse.add", { name });
      return w;
    };
    const catCache = new Map();
    const catsBefore = (await trx("categories").where({ network_id: store.network_id }).count({ n: "id" }).first()).n;
    const supplierFor = async (name) => {
      const n = supplierName(name);
      if (!n) return null;
      const k = nameKey(n);
      if (!suppliers.has(k)) {
        suppliers.set(k, await insert(trx, "suppliers", { network_id: store.network_id, name: n, phone: "", email: "", note: "", created_at: nowSql() }));
        stats.suppliers++;
      }
      return suppliers.get(k);
    };

    for (const it of ex.items) {
      let p = (it.sku && bySku.get(it.sku)) || byName.get(nameKey(it.name));
      if (p && (mode === "skip" || !canEdit)) { stats.skipped++; continue; }
      if (!p && !canAdd) { stats.skipped++; continue; }
      const upd = { name: it.name, unit: it.unit };
      if (it.sale_price !== null) upd.sale_price = sql2(it.sale_price), upd.sale_currency = it.sale_currency;
      if (seeCost && it.purchase_price !== null) upd.purchase_price = sql2(it.purchase_price), upd.purchase_currency = it.purchase_currency;
      if (it.uktzed) upd.uktzed = it.uktzed;
      if (it.description) upd.description = it.description;
      // код товару — з артикула іншої програми, якщо в мережі його ще немає в іншого товару
      if (it.own_code && !(await trx("products").where({ network_id: store.network_id, code: it.own_code }).modify((q) => { if (p) q.whereNot("id", p.id); }).first("id"))) upd.code = it.own_code;
      // категорія з таблиці (і її підкатегорії) — бракує, створюємо
      if (it.category) upd.category_id = await categoryByPath(store.network_id, it.category, trx, catCache);
      if (!p) {
        const { id, sku } = await insertProduct(trx, store.network_id, it.name, it.sku && !bySku.has(it.sku) ? it.sku : "");
        p = { id, sku, name: it.name, plu: null, is_recipe: false };
        bySku.set(sku, p); byName.set(nameKey(it.name), p);
        stats.created++;
      } else {
        if (p.is_recipe) delete upd.unit;                              // у виробу одиниця й собівартість — свої
        stats.updated++;
      }
      await trx("products").where({ id: p.id }).update(upd);
      // ваговий товар — код на вагах, як і при створенні в картці
      if (!p.is_recipe && WEIGHT_UNITS.has(it.unit) && !p.plu) {
        p.plu = await nextPlu(trx, store.network_id);
        await trx("products").where({ id: p.id }).update({ plu: p.plu });
      }
      const sup = it.supplier ? await supplierFor(it.supplier) : null;
      if (sup) await setProductSupplier(trx, store.network_id, p.id, sup);
      touched.push(p.id);
      const pics = photosOf(sheet, it);
      if (pics.length) withPhotos.push([p.id, pics]);
      if (p.is_recipe) continue;
      for (const s of it.stock) if (await setStockLevel(trx, p.id, (await warehouseFor(s.name)).id, s.qty, s.min)) stats.stock++;
    }
    stats.categories = (await trx("categories").where({ network_id: store.network_id }).count({ n: "id" }).first()).n - catsBefore;
    await refreshRecipes(trx, store, touched);
    await activity.log(trx, store.id, user, "products.import", { created: stats.created, updated: stats.updated });
  });

  // фото з файлу — лише товарам, у яких фото ще немає (повторне перенесення не дублює їх)
  for (let i = 0; i < withPhotos.length; i += 500) {
    const part = withPhotos.slice(i, i + 500);
    const has = new Set((await db("product_photos").whereIn("product_id", part.map(([id]) => id)).select("product_id")).map((r) => r.product_id));
    for (const [id, pics] of part) {
      if (has.has(id)) continue;
      for (const buf of pics) { await savePhoto(db, id, buf, imageExt(buf)); stats.photos++; }
    }
  }

  const parts = [t("xlsx.done", { created: stats.created, updated: stats.updated })];
  if (stats.photos) parts.push(t("xlsx.photos_added", { count: stats.photos }));
  if (stats.warehouses) parts.push(t("mig.done_wh", { count: stats.warehouses }));
  if (stats.suppliers) parts.push(t("mig.done_sup", { count: stats.suppliers }));
  if (stats.categories > 0) parts.push(t("xlsx.cats_added", { count: stats.categories }));
  if (stats.skipped) parts.push(t("xlsx.skipped", { count: stats.skipped }));
  if (ex.errors.length) parts.push(t("mig.done_errors", { count: ex.errors.length }));
  res.json({ ok: true, message: parts.join(" · "), stats, errors: ex.errors.length });
});

post("stores.customers_import", "/migrate/customers", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: ["customer_add", "customer_edit"] });
  const e = recall(req, store, user);
  if (e.kind !== "customers") return badRequest(res, t("err.bad_request"));
  const rows = e.sheets[sheetIndex(e, req.body.sheet)].rows;
  const map = cleanMap(req.body.map, "customers", 200);
  if (!("phone" in map)) return badRequest(res, t("mig.err_need", { field: t("mig.f.phone") }));
  const ex = dedupeCustomers(extract(rows, Math.max(0, Number(req.body.header) || 0), map, "customers"));
  if (!ex.items.length) return badRequest(res, t("mig.err_nothing"));
  const mode = req.body.existing === "skip" ? "skip" : "update";
  const canAdd = store.can(user, "customer_add"), canEdit = store.can(user, "customer_edit"), canBonus = store.can(user, "bonus_balance");
  const n = { created: 0, updated: 0, skipped: 0 };
  const can = { add: canAdd, edit: canEdit && mode === "update", bonus: canBonus };
  await db.transaction(async (trx) => {
    for (const c of ex.items) n[await upsertCustomer(trx, store.network_id, c, can)]++;
    await activity.log(trx, store.id, user, "customers.import", { created: n.created, updated: n.updated });
  });
  const parts = [t("tables.customers_done", n)];
  if (n.skipped) parts.push(t("xlsx.skipped", { count: n.skipped }));
  if (ex.skipped.no_phone) parts.push(t("mig.done_no_phone", { count: ex.skipped.no_phone }));
  res.json({ ok: true, message: parts.join(" · ") });
});

export default router;
