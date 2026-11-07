// Друк програми для ПК: сторінка (чек, етикетки, накладна) — у прихованому вікні, одразу на принтер або через вікно друку.
// base — адреса сайту, з якої беруться картинки (з тими самими cookie).
import { BrowserWindow } from "electron";
import { ensureRollForm } from "./printer-drivers.js";

// --- друк: сторінка (чек, етикетки, накладна) — у прихованому вікні.
// opts: { silent, printer, width, height } (мм). silent — одразу на принтер (без вікна друку Windows);
// height не задано (чек) — висота сторінки = висота вмісту. Повертає { ok, error }.
export async function printHtml(html, opts = {}, { base, log }) {
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  try {
    const page = String(html).replace(/<head>/i, `<head><base href="${base}/">`);
    await pw.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page), { baseURLForDataURL: base + "/" });
    // картинки (логотип) і шрифт Google (етикетка, чек) — не довше 3 с
    await pw.webContents.executeJavaScript("Promise.race([Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r})),document.fonts?document.fonts.ready:0]),new Promise(r=>setTimeout(r,3000))])", true).catch(() => {});
    const silent = !!opts.silent;
    const o = { silent, printBackground: true, margins: { marginType: "none" } };
    if (silent && opts.printer) {
      const list = await pw.webContents.getPrintersAsync().catch(() => []);
      if (!list.some((p) => p.name === opts.printer)) return { ok: false, error: `Принтер «${opts.printer}» не знайдено` };
      o.deviceName = opts.printer;
    }
    const w = Number(opts.width) || 0;
    if (w > 0) {
      let h = Number(opts.height) || 0;
      if (!h) {   // стрічка чека: висота = вміст (px → мм за 96 dpi) + запас на відрізання
        const px = await pw.webContents.executeJavaScript("Math.ceil(document.documentElement.scrollHeight)", true).catch(() => 0);
        h = Math.max(30, px * 25.4 / 96 + 6);
        const target = o.deviceName || (await pw.webContents.getPrintersAsync().catch(() => [])).find((p) => p.isDefault)?.name;
        await ensureRollForm(target, w, log);
      }
      o.pageSize = { width: Math.round(w * 1000), height: Math.round(h * 1000) };   // мікрони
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
