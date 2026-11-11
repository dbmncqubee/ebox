// Друк з телефона / ноутбука на принтерах кас (server/src/routes/stores/remoteprint.js).
// Браузер не бачить принтерів, підключених до ПК магазину, — тому сторінку друку відправляємо касі (ПК з програмою EBox
// у тій самій мережі), а та друкує її на своєму принтері чеків чи етикеток. Принтер один — одразу на нього;
// кілька або каса в іншій мережі — вікно вибору (RemotePrintUI); у магазині немає кас — звичайне вікно друку браузера;
// каси є, але жодна зараз не віддає принтер — вікно з поясненням, чому (телефон сам вікно друку часто не показує).
import { api } from "./api.js";
import { t } from "./i18n.js";
import { local } from "./storage.js";

// магазин, сторінка якого відкрита (StoreLayout): { id, can }
let store = null;
export const setPrintStore = (s) => { store = s; emit({ store: !!s?.can?.print_remote }); };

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
  if (r?.ok) follow(store.id, job.id, { label: job.printer, ws_name: job.till });
  return r || { ok: false, error: t("cart.network") };
}
// вікно вибору й повідомлення (компонент RemotePrintUI реєструє себе тут)
let ui = null;
export const registerRemoteUI = (u) => { ui = u; return () => { if (ui === u) ui = null; }; };

const LAST = "ebox:remote-printer";
const keyOf = (p) => `${p.ws_id}|${p.printer}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// → null — друкувати як звичайно (браузер); інакше { ok, error?, remote, cancelled? }
export async function remotePrint(kind, html, size = {}) {
  if (!store?.id || !store.can?.print_remote) return null;
  const j = await api.get(api.url(`/api/stores/${store.id}/remote-printers`, { kind })).catch(() => null);
  const items = j?.ok ? j.items : [];
  if (!items.length) {
    if (!ui || !j?.ok || !j.reason || j.reason === "none") return null;
    const v = await ui.pick(kind, [], null, j.reason);
    return v === null ? null : { ok: true, cancelled: true };
  }
  let pick = items[0];
  if (items.length > 1 || items[0].far) {
    if (!ui) return null;
    pick = await ui.pick(kind, items, local.get(`${LAST}:${kind}`), "");
    if (pick === undefined) return { ok: true, cancelled: true };     // закрили вікно — нічого не друкуємо
    if (pick === null) return null;                                    // «Через браузер»
  }
  local.set(`${LAST}:${kind}`, keyOf(pick));
  const sq = squeeze(html, size.copies);
  const { title, copies: _c, ...opts } = size;
  const r = await api.post(`/api/stores/${store.id}/print-jobs`, { workstation_id: pick.ws_id, kind, html: sq.html, title,
    opts: { ...opts, copies: sq.copies } }).catch(() => null);
  if (!r?.ok) return { ok: false, error: r?.error || t("cart.network") };
  ui?.toast(t("rp.sent", { printer: pick.label, till: pick.ws_name }), "info", 2500);
  follow(store.id, r.id, pick);
  return { ok: true, remote: true };
}

// Результат — повідомленням, коли каса надрукує (кнопка друку не чекає); доки чекаємо — лічильник на «Черзі друку»
function follow(sid, id, pick) {
  track(id, true);
  (async () => {
    try {
      for (let i = 0; i < 130; i++) {          // ~3 хв: стільки сервер чекає, поки каса забере завдання
        await sleep(1500);
        const s = await api.get(`/api/stores/${sid}/print-jobs/${id}`).catch(() => null);
        if (s?.state === "done") { ui?.toast(t("rp.done", { printer: pick.label, till: pick.ws_name }), "success", 2500); return; }
        if (s?.state === "error") { ui?.toast(t("print.failed", { reason: s.error || "" }), "error"); return; }
        if (s?.state === "cancelled") return;
      }
      ui?.toast(t("print.failed", { reason: t("rp.timeout") }), "error");
    } finally { track(id, false); }
  })();
}
