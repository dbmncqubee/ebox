// Друк з телефона / ноутбука на принтерах кас. Телефон і браузер не бачать принтерів, підключених до ПК, тож:
//  1. Програма EBox на ПК (каса магазину) раз на кілька секунд стукає сюди (print-poll): каже, які принтери чеків
//     і етикеток вона віддає, і забирає завдання друку для себе. Зовнішній IP запиту запам'ятовуємо.
//  2. Телефон (право «print_remote») бачить принтери кас усіх своїх магазинів, де в нього це право (каса може бути
//     прив'язана до іншого магазину, ніж відкритий на телефоні), що на зв'язку й у тій самій мережі (той самий зовнішній IP;
//     IPv6 — та сама підмережа /64). Принтери чеків і етикеток — окремо. Жодної в цій мережі (VPN, iCloud Private Relay,
//     мобільний інтернет на телефоні) — віддаємо каси з інших мереж з позначкою far: телефон спершу питає.
//     Немає жодної — reason: no_till (ПК не на зв'язку) чи no_share (на зв'язку, але принтер цього виду не віддає).
//  3. Телефон надсилає сторінку друку (print-jobs) і чекає, поки каса скаже «надруковано» чи помилку. Кожне надсилання — у журнал.
//  4. Черга друку: телефон бачить свої завдання (print-queue), каса — завдання для себе й від кого вони (workstations/:id/print-queue);
//     завдання в черзі можна скасувати, а з помилкою — надіслати ще раз.
//  5. Каса «з підтвердженням» — окремо для чеків і етикеток (printers.receipt.ask / printers.label.ask): таких завдань сама не забирає — людина на касі натискає «Друкувати» (accept) чи «Відхилити»
//     у «Черзі друку»; такі завдання чекають до 30 хв. Програма для ПК може й сама надсилати на інші каси (exclude — свої каси).
import { db, insert, nowSql, parseSql } from "../../db.js";
import { namedRouter, getStore, requireUser, badRequest, fail } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { Store, userStores, userFromRow } from "../../lib/model.js";
import { checkToken } from "./workstations.js";

const { router, get, post } = namedRouter();
const KINDS = ["receipt", "label"];
const ONLINE_MS = 30000;          // каса забирає завдання раз на ~3 с; 30 с тиші — вважаємо, що її немає
const ALIVE_MS = 75000;           // каса, що нічого не віддає, стукає раз на 30 с — так бачимо, що ПК хоча б на зв'язку
const QUEUE_MS = 3 * 60000;       // завдання, яке каса не забрала за 3 хв, — помилка (ПК вимкнули)
const ASK_MS = 30 * 60000;        // каса з підтвердженням: завдання чекає людину до 30 хв
const SHOW_MS = 24 * 3600000;     // у черзі видно завдання за добу
const MAX_HTML = 1_500_000;

// Зовнішній IP запиту (за проксі Railway — X-Real-IP / X-Forwarded-For, як у сеансах)
const clientIp = (req) => String(req.get("x-real-ip") || req.ip || "").replace(/^::ffff:/, "").slice(0, 64);
// Та сама мережа: IPv4 — той самий зовнішній адрес (NAT роутера), IPv6 — та сама підмережа /64
function sameNet(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (!a.includes(":") || !b.includes(":")) return false;
  const p = (ip) => {
    const [head, tail = ""] = ip.toLowerCase().split("::");
    const h = head ? head.split(":") : [], tl = tail ? tail.split(":") : [];
    const full = [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill("0"), ...tl];
    return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
  };
  return p(a) === p(b);
}
const parse = (s) => { try { return JSON.parse(s || "null"); } catch { return null; } };
const cleanPrinter = (p) => (p && typeof p === "object" && p.name
  ? { name: String(p.name).slice(0, 200), label: String(p.label || p.name).slice(0, 200), ...(p.ask ? { ask: true } : {}) } : null);
// завдання цього виду каса друкує лише після підтвердження людиною
const asks = (printers, kind) => !!parse(printers)?.[kind]?.ask;
const iso = (s) => parseSql(s)?.toISOString() || null;

// Магазини користувача, де він може друкувати на касах: id → назва
async function printStores(user) {
  const out = new Map();
  for (const st of await Promise.all((await userStores(user)).map((row) => Store.load(row.id)))) {
    if (st?.can(user, "print_remote")) out.set(st.id, st.name);
  }
  return out;
}

// Каси, що зараз віддають принтер цього виду: спершу ті, що в мережі запиту; немає таких — з інших мереж (far).
// Каси шукаємо в усіх магазинах користувача з правом друку: ПК може бути касою іншого магазину, ніж відкритий на телефоні.
async function available(store, req, kind) {
  const ip = clientIp(req);
  const stores = await printStores(req.user);
  if (!stores.size) return { items: [], reason: "none" };
  // свої каси програма для ПК не пропонує (exclude — id кас цього ПК)
  const skip = new Set(String(req.query.exclude || "").split(",").map(Number).filter(Boolean));
  const rows = (await db("workstations").whereIn("store_id", [...stores.keys()]).whereNotNull("token_hash").orderBy("id")).filter((w) => !skip.has(w.id));
  const age = (w) => { const seen = parseSql(w.print_seen); return seen ? Date.now() - seen.getTime() : Infinity; };
  const sharing = rows.filter((w) => age(w) < ONLINE_MS && parse(w.printers)?.[kind]);
  const near = sharing.filter((w) => sameNet(ip, w.public_ip));
  const far = !near.length;
  // ПК відкритого магазину — першим. Показуємо сам пристрій (ім'я комп'ютера), а не касу: це запит на ПК з принтером.
  // Один ПК, прив'язаний до кас кількох магазинів, — один рядок (той самий комп'ютер, мережа й принтер)
  const list = (far ? sharing : near).sort((a, b) => (a.store_id === store.id ? 0 : 1) - (b.store_id === store.id ? 0 : 1));
  const seen = new Set();
  const items = [];
  for (const w of list) {
    const pr = parse(w.printers)[kind];
    const key = `${w.device_name || "#" + w.id}|${w.public_ip}|${pr.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ ws_id: w.id, ws_name: deviceName(w), store_id: w.store_id, printer: pr.name, label: pr.label, far, ask: asks(w.printers, kind) });
  }
  // чому порожньо — щоб телефон пояснив, а не мовчки відкривав друк браузера
  // каса з вимкненим «Приймати друк» (printers.off) — для інших пристроїв її немає зовсім: ні в списку, ні в поясненнях
  const tills = rows.filter((w) => !parse(w.printers)?.off);
  const reason = items.length ? "" : !tills.length ? "none" : tills.some((w) => age(w) < ALIVE_MS) ? "no_share" : "no_till";
  return { items, reason };
}

// ПК, як його бачать інші пристрої: ім'я комп'ютера (з програми EBox), інакше — назва каси
const deviceName = (w) => w.device_name || w.name;

// Рядок черги: що, на якому принтері (й ПК), від кого, стан і місце в черзі
async function queueRows(jobs) {
  const wsRows = await db("workstations").whereIn("id", [...new Set(jobs.map((j) => j.workstation_id))]).select("id", "name", "device_name", "printers");
  const ws = new Map(wsRows.map((w) => [w.id, deviceName(w)]));
  const pr = new Map(wsRows.map((w) => [w.id, w.printers]));
  // автори завдань — одним запитом
  const uids = [...new Set(jobs.map((j) => j.user_id).filter(Boolean))];
  const users = new Map((uids.length ? await db("users").whereIn("id", uids) : []).map((r) => [r.id, userFromRow(r)?.short_name || ""]));
  const waiting = jobs.filter((j) => j.status === "queued");
  return jobs.map((j) => ({
    id: j.id, kind: j.kind, title: j.title, printer: j.printer, till: ws.get(j.workstation_id) || "", from: users.get(j.user_id) || "",
    state: j.status, error: j.error || "", copies: parse(j.opts)?.copies || 1, created: iso(j.created_at), done: iso(j.done_at),
    // місце в черзі цієї каси (1 — наступне); друкується — 0
    place: j.status === "queued" ? waiting.filter((x) => x.workstation_id === j.workstation_id && x.id <= j.id).length : 0,
    retry: j.status === "error" && !!j.html,
    // каса з підтвердженням — завдання чекає людину на касі
    hold: j.status === "queued" && asks(pr.get(j.workstation_id), j.kind),
  }));
}
const recent = (q) => q.where("created_at", ">", nowSql(new Date(Date.now() - SHOW_MS))).orderBy("id", "desc").limit(40);
// давні незабрані завдання — помилка, щоб ніхто не чекав вічно; забране, але без відповіді (ПК вимкнули посеред друку) — теж
const ago = (ms) => nowSql(new Date(Date.now() - ms));
async function expire(where) {
  // з підтвердженням чекають довше (людина могла відійти) — для того виду, де каса питає
  const old = await db("print_jobs").where({ ...where, status: "queued" }).where("created_at", "<", ago(QUEUE_MS)).select("id", "kind", "workstation_id");
  if (old.length) {
    const pr = new Map((await db("workstations").whereIn("id", [...new Set(old.map((j) => j.workstation_id))]).select("id", "printers")).map((w) => [w.id, w.printers]));
    const late = old.filter((j) => !asks(pr.get(j.workstation_id), j.kind)).map((j) => j.id);
    if (late.length) await db("print_jobs").whereIn("id", late).andWhere({ status: "queued" }).update({ status: "error", error: t("rp.timeout"), done_at: nowSql() });
  }
  await db("print_jobs").where({ ...where, status: "queued" }).where("created_at", "<", ago(ASK_MS))
    .update({ status: "error", error: t("rp.timeout_ask"), done_at: nowSql() });
  await db("print_jobs").where({ ...where, status: "printing" }).where("created_at", "<", ago(QUEUE_MS + 2 * 60000))
    .update({ status: "error", error: t("rp.lost"), done_at: nowSql() });
}

// --- Телефон / ноутбук ---
get("/remote-printers", async (req, res) => {
  const store = await getStore(req);
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : "receipt";
  if (!store.can(req.user, "print_remote")) return res.json({ ok: true, items: [], allowed: false });
  res.json({ ok: true, ...(await available(store, req, kind)), allowed: true });
});

post("stores.print_job_create", "/print-jobs", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "print_remote" });
  const b = req.body || {};
  const kind = KINDS.includes(b.kind) ? b.kind : null;
  const html = String(b.html || "");
  if (!kind || !html) return badRequest(res);
  if (html.length > MAX_HTML) return badRequest(res, t("err.too_long"));
  const ws = (await available(store, req, kind)).items.find((w) => w.ws_id === Number(b.workstation_id));
  if (!ws) return badRequest(res, t("rp.gone"));
  const o = b.opts || {};
  const opts = { width: Number(o.width) || undefined, height: Number(o.height) || undefined, dir: Number(o.dir) || 0,
    copies: Math.min(999, Math.max(1, parseInt(o.copies, 10) || 1)) };
  const title = String(b.title || "").trim().slice(0, 200) || t(`rp.kind_${kind}`);
  let id;
  await db.transaction(async (trx) => {
    // завдання — у магазині каси (його забирає саме вона); у журнал — магазину, звідки надіслали
    id = await insert(trx, "print_jobs", { store_id: ws.store_id, workstation_id: ws.ws_id, user_id: user.id, kind, printer: ws.printer,
      title, html, opts: JSON.stringify(opts), status: "queued", created_at: nowSql() });
    await activity.log(trx, store.id, user, "print.remote", { kind: t(`rp.kind_${kind}`), name: title, copies: opts.copies, till: ws.ws_name, printer: ws.label });
  });
  res.json({ ok: true, id });
});

// Завдання, яке бачить користувач: своє, або в магазині, де він власник
async function ownJob(req) {
  const job = await db("print_jobs").where({ id: Number(req.params.jobId) }).first();
  if (!job) fail(404, t("err.bad_request"));
  if (job.user_id !== req.user.id) {
    const st = await Store.load(job.store_id);
    if (!st?.isOwner(req.user)) fail(404, t("err.bad_request"));
  }
  return job;
}

get("/print-jobs/:jobId", async (req, res) => {
  await getStore(req);
  const job = await ownJob(req);
  res.json({ ok: true, state: job.status, error: job.error || "" });   // не «status»: api.js кладе туди HTTP-код
});

// Мої завдання за добу (з усіх магазинів) — вікно «Черга друку» на телефоні
get("/print-queue", async (req, res) => {
  const user = requireUser(req);
  await getStore(req);
  await expire({ user_id: user.id });
  const jobs = await recent(db("print_jobs").where({ user_id: user.id }));
  res.json({ ok: true, items: await queueRows(jobs) });
});

// Скасувати завдання, яке каса ще не забрала
post("stores.print_job_cancel", "/print-jobs/:jobId/cancel", async (req, res) => {
  await getStore(req);
  const job = await ownJob(req);
  const n = await db("print_jobs").where({ id: job.id, status: "queued" }).update({ status: "cancelled", html: "", done_at: nowSql() });
  res.json(n ? { ok: true } : { ok: false, error: t("rp.cant_cancel") });
});

// Надіслати ще раз завдання з помилкою (на ту саму касу)
post("stores.print_job_retry", "/print-jobs/:jobId/retry", async (req, res) => {
  await getStore(req);
  const job = await ownJob(req);
  if (job.status !== "error" || !job.html) return badRequest(res, t("rp.cant_retry"));
  await db("print_jobs").where({ id: job.id }).update({ status: "queued", error: null, done_at: null, created_at: nowSql() });
  res.json({ ok: true });
});

// --- Каса (програма EBox на ПК) ---
// Принтери, які віддає ця каса, + завдання для неї (одразу позначаються «друкується», щоб не надрукувати двічі)
post("stores.print_poll", "/workstations/:wsId/print-poll", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, error: t("ws.not_bound"), unbound: true });
  const p = req.body?.printers || {};
  const printers = req.body?.share ? { receipt: cleanPrinter(p.receipt), label: cleanPrinter(p.label) } : null;
  // «Приймати друк» вимкнено на ПК (off: true) — інакше null: увімкнено, але принтера «одразу на принтер» не вибрано
  const shared = printers && (printers.receipt || printers.label) ? JSON.stringify(printers) : req.body?.off ? JSON.stringify({ off: true }) : null;
  // види, які каса друкує сама (без підтвердження)
  const auto = KINDS.filter((k) => !printers?.[k]?.ask);
  await db("workstations").where({ id: ws.id }).update({ printers: shared, public_ip: clientIp(req), print_seen: nowSql(), last_seen: nowSql() });
  await expire({ workstation_id: ws.id });
  // по одному: каса друкує по черзі, решта лишається «У черзі · №…» (видно в «Черзі друку»)
  // з підтвердженням — каса нічого не забирає сама: людина натискає «Друкувати» в «Черзі друку» (accept)
  const jobs = await db("print_jobs").where({ workstation_id: ws.id, status: "queued" }).whereIn("kind", auto).orderBy("id").limit(1);
  if (jobs.length) await db("print_jobs").whereIn("id", jobs.map((j) => j.id)).andWhere({ status: "queued" }).update({ status: "printing" });
  // скільки ще чекає в черзі цієї каси — лічильник на кнопці «Черга друку»
  const waiting = Number((await db("print_jobs").where({ workstation_id: ws.id, status: "queued" }).count({ n: "id" }).first()).n) || 0;
  // з них чекають людину на касі (види «з підтвердженням»)
  const held = Number((await db("print_jobs").where({ workstation_id: ws.id, status: "queued" }).whereNotIn("kind", auto).count({ n: "id" }).first()).n) || 0;
  res.json({ ok: true, waiting, held, jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, printer: j.printer, title: j.title, html: j.html, opts: parse(j.opts) || {} })) });
});

post("stores.print_done", "/workstations/:wsId/print-jobs/:jobId/done", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  const ok = !!req.body?.ok;
  // надруковано — сторінка більше не потрібна; помилка — лишаємо, щоб можна було надіслати ще раз
  await db("print_jobs").where({ id: Number(req.params.jobId), workstation_id: ws.id })
    .update({ status: ok ? "done" : "error", error: ok ? null : String(req.body?.error || t("rp.failed")).slice(0, 300), done_at: nowSql(), ...(ok ? { html: "" } : {}) });
  res.json({ ok: true });
});

// Черга цієї каси за добу: що, від кого, стан — вікно «Черга друку» на ПК
// лише читання — без перевірки підписки (назва null)
post(null, "/workstations/:wsId/print-queue", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  await expire({ workstation_id: ws.id });
  res.json({ ok: true, items: await queueRows(await recent(db("print_jobs").where({ workstation_id: ws.id }))) });
});

// Каса з підтвердженням: людина натиснула «Друкувати» — віддаємо сторінку (позначаємо «друкується»)
post("stores.print_till_accept", "/workstations/:wsId/print-jobs/:jobId/accept", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  const id = Number(req.params.jobId);
  const n = await db("print_jobs").where({ id, workstation_id: ws.id, status: "queued" }).update({ status: "printing" });
  if (!n) return res.json({ ok: false, error: t("rp.cant_accept") });
  const j = await db("print_jobs").where({ id }).first();
  res.json({ ok: true, job: { id: j.id, kind: j.kind, printer: j.printer, title: j.title, html: j.html, opts: parse(j.opts) || {} } });
});

// Каса відхилила завдання — телефон бачить «Відхилено»
post("stores.print_till_reject", "/workstations/:wsId/print-jobs/:jobId/reject", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  const n = await db("print_jobs").where({ id: Number(req.params.jobId), workstation_id: ws.id, status: "queued" })
    .update({ status: "rejected", error: t("rp.rejected"), html: "", done_at: nowSql() });
  res.json(n ? { ok: true } : { ok: false, error: t("rp.cant_cancel") });
});

// Скасувати завдання з каси (ще не забране)
post("stores.print_till_cancel", "/workstations/:wsId/print-jobs/:jobId/cancel", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  const n = await db("print_jobs").where({ id: Number(req.params.jobId), workstation_id: ws.id, status: "queued" })
    .update({ status: "cancelled", html: "", done_at: nowSql() });
  res.json(n ? { ok: true } : { ok: false, error: t("rp.cant_cancel") });
});

export default router;
