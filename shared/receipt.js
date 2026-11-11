// Дані чека рядками для shared/print.js (renderReceipt) — спільне для сервера (server/src/views/docs.js) і програми
// для ПК (чек, виданий без зв'язку). Завжди українською — цього вимагає закон (Положення № 13).
// Гроші — Decimal із server/src/lib/money.js (у програму для ПК цей файл копіюється разом із ним, desktop/scripts/vendor.mjs).
import { D, ZERO, uaNum, uaQty } from "../server/src/lib/money.js";
import { receiptTaxes, lineLetters } from "./vat.js";

// Платіжна система — за першими цифрами маски картки (термінал віддає маску на кшталт 4441********1234)
function paySystem(pan) {
  const d = String(pan || "").replace(/\D/g, "");
  if (/^4/.test(d)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(d)) return "MASTERCARD";
  if (/^9/.test(d)) return "ПРОСТІР";
  return "";
}

// Адреса перевірки чека в Електронному кабінеті ДПС (QR-код); when — {ymd, hm} з документа
export const checkUrl = (rc, when) => "https://cabinet.tax.gov.ua/cashregs/check?" + new URLSearchParams({
  fn: rc.prro_fn || "", id: rc.fiscal_number || rc.fiscal_offline || "", date: when.ymd, time: when.hm, sm: D(rc.money_total).toFixed(2),
});

// rc — чек (як receiptFromRow), fp — налаштування ПРРО магазину (або null), parent — чек продажу для повернення;
// unit(code) — назва одиниці; when — {date, time} (з фіскального документа або час продажу); qr — SVG коду перевірки або null
export function receiptData(store, rc, fp, parent, { unit, when, qr }) {
  const fiscalDoc = rc.fiscal_status !== "none";
  const discount = rc.items.reduce((a, it) => a.plus(it.discount ? D(it.discount) : 0), ZERO);
  const d = { number: rc.shown_number, testing: rc.fiscal_testing, isReturn: rc.is_return, brand: store.name };
  d.seller = fiscalDoc && fp?.org_name
    // платник ПДВ — «ПН» (ІПН), інакше — «ІД» (податковий номер) (Положення №13, рядки 4–5)
    ? [[fp.org_name, true], [fp.point_name], [fp.point_addr || store.address], [fp.ipn ? "ПН " + fp.ipn : "ІД " + fp.tin]]
    : store.address ? [[store.address]] : [];
  d.info = [["Касир", rc.cashier || "—"]];
  if (rc.workstation_name) d.info.push(["Каса", rc.workstation_name]);
  if (rc.customer_phone) d.info.push(["Покупець", rc.customer_name || "—"], ["Тел.", rc.customer_phone_text, " "]);
  // зареєстрований чек: номер — фіскальний номер ДПС («ЧЕК №» у фіскальній частині нижче, за ним же шукають повернення);
  // без ПРРО чи ще не відправлений — номер у EBox (або надрукований на офлайн-чеку каси)
  if (!rc.fiscal) d.info.push(["Чек №", rc.shown_number, " "]);
  if (rc.is_return && parent) d.info.push(["До чека продажу №", parent.shown_number, " "], ["від", parent.local, "rcpt__sub"]);
  d.items = rc.items.map((it) => {
    const letters = lineLetters(it);
    return {
      name: it.name, sku: it.sku, uktzed: it.uktzed || "", excise: it.excise || [],
      line: `${uaQty(it.qty)} ${unit(it.unit)} × ${uaNum(it.price)}`, sum: `${uaNum(it.sum)}${letters ? " " + letters : ""}`,
      discount: it.discount && !D(it.discount).isZero() ? [`Знижка (ціна ${uaNum(it.original_price)})`, "−" + uaNum(it.discount)] : null,
    };
  });
  d.totals = [];
  if (discount.gt(0)) d.totals.push(["ЗНИЖКА", uaNum(discount)]);
  d.totals.push([rc.is_return ? "СУМА ПОВЕРНЕННЯ" : "СУМА", `${rc.is_return ? "−" : ""}${uaNum(rc.total)} грн`, "rcpt__total"]);
  // податки за літерами: ПДВ за ставками (платник ПДВ) і роздрібний акциз — кожен окремим рядком (Положення №13);
  // ті самі суми, що в XML для податкової (shared/vat.js). Не платник ПДВ — позначка «Без ПДВ».
  const taxes = receiptTaxes(rc.items.map((it) => ({ amount: it.sum, vat: it.vat || "", rexcise: it.rexcise })), Number(rc.bonus_spent || 0));
  // рядок податку починається з «ПДВ» / назви податку, далі літера й ставка (рядки 21–22)
  for (const x of taxes) d.totals.push([x.type === 1 ? `${x.name} ${x.letter} ${x.prc}%` : x.name === "Без ПДВ" ? `Без ПДВ ${x.letter}` : `ПДВ ${x.letter} ${x.prc}%`, uaNum(x.sum), "rcpt__sub"]);
  if (!rc.items.some((it) => it.vat)) d.totals.push(["Без ПДВ", "", "rcpt__sub"]);
  const spent = D(rc.bonus_spent), earned = D(rc.bonus_earned);
  if (!spent.isZero()) d.totals.push([rc.is_return ? "БОНУСІВ ПОВЕРНУТО" : "СПЛАЧЕНО БОНУСАМИ", uaNum(spent)]);
  // форма оплати — «ГОТІВКА» / «БЕЗГОТІВКОВА», сума й валюта; засіб оплати — «Платіжна картка» (рядки 18–19, 25)
  const pay = d.payment = [];
  const uah = (v) => `${uaNum(v)} грн`;
  const card = (sum) => pay.push(["БЕЗГОТІВКОВА", uah(sum)], ["Платіжна картка", "", "rcpt__sub"]);
  if (rc.is_return) {
    if (!D(rc.cash_amount).isZero()) pay.push(["ВИДАНО ГОТІВКОЮ", uah(rc.cash_amount)]);
    if (!D(rc.card_amount).isZero()) pay.push(["ПОВЕРНЕННЯ НА КАРТКУ", uah(rc.card_amount)]);
  } else if (rc.payment === "mixed") {
    pay.push(["ГОТІВКА", uah(rc.cash_amount)]);
    card(rc.card_amount);
  } else if (rc.payment === "cash") {
    pay.push(["ГОТІВКА", uah(rc.cash_given !== null && rc.cash_given !== undefined && !D(rc.cash_given).isZero() ? rc.cash_given : rc.money_total)]);
    if (rc.change !== null && rc.change !== undefined && !D(rc.change).isZero()) pay.push(["РЕШТА", uah(rc.change)]);
  } else card(rc.money_total);
  // оплата через термінал: еквайр, платіжний пристрій, вид операції, «ЕПЗ» — маска картки, «ПЛАТІЖНА СИСТЕМА» і код авторизації (рядки 12–17)
  if (rc.card_rrn || rc.card_auth) {
    const ps = paySystem(rc.card_pan);
    for (const [label, v] of [["Еквайр", rc.card_bank], ["Платіжний пристрій", rc.card_tid], ["Вид операції", rc.is_return ? "Повернення" : "Оплата"],
      ["ЕПЗ", rc.card_pan], ["ПЛАТІЖНА СИСТЕМА", ps], ["Код авторизації", rc.card_auth], ["RRN", rc.card_rrn]]) {
      if (v) pay.push([label, v, "rcpt__sub"]);
    }
  }
  const balance = rc.bonus_balance_after;
  if (rc.customer_phone && (!earned.isZero() || !spent.isZero() || (balance !== null && balance !== undefined))) {
    d.bonuses = [];
    if (!earned.isZero()) d.bonuses.push([rc.is_return ? "Сторновано" : "Нараховано", uaNum(earned)]);
    if (!spent.isZero()) d.bonuses.push([rc.is_return ? "Повернуто на рахунок" : "Списано", uaNum(spent)]);
    if (balance !== null && balance !== undefined) d.bonuses.push(["Залишок бонусів", uaNum(balance), "rcpt__b"]);
  }
  d.fiscal = { rows: fiscalDoc ? [["ЧЕК №", rc.fiscal_number || rc.fiscal_offline || "—"], ["ФН ПРРО", rc.prro_fn || fp?.fiscal_num || "—"]] : [],
    date: when.date, time: when.time, qr: null, notes: [] };
  const registered = rc.fiscal && !rc.fiscal_testing;
  if (registered) {
    d.fiscal.qr = qr;
    // режим роботи (рядок 31), напис «ФІСКАЛЬНИЙ ЧЕК» і назва виробника ПРРО (рядок 35)
    d.fiscal.notes.push([rc.offline_fiscal ? "Режим роботи: офлайн" : "Режим роботи: онлайн"], [rc.is_return ? "ВИДАТКОВИЙ ЧЕК" : "ФІСКАЛЬНИЙ ЧЕК", true], ["EBox"]);
  } else if (rc.fiscal_testing) {
    d.fiscal.notes.push(rc.offline_fiscal ? ["Режим роботи: офлайн"] : null, ["ТЕСТОВИЙ ЧЕК · НЕ ФІСКАЛЬНИЙ", true]);
    d.fiscal.notes = d.fiscal.notes.filter(Boolean);
  } else if (fiscalDoc) d.fiscal.notes.push(["ЧЕК ЩЕ НЕ ЗАРЕЄСТРОВАНО В ДПС", true]);
  else if (rc.offline_number) d.fiscal.notes.push(["Продано без зв'язку з сервером"]);
  return d;
}
