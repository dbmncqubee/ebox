// Паперові документи (HTML-фрагменти для вікна й друку): чек і службовий документ ПРРО.
// Завжди українською — цього вимагає закон / документ підписують на місці.
import QRCode from "qrcode";
import { t } from "../lib/i18n.js";
import { kyiv } from "../lib/time.js";
import { fiscalTime } from "../lib/receipts.js";
import { esc, renderReceipt, receiptCss, normalizeReceipt, receiptRow as row } from "../../../shared/print.js";
import { receiptData, checkUrl } from "../../../shared/receipt.js";
import { fontLink } from "../../../shared/fonts.js";

const c = (text, cls = "", style = "") => `<div class="rcpt__c${cls ? " " + cls : ""}"${style ? ` style="${style}"` : ""}>${text}</div>`;
const HR = '<div class="rcpt__hr"></div>';
const bigRow = (a, b) => `<div class="rcpt__row rcpt__b" style="font-size:13px"><span>${a}</span><span>${b}</span></div>`;

// QR перевірки чека в Електронному кабінеті ДПС (Положення № 13)
async function qrSvg(url) {
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return svg.slice(svg.indexOf("<svg")).replace("<svg ", '<svg style="width:28mm;height:28mm" ');
}

// fp — налаштування ПРРО магазину (або null), parent — чек продажу для повернення, tpl — шаблон чека магазину (або null).
// Дані чека рядками — shared/receipt.js (той самий код друкує чек у програмі для ПК без зв'язку);
// верстка за шаблоном — shared/print.js (той самий код показує превью в конструкторі).
export async function receiptHtml(store, rc, fp, parent, tpl) {
  const when = rc.fiscal ? await fiscalTime(rc)
    : { date: kyiv(rc.created_at, "%d.%m.%Y"), time: kyiv(rc.created_at, "%H:%M:%S") };
  const qr = rc.fiscal && !rc.fiscal_testing ? await qrSvg(checkUrl(rc, when)) : null;
  return renderReceipt(receiptData(store, rc, fp, parent, { unit: (u) => t("unit." + u), when, qr }), tpl);
}

// Службовий документ ПРРО: відкриття зміни, Z-звіт, внесення / видача
const TITLES = { open: "ВІДКРИТТЯ ЗМІНИ", z: "Z-ЗВІТ", close: "ЗАКРИТТЯ ЗМІНИ", cash_in: "СЛУЖБОВЕ ВНЕСЕННЯ", cash_out: "СЛУЖБОВА ВИДАЧА" };
const SHORT = { open: "Відкриття зміни", z: "Z-звіт", close: "Закриття зміни", cash_in: "Службове внесення", cash_out: "Службова видача" };
const m2 = (v) => Number(v || 0).toFixed(2);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "");
function part(title, p) {
  const o = [`<div class="rcpt__b" style="margin-top:1.2mm">${title}</div>`];
  if (p && p.OrdersCount) {
    o.push(row("Кількість чеків", esc(p.OrdersCount)));
    for (const f of p.PayForm || []) o.push(row(esc(cap(f.PayFormName || "")), m2(f.Sum)));
    o.push(row("Разом", m2(p.Sum), "rcpt__b"));
    // податки за зміну за літерами (дані податкової): ПДВ за ставками, акциз
    for (const x of p.Tax || []) o.push(row(esc(`${x.Letter ? x.Letter + " — " : ""}${x.Name || ""} ${m2(x.Prc)}%`), m2(x.Sum), "rcpt__sub"));
  } else o.push(row("Кількість чеків", "0"), row("Разом", "0.00", "rcpt__b"));
  return o.join("");
}
// tpl — шаблон чека магазину: службові документи (Z-звіт, відкриття зміни, внесення / видача) — на тій самій стрічці,
// тим самим шрифтом і розміром, що й чек продажу (шрифт Google підключаємо так само, як у renderReceipt)
export function prroDocHtml(store, doc, fp, shift, tpl) {
  const title = (SHORT[doc.kind] || "Документ") + (doc.fiscal_num ? ` №${doc.fiscal_num}` : "");
  const paper = normalizeReceipt(tpl || {});
  const o = [`<div class="rcpt" data-number="${esc(doc.fiscal_num || doc.local_num)}" data-title="${esc(title)}" data-width="${paper.width}">${fontLink(paper.family)}<style>${receiptCss(paper)}</style>`];
  if (doc.testing) o.push(c("ТЕСТОВИЙ ДОКУМЕНТ<br>НЕ ФІСКАЛЬНИЙ", "rcpt__b", "border:2px solid #000;padding:1mm;margin-bottom:1.5mm"));
  o.push(`<div class="rcpt__brand">${esc(store.name)}</div>`);
  if (fp) {
    o.push(c(esc(fp.org_name || ""), "rcpt__b"), c(esc(fp.point_name || "")), c(esc(fp.point_addr || store.address)));
    if (fp.tin) o.push(c("ІД " + esc(fp.tin)));
    if (fp.ipn) o.push(c("ПН " + esc(fp.ipn)));
  }
  o.push(HR, `<div class="rcpt__title">${TITLES[doc.kind] || "СЛУЖБОВИЙ ДОКУМЕНТ"}</div>`);
  o.push(row("Касир", esc((shift?.signer_name || doc.user_name) || "—"), "rcpt__row--wrap"));
  if (doc.kind === "z" && shift) {
    const tt = JSON.parse(shift.totals_json || "{}");
    o.push(row("Зміну відкрито", kyiv(shift.opened_at), "rcpt__sub"), row("Зміну закрито", kyiv(shift.closed_at || doc.created_at), "rcpt__sub"));
    o.push(HR, part("ПРОДАЖ", tt.Real), HR, part("ПОВЕРНЕННЯ", tt.Ret), HR);
    o.push(row("Службове внесення", m2(tt.ServiceInput)), row("Службова видача", m2(tt.ServiceOutput)));
    const real = (tt.Real || {}).Sum || 0, ret = (tt.Ret || {}).Sum || 0;
    o.push(HR, bigRow("Виторг за зміну", m2(real - ret)));
  } else if (doc.kind === "cash_in" || doc.kind === "cash_out") {
    o.push(HR, bigRow("Сума", m2(doc.amount)));
  }
  o.push(HR, row("ФН ПРРО", esc(doc.prro_fn || "—")), row("ФН документа", esc(doc.fiscal_num || "—")), row("Лок. № документа", esc(doc.local_num || "—")));
  o.push(row(kyiv(doc.created_at, "%d.%m.%Y"), kyiv(doc.created_at, "%H:%M:%S")), c("Режим роботи: онлайн", "rcpt__sub"));
  o.push(c(doc.testing ? "ТЕСТОВИЙ · НЕ ФІСКАЛЬНИЙ" : doc.kind === "z" ? "ФІСКАЛЬНИЙ ЗВІТНИЙ ЧЕК" : "СЛУЖБОВИЙ ЧЕК", "rcpt__b", "margin-top:1.5mm"));
  o.push("</div>");
  return o.join("");
}
