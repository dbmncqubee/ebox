// Чек: розшифрування, суми за формами оплати, строк повернення, уже повернене.
import { db, parseSql, bool } from "../db.js";
import { dec, unlookup } from "./crypto.js";
import { D, ZERO } from "./money.js";
import { kyiv, kyivDate, addDays } from "./time.js";
import { fullPhone } from "../../../shared/phones.js";

const RETURN_DAYS = 14;   // ст. 9 Закону «Про захист прав споживачів»: 14 днів, не рахуючи дня купівлі

export function receiptFromRow(r) {
  if (!r) return null;
  const rc = { ...r, fiscal_testing: bool(r.fiscal_testing) };
  rc.customer_phone = r.customer_phone ? unlookup(r.customer_phone) : null;
  rc.customer_name = r.customer_name ? dec(r.customer_name) : null;
  rc.items = JSON.parse(r.items_json || "[]");
  rc.is_return = r.kind === "return";
  rc.money_total = D(r.total).minus(D(r.bonus_spent));
  rc.cash_amount = r.payment === "cash" ? rc.money_total : r.payment === "mixed" ? D(r.cash_part) : ZERO;
  rc.card_amount = r.payment === "card" ? rc.money_total : r.payment === "mixed" ? rc.money_total.minus(D(r.cash_part)) : ZERO;
  rc.customer_phone_text = fullPhone(rc.customer_phone || "");
  rc.local = kyiv(r.created_at, "%d.%m.%Y %H:%M");
  rc.date = kyivDate(r.created_at);
  rc.return_deadline = addDays(rc.date, RETURN_DAYS);
  // номер чека для людей: зареєстрований у податковій — фіскальний номер ДПС (він на чеку як «ЧЕК №»);
  // офлайн-чек ПРРО (status offline — ще в пакеті, done — податкова прийняла) — фіскальний номер офлайн-документа;
  // інакше (без ПРРО, ще не відправлено) — номер у EBox або номер, надрукований на офлайн-чеку каси
  const fn = r.fiscal_number || r.fiscal_offline;
  rc.offline_fiscal = !!r.fiscal_offline;
  rc.fiscal = ["done", "offline"].includes(r.fiscal_status) && !!fn;
  rc.shown_number = rc.fiscal ? String(fn) : String(r.offline_number || r.number);
  return rc;
}
export async function loadReceipt(where, trx = db) {
  return receiptFromRow(await trx("receipts").where(where).first());
}
// Чек за номером, який бачить людина: спершу фіскальний номер ДПС; номер EBox — лише для чеків без фіскального номера
export async function findByNumber(storeId, n, trx = db) {
  const s = String(n || "").trim();
  // номер офлайн-чека без ПРРО: «О3-17»
  if (/^[ОOоo]\d+-\d+$/.test(s)) {
    const rc = await loadReceipt({ store_id: storeId, offline_number: "О" + s.slice(1) }, trx);
    return rc && !rc.fiscal ? rc : null;
  }
  if (!/^[\d.]+$/.test(s) || s.length > 48) return null;
  const byFn = await loadReceipt({ store_id: storeId, fiscal_number: s, fiscal_status: "done" }, trx)
    || await trx("receipts").where({ store_id: storeId, fiscal_offline: s }).whereIn("fiscal_status", ["done", "offline"]).first().then(receiptFromRow);
  if (byFn) return byFn;
  if (!/^\d+$/.test(s) || s.length > 9) return null;
  const rc = await loadReceipt({ store_id: storeId, number: Number(s) }, trx);
  return rc && !rc.fiscal ? rc : null;
}
export async function returnsOf(saleId, trx = db) {
  return (await trx("receipts").where({ parent_id: saleId, kind: "return" }).orderBy("id")).map(receiptFromRow);
}
// Скільки вже повернули за кожним рядком чека: Map(індекс → Decimal)
export function returnedQty(returns) {
  const done = new Map();
  for (const r of returns) for (const it of r.items) {
    if (it.sale_idx === undefined || it.sale_idx === null) continue;
    done.set(it.sale_idx, (done.get(it.sale_idx) || ZERO).plus(D(it.qty)));
  }
  return done;
}
// Дата й час із зареєстрованого документа (ORDERDATE/ORDERTIME) — саме вони на чеку і в QR-коді
export async function fiscalTime(rc, trx = db) {
  const doc = await trx("fiscal_docs").where({ receipt_id: rc.id }).whereIn("status", ["done", "offline"]).orderBy("id", "desc").first();
  if (doc?.xml) {
    const d = /<ORDERDATE>(\d{8})<\/ORDERDATE>/.exec(doc.xml), t = /<ORDERTIME>(\d{6})<\/ORDERTIME>/.exec(doc.xml);
    if (d && t) {
      const s = d[1], x = t[1];
      return { date: `${s.slice(0, 2)}.${s.slice(2, 4)}.${s.slice(4)}`, time: `${x.slice(0, 2)}:${x.slice(2, 4)}:${x.slice(4)}`,
        ymd: s.slice(4) + s.slice(2, 4) + s.slice(0, 2), hm: x.slice(0, 4) };
    }
  }
  const at = parseSql(rc.created_at);
  return { date: kyiv(at, "%d.%m.%Y"), time: kyiv(at, "%H:%M:%S"), ymd: kyiv(at, "%Y%m%d"), hm: kyiv(at, "%H%M") };
}
