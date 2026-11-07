// Фіскальні чеки без зв'язку (офлайн-режим ПРРО за специфікацією ДПС). Каса, якій власник це дозволив, отримує від
// сервера (поки зв'язок є) реквізити ПРРО, наступний номер документа, дані офлайн-сесії й ключ відкритої зміни.
// Без зв'язку: перший документ — «Початок офлайн сесії», далі чеки з фіскальними номерами «сесія.номер.контроль»
// і гешем попереднього документа; кожен підписано тут же ключем зміни. Коли зв'язок з'являється, документи йдуть
// на сервер, а той доставляє їх у податкову пакетом із «Завершенням офлайн сесії».
// Формат документів — той самий код, що на сервері (src/vendor — копія, desktop/scripts/vendor.mjs).
import * as xml from "../vendor/server/src/services/prro/xmldocs.js";
import * as signer from "../vendor/server/src/services/prro/signer.js";
import { D, ZERO, cents } from "../vendor/server/src/lib/money.js";
import { OFFLINE_MAX_SESSION_MIN } from "../vendor/shared/prro-offline.js";

// Дата й час за Києвом: date ddmmyyyy і time hhmmss — для документа; day YYYY-MM-DD і hm — для перевірок
export function kyivNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.day}${p.month}${p.year}`, time: `${p.hour}${p.minute}${p.second}`, day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

// Ланцюжок номерів з даних сервера (offlineLease): наступний номер документа ПРРО і офлайн-сесія
export const chainFrom = (lease) => ({ fiscal_num: lease.fiscal_num, next_local_num: lease.next_local_num,
  session: { ...lease.session, started_at: lease.session.begun ? Date.now() : null } });

// Чому каса зараз не може видати фіскальний чек без зв'язку (null — може)
export function whyNot(lease, chain, key) {
  if (!lease || !chain) return "Ця каса не видає фіскальні чеки без зв'язку (власник обирає касу в налаштуваннях ПРРО).";
  if (!lease.shift) return "Зміну ПРРО не відкрито, а без зв'язку її не відкрити. Фіскальний чек зараз неможливий.";
  if (lease.shift.day !== kyivNow().day) return "Зміну відкрито не сьогодні: без зв'язку її не закрити (Z-звіт). Фіскальний чек зараз неможливий.";
  if (!key) return "На цій касі немає ключа КЕП зміни для підпису без зв'язку. Відкрийте EBox із зв'язком, щоб ключ завантажився.";
  if (chain.session.started_at && Date.now() - chain.session.started_at > OFFLINE_MAX_SESSION_MIN * 60000) {
    return "Без зв'язку вже понад 36 годин — довше працювати в офлайн-режимі ПРРО закон не дозволяє.";
  }
  return null;
}

// Рядки чека для XML — як Prro.lines на сервері (ціна до знижки й знижка рядка)
export function docLines(items, units) {
  return items.map((it) => {
    const qty = D(it.qty), price = D(it.original_price || it.price);
    const discount = cents(price.times(qty)).minus(D(it.sum));
    return { code: it.sku || String(it.product_id ?? ""), name: it.name, unit: units[it.unit] || it.unit || "", qty, price,
      discount: discount.gt(0) ? discount : ZERO, uktzed: it.uktzed || "", excise: it.excise || [], rexcise: !!it.rexcise, vat: it.vat || "" };
  });
}
// Оплати для XML — як Prro.fiscalize: готівка (з наданою сумою й рештою) і картка (з даними транзакції терміналу)
export function docPayments(rc) {
  const pays = [];
  if (D(rc.cash_amount).gt(0)) {
    const p = { code: xml.PAY_CASH, amount: D(rc.cash_amount) };
    if (rc.payment === "cash" && rc.cash_given) { p.provided = D(rc.cash_given); p.change = D(rc.change || 0); }
    pays.push(p);
  }
  if (D(rc.card_amount).gt(0)) {
    pays.push({ code: xml.PAY_CARD, amount: D(rc.card_amount), paysys: { bank: rc.card_bank, rrn: rc.card_rrn, tid: rc.card_tid, pan: rc.card_pan, auth: rc.card_auth } });
  }
  return pays;
}

// Підпис документа ключем КЕП зміни (CAdES, як на сервері)
export const signWith = (key) => {
  const keyBuf = Buffer.from(key.key, "base64"), certs = (key.certs || []).map((x) => Buffer.from(x));
  return (bytes) => signer.sign(bytes, keyBuf, key.password, certs);
};

// Видати чек: перший у сесії — разом із «Початком офлайн сесії». build(h) → XML-документ; sign(bytes) → підписані байти.
// Ланцюжок змінюється лише якщо все вдалося (працюємо з копією). → [{kind, uid, local_num, fiscal_num, xml, signed, receipt, amount, when}]
export async function issue({ lease, chain, sign, kind, build, amount, now = () => kyivNow() }) {
  const c = structuredClone(chain);
  const out = [];
  const make = async (k, b, receipt) => {
    const h = { seller: lease.seller, local_doc_num: c.next_local_num, cashier: lease.shift.signer_name || "", testing: lease.testing, when: now(), uid: xml.newUid() };
    const r = b(h);
    const fn = xml.applyOffline(r, { sessionId: c.session.id, seed: c.session.seed, num: c.session.next, prevHash: c.session.prev_hash });
    const bytes = xml.encode(r);
    const signed = await sign(bytes);
    c.session.prev_hash = xml.docHash(bytes);
    c.next_local_num++; c.session.next++; c.session.begun = true; c.session.started_at ||= Date.now();
    out.push({ kind: k, uid: h.uid, local_num: h.local_doc_num, fiscal_num: fn, xml: bytes.toString("base64"), signed: signed.toString("base64"),
      receipt, amount: receipt ? D(amount).toFixed(2) : null, when: h.when });
  };
  if (!c.session.begun) await make("offline_begin", (h) => xml.offlineSessionDoc(h, true), false);
  await make(kind, build, true);
  Object.assign(chain, c);
  return out;
}

export const receiptDoc = (lines, pays) => (h) => xml.receiptDoc(h, lines, pays, ZERO, null);
