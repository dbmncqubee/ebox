// Друк: чек і етикетки. На кожному пристрої — свій спосіб для кожного виду:
//   dialog — системне вікно друку (сайт у браузері — завжди так);
//   direct — одразу на обраний принтер, без вікна (лише програма для ПК з підтримкою друку без вікна).
// Сторінка збирається рівно під свій розмір (@page), тож у вікні друку лишається обрати принтер.
import { desk } from "./desktop.js";
import { local } from "./storage.js";
import { routePrint } from "./remotePrint.js";

export const canDirect = !!desk?.printers;               // програма вміє друкувати без вікна й знає принтери
const KEY = "ebox:print";
const defaults = () => ({ receipt: { mode: "dialog", printer: "" }, label: { mode: "dialog", printer: "" }, autoReceipt: false });

export async function getPrintPrefs() {
  if (desk?.settings) {
    const s = await desk.settings.get().catch(() => null);
    if (s?.print) return { ...defaults(), ...s.print };
  }
  return { ...defaults(), ...local.json(KEY, {}) };
}
export async function setPrintPrefs(patch) {
  if (canDirect) return (await desk.settings.set({ print: patch })).print;
  const next = { ...(await getPrintPrefs()), ...patch };
  local.setJson(KEY, next);
  return next;
}
// перемикач «Перевернути етикетку» прибрано: напрямок задає лише шаблон («Напрямок друку»); старе збережене — стираємо
local.set("ebox:label-flip-printers", null); local.set("ebox:label-flip", null);
export const listPrinters = () => (canDirect ? desk.printers().catch(() => []) : Promise.resolve([]));

// kind — receipt | label; size — {width, height, dir, copies, title} у мм (height не задано — за вмістом). → Promise<{ok, error?, cancelled?}>
// Програма для ПК, «одразу на принтер» і принтер підключений — друкуємо на ньому без питань. Інакше (вікно друку, принтер
// не підключений, сайт у браузері, телефон, планшет) — routePrint: на цьому пристрої чи на принтері іншої каси (право «print_remote»)
export async function printDoc(kind, html, size = {}) {
  const p = (await getPrintPrefs())[kind] || {};
  const { title: _t, copies: _c, ...opts } = size;
  if (desk?.print) {
    const deskPrint = async (printer) => {
      const r = await desk.print(html, { ...opts, silent: !!printer, printer: printer || "" });
      return r && typeof r === "object" && "ok" in r ? r : { ok: true };
    };
    let missing = "";
    if (canDirect && p.mode === "direct" && p.printer) {
      const list = await listPrinters();
      // список не прочитався — пробуємо як є; принтера немає (вимкнений, відключений) — питаємо, куди друкувати
      if (!list.length || list.some((x) => x.name === p.printer)) return deskPrint(p.printer);
      missing = p.printer;
    }
    // «Приймати друк з інших пристроїв» вимкнено — цей ПК не друкує й на інших касах: одразу вікно друку Windows
    if (!shareOn()) return deskPrint("");
    const r = await routePrint(kind, html, size, { missing }).catch(() => ({ local: true }));
    return r.local ? deskPrint("") : r;
  }
  const r = await routePrint(kind, html, size).catch(() => ({ local: true }));
  return r.local ? browserPrint(html) : r;
}

// ПК-каса віддає свої принтери (чеків і етикеток, обрані вище в режимі «одразу на принтер») телефонам і ноутбукам
// у тій самій мережі — налаштування цього ПК
const SHARE = "ebox:print-share";
export const shareOn = () => local.get(SHARE) !== "0";
export const setShareOn = (on) => local.set(SHARE, on ? null : "0");
// Приймати друк — окремо для чеків і етикеток: одразу (за замовчуванням) чи з підтвердженням — людина на цьому ПК
// натискає «Друкувати» в «Черзі друку». Старе «1» (одне на все) — з підтвердженням для обох
const ASK = "ebox:print-share-ask";
const askMap = () => { const v = local.get(ASK); return v === "1" ? { receipt: true, label: true } : local.json(ASK, {}) || {}; };
export const shareAsk = (kind) => !!askMap()[kind];
export const setShareAsk = (kind, on) => local.setJson(ASK, { ...askMap(), [kind]: !!on });

function browserPrint(html) {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    document.body.append(frame);
    const doc = frame.contentDocument;
    doc.open(); doc.write(html); doc.close();
    // чекаємо картинки (логотип) і шрифт Google (етикетка, чек), але не довше 3 с
    const images = Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((res) => { img.onload = img.onerror = res; }))));
    const fonts = doc.fonts ? doc.fonts.ready.catch(() => {}) : null;
    Promise.race([Promise.all([images, fonts]), new Promise((res) => setTimeout(res, 3000))]).then(() => setTimeout(() => {
      frame.contentWindow.focus();
      frame.contentWindow.print();
      window.focus();
      resolve({ ok: true });
      setTimeout(() => frame.remove(), 60000);
    }, 150));
  });
}

const pageHtml = (body, pageCss) => `<!doctype html><html><head><meta charset="utf-8"><title></title><style>${pageCss}
html,body{margin:0;padding:0;background:#fff}</style></head><body>${body}</body></html>`;
// Чек / службовий документ: ширина стрічки — з data-width (58, 80 або своя, мм)
const receiptWidth = (html) => Number(/data-width="([\d.]+)"/.exec(html)?.[1]) || 58;
// ширина чека магазину (з шаблону / останнього чека) — для пробного друку в «Налаштуваннях → Друк»
const RW = "ebox:receipt-width";
export const lastReceiptWidth = () => Number(local.json(RW, 58)) || 58;
export const rememberReceiptWidth = (w) => { if (Number(w) > 0) local.setJson(RW, Number(w)); };
export const printReceipt = (html, title) => {
  const w = receiptWidth(html);
  rememberReceiptWidth(w);
  return printDoc("receipt", pageHtml(html, `@page{size:${w}mm auto;margin:0}`), { width: w, title });
};
