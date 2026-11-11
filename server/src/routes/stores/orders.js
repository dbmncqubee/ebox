// «Замовлення» (магазин і вся мережа): список, дії (прийняти, відправити, скасувати…), обмін з майданчиками.
// Підключення майданчиків і товари на них — routes/stores/channels.js.
import { db, parseSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { D, ZERO, num } from "../../lib/money.js";
import { kyiv } from "../../lib/time.js";
import { Store, loadProducts, qtyFor, available } from "../../lib/model.js";
import { normalizePerms } from "../../../../shared/data.js";
import { ChannelError, PROM_CARRIERS } from "../../services/channels/prom.js";
import * as ord from "../../services/channels/orders.js";
import * as npTtn from "../../services/delivery/ttn.js";
import { syncAccount } from "../../services/channels/sync.js";
import * as changes from "../../lib/changes.js";

const { router, get, post } = namedRouter();
const FILTERS = ["open", "new", "accepted", "shipped", "done", "canceled", "all"];

// Магазини мережі, замовлення яких бачить користувач (власник — усі й ще не розподілені)
async function visibleStores(store, user) {
  if (store.isOwner(user)) return { ids: store.netStores.map((s) => s.id), unassigned: true };
  const rows = await db("store_members").where({ user_id: user.id }).whereIn("store_id", store.netStores.map((s) => s.id));
  return { ids: rows.filter((m) => normalizePerms(JSON.parse(m.perms_json || "{}")).orders).map((m) => m.store_id), unassigned: false };
}
function scoped(q, store, scope, vis) {
  q.where("orders.network_id", store.network_id);
  if (scope !== "network") return q.where("orders.store_id", store.id);
  return q.where((w) => { w.whereIn("orders.store_id", vis.ids.length ? vis.ids : [0]); if (vis.unassigned) w.orWhereNull("orders.store_id"); });
}
// Замовлення, з яким користувач може працювати з цього магазину
export async function orderFor(req, user, store) {
  const o = await db("orders").where({ id: Number(req.params.orderId), network_id: store.network_id }).first();
  if (!o) fail(404, t("err.bad_request"));
  if (o.store_id === store.id) return o;
  const vis = await visibleStores(store, user);
  if (o.store_id ? !vis.ids.includes(o.store_id) : !vis.unassigned) fail(404, t("err.bad_request"));
  return o;
}
const ago = (d) => (d ? kyiv(d) : "");

// ---------- Замовлення ----------
// Відкрита сторінка замовлень тримає цей «довгий» запит: відповідь — одразу після зміни в мережі (нове замовлення, скасування на сайті…)
get("/orders-changes", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  const since = String(req.query.since || "");
  let closed = false;
  req.on("close", () => { closed = true; });
  const v = since ? await changes.waitChange(store.network_id, since, changes.LONG_POLL_MS) : changes.version(store.network_id);
  if (!closed) res.json({ ok: true, version: v });
});

get("/orders", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  const vis = await visibleStores(store, user);
  const scope = req.query.scope === "network" && store.isChain ? "network" : "store";
  const filter = FILTERS.includes(req.query.status) ? req.query.status : "open";
  const qtext = String(req.query.q || "").trim().toLowerCase();

  const counts = Object.fromEntries((await scoped(db("orders"), store, scope, vis).select("status").count({ n: "id" }).groupBy("status"))
    .map((r) => [r.status, Number(r.n)]));
  let q = scoped(db("orders"), store, scope, vis).orderBy("remote_created_at", "desc").orderBy("id", "desc").limit(qtext ? 2000 : 300);
  if (filter === "open") q = q.whereIn("status", ord.OPEN);
  else if (filter !== "all") q = q.where("status", filter);
  let rows = (await q).map((o) => ord.orderJson(o, { stores: store.netStores }));
  // ім'я й телефон зашифровані — шукаємо після розшифрування
  if (qtext) rows = rows.filter((o) => [o.remote_id, o.customer.name, o.customer.phone, o.delivery.ttn].join(" ").toLowerCase().includes(qtext)).slice(0, 300);
  const byOrder = new Map();
  for (const l of rows.length ? await db("order_lines").whereIn("order_id", rows.map((o) => o.id)).orderBy("id").select("order_id", "name", "qty", "image") : []) {
    if (!byOrder.has(l.order_id)) byOrder.set(l.order_id, []);
    byOrder.get(l.order_id).push(l);
  }
  for (const o of rows) {
    const ls = byOrder.get(o.id) || [];
    o.summary = ls.map((l) => `${l.name} × ${num(l.qty)}`).join(", ");
    o.image = ls.find((l) => l.image)?.image || "";
    o.positions = ls.length;
  }
  const accounts = await db("channel_accounts").where({ network_id: store.network_id });
  // замовлення приходять і зі свого сайту через API: для цього майданчики не потрібні
  const apiKey = await db("api_tokens").where({ store_id: store.id }).first("id");
  res.json({
    ok: true, scope, status: filter, orders: rows, counts, has_api: !!apiKey,
    open: (counts.new || 0) + (counts.accepted || 0),
    is_owner: store.isOwner(user), is_chain: store.isChain,
    channels: accounts.map((a) => ({ id: a.id, kind: a.kind, name: a.name || ord.sourceName(a.kind), enabled: !!Number(a.enabled),
      error: a.last_error || "", synced: ago(a.synced_at) })),
  });
});

get("/orders/:orderId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  const o = await orderFor(req, user, store);
  const lines = await db("order_lines").where({ order_id: o.id }).orderBy("id");
  const at = o.store_id ? await Store.load(o.store_id) : null;
  const products = new Map((await loadProducts(db, lines.filter((l) => l.product_id).map((l) => l.product_id))).map((p) => [p.id, p]));
  const reserved = at ? await ord.reservedIn(db, [at.id], o.id) : new Map();
  const events = await db("order_events").where({ order_id: o.id }).orderBy("id");
  const vis = await visibleStores(store, user);
  res.json({ ok: true, order: ord.orderJson(o, {
    stores: store.netStores,
    lines: lines.map((l) => {
      const p = products.get(l.product_id);
      const have = p && at ? (p.is_recipe ? available(p, at) : qtyFor(p, at).minus(reserved.get(p.id) || ZERO)) : null;
      return { id: l.id, name: l.name, sku: l.sku, image: l.image, qty: num(l.qty), price: D(l.price).toFixed(2), sum: D(l.sum).toFixed(2),
        unit: p ? unitLabel(p.unit) : l.unit, product: p ? { id: p.id, name: p.name, sku: p.sku } : null,
        available: have === null ? null : num(have), enough: have === null ? null : have.gte(D(l.qty)) };
    }),
    events: events.map((e) => ({ kind: e.kind, time: kyiv(e.created_at), user: e.user_name, params: JSON.parse(e.params_json || "{}") })),
  }), stores: store.netStores.filter((s) => vis.ids.includes(s.id)).map((s) => ({ id: s.id, name: s.name })),
  reasons: ord.reasonsOf(o), carriers: PROM_CARRIERS, np: await npTtn.npJson(o, store.isOwner(user)) });
});

// Дії: accept | cancel | ship | complete | assign | return
const ACTIONS = {
  // прийняли — ТТН Нової пошти сама, якщо так налаштовано (не вийшло — причина у вікні замовлення)
  accept: (o, u) => ord.accept(o, u),
  cancel: (o, u, b) => ord.cancel(o, u, { reason: String(b.reason || ""), text: String(b.text || "").trim() }),
  ship: (o, u, b) => ord.ship(o, u, { ttn: b.ttn, carrier: String(b.carrier || "") }),
  complete: (o, u) => ord.complete(o, u),
  return: (o, u) => ord.giveBack(o, u),
};
const DONE_MSG = { accept: "ord.done_accept", cancel: "ord.done_cancel", ship: "ord.done_ship", complete: "ord.done_complete", return: "ord.done_return", assign: "ord.done_assign" };

post("stores.order_action", "/orders/:orderId/:action", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  const o = await orderFor(req, user, store);
  const action = req.params.action, body = req.body || {};
  try {
    if (action === "assign") {
      const vis = await visibleStores(store, user);
      const to = vis.ids.includes(Number(body.store_id)) ? await Store.load(Number(body.store_id)) : null;
      if (!to) return badRequest(res, t("err.bad_request"));
      await ord.assign(o, user, to);
    } else if (ACTIONS[action]) await ACTIONS[action](o, user, body);
    else return badRequest(res, t("err.bad_request"));
  } catch (e) {
    if (e instanceof ord.OrderError || e instanceof ChannelError) return badRequest(res, e.message);
    throw e;
  }
  res.json({ ok: true, message: t(DONE_MSG[action], { order: `${ord.sourceName(o.source)} №${o.remote_id}` }) });
});

// Забрати нові замовлення зараз (не чекаючи хвилини)
post("stores.orders_sync", "/orders-sync", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  const accounts = await db("channel_accounts").where({ network_id: store.network_id, enabled: true });
  let created = 0;
  const errors = [];
  for (const a of accounts) {
    if (a.synced_at && Date.now() - parseSql(a.synced_at) < 10000) continue;
    try { created += (await syncAccount(ord.accountFromRow(a)))?.created || 0; }
    catch (e) { errors.push(e instanceof ChannelError ? e.message : t("ch.err_unknown")); }
  }
  res.json({ ok: !errors.length, created, error: errors[0], message: created ? t("ord.synced_new", { n: created }) : t("ord.synced_none") });
});

export default router;
