/**
 * XML документів для фіскального сервера ДПС (check01.xsd, zrep01.xsd; PRRO-DPS.md).
 * Порядок елементів — точно як у схемах (xs:sequence), кодування — Windows-1251 (codec.js).
 * Чисті функції без залежностей від решти програми — перевіряються в Node (scripts/fiscal-selftest.mjs).
 */

import { encodeCp1251 } from './codec.js'

/* ---------- типи документів ---------- */

export const DOC = {
  SALE: 0, // чек (DOCSUBTYPE: 0 продаж, 1 повернення)
  OPEN_SHIFT: 100,
  CLOSE_SHIFT: 101,
  OFFLINE_BEGIN: 102,
  OFFLINE_END: 103,
  ZREPORT: 'Z', // окремий клас документа (ZREP), не DOCTYPE
}
export const SUBTYPE = { SALE: 0, RETURN: 1, SERVICE_IN: 2, SERVICE_OUT: 4, STORNO: 5 }

/** Форми оплати (специфікація ДПС): 0 — готівка, 1 — банківська картка. */
export const PAY_FORMS = { cash: { code: 0, name: 'ГОТІВКА' }, card: { code: 1, name: 'КАРТКА' } }

/* ---------- формати ---------- */

const KYIV = (() => {
  for (const zone of ['Europe/Kyiv', 'Europe/Kiev']) {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
    } catch {
      // старий ICU без «Europe/Kyiv»
    }
  }
  return null
})()

/** Дата й час документа за київським часом: { date: 'ДДММРРРР', time: 'ГГХХСС' }. */
export function kyivStamp(at = new Date()) {
  const parts = Object.fromEntries(KYIV.formatToParts(new Date(at)).map((p) => [p.type, p.value]))
  return { date: `${parts.day}${parts.month}${parts.year}`, time: `${parts.hour}${parts.minute}${parts.second}` }
}

/** Гроші — «0.00» (DGDecimal2). */
export function money(value) {
  const cents = Math.round((Number(value) || 0) * 100)
  return (cents / 100).toFixed(2)
}

/** Кількість — «1.000» (DGDecimal3_R). */
export const quantity = (value) => (Math.round((Number(value) || 0) * 1000) / 1000).toFixed(3)

const escape = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Обрізати рядок до maxLength символів (DGStr64/128/256…). */
const cut = (text, max) => (text == null ? null : String(text).trim().slice(0, max) || null)

/** <NAME>значення</NAME>; null / undefined — елемента немає. */
function el(name, value) {
  if (value === null || value === undefined || value === '') return ''
  return `<${name}>${escape(value)}</${name}>`
}

const block = (name, inner) => (inner ? `<${name}>${inner}</${name}>` : '')
const rows = (items, render) => items.map((item, i) => `<ROW ROWNUM="${i + 1}">${render(item)}</ROW>`).join('')

const PROLOG = '<?xml version="1.0" encoding="windows-1251"?>'
const root = (name, schema, inner) =>
  `${PROLOG}<${name} xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="${schema}">${inner}</${name}>`

/* ---------- документи ---------- */

/**
 * Реквізити, однакові для всіх документів каси:
 * { tin, ipn, orgName, pointName, pointAddr, registrarLocal, registrarFiscal, cashier, testing }.
 * Документ: { uid, date, time, localNum, offline?: { taxNum, prevHash }, … }.
 */
function checkHead(head, doc) {
  const testing = head.testing && doc.docType !== DOC.OFFLINE_BEGIN && doc.docType !== DOC.OFFLINE_END
  return [
    el('DOCTYPE', doc.docType),
    el('DOCSUBTYPE', doc.docSubtype),
    el('UID', doc.uid),
    el('TIN', head.tin),
    el('IPN', head.ipn),
    el('ORGNM', cut(head.orgName, 256)),
    el('POINTNM', cut(head.pointName, 256)),
    el('POINTADDR', cut(head.pointAddr, 256)),
    el('ORDERDATE', doc.date),
    el('ORDERTIME', doc.time),
    el('ORDERNUM', doc.localNum),
    el('CASHDESKNUM', head.registrarLocal),
    el('CASHREGISTERNUM', head.registrarFiscal),
    el('ORDERRETNUM', cut(doc.retNum, 128)),
    el('ORDERSTORNUM', cut(doc.stornoNum, 128)),
    doc.docType === DOC.OFFLINE_BEGIN ? el('REVOKELASTONLINEDOC', String(Boolean(doc.revokeLastOnline))) : '',
    el('CASHIER', cut(head.cashier, 128)),
    el('COMMENT', cut(doc.comment, 1000)),
    el('VER', 1),
    el('ORDERTAXNUM', doc.offline?.taxNum),
    doc.offline ? el('OFFLINE', 'true') : '',
    el('PREVDOCHASH', doc.offline?.prevHash),
    testing ? el('TESTING', 'true') : '',
  ].join('')
}

/** Документи лише із заголовком: службові 100–103 і сторно попереднього чека (0/5, stornoNum). */
export function serviceDocXml(head, doc) {
  return root('CHECK', 'check01.xsd', block('CHECKHEAD', checkHead(head, doc)))
}

/** Службове внесення (0/2) / службова видача (0/4): заголовок і сума (як в офіційних прикладах ДПС). */
export function serviceCashXml(head, doc) {
  return root('CHECK', 'check01.xsd', block('CHECKHEAD', checkHead(head, doc)) + block('CHECKTOTAL', el('SUM', money(doc.sum))))
}

/**
 * Чек продажу / повернення (DOCTYPE 0):
 *   total: { sum, noRndSum?, discountSum?, partPay? } — sum: до сплати (після заокруглення й знижки); partPay — часткова
 *     сплата { type: 1 передплата / 2 остаточний / 3 чергова, sum: ця частина, percent?, prepayNum: фіскальний № чека
 *     передплати (для 2 і 3) } — тоді sum = уся сума замовлення, а pays — лише гроші цієї частини;
 *   pays: [{ code, name, sum, provided?, remains? }];
 *   rows: [{ code?, barcode?, uktzed?, name, unitName?, amount, price, letters?, cost, discountSum?, partPaySum?, stamps? }]
 *     (discountSum — знижка рядка, ₴; total.discountSum — їх сума);
 *   taxes: [{ type, letter, prc, name, turnover, sourceSum, sum }] — lib/vat.js receiptTaxesOf (ПДВ — TYPE 0, акциз — TYPE 1).
 * Заокруглення (як в офіційному прикладі): RNDSUM = NORNDSUM − SUM.
 */
export function checkXml(head, doc) {
  const { total, pays = [], rows: items = [] } = doc
  // часткова сплата: заокруглюється ЧАСТИНА (NORNDSUM — частина до заокруглення, RNDSUM — від PARTPAYSUM), SUM — усе замовлення
  const base = total.partPay ? total.partPay.sum : total.sum
  const rounded = total.noRndSum != null && money(total.noRndSum) !== money(base)
  const totalXml = [
    el('SUM', money(total.sum)),
    rounded ? el('RNDSUM', money(total.noRndSum - base)) : '',
    rounded ? el('NORNDSUM', money(total.noRndSum)) : '',
    total.discountSum > 0 ? el('DISCOUNTSUM', money(total.discountSum)) : '',
    // часткова сплата (PRRO-DPS.md «Часткова сплата»): SUM — уся сума замовлення, PARTPAYSUM — ця частина (її й платять у CHECKPAY)
    total.partPay ? el('PARTPAYTYPE', total.partPay.type) : '',
    total.partPay?.percent != null ? el('PARTPAYPERCENT', money(total.partPay.percent)) : '',
    total.partPay ? el('PARTPAYSUM', money(total.partPay.sum)) : '',
    total.partPay?.prepayNum ? el('PARTPAYORDPREPAYNUM', cut(String(total.partPay.prepayNum), 128)) : '',
  ].join('')
  const payXml = rows(pays, (p) =>
    [
      el('PAYFORMCD', p.code),
      el('PAYFORMNM', p.name),
      el('SUM', money(p.sum)),
      p.provided != null ? el('PROVIDED', money(p.provided)) : '',
      p.remains != null ? el('REMAINS', money(p.remains)) : '',
      p.paySys ? block('PAYSYS', rows([p.paySys], paySysXml)) : '',
    ].join('')
  )
  const bodyXml = rows(items, (r) =>
    [
      el('CODE', cut(r.code, 64)),
      el('BARCODE', cut(r.barcode, 64)),
      el('UKTZED', r.uktzed),
      el('NAME', cut(r.name, 1024)),
      el('UNITNM', cut(r.unitName, 64)),
      el('AMOUNT', quantity(r.amount)),
      el('PRICE', money(r.price)),
      el('LETTERS', cut(r.letters, 15)),
      el('COST', money(r.cost)),
      // знижка рядка (check01.xsd TROWSBODY: DISCOUNTTYPE 0 — на цей рядок, DISCOUNTSUM — сумою): своя знижка позиції й частка
      // знижки чека (бонусів); разом — DISCOUNTSUM у CHECKTOTAL
      r.discountSum > 0 ? el('DISCOUNTTYPE', 0) + el('DISCOUNTSUM', money(r.discountSum)) : '',
      r.partPaySum != null ? el('PARTPAYSUM', money(r.partPaySum)) : '',
      // марки акцизу: серія й номер (до 64 знаків), рядком кожна (check01.xsd CExciseLabels → ROW / EXCISELABEL)
      r.stamps?.length ? block('EXCISELABELS', rows(r.stamps, (s) => el('EXCISELABEL', cut(s, 64)))) : '',
    ].join('')
  )
  return root(
    'CHECK',
    'check01.xsd',
    block('CHECKHEAD', checkHead(head, doc)) +
      block('CHECKTOTAL', totalXml) +
      block('CHECKPAY', payXml) +
      block('CHECKTAX', taxRows(doc.taxes ?? [])) +
      block('CHECKBODY', bodyXml)
  )
}

/**
 * Реквізити оплати карткою (CHECKPAY/ROW/PAYSYS, check01.xsd TROWSPAYSYS; Наказ Мінфіну № 13, рядки 12–17 чека):
 * { name (платіжна система), acquirerId (торговець), acquirerName (еквайр), transId (RRN), posDate (DDMMYYYYHHMMSS),
 *   posNum (номер чека термінала), deviceId (термінал), epz (маскований номер картки), authCode, sum }.
 */
const paySysXml = (s) =>
  [
    el('NAME', cut(s.name, 256)),
    el('ACQUIREID', cut(s.acquirerId, 128)),
    el('ACQUIRENM', cut(s.acquirerName, 256)),
    el('ACQUIRETRANSID', cut(s.transId, 128)),
    el('POSTRANSDATE', s.posDate),
    el('POSTRANSNUM', cut(s.posNum, 128)),
    el('DEVICEID', cut(s.deviceId, 128)),
    el('EPZDETAILS', cut(s.epz, 128)),
    el('AUTHCD', cut(s.authCode, 64)),
    s.sum != null ? el('SUM', money(s.sum)) : '',
  ].join('')

/**
 * Податки (CHECKTAX / TAXES): [{ letter, prc, name, turnover, sourceSum, sum }] → ROW:
 * TYPE (0 — ПДВ, 1 — акциз), NAME, LETTER, PRC, TURNOVER (обіг), SOURCESUM (база після знижки), SUM (податок).
 */
function taxRows(taxes) {
  return rows(taxes, (t) =>
    [
      el('TYPE', t.type ?? 0),
      el('NAME', t.name),
      el('LETTER', t.letter),
      el('PRC', money(t.prc)),
      el('TURNOVER', money(t.turnover)),
      el('SOURCESUM', money(t.sourceSum)),
      el('SUM', money(t.sum)),
    ].join('')
  )
}

/**
 * Z-звіт (ZREP): realiz / ret — { sum, count, payForms: [{ code, name, sum }], taxes? } або null (не було).
 */
export function zReportXml(head, doc) {
  const testing = head.testing
  const headXml = [
    el('UID', doc.uid),
    el('TIN', head.tin),
    el('IPN', head.ipn),
    el('ORGNM', cut(head.orgName, 256)),
    el('POINTNM', cut(head.pointName, 256)),
    el('POINTADDR', cut(head.pointAddr, 256)),
    el('ORDERDATE', doc.date),
    el('ORDERTIME', doc.time),
    el('ORDERNUM', doc.localNum),
    el('CASHDESKNUM', head.registrarLocal),
    el('CASHREGISTERNUM', head.registrarFiscal),
    el('CASHIER', cut(head.cashier, 128)),
    el('VER', 1),
    el('ORDERTAXNUM', doc.offline?.taxNum),
    doc.offline ? el('OFFLINE', 'true') : '',
    el('PREVDOCHASH', doc.offline?.prevHash),
    testing ? el('TESTING', 'true') : '',
  ].join('')
  const pay = (part) =>
    part && part.count > 0
      ? [
          el('SUM', money(part.sum)),
          el('ORDERSCNT', part.count),
          block(
            'PAYFORMS',
            rows(
              part.payForms.filter((p) => Math.round(p.sum * 100) !== 0),
              (p) => el('PAYFORMCD', p.code) + el('PAYFORMNM', p.name) + el('SUM', money(p.sum))
            )
          ),
          block('TAXES', taxRows(part.taxes ?? [])),
        ].join('')
      : ''
  // службове внесення / видача за зміну
  const body = [
    doc.serviceInput > 0 ? el('SERVICEINPUT', money(doc.serviceInput)) : '',
    doc.serviceOutput > 0 ? el('SERVICEOUTPUT', money(doc.serviceOutput)) : '',
  ].join('')
  return root(
    'ZREP',
    'zrep01.xsd',
    block('ZREPHEAD', headXml) + block('ZREPREALIZ', pay(doc.realiz)) + block('ZREPRETURN', pay(doc.ret)) + block('ZREPBODY', body)
  )
}

/** XML → байти Windows-1251 (так документ підписується й надсилається). */
export const xmlBytes = (xml) => encodeCp1251(xml)

/** Значення елемента з XML (квитанція, документ): перше входження або null. */
export function xmlValue(xml, name) {
  const match = String(xml ?? '').match(new RegExp(`<${name}>([^<]*)</${name}>`))
  if (!match) return null
  return match[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}
