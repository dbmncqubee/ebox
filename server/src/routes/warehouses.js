// Склади — спільні для мережі магазинів, тож у кабінеті вони окремим розділом (як «Магазини»), кожен — один раз.
// Тут лише список: які склади бачить користувач, у яких мережах, до яких магазинів підключено.
// Створення, зміна, видалення й товари складу — наявні маршрути магазину (/api/stores/:via/...),
// де via — магазин тієї ж мережі, у якому користувач має потрібне право (там і перевіряються права й підписка).
import express from "express";
import { requireUser } from "../lib/http.js";
import { Store, userStores } from "../lib/model.js";

const router = express.Router();

// Магазини користувача (свої й ті, де він учасник) — з правами
async function myStores(user) {
  const out = [];
  for (const { id } of await userStores(user)) { const s = await Store.load(id); if (s) out.push(s); }
  return out;
}

router.get("/", async (req, res) => {
  const user = requireUser(req);
  const nets = new Map();          // network_id → мережа
  const warehouses = new Map();    // id → склад
  for (const store of await myStores(user)) {
    if (!store.can(user, "warehouses")) continue;
    let net = nets.get(store.network_id);
    if (!net) {
      net = { id: store.network_id, name: store.network.name, via: store.id, manage_via: null, stock: store.can(user, "stock_docs"),
        stores: store.netStores.map((s) => ({ id: s.id, name: s.name, address: s.address })) };
      nets.set(store.network_id, net);
    }
    if (!net.manage_via && store.can(user, "warehouse_manage")) net.manage_via = store.id;
    // «Запаси» складу йдуть через той самий магазин-посередник — беремо такий, де є право на документи запасів
    if (!net.stock && store.can(user, "stock_docs")) { net.via = store.id; net.stock = true; }
    const name = (sid) => store.netStores.find((s) => s.id === sid)?.name || "";
    for (const w of store.netWarehouses) {
      if (w.is_store || warehouses.has(w.id)) continue;
      warehouses.set(w.id, { id: w.id, name: w.name, address: w.address, network_id: store.network_id,
        stores: w.store_ids.map((sid) => ({ id: sid, name: name(sid) })) });
    }
  }
  const list = [...warehouses.values()].map((w) => {
    const net = nets.get(w.network_id);
    return { ...w, network_name: net.name, via: net.via, manage_via: net.manage_via, stock: !!net.stock };
  }).sort((a, b) => a.name.localeCompare(b.name, "uk", { numeric: true }));
  res.json({ ok: true, networks: [...nets.values()], warehouses: list });
});

export default router;
