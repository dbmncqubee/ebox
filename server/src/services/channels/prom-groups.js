// Категорії EBox ↔ групи на сайті Prom.
//
// Що відомо про Prom:
//  • API групи лише показує (/groups/list) — окремого запиту «створити групу» немає;
//  • у файлі товарів (YML) група задається блоком <categories> угорі файлу, а кожен товар — своїм <categoryId>;
//  • Prom впізнає групу за її номером у файлі; групу, якої не впізнав, створює сам (з назвою й місцем із файлу) — але
//    лише разом із товарами: файл без товарів Prom не імпортує.
// Тож групи Prom і категорії EBox — пари:
//  • у EBox — лише ваші категорії; syncTree знаходить кожній її групу на Prom за назвою й місцем; групи Prom, яких у EBox
//    немає, видно лише у вікні Prom (promTree), і категорією група стає, коли в неї переносять товари (adoptGroup);
//  • категорія, створена в EBox, іде у файл зі своїм номером «c<id>» разом із першими товарами в ній — Prom створює
//    групу, а наступний syncTree прив'язує її (prom_id) — далі EBox пише у файл той самий номер, і Prom щоразу її впізнає;
//  • товар іде в групу своєї категорії; без категорії — у «Товари з EBox»;
//  • після імпорту EBox звіряє, у яку групу Prom поклав кожен товар, і показує, якщо не в ту.
import crypto from "node:crypto";
import { db, insert, nowSql } from "../../db.js";
import { t } from "../../lib/i18n.js";
import { categoryTree } from "../categories.js";

// «Товари з EBox» — група для товарів без категорії (сталий номер: Prom щоразу впізнає ту саму групу, без копій)
export const DEFAULT_CAT = String(100000 + (parseInt(crypto.createHash("sha1").update("товари з ebox").digest("hex").slice(0, 8), 16) % 899999));
const same = (a, b) => String(a).toLocaleLowerCase("uk") === String(b).toLocaleLowerCase("uk");

// Групи Prom — кеш на хвилину (вікно товарів питає їх часто)
const cache = new Map();
async function promGroups(acc, api, { fresh = false } = {}) {
  const c = cache.get(acc.id);
  if (!fresh && c && Date.now() - c.at < 60000) return c.list;
  const list = await api.groups();
  cache.set(acc.id, { at: Date.now(), list });
  return list;
}

// Коренева група сайту — та, у якій лежать решта груп (у неї товари не кладемо, категорією вона не стає). На Prom вона
// одна на верхньому рівні («Коренева група»), навіть коли інших груп ще немає.
const ROOT_NAMES = /^(коренева|корнева|корневая|root)\b/i;
function rootOf(prom, byId) {
  const tops = prom.filter((g) => !g.parent || !byId.has(g.parent));
  if (tops.length === 1 && (prom.some((g) => g.parent === tops[0].id) || ROOT_NAMES.test(tops[0].name.trim()))) return tops[0].id;
  return tops.find((g) => ROOT_NAMES.test(g.name.trim()))?.id || "";
}

// Дерево груп Prom: { root, byId, isTop, depth, skip } — skip: коренева й «Товари з EBox» (з підгрупами)
function promShape(prom) {
  const byId = new Map(prom.map((g) => [g.id, g]));
  const root = rootOf(prom, byId);
  const isTop = (g) => !g.parent || g.parent === root || !byId.has(g.parent);
  const depth = (g) => { let d = 0; for (let x = g; x && !isTop(x) && d < 20; x = byId.get(x.parent)) d++; return d; };
  const fallback = t("ch.exp_group_default");
  const skip = new Set(root ? [root] : []);
  for (const g of [...prom].sort((a, b) => depth(a) - depth(b))) {
    if (g.id === root) continue;
    if ((isTop(g) && same(g.name.trim(), fallback)) || (!isTop(g) && skip.has(g.parent))) skip.add(g.id);
  }
  return { root, byId, isTop, depth, skip };
}

// Звести дерево: категорія EBox і група Prom з тією самою назвою на тому самому місці — пара (зв'язок). Групи Prom
// категоріями EBox самі не стають: у EBox — лише ваші категорії; група Prom стає категорією, коли в неї переносять товари
// (adoptGroup). Нічого не видаляє: категорія EBox, якої немає на Prom, з'явиться там з першими своїми товарами.
export async function syncTree(acc, api, opts = {}) {
  const prom = await promGroups(acc, api, opts);
  const { root, byId, isTop, depth, skip } = promShape(prom);
  // групу видалили на Prom — зв'язок з нею забуваємо (номер у файлі лишається: Prom створить групу знову)
  const links = await db("category_links").where({ account_id: acc.id });
  for (const l of links) if (l.prom_id && (!byId.has(l.prom_id) || l.prom_id === root)) { await db("category_links").where({ id: l.id }).update({ prom_id: "" }); l.prom_id = ""; }
  const cats = await db("categories").where({ network_id: acc.network_id }).select("id", "name", "parent_id");
  const catIds = new Set(cats.map((c) => c.id));
  const linkOf = new Map(links.filter((l) => catIds.has(l.category_id)).map((l) => [l.category_id, l]));
  const catOf = new Map([...linkOf.values()].filter((l) => l.prom_id).map((l) => [l.prom_id, l.category_id]));
  for (const g of prom.filter((x) => !skip.has(x.id)).sort((a, b) => depth(a) - depth(b))) {
    if (catOf.has(g.id)) continue;
    const parent = isTop(g) ? null : catOf.get(g.parent);
    if (!isTop(g) && !parent) continue;                                   // батько — не категорія EBox
    const cat = cats.find((c) => (c.parent_id || null) === parent && same(c.name, g.name) && !linkOf.get(c.id)?.prom_id);
    if (cat) { await link(acc, cat.id, g.id, linkOf); catOf.set(g.id, cat.id); }
  }
  await legacyRefs(acc, prom, catOf);
  return { root, count: prom.length, prom, catOf, skip, isTop };
}

async function link(acc, categoryId, promId, linkOf) {
  const l = linkOf.get(categoryId);
  if (l) { await db("category_links").where({ id: l.id }).update({ prom_id: promId }); l.prom_id = promId; return; }
  const row = { account_id: acc.id, category_id: categoryId, file_id: promId, prom_id: promId };
  row.id = await insert(db, "category_links", row);
  linkOf.set(categoryId, row);
}

// Групу Prom обрали для товарів — вона (і батьківські групи, яких ще немає в EBox) стає категорією EBox. Повертає id
// категорії або null (такої групи на Prom немає).
export async function adoptGroup(acc, api, promId) {
  const { prom, catOf, skip, isTop } = await syncTree(acc, api);
  const byId = new Map(prom.map((g) => [g.id, g]));
  if (!byId.has(promId) || skip.has(promId)) return null;
  const chain = [];
  for (let g = byId.get(promId); g && !catOf.has(g.id) && chain.length < 20; g = isTop(g) ? null : byId.get(g.parent)) chain.unshift(g);
  const links = await db("category_links").where({ account_id: acc.id });
  const linkOf = new Map(links.map((l) => [l.category_id, l]));
  for (const g of chain) {
    const parent = isTop(g) ? null : catOf.get(g.parent) ?? null;
    const twin = await db("categories").where({ network_id: acc.network_id, parent_id: parent }).select("id", "name");
    let id = twin.find((c) => same(c.name, g.name) && !linkOf.get(c.id)?.prom_id)?.id;
    id ??= await insert(db, "categories", { network_id: acc.network_id, parent_id: parent, name: g.name.slice(0, 120), source: "prom", created_at: nowSql() });
    await link(acc, id, g.id, linkOf);
    catOf.set(g.id, id);
  }
  return catOf.get(promId) ?? null;
}

// Категорії для вікна Prom: категорії EBox і групи Prom, яких у EBox ще немає (id «p<номер>», prom: true), — одним
// деревом (група Prom усередині пов'язаної категорії — її підпункт). Кожен: {id, name, parent_id, path, depth, n, prom}
export async function promTree(acc, api, opts = {}) {
  let shape = null;
  try { shape = await syncTree(acc, api, opts); } catch (e) { if (!opts.soft) throw e; }
  const tree = await categoryTree(acc.network_id);
  const nodes = tree.map((c) => ({ id: c.id, name: c.name, parent: c.parent_id ?? null, n: c.n, prom: false }));
  if (shape) {
    for (const g of shape.prom) {
      if (shape.skip.has(g.id) || shape.catOf.has(g.id)) continue;
      const parent = shape.isTop(g) ? null : shape.catOf.get(g.parent) ?? `p${g.parent}`;
      nodes.push({ id: `p${g.id}`, name: g.name, parent, n: 0, prom: true });
    }
  }
  const ids = new Set(nodes.map((x) => String(x.id)));
  const kids = new Map();
  for (const x of nodes) {
    const p = x.parent !== null && ids.has(String(x.parent)) ? String(x.parent) : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(x);
  }
  const out = [];
  const walk = (parent, path, depth) => {
    for (const x of (kids.get(parent) || []).sort((a, b) => a.prom - b.prom || a.name.localeCompare(b.name, "uk"))) {
      const full = path ? `${path} / ${x.name}` : x.name;
      out.push({ id: x.id, name: x.name, parent_id: parent === null ? null : /^\d+$/.test(parent) ? Number(parent) : parent, path: full, depth, n: x.n, prom: x.prom });
      if (depth < 14) walk(String(x.id), full, depth + 1);
    }
  };
  walk(null, "", 0);
  return out;
}

// Попередня версія: товар ішов у групу Prom за її номером (channel_exports.group_ref = «p:<номер>») → категорія товару
let legacyCol = null;
async function legacyRefs(acc, prom, catOf) {
  legacyCol ??= await db.schema.hasColumn("channel_exports", "group_ref");
  if (!legacyCol) return;
  const rows = await db("channel_exports").where({ account_id: acc.id }).where("group_ref", "like", "p:%").select("id", "product_id", "group_ref");
  if (!rows.length) return;
  const byId = new Map(prom.map((g) => [g.id, g]));
  const links = new Map((await db("category_links").where({ account_id: acc.id })).map((l) => [l.category_id, l]));
  for (const r of rows) {
    const gid = r.group_ref.slice(2);
    let cat = catOf.get(gid);
    const g = byId.get(gid);
    if (!cat && g) {                                                      // група, якої в EBox ще немає, — стає категорією
      cat = await insert(db, "categories", { network_id: acc.network_id, parent_id: null, name: g.name.slice(0, 120), source: "prom", created_at: nowSql() });
      await link(acc, cat, gid, links);
      catOf.set(gid, cat);
    }
    if (cat) await db("products").where({ id: r.product_id }).whereNull("category_id").update({ category_id: cat });
    await db("channel_exports").where({ id: r.id }).update({ group_ref: "" });
  }
}

// Зв'язки категорій підключення: Map(category_id → {file_id, prom_id})
export async function categoryLinks(acc, trx = db) {
  return new Map((await trx("category_links").where({ account_id: acc.id })).map((l) => [l.category_id, l]));
}

// Блок груп для файлу: для кожної категорії товарів — вона й усі батьківські, від верхньої (номер у файлі — file_id;
// категорії, якої Prom ще не бачив, — «c<id>»). Повертає { cats: [{id, name, parent}], target: {category_id: номер у файлі} };
// «Товари з EBox» — завжди (для товарів без категорії).
export async function fileCategories(acc, categoryIds) {
  const tree = new Map((await categoryTree(acc.network_id)).map((c) => [c.id, c]));
  const links = await categoryLinks(acc);
  const cats = new Map(), target = {};
  const add = async (id, depth = 0) => {
    const c = tree.get(id);
    if (!c || depth > 12) return null;
    let l = links.get(id);
    if (!l) {
      l = { account_id: acc.id, category_id: id, file_id: `c${id}`, prom_id: "" };
      await db("category_links").insert(l);
      links.set(id, l);
    }
    if (!cats.has(l.file_id)) {
      const parent = c.parent_id ? await add(c.parent_id, depth + 1) : null;
      cats.set(l.file_id, { id: l.file_id, name: c.name, parent: parent || "" });
    }
    return l.file_id;
  };
  for (const id of new Set(categoryIds.filter(Boolean))) {
    const f = await add(id);
    if (f) target[id] = f;
  }
  cats.set(DEFAULT_CAT, { id: DEFAULT_CAT, name: t("ch.exp_group_default"), parent: "" });
  return { cats: [...cats.values()], target };
}

// Чи лежить товар Prom не в тій групі: категорія, яку Prom уже має, — за номером групи Prom; без категорії — у
// «Товари з EBox» (за назвою). Невідомо (Prom ще не створив групу чи не показав, де товар) — не вважаємо помилкою.
export function wrongGroup(categoryId, offer, links) {
  if (categoryId) {
    const want = links.get(categoryId)?.prom_id;
    return !!(want && offer.group_id && offer.group_id !== want);
  }
  return !!offer.group_name && !same(offer.group_name.trim(), t("ch.exp_group_default"));
}
