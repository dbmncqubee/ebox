// Склади мережі. Залишок лежить на складі; один склад може обслуговувати кілька магазинів, у магазину — кілька складів.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { D } from "../../lib/money.js";
import { Store } from "../../lib/model.js";
import * as activity from "../../lib/activity.js";

const { router, get, post } = namedRouter();

// Показуємо лише справжні склади: місце зберігання магазину — не склад
function warehousesPayload(store) {
  const name = (id) => store.netStores.find((s) => s.id === id)?.name || "";
  return {
    ok: true,
    warehouses: store.netWarehouses.filter((w) => !w.is_store).map((w) => ({ id: w.id, name: w.name, address: w.address, is_store: false,
      stores: w.store_ids.map((sid) => ({ id: sid, name: name(sid) })) })),
    stores: store.netStores.map((s) => ({ id: s.id, name: s.name, address: s.address })),
  };
}
const reload = (store) => Store.load(store.id);

get("/warehouses", async (req, res) => {
  const store = await getStore(req, { perm: "warehouses" });
  res.json({ ...warehousesPayload(store), can_manage: store.can(req.user, "warehouse_manage") });
});
get("/warehouses.json", async (req, res) => {
  res.json(warehousesPayload(await getStore(req, { perm: "warehouses" })));
});

// Назва, адреса й підключені магазини
async function apply(trx, store, whId, data) {
  const name = String(data.name || "").trim();
  if (!name) return t("err.required");
  await trx("warehouses").where({ id: whId }).update({ name: name.slice(0, 120), address: String(data.address || "").trim().slice(0, 255) });
  const netIds = new Set(store.netStores.map((s) => s.id));
  const wanted = new Set((data.stores || []).filter((x) => /^\d+$/.test(String(x))).map(Number).filter((x) => netIds.has(x)));
  const links = await trx("store_warehouses").where({ warehouse_id: whId });
  for (const l of links) if (!wanted.has(l.store_id)) await trx("store_warehouses").where({ id: l.id }).del();
  const have = new Set(links.map((l) => l.store_id));
  for (const sid of wanted) if (!have.has(sid)) await insert(trx, "store_warehouses", { store_id: sid, warehouse_id: whId });
  return null;
}

// Новий (whId = null) або наявний склад: помилка поля — усе відкочуємо; інакше — оновлений список
async function save(req, res, store, action, whId = null) {
  const body = req.body || {};
  let error = null;
  await db.transaction(async (trx) => {
    const id = whId ?? await insert(trx, "warehouses", { network_id: store.network_id, name: "", address: "", is_store: false, created_at: nowSql() });
    error = await apply(trx, store, id, body);
    if (error) throw new Error("rollback");
    await activity.log(trx, store.id, req.user, action, { name: String(body.name).trim().slice(0, 120) });
  }).catch((e) => { if (!error) throw e; });
  if (error) return badRequest(res, error);
  res.json(warehousesPayload(await reload(store)));
}

post("stores.warehouse_create", "/warehouses", async (req, res) => {
  requireUser(req);
  await save(req, res, await getStore(req, { perm: "warehouse_manage" }), "warehouse.add");
});

const whOr404 = (store, id) => {
  const w = store.netWarehouses.find((x) => x.id === Number(id));
  if (!w) fail(404, t("err.bad_request"));
  return w;
};

post("stores.warehouse_update", "/warehouses/:whId", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "warehouse_manage" });
  await save(req, res, store, "warehouse.edit", whOr404(store, req.params.whId).id);
});

post("stores.warehouse_delete", "/warehouses/:whId/delete", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "warehouse_manage" });
  const wh = whOr404(store, req.params.whId);
  const stocks = await db("stock").where({ warehouse_id: wh.id }).select("quantity");
  if (stocks.some((s) => !D(s.quantity).isZero())) return badRequest(res, t("wh.not_empty"));
  await db.transaction(async (trx) => {
    await activity.log(trx, store.id, user, "warehouse.delete", { name: wh.name });
    await trx("warehouses").where({ id: wh.id }).del();
  });
  res.json(warehousesPayload(await reload(store)));
});

export default router;
