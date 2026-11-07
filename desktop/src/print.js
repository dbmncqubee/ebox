// Друк програми для ПК: сторінка (чек, етикетки, накладна) — у прихованому вікні, одразу на принтер або через вікно друку.
// base — адреса сайту, з якої беруться картинки (з тими самими cookie).
import { BrowserWindow } from "electron";
import { ensureForm } from "./printer-drivers.js";

// --- друк: сторінка (чек, етикетки, накладна) — у прихованому вікні.
// opts: { silent, printer, width, height, dir } (мм; dir — напрямок етикетки, сторінка вже повернута сайтом). silent — одразу на принтер (без вікна друку Windows);
// height не задано (чек) — висота сторінки = висота вмісту. Повертає { ok, error }.
export async function printHtml(html, opts = {}, { base, log }) {
  // Скрипти самої сторінки заборонені (CSP), але програма мусить виміряти висоту чека й дочекатися картинок:
  // з javascript:false вимір не працював — висота падала до 30 мм і чек друкувався шматками по 3 см.
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: true } });
  try {
    const csp = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'">`;
    const page = String(html).replace(/<head>/i, `<head>${csp}<base href="${base}/">`);
    await pw.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page), { baseURLForDataURL: base + "/" });
    // картинки (логотип) і шрифт Google (етикетка, чек) — не довше 3 с
    await pw.webContents.executeJavaScript("Promise.race([Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r})),document.fonts?document.fonts.ready:0]),new Promise(r=>setTimeout(r,3000))])", true).catch(() => {});
    const silent = !!opts.silent;
    const o = { silent, printBackground: true, margins: { marginType: "none" } };
    const list = await pw.webContents.getPrintersAsync().catch(() => []);
    if (silent && opts.printer) {
      if (!list.some((p) => p.name === opts.printer)) return { ok: false, error: `Принтер «${opts.printer}» не знайдено` };
      o.deviceName = opts.printer;
    }
    let w = Number(opts.width) || 0;
    if (w > 0) {
      let h = Number(opts.height) || 0;
      // розмір з конструктора — драйверу: формат паперу під чек / етикетку
      const target = o.deviceName || list.find((p) => p.isDefault)?.name;
      const form = await ensureForm(target, { width: w, height: h }, log);
      if (!h) {
        // чек ширший за смугу друку (80 мм папір, друк 72 мм) — верстаємо по смузі друку, щоб текст не зсувався й не обрізався
        if (form?.printable && form.printable < w - 0.2) {
          w = form.printable;
          await pw.webContents.insertCSS(`html,body{width:${w}mm!important}.rcpt{width:${w}mm!important}`).catch(() => {});
        }
        // стрічка чека: висота = вміст (px → мм за 96 dpi) + запас на відрізання
        const px = await pw.webContents.executeJavaScript("Math.ceil(Math.max(document.documentElement.scrollHeight,document.body.scrollHeight))", true).catch(() => 0);
        if (!px) log.warn("друк: не вдалося виміряти висоту чека");
        h = Math.max(30, px * 25.4 / 96 + 6);
      }
      o.pageSize = { width: Math.round(w * 1000), height: Math.round(h * 1000) };   // мікрони
      // сторінка вже повернута під напрямок етикетки (opts.dir — у самій сторінці) → книжна. Лише коли формат драйвера
      // є тільки повернутий (H×W) — папір як у драйвері й альбомна: Chromium повертає сторінку сам, рівно один раз
      o.landscape = !!(form?.landscape && form.w && form.h);
      if (o.landscape) o.pageSize = { width: Math.round(form.w), height: Math.round(form.h) };
    }
    return await new Promise((resolve) => pw.webContents.print(o, (ok, reason) => {
      if (!ok && reason && reason !== "cancelled" && reason !== "Print job canceled") { log.error("друк", reason); resolve({ ok: false, error: String(reason) }); }
      else resolve({ ok: true });
    }));
  } finally { setTimeout(() => { if (!pw.isDestroyed()) pw.destroy(); }, 1000); }
}
// Принтери Windows для вибору в «Налаштуваннях → Друк»; wc — будь-яка сторінка програми
export async function printers(wc) {
  const list = wc ? await wc.getPrintersAsync().catch(() => []) : [];
  return list.map((p) => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault }));
}
