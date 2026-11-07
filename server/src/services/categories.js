// Категорії товарів мережі — дерево, як групи на Prom: категорія може мати підкатегорії (parent_id), товар — в одній
// категорії або без неї. Назви в межах одного батька не повторюються. Видалили категорію — її підкатегорії й товари
// переходять на рівень вище (нічого не губиться).
import { db, insert, nowSql } from "../db.js";
import { t } from "../lib/i18n.js";

const MAX_DEPTH = 6;
const clean = (s) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
const same = (a, b) => a.toLocaleLowerCase("uk") === b.toLocaleLowerCase("uk");

// Дерево категорій мережі одним списком у порядку показу: батько, далі його підкатегорії (за абеткою).
// Кожна: {id, name, parent_id, path («Авто / Мастила»), depth (0 — верхній рівень), n — товарів у ній самій}
export async function categoryTree(networkId, trx = db) {
  const rows = await trx("categories").where({ network_id: networkId }).select("id", "name", "parent_id");
  const counts = new Map((await trx("products").where({ network_id: networkId }).whereNotNull("category_id")
    .groupBy("category_id").select("category_id").count({ n: "id" })).map((r) => [r.category_id, Number(r.n)]));
  // + товари, у яких ця категорія — додаткова
  for (const r of await trx("product_categories as pc").join("products as p", "p.id", "pc.product_id").where("p.network_id", networkId)
    .groupBy("pc.category_id").select("pc.category_id").count({ n: "pc.id" })) counts.set(r.category_id, (counts.get(r.category_id) || 0) + Number(r.n));
  const ids = new Set(rows.map((r) => r.id));
  const kids = new Map();
  for (const r of rows) {
    const p = r.parent_id && ids.has(r.parent_id) ? r.parent_id : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(r);
  }
  const out = [];
  const walk = (parent, path, depth) => {
    for (const r of (kids.get(parent) || []).sort((a, b) => a.name.localeCompare(b.name, "uk"))) {
      const full = path ? `${path} / ${r.name}` : r.name;
      out.push({ id: r.id, name: r.name, parent_id: parent, path: full, depth, n: counts.get(r.id) || 0 });
      if (depth < MAX_DEPTH * 2) walk(r.id, full, depth + 1);
    }
  };
  walk(null, "", 0);
  return out;
}

// Категорія і всі її підкатегорії (id)
export function withDescendants(tree, id) {
  const out = new Set([id]);
  for (const c of tree) if (c.parent_id && out.has(c.parent_id)) out.add(c.id);   // tree — батьки раніше за дітей
  return out;
}

// Умова «товар у будь-якій з категорій cats» — за основною категорією або за додатковою (product_categories)
export function whereInCategories(q, cats, col = "products") {
  return q.where((w) => w.whereIn(`${col}.category_id`, cats)
    .orWhereIn(`${col}.id`, db("product_categories").whereIn("category_id", cats).select("product_id")));
}
// Додаткові категорії товарів: Map(product_id → [category_id, …]) у порядку, як їх додали
export async function extraCategories(ids, trx = db) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 1000) {
    for (const r of await trx("product_categories").whereIn("product_id", ids.slice(i, i + 1000)).orderBy("position").orderBy("id").select("product_id", "category_id")) {
      if (!out.has(r.product_id)) out.set(r.product_id, []);
      out.get(r.product_id).push(r.category_id);
    }
  }
  return out;
}
export async function setExtraCategories(trx, productId, ids) {
  await trx("product_categories").where({ product_id: productId }).del();
  let position = 0;
  for (const category_id of ids) await trx("product_categories").insert({ product_id: productId, category_id, position: position++ });
}

// Створити / змінити: {name, parent_id}. Повертає {errors} або {category}.
export async function saveCategory(networkId, body, id = null, trx = db) {
  const name = clean(body.name);
  const parentId = body.parent_id ? Number(body.parent_id) : null;
  const tree = await categoryTree(networkId, trx);
  const errors = {};
  if (!name) errors.name = [t("err.required")];
  const parent = parentId ? tree.find((c) => c.id === parentId) : null;
  if (parentId && !parent) errors.parent_id = [t("cat.err_parent")];
  if (id && parent && withDescendants(tree, id).has(parentId)) errors.parent_id = [t("cat.err_cycle")];
  if (parent && parent.depth + 1 >= MAX_DEPTH) errors.parent_id = [t("cat.err_deep", { n: MAX_DEPTH })];
  if (!errors.name && tree.some((c) => c.id !== id && (c.parent_id || null) === parentId && same(c.name, name))) errors.name = [t("cat.err_taken")];
  if (Object.keys(errors).length) return { errors };
  if (id) await trx("categories").where({ id, network_id: networkId }).update({ name, parent_id: parentId });
  else id = await insert(trx, "categories", { network_id: networkId, parent_id: parentId, name, created_at: nowSql() });
  return { category: (await categoryTree(networkId, trx)).find((c) => c.id === id) };
}

// Видалити: підкатегорії й товари — до батька (або на верхній рівень / без категорії)
export async function deleteCategory(networkId, id, trx = db) {
  const c = await trx("categories").where({ id, network_id: networkId }).first();
  if (!c) return false;
  await trx("categories").where({ network_id: networkId, parent_id: id }).update({ parent_id: c.parent_id || null });
  await trx("products").where({ network_id: networkId, category_id: id }).update({ category_id: c.parent_id || null });
  await trx("product_categories").where({ category_id: id }).del();          // додаткова категорія просто зникає з товару
  await trx("categories").where({ id }).del();
  return true;
}

// Категорія товару з картки: "" — без категорії; інша мережа чи неіснуюча — помилка
export async function categoryIdOf(networkId, value, trx = db) {
  if (value === "" || value === null || value === undefined) return { id: null };
  const c = await trx("categories").where({ id: Number(value), network_id: networkId }).first("id");
  return c ? { id: c.id } : { error: true };
}

// Категорія за шляхом із таблиці: «Авто / Мастила / Моторні» (роздільник — «/», «>» або «»»). Бракує якоїсь ланки —
// створюємо її під попередньою (нові категорії й підкатегорії з таблиці з'являються самі). cache — Map(шлях → id) на
// одне завантаження, щоб не шукати те саме в базі для кожного рядка. Повертає id останньої ланки.
export const splitCategoryPath = (path) => String(path ?? "").split(/\s*(?:\/|>|»|\\)\s*/).map(clean).filter(Boolean).slice(0, MAX_DEPTH);
export async function categoryByPath(networkId, path, trx = db, cache = new Map()) {
  const parts = splitCategoryPath(path);
  let parent = null, key = "";
  for (const name of parts) {
    key += "/" + name.toLocaleLowerCase("uk");
    if (cache.has(key)) { parent = cache.get(key); continue; }
    const kids = await trx("categories").where({ network_id: networkId }).where((q) => (parent ? q.where("parent_id", parent) : q.whereNull("parent_id"))).select("id", "name");
    const found = kids.find((c) => same(c.name, name));
    parent = found ? found.id : await insert(trx, "categories", { network_id: networkId, parent_id: parent, name, created_at: nowSql() });
    cache.set(key, parent);
  }
  return parent;
}
