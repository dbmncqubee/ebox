// Каси (робочі місця) магазину і прив'язка до комп'ютера з програмою EBox для ПК.
//  1. Власник заводить каси: «Каса 1», «Каса 2»…
//  2. У програмі EBox на ПК касир обирає, яка це каса. Сервер видає ключ каси — його зберігає програма, у базі лише хеш.
//  3. Термінали налаштовуються в програмі (IP у мережі магазину / USB) — тому термінал належить цій касі.
//  4. Кожен чек записує касу; оплата карткою йде на термінал саме цієї каси.
import { db, insert, nowSql, parseSql, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { token as newToken, sha256hex, safeEqual } from "../../lib/crypto.js";
import { kyiv } from "../../lib/time.js";
import * as activity from "../../lib/activity.js";
import { Prro, PrroError } from "../../services/prro/service.js";

const { router, get, post } = namedRouter();
const MAX_WORKSTATIONS = 20;

function wsJson(w) {
  const seen = parseSql(w.last_seen);
  return { id: w.id, name: w.name, fiscal_num: w.fiscal_num || "", bound: !!w.token_hash, device: w.device_name || "", terminal: w.terminal_info || "",
    terminal_ok: bool(w.terminal_ok), online: !!seen && Date.now() - seen.getTime() < 3 * 60000,
    last_seen: seen ? kyiv(seen, "%d.%m.%Y %H:%M") : "" };
}
// Каса цього магазину, якщо ключ програми правильний; інакше null (чек тоді без каси)
export async function checkToken(store, wsId, token, trx = db) {
  const id = Number(wsId);
  if (!Number.isInteger(id) || !token) return null;
  const ws = await trx("workstations").where({ id }).first();
  if (!ws || ws.store_id !== store.id || !ws.token_hash) return null;
  return safeEqual(ws.token_hash, sha256hex(String(token))) ? ws : null;
}
const wsById = async (id) => wsJson(await db("workstations").where({ id }).first());
const all = (store) => db("workstations").where({ store_id: store.id }).orderBy("id");
async function list(res, store, user, extra = {}) {
  res.json({ ok: true, items: (await all(store)).map(wsJson), can_manage: store.can(user, "tills_manage"), ...extra });
}
async function wsOr404(store, id) {
  const ws = await db("workstations").where({ id: Number(id), store_id: store.id }).first();
  if (!ws) fail(404, t("err.bad_request"));
  return ws;
}

get("/workstations", async (req, res) => {
  const store = await getStore(req);
  await list(res, store, req.user);
});

post("stores.workstation_create", "/workstations", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "tills_manage" });
  const items = await all(store);
  let name = String(req.body?.name || "").trim().slice(0, 60);
  if (!name) name = t("ws.default_name", { n: items.length + 1 });
  if (items.length >= MAX_WORKSTATIONS) return badRequest(res, t("ws.too_many", { n: MAX_WORKSTATIONS }));
  if (items.some((w) => w.name.toLowerCase() === name.toLowerCase())) return badRequest(res, t("ws.name_taken"));
  let id;
  await db.transaction(async (trx) => {
    id = await insert(trx, "workstations", { store_id: store.id, name, created_at: nowSql() });
    await activity.log(trx, store.id, user, "ws.create", { name });
  });
  await list(res, store, user, { created: await wsById(id) });
});

// Підключити до каси касу ПРРО з податкової (або відключити — порожній номер). Одна каса ПРРО — лише в одній касі (у всіх магазинах)
post("stores.workstation_register", "/workstations/:wsId/register", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const ws = await wsOr404(store, req.params.wsId);
  const fn = String(req.body?.fiscal_num || "").trim();
  if (fn) {
    if (!/^\d+$/.test(fn)) return badRequest(res, t("prro.pick_register"));
    const taken = await db("workstations").where({ fiscal_num: fn }).whereNot({ id: ws.id }).first();
    if (taken) return badRequest(res, t("shift.reg_taken", { name: taken.name }));
    let prro;
    try {
      prro = await Prro.load(store, user);
      if (!(await prro.registers()).some((r) => r.fiscal_num === fn)) return badRequest(res, t("shift.reg_unknown"));
    } catch (e) { if (e instanceof PrroError) return badRequest(res, e.message); throw e; }
    // перша підключена каса ПРРО — одразу каса магазину (реквізити, касири, режим)
    if (!prro.cfg.fiscal_num && !prro.cfg.shift_id) {
      try { await prro.selectRegister(fn); } catch (e) { if (e instanceof PrroError) return badRequest(res, e.message); throw e; }
    }
  }
  await db("workstations").where({ id: ws.id }).update({ fiscal_num: fn || null });
  await activity.log(db, store.id, user, "ws.register", { name: ws.name, fn: fn || "—" });
  await list(res, store, user, { message: fn ? t("shift.reg_linked", { name: ws.name, fn }) : t("shift.reg_unlinked", { name: ws.name }) });
});

post("stores.workstation_rename", "/workstations/:wsId/rename", async (req, res) => {
  const store = await getStore(req, { perm: "tills_manage" });
  const ws = await wsOr404(store, req.params.wsId);
  const name = String(req.body?.name || "").trim().slice(0, 60);
  if (!name) return badRequest(res, t("err.required"));
  if ((await all(store)).some((w) => w.id !== ws.id && w.name.toLowerCase() === name.toLowerCase())) {
    return badRequest(res, t("ws.name_taken"));
  }
  await db("workstations").where({ id: ws.id }).update({ name });
  await list(res, store, req.user);
});

post("stores.workstation_delete", "/workstations/:wsId/delete", async (req, res) => {
  const store = await getStore(req, { perm: "tills_manage" });
  const ws = await wsOr404(store, req.params.wsId);
  await db.transaction(async (trx) => {
    await activity.log(trx, store.id, req.user, "ws.delete", { name: ws.name });
    await trx("workstations").where({ id: ws.id }).del();
  });
  await list(res, store, req.user);
});

// Програма на ПК стає цією касою. Ключ віддаємо один раз — далі він живе лише на тому ПК.
post("stores.workstation_bind", "/workstations/:wsId/bind", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: ["till_bind", "tills_manage"] });
  const ws = await wsOr404(store, req.params.wsId);
  if (ws.token_hash && !store.can(user, "tills_manage")) return res.status(403).json({ ok: false, error: t("ws.bound_owner_only") });
  const token = newToken(32);
  const device = String(req.body?.device || "").slice(0, 80) || null;
  await db.transaction(async (trx) => {
    await trx("workstations").where({ id: ws.id }).update({ token_hash: sha256hex(token), device_name: device,
      app_version: String(req.body?.version || "").slice(0, 20) || null, bound_at: nowSql(), last_seen: nowSql(),
      terminal_info: null, terminal_ok: false });
    await activity.log(trx, store.id, user, "ws.bind", { name: ws.name, device: device || "—" });
  });
  res.json({ ok: true, token, workstation: await wsById(ws.id), store: { id: store.id, name: store.name } });
});

// Програма на зв'язку: «коли бачили» і що за термінал (лише опис — керує ним програма)
post("stores.workstation_ping", "/workstations/:wsId/ping", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, error: t("ws.not_bound"), unbound: true });
  const term = req.body?.terminal || {};
  const info = String(term.info || "").slice(0, 160) || null;
  await db("workstations").where({ id: ws.id }).update({ terminal_info: info, terminal_ok: !!term.ok && !!info,
    app_version: String(req.body?.version || ws.app_version || "").slice(0, 20) || null, last_seen: nowSql() });
  res.json({ ok: true, workstation: await wsById(ws.id) });
});

// Відв'язати: «Керування касами» — будь-яку касу, сама програма — себе (своїм ключем)
post("stores.workstation_unbind", "/workstations/:wsId/unbind", async (req, res) => {
  const store = await getStore(req);
  const ws = await wsOr404(store, req.params.wsId);
  if (!store.can(req.user, "tills_manage") && !(await checkToken(store, ws.id, req.body?.token))) {
    return res.status(403).json({ ok: false, error: t("err.forbidden") });
  }
  await db.transaction(async (trx) => {
    await trx("workstations").where({ id: ws.id }).update({ token_hash: null, device_name: null, terminal_info: null, terminal_ok: false });
    await activity.log(trx, store.id, req.user, "ws.unbind", { name: ws.name });
  });
  await list(res, store, req.user);
});

export default router;
