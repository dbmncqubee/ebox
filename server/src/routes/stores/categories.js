// Категорії товарів (спільні для мережі): дерево для поля «Категорія» в картці товару, фільтра товарів і вигрузки на Prom.
import { db } from "../../db.js";
import { namedRouter, getStore, requireUser, invalid, fail } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { categoryTree, saveCategory, deleteCategory } from "../../services/categories.js";

const { router, get, post, del } = namedRouter();
const CARD = ["product_add", "product_edit"];

get("/categories", async (req, res) => {
  requireUser(req);
  const store = await getStore(req);
  res.json({ ok: true, categories: await categoryTree(store.network_id) });
});

// Нова: {name, parent_id}; зміна — /categories/:id
const save = async (req, res, id) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: CARD });
  let r;
  await db.transaction(async (trx) => {
    r = await saveCategory(store.network_id, req.body || {}, id, trx);
    if (r.category) await activity.log(trx, store.id, user, id ? "category.edited" : "category.created", { name: r.category.path });
  });
  if (r.errors) return invalid(res, r.errors);
  res.json({ ok: true, category: r.category, categories: await categoryTree(store.network_id),
    message: t(id ? "cat.saved" : "cat.created", { name: r.category.path }) });
};
post("stores.category_create", "/categories", (req, res) => save(req, res, null));
post("stores.category_edit", "/categories/:id", (req, res) => save(req, res, Number(req.params.id)));

del("stores.category_delete", "/categories/:id", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: CARD });
  const c = (await categoryTree(store.network_id)).find((x) => x.id === Number(req.params.id));
  if (!c) fail(404, t("err.bad_request"));
  await db.transaction(async (trx) => {
    await deleteCategory(store.network_id, c.id, trx);
    await activity.log(trx, store.id, user, "category.deleted", { name: c.path });
  });
  res.json({ ok: true, categories: await categoryTree(store.network_id), message: t("cat.deleted", { name: c.path }) });
});

export default router;
