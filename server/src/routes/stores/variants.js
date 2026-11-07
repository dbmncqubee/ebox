// Варіанти у вікні товару: дані моделі для блоку «Варіанти», приєднання наявного товару й від'єднання.
// Створення моделі, властивості й залишки зберігаються разом із карткою товару (services/variants.js → saveVariants).
import { db } from "../../db.js";
import { namedRouter, getStore, requireUser, invalid } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { loadProducts, qtyAt } from "../../lib/model.js";
import { optionsOf, valsOf, valsKey, groupOf } from "../../services/variants.js";
import { whOf } from "./products.js";

const { router, get, post, del } = namedRouter();

const fieldError = (res, key) => invalid(res, { variant_options: [t(key)] });
const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

async function groupJson(group, wh) {
  const links = await db("product_variants").where({ group_id: group.id }).orderBy("id");
  const byId = new Map((await loadProducts(db, links.map((l) => l.product_id))).map((p) => [p.id, p]));
  const items = links.filter((l) => byId.has(l.product_id)).map((l) => {
    const p = byId.get(l.product_id);
    return { product_id: p.id, sku: p.sku, name: p.name, vals: valsOf(l), qty: Number(qtyAt(p, wh.id)) };
  });
  return { id: group.id, name: group.name, options: optionsOf(group), items };
}

// Модель товару (null — товар без варіантів)
get("/products/:productId/variant", async (req, res) => {
  requireUser(req);
  const store = await getStore(req);
  const [p] = await loadProducts(db, { id: Number(req.params.productId) || 0, network_id: store.network_id });
  if (!p) return res.status(404).json({ ok: false, error: t("err.bad_request") });
  const link = await db("product_variants").where({ product_id: p.id }).first();
  const group = link ? await groupOf(db, store.network_id, link.group_id) : null;
  res.json({ ok: true, group: group ? await groupJson(group, whOf(store, req)) : null });
});

// Приєднати наявний товар до моделі: {product_id, vals}. Його залишок не змінюється.
post("stores.variant_link", "/variants/:groupId/link", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "product_edit" });
  const group = await groupOf(db, store.network_id, req.params.groupId);
  if (!group) return res.status(404).json({ ok: false, error: t("err.bad_request") });
  const b = req.body || {};
  const [p] = await loadProducts(db, { id: Number(b.product_id) || 0, network_id: store.network_id });
  if (!p || p.is_recipe) return fieldError(res, "err.bad_request");
  const options = optionsOf(group);
  const vals = (Array.isArray(b.vals) ? b.vals : []).map(clean);
  if (vals.length !== options.length || vals.some((v) => !v)) return fieldError(res, "variant.err_no_values");
  if (await db("product_variants").where({ product_id: p.id }).first()) return fieldError(res, "variant.err_in_group");
  const links = await db("product_variants").where({ group_id: group.id });
  if (links.some((l) => valsKey(valsOf(l)) === valsKey(vals))) return fieldError(res, "variant.err_combo_taken");
  // нове значення додаємо до властивості; написання — як уже є в групі
  const next = options.map((o, i) => {
    const known = o.values.find((v) => valsKey([v]) === valsKey([vals[i]]));
    if (known) { vals[i] = known; return o; }
    return { ...o, values: [...o.values, vals[i]] };
  });
  await db.transaction(async (trx) => {
    await trx("variant_groups").where({ id: group.id }).update({ options: JSON.stringify(next) });
    await trx("product_variants").insert({ product_id: p.id, group_id: group.id, vals: JSON.stringify(vals) });
  });
  res.json({ ok: true, message: t("variant.saved") });
});

// Від'єднати товар: він лишається звичайним товаром; остання модель без товарів зникає
del("stores.variant_unlink", "/variants/:groupId/link/:productId", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "product_edit" });
  const group = await groupOf(db, store.network_id, req.params.groupId);
  if (!group) return res.status(404).json({ ok: false, error: t("err.bad_request") });
  await db.transaction(async (trx) => {
    await trx("product_variants").where({ group_id: group.id, product_id: Number(req.params.productId) || 0 }).del();
    if (!(await trx("product_variants").where({ group_id: group.id }).first())) await trx("variant_groups").where({ id: group.id }).del();
  });
  res.json({ ok: true, message: t("variant.saved") });
});

export default router;
