// Нова пошта: налаштування мережі (лише власник), довідники міст і відділень, ТТН замовлення.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest, invalid, formErrors } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { vaultEncrypt } from "../../lib/crypto.js";
import * as activity from "../../lib/activity.js";
import { NovaPoshta, NpError, npPhone } from "../../services/delivery/novaposhta.js";
import * as np from "../../services/delivery/ttn.js";
import { OrderError } from "../../services/channels/orders.js";
import { ChannelError } from "../../services/channels/prom.js";
import { orderFor } from "./orders.js";

const { router, get, post, del } = namedRouter();
const known = (e) => e instanceof NpError || e instanceof OrderError || e instanceof ChannelError;
// помилки НП / замовлення — 400 з текстом, решта — далі
const guard = (fn) => async (req, res, next) => {
  try { await fn(req, res, next); } catch (e) { if (known(e)) return badRequest(res, e.message); throw e; }
};
async function clientOf(store) {
  const s = await np.npSettings(store.network_id);
  if (!s) fail(400, t("np.err_not_connected"));
  return [s, np.npClient(s)];
}

function settingsJson(s, store) {
  return {
    connected: !!s, sender_name: s?.sender_name || "", error: s?.last_error || "",
    stores: store.netStores.map((x) => ({ id: x.id, name: x.name, sender: s?.senders?.[String(x.id)] || null, ready: !!np.senderOf(s, x.id) })),
    cfg: s ? { auto_ship: s.auto_ship, auto_done: s.auto_done } : null,
  };
}

// ---------- налаштування ----------
get("/np", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  res.json({ ok: true, ...settingsJson(await np.npSettings(store.network_id), store), network: store.network.name, is_chain: store.isChain });
});

// Підключити (або змінити) ключ: перевіряємо його і запам'ятовуємо відправника
post("stores.np_key", "/np/key", guard(async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const key = String(req.body?.key || "").trim();
  if (!/^[0-9a-f]{32}$/i.test(key)) return invalid(res, { key: [t("np.err_key_format")] });
  let senders;
  try { senders = await new NovaPoshta(key).senders(); }
  catch (e) { if (e instanceof NpError) return invalid(res, { key: [e.auth ? t("np.err_key") : e.message] }); throw e; }
  const sender = senders[0];
  if (!sender?.Ref) return invalid(res, { key: [t("np.err_no_sender")] });
  const row = { key_enc: vaultEncrypt(key), sender_ref: sender.Ref, sender_name: String(sender.Description || "").slice(0, 255), last_error: null };
  const old = await db("np_settings").where({ network_id: store.network_id }).first();
  if (old) await db("np_settings").where({ id: old.id }).update(row);
  else await insert(db, "np_settings", { ...row, network_id: store.network_id, senders_json: "{}", created_at: nowSql() });
  await activity.log(db, store.id, user, "np.connect", { name: row.sender_name });
  res.json({ ok: true, message: t("np.connected", { name: row.sender_name }) });
}));

// Контактні особи відправника (хто відправляє) — з телефонами
get("/np/contacts", guard(async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const [s, api] = await clientOf(store);
  const list = await api.contacts(s.sender_ref);
  res.json({ ok: true, contacts: list.map((c) => ({ ref: c.Ref, name: c.Description, phone: npPhone(String(c.Phones || "").split(/[,;]/)[0]) })) });
}));

// Міста й відділення — для налаштувань (власник) і для замовлення (право «Замовлення»)
get("/np/cities", guard(async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { anyOf: ["orders"] });
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json({ ok: true, cities: [] });
  const [, api] = await clientOf(store);
  res.json({ ok: true, cities: await api.cities(q) });
}));
get("/np/warehouses", guard(async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { anyOf: ["orders"] });
  const city = String(req.query.city || "");
  if (!/^[0-9a-f-]{36}$/i.test(city)) return badRequest(res, t("err.bad_request"));
  const [, api] = await clientOf(store);
  const q = String(req.query.q || "").trim();
  const list = await api.warehouses(city, /^\d{1,6}$/.test(q) ? { number: q } : { q, limit: 300 });
  res.json({ ok: true, warehouses: list.slice(0, 300) });
}));

// Умови й звідки відправляє кожен магазин
post("stores.np_save", "/np", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const s = await np.npSettings(store.network_id);
  if (!s) return badRequest(res, t("np.err_not_connected"));
  const b = req.body || {};
  const [errors, err] = formErrors();
  const senders = {};
  for (const x of store.netStores) {
    const v = b.senders?.[String(x.id)];
    if (!v) { if (s.senders[String(x.id)]) senders[String(x.id)] = s.senders[String(x.id)]; continue; }
    const one = { contact_ref: String(v.contact_ref || "").slice(0, 40), contact: String(v.contact || "").slice(0, 160), phone: npPhone(v.phone),
      city_ref: String(v.city_ref || "").slice(0, 40), city: String(v.city || "").slice(0, 160), wh_ref: String(v.wh_ref || "").slice(0, 40), wh: String(v.wh || "").slice(0, 255) };
    if (v.phone && !one.phone) err(`phone_${x.id}`, "np.err_phone_format");
    senders[String(x.id)] = one;
  }
  if (Object.keys(errors).length) return invalid(res, errors);
  await db("np_settings").where({ id: s.id }).update({
    senders_json: JSON.stringify(senders),
    auto_ship: b.auto_ship !== false, auto_done: b.auto_done !== false,
  });
  await activity.log(db, store.id, user, "np.settings", {});
  res.json({ ok: true, message: t("np.saved") });
});

del("stores.np_delete", "/np", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  await db("np_settings").where({ network_id: store.network_id }).del();
  await activity.log(db, store.id, user, "np.disconnect", {});
  res.json({ ok: true, message: t("np.disconnected") });
});

// ---------- ТТН замовлення ----------
const orderOf = async (req) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "orders" });
  return { user, store, order: await orderFor(req, user, store) };
};

post("stores.np_point", "/orders/:orderId/np/point", guard(async (req, res) => {
  const { user, order } = await orderOf(req);
  await np.setPoint(order, user, req.body || {});
  res.json({ ok: true, message: t("np.point_saved") });
}));

post("stores.np_ttn", "/orders/:orderId/np/ttn", guard(async (req, res) => {
  const { user, order } = await orderOf(req);
  const b = req.body || {};
  const ttn = await np.createTtn(order, user, { payer: b.payer, cod: b.cod, cost: b.cost, weight: b.weight, length: b.length, width: b.width, height: b.height,
    seats: b.seats, description: b.description });
  res.json({ ok: true, ttn: ttn.number, message: t("np.ttn_created", { ttn: ttn.number }) });
}));

post("stores.np_ttn_delete", "/orders/:orderId/np/ttn-delete", guard(async (req, res) => {
  const { user, order } = await orderOf(req);
  await np.deleteTtn(order, user);
  res.json({ ok: true, message: t("np.ttn_deleted", { ttn: order.ttn }) });
}));

post("stores.np_track", "/orders/:orderId/np/track", guard(async (req, res) => {
  const { order } = await orderOf(req);
  await np.track({ ids: [order.id], force: true });
  res.json({ ok: true });
}));

// PDF: ?form=label (наліпка 100×100) | a4
get("/orders/:orderId/np/ttn.pdf", guard(async (req, res) => {
  const { order } = await orderOf(req);
  const buf = await np.pdf(order, req.query.form);
  res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="TTN-${order.ttn}.pdf"`, "Cache-Control": "no-store" }).send(buf);
}));

export default router;
