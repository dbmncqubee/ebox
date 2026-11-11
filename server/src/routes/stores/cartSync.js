// Кошик користувача — один на всіх його пристроях (телефон, ПК, планшет): додали товар на телефоні — він одразу в кошику на касі,
// де й проводять оплату (картка — через термінал каси). Зберігаємо всі столи кошика цього користувача в цьому магазині.
//   GET  /cart-sync                 → { version, data }
//   GET  /cart-sync?after=N&wait=1   — чекає до 20 с, поки версія стане більшою за N (зміна з іншого пристрою — одразу)
//   POST /cart-sync { data, version } — записати, якщо версія та сама (інакше — що зараз на сервері: пристрій бере його)
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";

const { router, get, post } = namedRouter();
const MAX = 300_000;

const row = (store, user) => db("user_carts").where({ store_id: store.id, user_id: user.id }).first();
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
// хто чекає на зміну кошика (магазин:користувач) — будимо, щойно кошик записали
const waiters = new Map();
const keyOf = (store, user) => `${store.id}:${user.id}`;
function wake(k) { const set = waiters.get(k); if (!set) return; waiters.delete(k); set.forEach((f) => f()); }
function waitChange(res, k, ms) {
  return new Promise((resolve) => {
    let set = waiters.get(k);
    if (!set) { set = new Set(); waiters.set(k, set); }
    const done = () => { clearTimeout(timer); set.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    set.add(done);
    res.on("close", done);            // пристрій закрив сторінку / запит — не чекаємо
  });
}

get("/cart-sync", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "sell" });
  let r = await row(store, user);
  const after = Number(req.query.after);
  if (req.query.wait && Number.isFinite(after) && (r?.version || 0) <= after) {
    await waitChange(res, keyOf(store, user), 20000);
    if (res.destroyed) return;
    r = await row(store, user);
  }
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, version: r?.version || 0, data: r ? parse(r.data) : null });
});

// без імені для журналу й підписки: це не зміна даних магазину, а чернетка кошика продавця
post(null, "/cart-sync", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "sell" });
  const data = req.body?.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.list)) return badRequest(res, t("err.bad_request"));
  const body = JSON.stringify(data);
  if (body.length > MAX) return badRequest(res, t("err.bad_request"));
  const base = Number(req.body?.version) || 0;
  const cur = await row(store, user);
  if ((cur?.version || 0) !== base) return res.json({ ok: false, conflict: true, version: cur?.version || 0, data: cur ? parse(cur.data) : null });
  if (cur) {
    const n = await db("user_carts").where({ id: cur.id, version: base }).update({ data: body, version: base + 1, updated_at: nowSql() });
    if (!n) { const now = await row(store, user); return res.json({ ok: false, conflict: true, version: now.version, data: parse(now.data) }); }
  } else {
    try { await insert(db, "user_carts", { store_id: store.id, user_id: user.id, data: body, version: 1, updated_at: nowSql() }); }
    catch { const now = await row(store, user); return res.json({ ok: false, conflict: true, version: now?.version || 0, data: now ? parse(now.data) : null }); }
  }
  wake(keyOf(store, user));
  res.json({ ok: true, version: base + 1 });
});

export default router;
