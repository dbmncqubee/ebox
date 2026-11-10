// Учасники магазину (керує лише власник) і журнал дій.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { Store, userFromRow } from "../../lib/model.js";
import * as activity from "../../lib/activity.js";
import { normalizeUsername } from "../auth.js";
import { PERMISSIONS, normalizePerms } from "../../../../shared/data.js";

const { router, get, post } = namedRouter();

const memberJson = (user, member = null) => ({
  id: member ? member.id : null, owner: !member, name: user.full_name, handle: user.handle, initials: user.initials,
  avatar: user.avatar_url, perms: member ? member.perms : Object.fromEntries(Object.keys(PERMISSIONS).map((k) => [k, true])),
});
async function payload(storeId) {
  const store = await Store.load(storeId);
  return { ok: true, members: [memberJson(store.owner), ...store.members.filter((m) => m.user).map((m) => memberJson(m.user, m))] };
}
const memberOr404 = (store, id) => {
  const m = store.members.find((x) => x.id === Number(id));
  if (!m) fail(404, t("err.bad_request"));
  return m;
};

get("/members", async (req, res) => {
  const store = await getStore(req, { owner: true });
  res.json(await payload(store.id));
});

// Додати учасника за логіном (@нік). Email інших людей власник не бачить і не вводить.
post("stores.member_add", "/members", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const username = normalizeUsername(req.body?.username || "");
  if (!username) return badRequest(res, t("err.required"));
  const target = userFromRow(await db("users").where({ username }).first());
  if (!target) return badRequest(res, t("members.no_user_login", { login: "@" + username }));
  if (store.isOwner(target)) return badRequest(res, t("members.is_owner"));
  if (store.memberFor(target)) return badRequest(res, t("members.exists"));
  await db.transaction(async (trx) => {
    await insert(trx, "store_members", { store_id: store.id, user_id: target.id, perms_json: JSON.stringify(normalizePerms(PERMISSIONS)), created_at: nowSql() });
    await activity.log(trx, store.id, user, "member.add", { name: target.full_name });
  });
  res.json(await payload(store.id));
});

post("stores.member_update", "/members/:memberId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const m = memberOr404(store, req.params.memberId);
  const old = m.perms;
  const now = normalizePerms(req.body?.perms || {});
  const on = Object.keys(now).filter((k) => now[k] && !old[k]);
  const off = Object.keys(now).filter((k) => old[k] && !now[k]);
  await db.transaction(async (trx) => {
    await trx("store_members").where({ id: m.id }).update({ perms_json: JSON.stringify(now) });
    if (on.length || off.length) await activity.log(trx, store.id, user, "member.perms", { name: m.user.full_name, perms_on: on, perms_off: off });
  });
  res.json(await payload(store.id));
});

post("stores.member_delete", "/members/:memberId/delete", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const m = memberOr404(store, req.params.memberId);
  await db.transaction(async (trx) => {
    await activity.log(trx, store.id, user, "member.remove", { name: m.user.full_name });
    await trx("store_members").where({ id: m.id }).del();
  });
  res.json(await payload(store.id));
});

// Журнал магазину (лише власник), нові зверху, порціями по 50. Пошук — по готовому тексту запису й імені.
get("/logs", async (req, res) => {
  const store = await getStore(req, { owner: true });
  let q = db("activity_log").where({ store_id: store.id });
  const before = Number(req.query.before);
  if (before) q = q.where("id", "<", before);
  const needle = String(req.query.q || "").trim().toLowerCase();
  const limit = needle ? 400 : 51;
  const rows = await q.orderBy("id", "desc").limit(limit);
  let entries = rows.map(activity.toJson);
  if (needle) entries = entries.filter((e) => e.text.toLowerCase().includes(needle) || e.user.toLowerCase().includes(needle));
  res.json({ ok: true, entries: entries.slice(0, 50), more: rows.length === limit || entries.length > 50 });
});

// Дії, що відбуваються в браузері (друк етикетки / чека)
post("stores.log_client_event", "/log", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req);
  const action = req.body?.action;
  if (!activity.CLIENT_ACTIONS.has(action)) return badRequest(res);
  const params = Object.fromEntries(Object.entries(req.body?.params || {}).filter(([k]) => ["name", "copies", "number"].includes(k))
    .map(([k, v]) => [k, String(v).slice(0, 200)]));
  await activity.log(db, store.id, user, action, params);
  res.json({ ok: true });
});

export default router;
