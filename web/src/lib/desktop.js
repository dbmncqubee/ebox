// Програма EBox для ПК (Electron) відкриває цей самий сайт і додає міст до банківських терміналів,
// трей, налаштування й автооновлення. У браузері window.eboxDesktop немає — усе, що стосується терміналів
// і кас, не показується взагалі.
//
// Контракт preload (desktop/src/preload.cjs):
//   eboxDesktop.version, .platform
//   eboxDesktop.call(method, params) → Promise<{ ok, result?, error? }>   — каса й термінали
//   eboxDesktop.settings.get() / .set(patch) → Promise<settings>
//   eboxDesktop.update.check() / .download() / .install() / .onStatus(cb) → відписка
//     check — лише перевірити; download — завантажити (вікно оновлення з прогресом); install — оновити й перезапустити
//   eboxDesktop.print(html) → Promise
//   eboxDesktop.onCloseAsk(cb) → відписка; eboxDesktop.closeAnswer("tray" | "quit", remember) — хрестик вікна
export const desk = typeof window !== "undefined" && window.eboxDesktop ? window.eboxDesktop : null;
export const isDesktop = !!desk;
// система програми (для підписів)
export const deskOS = "Windows";

const DOWN = "Програма EBox не відповідає";
async function call(method, params) {
  const r = await desk.call(method, params || {});
  if (!r?.ok) throw new Error(r?.error || DOWN);
  return r.result;
}
// команда, що не повинна «падати»: помилка → запасна відповідь
const safe = (method, params, fallback) => call(method, params)
  .catch((e) => (typeof fallback === "function" ? fallback(e) : fallback));
const fail = (e) => ({ ok: false, error: e?.message || DOWN });
const noTerms = { items: [], default: null };

// Ті самі команди, що були в EBox Link, — тепер усередині програми
export const deskApi = !desk ? null : {
  info: () => safe("info", {}, { app: "ebox-desktop", version: desk.version, device: "ПК" }),
  binding: (s) => safe("binding", { store_id: s }, null),
  bind: (s, data) => call("bind", { store_id: s, data }),
  unbind: (s) => safe("unbind", { store_id: s }, false),
  terminals: (s) => safe("terminals", { store_id: s }, noTerms),
  terminal_test: (cfg) => safe("terminal_test", { cfg }, fail),
  terminal_save: (s, cfg) => safe("terminal_save", { store_id: s, cfg }, fail),
  terminal_remove: (s, id) => safe("terminal_remove", { store_id: s, terminal_id: id }, noTerms),
  terminal_set_default: (s, id) => safe("terminal_set_default", { store_id: s, terminal_id: id }, noTerms),
  terminal_status: (s) => safe("terminal_status", { store_id: s }, { ok: false, info: "", items: [] }),
  terminal_scan: () => safe("terminal_scan", {}, (e) => ({ ...fail(e), items: [] })),
  terminal_scan_usb: () => safe("terminal_scan_usb", {}, (e) => ({ ...fail(e), items: [], ports: [] })),
  terminal_com_ports: () => safe("terminal_com_ports", {}, { ports: [] }),
  terminal_merchants: (cfg) => safe("terminal_merchants", { cfg }, (e) => ({ ...fail(e), items: [] })),
  pay: (s, amount, terminalId) => safe("pay", { store_id: s, amount: String(amount), terminal_id: terminalId || null }, fail),
  pay_cancel: (s) => safe("pay_cancel", { store_id: s }, { ok: false }),
  refund: (s, amount, rrn, terminalId, tid, auth) => safe("refund", {
    store_id: s, amount: String(amount), rrn: rrn || "", terminal_id: terminalId || null, tid: tid || "", auth: auth || "" }, fail),
  // термінали цього ПК (налаштування програми → «Термінали»); каса лише обирає з них — till_terminals*
  pc_terminals: () => safe("pc_terminals", {}, { items: [] }),
  pc_terminal_save: (cfg) => safe("pc_terminal_save", { cfg }, fail),
  pc_terminal_remove: (id) => safe("pc_terminal_remove", { terminal_id: id }, { items: [] }),
  pc_terminal_status: () => safe("pc_terminal_status", {}, { items: [] }),
  till_terminals: (s) => safe("till_terminals", { store_id: s }, noTerms),
  till_terminals_set: (s, ids, def) => safe("till_terminals_set", { store_id: s, ids, default: def }, fail),
};

// Програма вміє термінали на рівні ПК (з версії 1.0.47)? Старіша — термінали додаються у вікні каси, як раніше.
let featuresP = null, features = null;
const deskFeatures = () => {
  if (!deskApi) return Promise.resolve([]);
  featuresP ||= deskApi.info().then((i) => (features = i?.features || []));
  return featuresP;
};
export const hasPcTerminals = async () => (await deskFeatures()).includes("pc_terminals");
// уже відомо (без очікування)? true / false; ще не питали — false
export const pcTerminalsKnown = () => !!features?.includes("pc_terminals");
deskFeatures();
// термінали ПК змінилися (додали / видалили в налаштуваннях) — кошик і вікна кас перечитують свої
export const TERMINALS_EVENT = "ebox:terminals";
export const terminalsChanged = () => window.dispatchEvent(new Event(TERMINALS_EVENT));

// Оновлення програми (повідомлення в кутку й «Налаштування → Про програму»): розмір у МБ («12,3»)
// і «Завантажити» (стара програма без download — лише перевірити)
export const updMb = (b) => ((b || 0) / 1048576).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const updDownload = () => (desk.update.download ? desk.update.download() : desk.update.check());

// Тема сайту (світла / темна) → колір шапки й рамки вікна програми
if (desk?.theme && typeof document !== "undefined") {
  const root = document.documentElement;
  let last = null;
  const report = () => { const dark = root.dataset.theme === "dark"; if (dark !== last) { last = dark; desk.theme(dark); } };
  new MutationObserver(report).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  report();
}
