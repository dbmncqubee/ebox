// ПРРО: дії каси (зміна, готівка, підсумки — з панелі над товарами), вкладка «ПРРО» в налаштуваннях магазину
// і особистий ключ КЕП (профіль).
import express from "express";
import multer from "multer";
import { db, nowSql, bool } from "../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../lib/http.js";
import { t } from "../lib/i18n.js";
import { D, cents } from "../lib/money.js";
import { kyiv, TIME_RE } from "../lib/time.js";
import * as activity from "../lib/activity.js";
import { prroDocHtml } from "../views/docs.js";
import { receiptTemplate } from "./stores/print.js";
import { Prro, PrroError, NeedCertError, settingsRow, operatorsOf, operatorOf, linkMember, MODES, liveFns } from "../services/prro/service.js";
import { keyRow, rowInfo, saveUserKey, inspectKey, probe } from "../services/prro/keys.js";
import { offlineTillId } from "../lib/offlineTill.js";
import { deviceOf, shiftAway } from "../lib/device.js";

const LIVE_CONFIRM = "УВІМКНУТИ";
const MAX_KEY_SIZE = 200 * 1024;
const MAX_CERT_FILES = 4;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_KEY_SIZE + 1, files: 8 } });
const keyFiles = upload.fields([{ name: "key", maxCount: 1 }, { name: "certs", maxCount: MAX_CERT_FILES }]);

const { router, get, post } = namedRouter();
const ok = (res, message, extra = {}) => res.json({ ok: true, message, ...extra });
const err = (res, error, status = 400, extra = {}) => res.status(status).json({ ok: false, error, ...extra });
// Дія ПРРО: помилку показати повідомленням, а не 500
async function run(res, fn) {
  try { return await fn(); }
  catch (e) { if (e instanceof PrroError) return err(res, e.message); throw e; }
}
// Помилка ключа КЕП (файл, пароль, сертифікат) — повідомленням, з ознакою «потрібен сертифікат»
async function runKey(res, fn) {
  try { return await fn(); }
  catch (e) { if (e instanceof PrroError) return err(res, e.message, 400, { need_cert: e instanceof NeedCertError }); throw e; }
}
// За замовчуванням — власник або право «Зміна»
const shiftStore = (req) => getStore(req, { perm: "shift" });
const docOr404 = async (store, id) => {
  const d = await db("fiscal_docs").where({ id: Number(id), store_id: store.id }).first();
  if (!d) fail(404, t("err.bad_request"));
  return d;
};
// чи пройдено пробну зміну в тестовому режимі (без неї «Робочий» не вмикається)
const tested = (store) => db("prro_shifts").where({ store_id: store.id, testing: true }).whereNotNull("closed_at").first("id");

// ---------- Зміна ----------
post("prro.shift_open", "/shift/open", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  await run(res, async () => {
    // каса, яку обрав касир: підключена до неї каса ПРРО — для цієї зміни. Каси без ПРРО (а в магазині є з ПРРО) — ні
    const wsId = Number(req.body?.ws_id) || null;
    const ws = wsId ? await db("workstations").where({ id: wsId, store_id: store.id }).first() : null;
    if (wsId && !ws) throw new PrroError(t("err.bad_request"));
    const anyFn = await db("workstations").where({ store_id: store.id }).whereNotNull("fiscal_num").first("id");
    if (anyFn && !ws?.fiscal_num) throw new PrroError(t("shift.till_no_reg", { name: ws?.name || "—" }));
    if (ws?.fiscal_num) {
      const p0 = await Prro.load(store, user);
      if (p0.cfg.fiscal_num !== ws.fiscal_num) await p0.selectRegister(ws.fiscal_num);
    }
    // без зв'язку з податковою фіскальні чеки видає та каса, на якій відкрито зміну (окремо не налаштовується)
    if (ws) await db("prro_settings").where({ store_id: store.id }).update({ offline_ws_id: ws.id, updated_at: nowSql() });
    const sh = await (await Prro.load(store, user)).openShift(user.short_name, deviceOf(req));
    await activity.log(db, store.id, user, "prro.shift_open", { testing: bool(sh.testing) });
    ok(res, t("prro.shift_opened") + (bool(sh.testing) ? " · " + t("prro.test_mark") : ""));
  });
});

post("prro.shift_close", "/shift/close", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  await run(res, async () => {
    const sh = await (await Prro.load(store, user)).closeShift(user.short_name);
    await activity.log(db, store.id, user, "prro.shift_close", { z: sh.z_doc_num || "—", testing: bool(sh.testing) });
    // після закриття одразу показуємо чек Z-звіту (як чек після продажу)
    const z = await db("fiscal_docs").where({ shift_id: sh.id, kind: "z", status: "done" }).orderBy("id", "desc").first();
    ok(res, t("prro.shift_closed", { z: sh.z_doc_num || "—" }), { doc_url: z ? `/api/stores/${store.id}/prro/docs/${z.id}/receipt` : null });
  });
});

// «Перенести зміну сюди»: зміну відкрито на іншому пристрої — та сама зміна продовжується тут, без закриття (по черзі на ПК
// і телефоні — одна зміна одного магазину). Попередній пристрій продавати вже не може, доки зміну не перенесуть назад:
// одна каса ПРРО в один момент працює лише на одному пристрої
post("prro.shift_transfer", "/shift/transfer", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  await run(res, async () => {
    const sh = await (await Prro.load(store, user)).shift();
    if (!sh) throw new PrroError(t("prro.bar_closed"));
    const dev = deviceOf(req);
    await db("prro_shifts").where({ id: sh.id }).update({ device_id: dev.id || null, device_name: dev.name || null });
    await activity.log(db, store.id, user, "prro.shift_moved", { from: sh.device_name || "—", to: dev.name || "—" });
    ok(res, t("prro.shift_moved", { from: sh.device_name || t("prro.other_device") }));
  });
});

// Чек службового документа (відкриття зміни, Z-звіт, внесення / видача) — для вікна і друку
get("/docs/:docId/receipt", async (req, res) => {
  const store = await getStore(req, { anyOf: ["shift", "reports"] });
  const d = await docOr404(store, req.params.docId);
  const shift = d.shift_id ? await db("prro_shifts").where({ id: d.shift_id }).first() : null;
  const fp = await db("prro_settings").where({ store_id: store.id }).first();
  res.json({ ok: true, html: prroDocHtml(store, { ...d, testing: bool(d.testing) }, fp, shift, await receiptTemplate(store.id)) });
});

// Поточні підсумки зміни (X-звіт) з податкової
get("/totals", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  const prro = await Prro.load(store, user);
  try {
    const data = await prro.shiftTotals();
    res.json({ ok: true, totals: data.Totals || {}, testing: prro.cfg.mode === "test" });
  } catch (e) {
    if (e instanceof PrroError) return res.json({ ok: true, error: e.message, totals: {}, testing: false });
    throw e;
  }
});

post("prro.cash", "/cash", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "service_cash" });
  const cashIn = req.body?.kind === "in";
  const amount = cents(D(String(req.body?.amount || "").trim()));
  if (amount.isNaN() || !String(req.body?.amount || "").trim()) return err(res, t("prro.bad_amount"));
  await run(res, async () => {
    const p = await Prro.load(store, user);
    if (shiftAway(await p.shift(), req)) throw new PrroError(t("prro.shift_away_err"));
    await p.cash(cashIn, amount, user.short_name);
    await activity.log(db, store.id, user, cashIn ? "prro.cash_in" : "prro.cash_out", { total: activity.money(amount) });
    ok(res, t(cashIn ? "prro.cash_done_in" : "prro.cash_done_out", { total: activity.money(amount) }));
  });
});

post("prro.retry", "/receipts/:receiptId/retry", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  const rc = await db("receipts").where({ id: Number(req.params.receiptId), store_id: store.id }).first();
  if (!rc) fail(404, t("err.bad_request"));
  await run(res, async () => {
    await (await Prro.load(store, user)).retry(rc.id, user.short_name);
    // після реєстрації — фіскальний номер ДПС
    const done = await db("receipts").where({ id: rc.id }).first("fiscal_number");
    ok(res, t("prro.retry_done", { number: done?.fiscal_number || rc.number }));
  });
});

// Відправити всі нефіскалізовані чеки по черзі
post("prro.retry_all", "/retry-all", async (req, res) => {
  const user = requireUser(req);
  const store = await shiftStore(req);
  const prro = await Prro.load(store, user);
  let sent = 0;
  for (const rc of await prro.pendingReceipts()) {
    try { await prro.retry(rc.id, user.short_name); sent++; }
    catch (e) {
      if (e instanceof PrroError) return err(res, t("prro.not_fiscalized", { number: rc.number, error: e.message }));
      throw e;
    }
  }
  ok(res, t("prro.retry_all_done", { count: sent }));
});

// ---------- Налаштування (лише власник) ----------
const opKeyIds = (op) => (op.key_ids || [op.key_id || ""]).filter(Boolean).map((k) => k.toLowerCase());
// «ШЕВЧЕНКО ТАРАС ГРИГОРОВИЧ» → «Шевченко Т. Г.»
function short(full) {
  const parts = String(full || "").split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return [parts[0][0].toUpperCase() + parts[0].slice(1).toLowerCase(), ...parts.slice(1).map((w) => w[0].toUpperCase() + ".")].join(" ");
}
// Власник і учасники: чи пов'язані з касиром податкової, чи є ключ і чи він той самий
async function cashiers(store, cfg) {
  const rows = [];
  for (const [u, m] of [[store.owner, null], ...store.members.filter((x) => x.user).map((x) => [x.user, x])]) {
    const pk = await keyRow(u.id);
    const keyId = pk ? String(rowInfo(pk).key_id || "").toLowerCase() : "";
    const op = m ? operatorOf(cfg, m.prro_key_id)
      : operatorOf(cfg, cfg.owner_op) || (cfg.owner_op === "-" ? null : operatorOf(cfg, keyId));
    rows.push({ user: u, owner: !m, key: pk, op, key_ok: !!(op && opKeyIds(op).includes(keyId)) });
  }
  return rows;
}
// Підписи касирів податкової: ПІБ з податкової, інакше — з завантаженого ключа (за РНОКПП)
function operatorLabels(cfg, rows) {
  const names = {};
  for (const c of rows) {
    if (!c.key) continue;
    const info = rowInfo(c.key);
    for (const reg of [info.drfo, info.edrpou]) if (reg && !(String(reg) in names)) names[String(reg)] = info.short_name || short(info.name || "");
  }
  return operatorsOf(cfg).map((o) => {
    let name = o.name || names[o.reg_num || ""] || "";
    if (name && name === name.toUpperCase() && name.split(/\s+/).length > 1) name = short(name);
    const label = name && o.reg_num ? `${name} · РНОКПП ${o.reg_num}` : name || (o.reg_num ? `РНОКПП ${o.reg_num}` : (o.key_id || "").slice(0, 12));
    return { id: o.id || o.key_id, label, chief: !!o.chief };
  });
}

get("/settings", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const cfg = await settingsRow(store.id);
  const prro = await Prro.load(store, user);
  const ready = await prro.ready();
  const rows = await cashiers(store, cfg);
  const ownerKey = await keyRow(store.owner_id);
  const check = JSON.parse(cfg.last_check_json || "{}");
  res.json({
    ok: true, live_confirm: LIVE_CONFIRM, modes: MODES,
    cfg: { mode: cfg.mode, fiscal_num: cfg.fiscal_num || "", shift_open: !!cfg.shift_id, has_key: !!ownerKey, ready, shared_key: bool(cfg.shared_key),
      auto_close: bool(cfg.auto_close), auto_close_at: cfg.auto_close_at || "23:50",
      check_fail: cfg.last_check_at && !bool(cfg.last_check_ok) ? { time: kyiv(cfg.last_check_at), error: check.error || "" } : null },
    cashiers: rows.map((c) => ({ user_id: c.user.id, name: c.user.full_name, first_name: c.user.first_name, initials: c.user.initials,
      avatar: c.user.avatar_url, owner: c.owner, has_key: !!c.key, key_ok: c.key_ok, op: c.op ? { id: c.op.id, chief: !!c.op.chief } : null })),
    op_labels: operatorLabels(cfg, rows), owner_key: !!ownerKey,
    can_live: !!(ready && ["test", "live"].includes(cfg.mode) && await tested(store)),
    // офлайн-режим: яка каса (ПК з програмою) видає фіскальні чеки без зв'язку; supported — податкова дала дані офлайн-сесії
    offline: { ws_id: await offlineTillId(cfg, store.id), supported: !!(cfg.offline_session_id && cfg.offline_seed),
      tills: (await db("workstations").where({ store_id: store.id }).orderBy("id").select("id", "name")).map((w) => ({ id: w.id, name: w.name })) },
  });
});

// Каса, що видає фіскальні чеки без зв'язку (одна на ПРРО: у офлайн-сесії номери йдуть одним ланцюжком). Вимкнути не можна —
// без зв'язку з ДПС чеки лише фіскальні в офлайн-режимі (lib/offlineTill.js)
post("prro.offline_till", "/offline-till", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const cfg = await settingsRow(store.id);
  const id = req.body?.ws_id ? Number(req.body.ws_id) : null;
  const ws = id ? await db("workstations").where({ id, store_id: store.id }).first() : null;
  if (!ws) return err(res, t("err.bad_request"));
  if ((await db("fiscal_docs").where({ store_id: store.id, status: "offline" }).first("id"))) return err(res, t("offline.till_busy"));
  if ((cfg.offline_ws_id || null) === ws.id) return ok(res, t("prro.saved"));
  await db("prro_settings").where({ id: cfg.id }).update({ offline_ws_id: ws.id, updated_at: nowSql() });
  await activity.log(db, store.id, user, "prro.offline_till", { name: ws.name });
  ok(res, t("offline.till_saved", { name: ws.name }));
});

// Каси (ПРРО), доступні завантаженому ключу
get("/registers", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const prro = await Prro.load(store, user);
  const bound = Object.fromEntries((await db("workstations").where({ store_id: store.id }).whereNotNull("fiscal_num").select("id", "name", "fiscal_num"))
    .map((w) => [w.fiscal_num, { ws_id: w.id, name: w.name }]));
  await run(res, async () => res.json({ ok: true, items: await prro.registers(), current: prro.cfg.fiscal_num, bound }));
});

post("prro.register", "/register", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const fn = String(req.body?.fiscal_num || "").trim();
  if (!/^\d+$/.test(fn)) return err(res, t("prro.pick_register"));
  await run(res, async () => {
    await (await Prro.load(store, user)).selectRegister(fn);
    ok(res, t("prro.register_saved", { fn }));
  });
});

// Оновити список касирів з податкової
post("prro.operators", "/operators", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  await run(res, async () => {
    const ops = await (await Prro.load(store, user)).operators();
    ok(res, t("prro.operators_loaded", { count: ops.length }));
  });
});

// Пов'язати учасника з касиром податкової (роль і права каси — за даними податкової)
post("prro.link", "/link", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const cfg = await settingsRow(store.id);
  const uid = Number(req.body?.user_id);
  const keyId = req.body?.key_id || "";
  if (uid === store.owner_id) {
    // власник обирає свою посаду в податковій (напр. старший касир чужого ФОП)
    const op = operatorOf(cfg, keyId);
    await db("prro_settings").where({ id: cfg.id }).update({ owner_op: op ? op.id : "-" });
    await activity.log(db, store.id, user, "prro.link", { name: user.full_name, op: op?.name || "—" });
    return ok(res, t(op ? "prro.linked" : "prro.unlinked", { name: user.full_name }));
  }
  const m = store.members.find((x) => x.user_id === uid);
  if (!m) return err(res, t("prro.no_member"));
  const op = await linkMember(db, m, keyId || null, cfg);
  await activity.log(db, store.id, user, "prro.link", { name: m.user.full_name, op: op?.name || "—" });
  ok(res, t(op ? "prro.linked" : "prro.unlinked", { name: m.user.full_name }));
});

// Файл ключа з форми
function keyData(req) {
  const file = req.files?.key?.[0];
  if (!file?.originalname) throw new PrroError(t("prro.key_missing"));
  if (file.size > MAX_KEY_SIZE) throw new PrroError(t("prro.key_too_big"));
  const certs = (req.files?.certs || []).slice(0, MAX_CERT_FILES).filter((f) => f.originalname);
  if (certs.some((f) => f.size > MAX_KEY_SIZE)) throw new PrroError(t("prro.key_too_big"));
  return { key: file.buffer, password: String(req.body?.password || ""), certs: certs.map((f) => f.buffer) };
}
const openShiftWithKey = (userId) => db("prro_shifts").where({ key_user_id: userId }).whereNull("closed_at").first("id");

// Власник завантажує ключ КЕП касира за нього (як у Приваті / Checkbox — один раз)
post("prro.member_key", "/member-key/:userId", keyFiles, async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const m = store.members.find((x) => x.user_id === Number(req.params.userId));
  if (!m) return err(res, t("prro.no_member"));
  if (await openShiftWithKey(m.user_id)) return err(res, t("prro.key_in_use"));
  await runKey(res, async () => {
    const k = keyData(req);
    const info = await saveUserKey(m.user_id, k.key, k.password, k.certs);
    const cfg = await settingsRow(store.id);
    if (operatorOf(cfg, info.key_id)) await linkMember(db, m, info.key_id, cfg);
    await activity.log(db, store.id, user, "prro.member_key", { name: m.user.full_name });
    ok(res, t("prro.member_key_saved", { name: m.user.full_name }));
  });
});

// Чи зареєстровано ключ людини для каси магазину (5-ПРРО)
get("/access/:userId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const uid = Number(req.params.userId);
  if (uid !== store.owner_id && !store.members.some((m) => m.user_id === uid)) return err(res, t("prro.no_key"));
  const pk = await keyRow(uid);
  if (!pk) return err(res, t("prro.no_key"));
  const prro = await Prro.load(store, user);
  if (!prro.cfg.fiscal_num) return err(res, t("prro.pick_register"));
  await run(res, async () => {
    const has = await prro.checkAccess(pk);
    res.json({ ok: true, access: has, message: t(has ? "prro.access_ok" : "prro.access_no", { fn: prro.cfg.fiscal_num }) });
  });
});

post("prro.shared", "/shared", async (req, res) => {
  const store = await getStore(req, { owner: true });
  const cfg = await settingsRow(store.id);
  await db("prro_settings").where({ id: cfg.id }).update({ shared_key: bool(req.body?.shared_key) });
  ok(res, t("prro.saved"));
});

// Автозакриття зміни: щодня о вказаній годині (за Києвом) — Z-звіт і закриття зміни
post("prro.auto_close", "/auto-close", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const cfg = await settingsRow(store.id);
  const on = bool(req.body?.auto_close);
  const at = String(req.body?.auto_close_at || "").trim();
  if (!TIME_RE.test(at)) return err(res, t("prro.auto_close_bad_time"));
  if (on === bool(cfg.auto_close) && at === cfg.auto_close_at) return ok(res, t("prro.saved"));
  await db("prro_settings").where({ id: cfg.id }).update({ auto_close: on, auto_close_at: at, updated_at: nowSql() });
  await activity.log(db, store.id, user, "prro.auto_close", { state: t(on ? "prro.auto_close_on" : "prro.auto_close_off", { time: at }) });
  ok(res, t("prro.auto_close_saved"));
});

post("prro.check", "/check", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  await run(res, async () => { await (await Prro.load(store, user)).check(); ok(res, t("prro.check_ok")); });
});

// Перемикач режиму із запобіжниками
post("prro.mode", "/mode", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const prro = await Prro.load(store, user);
  const cfg = prro.cfg;
  const mode = req.body?.mode;
  if (!MODES.includes(mode) || mode === cfg.mode) return ok(res, t("prro.saved"));
  if (cfg.shift_id) return err(res, t("prro.locked_shift"));
  if ((await prro.pendingReceipts()).length) return err(res, t("prro.locked_pending"));
  if (mode !== "off" && !(await prro.ready())) return err(res, t("prro.not_ready"));
  const upd = { mode };
  if (mode === "live") {
    if (cfg.mode !== "test" || !(await tested(store))) return err(res, t("prro.need_test"));
    if (String(req.body?.confirm || "").trim().toUpperCase() !== LIVE_CONFIRM) return err(res, t("prro.need_confirm", { word: LIVE_CONFIRM }));
    upd.live_since = nowSql();
    upd.live_fns = JSON.stringify([...new Set([...liveFns(cfg), String(cfg.fiscal_num)])]);
  }
  await prro.save(upd);
  await activity.log(db, store.id, user, "prro.mode", { mode: t("prro.mode_" + mode) });
  ok(res, t("prro.mode_changed", { mode: t("prro.mode_" + mode) }));
});

get("/docs/:docId.xml", async (req, res) => {
  const store = await getStore(req, { owner: true });
  const d = await docOr404(store, req.params.docId);
  let body = d.xml || "";
  if (d.ticket) body += "\n\n<!-- Квитанція податкової -->\n" + d.ticket.replace("<?xml", "<!-- ?xml").replace("?>", "? -->");
  res.type("text/plain; charset=utf-8").send(body);
});

export default router;

// ---------- Особистий ключ КЕП (профіль) — /api/prro ----------
export const keyRoutes = express.Router();

// Одразу після вибору файлу: що це за ключ і чи потрібен окремий сертифікат (пароль не потрібен)
keyRoutes.post("/key/probe", upload.single("key"), async (req, res) => {
  requireUser(req);
  if (!req.file?.originalname) return badRequest(res);
  res.json({ ok: true, ...(await probe(req.file.buffer, req.file.originalname)) });
});

// «Перевірити ключ»: відкриває ключ і показує власника, нічого не зберігаючи
keyRoutes.post("/my-key/check", keyFiles, async (req, res) => {
  requireUser(req);
  await runKey(res, async () => {
    const k = keyData(req);
    const info = await inspectKey(k.key, k.password, k.certs);
    res.json({ ok: true, info: Object.fromEntries(["name", "drfo", "edrpou", "issuer", "valid_to", "key_id"].map((x) => [x, info[x]])),
      message: t("prro.key_check_ok", { name: info.name || "—" }) });
  });
});

keyRoutes.post("/my-key", keyFiles, async (req, res) => {
  const user = requireUser(req);
  if (await openShiftWithKey(user.id)) return err(res, t("prro.key_in_use"));
  await runKey(res, async () => {
    const k = keyData(req);
    const info = await saveUserKey(user.id, k.key, k.password, k.certs);
    ok(res, t("prro.key_saved", { name: info.name || "—" }));
  });
});

keyRoutes.post("/my-key/delete", async (req, res) => {
  const user = requireUser(req);
  if (await openShiftWithKey(user.id)) return err(res, t("prro.key_in_use"));
  await db("prro_keys").where({ user_id: user.id }).del();
  ok(res, t("prro.key_deleted"));
});
