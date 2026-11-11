// Друк на принтерах кас (server/src/routes/stores/remoteprint.js). Браузер (телефон, планшет, ноутбук) не бачить принтерів,
// підключених до ПК магазину, — тому сторінку друку можна відправити касі (ПК з програмою EBox), і та надрукує її
// на своєму принтері чеків чи етикеток. Програма для ПК теж може надсилати на інші каси.
// Куди друкувати (routePrint): є каси з принтером цього виду — вікно вибору (RemotePrintUI): «цей пристрій» (вікно друку
// браузера / Windows) або принтер каси; «Запам'ятати» — далі без питань (змінити — «Налаштування → Друк»).
// Кас у магазинах немає — одразу на цьому пристрої; каси є, але принтер не віддають — вибір з поясненням чому;
// на ПК вибраний принтер не підключений — вибір: вікно друку Windows або принтер іншої каси.
import { api } from "./api.js";
import { t } from "./i18n.js";
import { local } from "./storage.js";

// магазин, сторінка якого відкрита (StoreLayout): { id, can }
let store = null;
export const setPrintStore = (s) => { store = s; if (s?.id) local.set(LAST_STORE, String(s.id)); emit({ store: !!s?.can?.print_remote }); };
// магазин для «Налаштування → Друк» (шаблони для пробного друку): відкритий, інакше останній відкритий на цьому пристрої
const LAST_STORE = "ebox:print-last-store";
export const printStoreId = () => store?.id || Number(local.get(LAST_STORE)) || null;
// принтери кас для вибору в налаштуваннях (без кас цього ПК); немає магазину чи права — порожньо
export async function listRemote(kind) {
  if (!store?.id || !store.can?.print_remote) return [];
  const exclude = host?.wsIds ? (await host.wsIds().catch(() => [])).join() : "";
  const j = await api.get(api.url(`/api/stores/${store.id}/remote-printers`, { kind, exclude })).catch(() => null);
  return j?.ok ? j.items : [];
}

// --- Черга друку: кнопка «Черга друку» (бічна панель, меню телефона) і вікно PrintQueue ---
// store — на телефоні відкрито магазин із правом друку на касах; host — цей ПК — каса, що приймає друк;
// mine — скільки надісланих звідси завдань ще не надруковано; till — скільки завдань зараз у черзі цієї каси
let qs = { store: false, host: false, mine: 0, till: 0 };
const subs = new Set();
function emit(patch) {
  const next = { ...qs, ...patch };
  if (Object.keys(next).every((k) => next[k] === qs[k])) return;
  qs = next; subs.forEach((f) => f());
}
export const queueState = () => qs;
export const subscribeQueue = (f) => { subs.add(f); return () => subs.delete(f); };
// каса (RemotePrintHost): { list() → завдання для цієї каси з усіх її магазинів, кожне з cancel() }
let host = null;
export const setPrintHost = (h) => { host = h; emit({ host: !!h, ...(h ? {} : { till: 0 }) }); };
export const isPrintHost = () => !!host;
export const setTillWaiting = (n) => emit({ till: n });
export const hostQueue = () => (host ? host.list() : Promise.resolve([]));
// мої завдання (з цього облікового запису) — через відкритий магазин
const active = new Set();
const track = (id, on) => { if (on) active.add(id); else active.delete(id); emit({ mine: active.size }); };
export async function myQueue() {
  if (!store?.id) return [];
  const r = await api.get(`/api/stores/${store.id}/print-queue`).catch(() => null);
  return r?.ok ? r.items : [];
}
export const cancelMine = (id) => api.post(`/api/stores/${store?.id}/print-jobs/${id}/cancel`, {}).then((r) => { if (r?.ok) track(id, false); return r; });
export async function retryMine(job) {
  const r = await api.post(`/api/stores/${store?.id}/print-jobs/${job.id}/retry`, {}).catch(() => null);
  if (r?.ok) follow(store.id, job.id, { label: job.printer, ws_name: job.till, ask: job.hold });
  return r || { ok: false, error: t("cart.network") };
}
// вікно вибору й повідомлення (компонент RemotePrintUI реєструє себе тут)
let ui = null;
export const registerRemoteUI = (u) => { ui = u; return () => { if (ui === u) ui = null; }; };

const LAST = "ebox:remote-printer";
export const keyOf = (p) => `${p.ws_id}|${p.printer}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Запам'ятований вибір на цьому пристрої (для чеків і етикеток окремо): { key: "local" | "ws|принтер", label }; немає — питати
const TARGET = "ebox:print-target";
export const printTarget = (kind) => local.json(`${TARGET}:${kind}`, null);
export const setPrintTarget = (kind, v) => (v ? local.setJson(`${TARGET}:${kind}`, v) : local.set(`${TARGET}:${kind}`, null));

// Етикетка в N копіях — та сама сторінка N разів: відправляємо одну, каса повторить її сама (менше даних)
function squeeze(html, copies) {
  const n = Number(copies) || 1;
  const m = /<body>([\s\S]*)<\/body>/.exec(html);
  if (n < 2 || !m || m[1].length % n) return { html, copies: 1 };
  const one = m[1].slice(0, m[1].length / n);
  return one.repeat(n) === m[1] ? { html: html.replace(m[1], one), copies: n } : { html, copies: 1 };
}
// на касі: повторити сторінку copies разів
export function expand(html, copies) {
  const n = Number(copies) || 1;
  return n < 2 ? html : html.replace(/<body>([\s\S]*)<\/body>/, (_, body) => `<body>${body.repeat(n)}</body>`);
}

// Куди друкувати. missing — на ПК вибраний принтер не підключений.
// → { local: true } — друкувати на цьому пристрої (вікно друку браузера / Windows); інакше { ok, error?, remote?, cancelled? }
export async function routePrint(kind, html, size = {}, { missing = "" } = {}) {
  const LOCAL = { local: true };
  const can = !!(store?.id && store.can?.print_remote);
  let items = [], reason = "";
  if (can) {
    const exclude = host?.wsIds ? (await host.wsIds().catch(() => [])).join() : "";
    const j = await api.get(api.url(`/api/stores/${store.id}/remote-printers`, { kind, exclude })).catch(() => null);
    items = j?.ok ? j.items : [];
    reason = j?.ok ? j.reason || "" : "";
  }
  const saved = printTarget(kind);
  const savedHit = saved && saved.key !== "local" ? items.find((p) => keyOf(p) === saved.key) : null;
  if (!missing) {
    if (saved?.key === "local") return LOCAL;
    if (savedHit) return send(kind, html, size, savedHit);
    // жодної каси в магазинах — друкуємо тут, як завжди
    if (!items.length && (!reason || reason === "none")) return LOCAL;
  }
  if (!ui) return LOCAL;
  const last = saved?.key || local.get(`${LAST}:${kind}`) || "";
  const choice = await ui.pick({ kind, items, last, reason: items.length ? "" : reason, missing,
    gone: saved && saved.key !== "local" && !savedHit ? saved.label : "" });
  if (!choice) return { ok: true, cancelled: true };                 // закрили вікно — нічого не друкуємо
  const tgt = choice.target;
  if (choice.remember) setPrintTarget(kind, tgt === "local" ? { key: "local", label: "" } : { key: keyOf(tgt), label: `${tgt.label} · ${tgt.ws_name}` });
  if (tgt === "local") return LOCAL;
  return send(kind, html, size, tgt);
}

async function send(kind, html, size, pick) {
  local.set(`${LAST}:${kind}`, keyOf(pick));
  const sq = squeeze(html, size.copies);
  const { title, copies: _c, ...opts } = size;
  const r = await api.post(`/api/stores/${store.id}/print-jobs`, { workstation_id: pick.ws_id, kind, html: sq.html, title,
    opts: { ...opts, copies: sq.copies } }).catch(() => null);
  if (!r?.ok) return { ok: false, error: r?.error || t("cart.network") };
  ui?.toast(t(pick.ask ? "rp.sent_ask" : "rp.sent", { printer: pick.label, till: pick.ws_name }), "info", 3000);
  follow(store.id, r.id, pick);
  return { ok: true, remote: true };
}

// Результат — повідомленням, коли каса надрукує (кнопка друку не чекає); доки чекаємо — лічильник на «Черзі друку».
// Каса з підтвердженням — чекаємо до 30 хв (людина на касі натисне «Друкувати»)
function follow(sid, id, pick) {
  track(id, true);
  (async () => {
    try {
      const until = Date.now() + (pick.ask ? 31 : 3.5) * 60000;
      while (Date.now() < until) {
        await sleep(pick.ask ? 3000 : 1500);
        const s = await api.get(`/api/stores/${sid}/print-jobs/${id}`).catch(() => null);
        if (s?.state === "done") { ui?.toast(t("rp.done", { printer: pick.label, till: pick.ws_name }), "success", 2500); return; }
        if (s?.state === "error" || s?.state === "rejected") { ui?.toast(t("print.failed", { reason: s.error || "" }), "error"); return; }
        if (s?.state === "cancelled") return;
      }
      ui?.toast(t("print.failed", { reason: t("rp.timeout") }), "error");
    } finally { track(id, false); }
  })();
}
