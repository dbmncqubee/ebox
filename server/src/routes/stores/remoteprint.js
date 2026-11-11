// Друк з телефона / ноутбука на принтерах кас. Телефон і браузер не бачать принтерів, підключених до ПК, тож:
//  1. Програма EBox на ПК (каса цього магазину) раз на кілька секунд стукає сюди (print-poll): каже, які принтери чеків
//     і етикеток вона віддає, і забирає завдання друку для себе. Зовнішній IP запиту запам'ятовуємо.
//  2. Телефон (право «print_remote») бачить принтери кас, що на зв'язку й у тій самій мережі (той самий зовнішній IP;
//     IPv6 — та сама підмережа /64). Принтери чеків і етикеток — окремо. Жодної в цій мережі (VPN, iCloud Private Relay,
//     мобільний інтернет на телефоні) — віддаємо каси магазину з інших мереж з позначкою far: телефон спершу питає.
//     Немає жодної — reason: no_till (ПК не на зв'язку) чи no_share (на зв'язку, але принтер цього виду не віддає).
//  3. Телефон надсилає сторінку друку (print-jobs) і чекає, поки каса скаже «надруковано» чи помилку. Кожне надсилання — у журнал.
import { db, insert, nowSql, parseSql } from "../../db.js";
import { namedRouter, getStore, requireUser, badRequest, fail } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import * as activity from "../../lib/activity.js";
import { checkToken } from "./workstations.js";

const { router, get, post } = namedRouter();
const KINDS = ["receipt", "label"];
const ONLINE_MS = 30000;          // каса забирає завдання раз на ~3 с; 30 с тиші — вважаємо, що її немає
const ALIVE_MS = 75000;           // каса, що нічого не віддає, стукає раз на 30 с — так бачимо, що ПК хоча б на зв'язку
const QUEUE_MS = 3 * 60000;       // завдання, яке каса не забрала за 3 хв, — помилка (ПК вимкнули)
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
const cleanPrinter = (p) => (p && typeof p === "object" && p.name ? { name: String(p.name).slice(0, 200), label: String(p.label || p.name).slice(0, 200) } : null);

// Каси магазину, що зараз віддають принтер цього виду: спершу ті, що в мережі запиту; немає таких — з інших мереж (far)
async function available(store, req, kind) {
  const ip = clientIp(req);
  const rows = await db("workstations").where({ store_id: store.id }).whereNotNull("token_hash").orderBy("id");
  const age = (w) => { const seen = parseSql(w.print_seen); return seen ? Date.now() - seen.getTime() : Infinity; };
  const sharing = rows.filter((w) => age(w) < ONLINE_MS && parse(w.printers)?.[kind]);
  const near = sharing.filter((w) => sameNet(ip, w.public_ip));
  const far = !near.length;
  const items = (far ? sharing : near).map((w) => ({ ws_id: w.id, ws_name: w.name, printer: parse(w.printers)[kind].name, label: parse(w.printers)[kind].label, far }));
  // чому порожньо — щоб телефон пояснив, а не мовчки відкривав друк браузера
  const reason = items.length ? "" : !rows.length ? "none" : rows.some((w) => age(w) < ALIVE_MS) ? "no_share" : "no_till";
  return { items, reason };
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
    id = await insert(trx, "print_jobs", { store_id: store.id, workstation_id: ws.ws_id, user_id: user.id, kind, printer: ws.printer,
      title, html, opts: JSON.stringify(opts), status: "queued", created_at: nowSql() });
    await activity.log(trx, store.id, user, "print.remote", { kind: t(`rp.kind_${kind}`), name: title, copies: opts.copies, till: ws.ws_name, printer: ws.label });
  });
  res.json({ ok: true, id });
});

get("/print-jobs/:jobId", async (req, res) => {
  const store = await getStore(req);
  const job = await db("print_jobs").where({ id: Number(req.params.jobId), store_id: store.id }).first();
  if (!job || (job.user_id !== req.user.id && !store.isOwner(req.user))) fail(404, t("err.bad_request"));
  res.json({ ok: true, state: job.status, error: job.error || "" });   // не «status»: api.js кладе туди HTTP-код
});

// --- Каса (програма EBox на ПК) ---
// Принтери, які віддає ця каса, + завдання для неї (одразу позначаються «друкується», щоб не надрукувати двічі)
post("stores.print_poll", "/workstations/:wsId/print-poll", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, error: t("ws.not_bound"), unbound: true });
  const p = req.body?.printers || {};
  const printers = req.body?.share ? { receipt: cleanPrinter(p.receipt), label: cleanPrinter(p.label) } : null;
  const shared = printers && (printers.receipt || printers.label) ? JSON.stringify(printers) : null;
  await db("workstations").where({ id: ws.id }).update({ printers: shared, public_ip: clientIp(req), print_seen: nowSql(), last_seen: nowSql() });
  // давні незабрані завдання — помилка, щоб телефон не чекав вічно
  const stale = new Date(Date.now() - QUEUE_MS);
  await db("print_jobs").where({ workstation_id: ws.id, status: "queued" }).where("created_at", "<", nowSql(stale))
    .update({ status: "error", error: t("rp.timeout"), done_at: nowSql() });
  const jobs = await db("print_jobs").where({ workstation_id: ws.id, status: "queued" }).orderBy("id").limit(5);
  if (jobs.length) await db("print_jobs").whereIn("id", jobs.map((j) => j.id)).andWhere({ status: "queued" }).update({ status: "printing" });
  res.json({ ok: true, jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, printer: j.printer, title: j.title, html: j.html, opts: parse(j.opts) || {} })) });
});

post("stores.print_done", "/workstations/:wsId/print-jobs/:jobId/done", async (req, res) => {
  const store = await getStore(req);
  const ws = await checkToken(store, req.params.wsId, req.body?.token);
  if (!ws) return res.status(409).json({ ok: false, unbound: true });
  const ok = !!req.body?.ok;
  await db("print_jobs").where({ id: Number(req.params.jobId), workstation_id: ws.id })
    .update({ status: ok ? "done" : "error", error: ok ? null : String(req.body?.error || t("rp.failed")).slice(0, 300), done_at: nowSql(), html: "" });
  res.json({ ok: true });
});

export default router;
