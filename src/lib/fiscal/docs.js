/**
 * Документи ДПС із даних EBox (чисті функції — і в програмі, і в касі на сервері):
 * службові (100/101), чек продажу / повернення, службове внесення / видача, Z-звіт.
 * ctx — { head } (реквізити каси); кожна функція → prepare({ localNum, uid, date, time }) для рушія.
 */

import { UNITS } from '../units.js'
import { lineDiscounts, lineLetters, partShares, receiptTaxesOf, sumTaxes } from '../vat.js'

import { checkXml, DOC, kyivStamp, money, PAY_FORMS, serviceCashXml, serviceDocXml, SUBTYPE, zReportXml } from './xml.js'

import { FiscalError } from './errors.js'

/** Бойові каси (справжні фіскальні чеки) — увімкнено зі згоди власника (2026-11-14). */
export const FISCAL_PRODUCTION = true

/**
 * Режим каси (рішення власника 2026-11-26 — три положення): 'off' — вимкнена (продаж без ДПС: чеки нефіскальні, у податкову не йдуть),
 * 'test' — тестова (документи йдуть у ДПС з позначкою «тестовий», щоб навчитися), 'production' — робоча (справжні фіскальні чеки).
 * Невідоме чи порожнє — тестова, як було до трьох положень.
 */
export const modeOf = (mode) => (mode === 'production' || mode === 'off' ? mode : 'test')

/** Чи надсилає ця каса документи в ДПС. */
export const isFiscalMode = (mode) => mode === 'test' || (mode === 'production' && FISCAL_PRODUCTION)

/**
 * Продаж без ДПС — повертається теж без ДПС: каса була без ДПС або старий чек з nofiscal (галочку «Фіскалізувати чек» прибрано
 * 2026-12-12 — нових таких чеків немає, старі друкуються, не входять у Z-звіт і повертаються, як і раніше).
 */
export const saleWithoutDps = (receipt) => Boolean(receipt?.nofiscal) || modeOf(receipt?.mode) === 'off'

/**
 * Чи можна повернути чек продажу на касі цього режиму: режим той самий; продаж каси без ДПС (до 2026-12-12 —
 * такі каси більше не працюють) — на робочій касі, без ДПС. Тестовий з робочим не змішуємо.
 */
export const returnModeOk = (saleMode, cashMode) =>
  modeOf(saleMode) === modeOf(cashMode) || (modeOf(saleMode) === 'off' && modeOf(cashMode) === 'production')

/** Чому повернення не на цій касі: чек продажу повертають на касі того самого режиму. */
export const returnModeText = (mode) =>
  ({ production: 'Фіскальний чек повертається лише на робочій касі', off: 'Чек без ДПС повертається лише на робочій касі' })[modeOf(mode)] ??
  'Тестовий чек повертається лише на тестовій касі'

/** Справжній продаж (гроші бізнесу — у звітах і «Фінансах»): робоча й вимкнена каса; тестові чеки — лише навчання. */
/**
 * Реквізити каси для документів ДПС з даних мережі (network.prro): ГО (unit), каса (registrar),
 * режим зміни і касир (ім’я з ключа КЕП). Немає потрібних даних — FiscalError BAD_DATA.
 */
export function buildHead(prro, unit, registrar, mode, cashierName) {
  const head = {
    tin: String(unit.tin ?? prro?.subject?.taxId ?? '').trim(),
    ipn: unit.ipn ? String(unit.ipn) : null,
    orgName: unit.orgName ?? prro?.subject?.name ?? null,
    pointName: unit.name ?? null,
    pointAddr: String(unit.address ?? '').trim() || null,
    registrarLocal: Number(registrar.localNumber),
    registrarFiscal: String(registrar.fiscalNumber ?? '').trim(),
    cashier: cashierName ?? null,
    testing: mode !== 'production',
  }
  const missing = [
    !/^\d{5,10}$/.test(head.tin) && 'податковий номер',
    !head.orgName && 'найменування продавця',
    !head.pointName && 'назва господарської одиниці',
    !(head.registrarLocal > 0) && 'локальний номер каси',
    !/^\d+$/.test(head.registrarFiscal) && 'фіскальний номер каси',
  ].filter(Boolean)
  if (missing.length) {
    throw new FiscalError(`Немає даних каси з ДПС (${missing.join(', ')}). Оновіть каси в налаштуваннях мережі.`, { code: 'BAD_DATA' })
  }
  return head
}

/** Одиниці для чека (лише символи Windows-1251). */
const UNIT_NAMES = { m2: 'кв.м' }

const round2 = (value) => Math.round(value * 100) / 100
/** Часткова сплата (receipt.partPay.kind) → PARTPAYTYPE ДПС: 1 передплата, 2 остаточний розрахунок, 3 чергова сплата. */
const PART_TYPE = { prepay: 1, final: 2, next: 3 }

/** Службовий документ (100 відкриття зміни, 101 закриття зміни). */
export function serviceDocument(ctx, docType) {
  return (doc) => ({ sum: null, build: (offline) => serviceDocXml(ctx.head, { docType, ...doc, offline }) })
}

/**
 * Дата й час операції термінала (card.date «06.12.2026» / «2026-12-06», card.time «21:43:10» / «214310») → DDMMYYYYHHMMSS;
 * не розібрали — null (поле необов’язкове).
 */
function posDateOf(date, time) {
  const d = String(date ?? '').match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/) ?? String(date ?? '').match(/^(\d{4})[./-](\d{2})[./-](\d{2})$/)
  const t = String(time ?? '').match(/^(\d{2}):?(\d{2}):?(\d{2})?$/)
  if (!d || !t) return null
  const [dd, mm, yyyy] = d[1].length === 4 ? [d[3], d[2], d[1]] : [d[1], d[2], d[3]]
  if (+dd < 1 || +dd > 31 || +mm < 1 || +mm > 12 || +t[1] > 23 || +t[2] > 59 || +(t[3] ?? 0) > 59) return null
  return `${dd}${mm}${yyyy}${t[1]}${t[2]}${t[3] ?? '00'}`
}

/** Дані банківського термінала (receipt.card, lib/terminal.js) → реквізити оплати карткою в чеку ДПС (PAYSYS); немає — null. */
function paySysOf(card, sum) {
  if (!card || typeof card !== 'object') return null
  const s = {
    name: card.paymentSystem || null,
    acquirerId: card.merchant || null,
    acquirerName: card.acquirer || card.bank || null,
    transId: card.rrn || null,
    posDate: posDateOf(card.date, card.time),
    posNum: card.invoiceNumber || null,
    deviceId: card.terminalId || null,
    epz: card.pan || null,
    authCode: card.authCode || null,
  }
  return Object.values(s).some(Boolean) ? { ...s, sum } : null
}

/** Гроші чека за формами оплати: { cash, card } (старі чеки — за способом оплати). */
function payOf(receipt) {
  const cash = receipt.payments?.cash ?? (receipt.method === 'card' ? 0 : receipt.total)
  const card = receipt.payments?.card ?? (receipt.method === 'card' ? receipt.total : 0)
  return { cash, card }
}

/**
 * CHECKTOTAL/SUM чека в ДПС — те саме число йде в контрольне число офлайн документа (PRRO-DPS.md) і в QR-код чека (sm):
 * звичайний чек — до сплати (готівка вже заокруглена до 10 коп.); часткова сплата (і її повернення) — уся сума замовлення.
 */
export function fiscalSumOf(receipt) {
  if (receipt?.partPay) return round2(receipt.partPay.order)
  const { cash, card } = payOf(receipt ?? {})
  return round2(cash + card)
}

/**
 * Посилання для QR-коду (перевірка чека в Електронному кабінеті ДПС, Положення № 13, рядок 29): mac — геш документа, лише чек,
 * створений ПРРО офлайн; ФН чека, ФН ПРРО, дата, час, сума. Лише для фіскальних чеків (бойовий режим, є фіскальний номер від ДПС).
 * Дата й час — київські, як ORDERDATE / ORDERTIME документа (createdAt чека — мить документа ДПС); сума — рівно CHECKTOTAL/SUM, що
 * пішла в ДПС (receipt.fiscalSum, записує сервер; старі чеки — тим самим розрахунком, fiscalSumOf вище; lib/receipt-print — QR на чеку): готівка — після
 * заокруглення до 10 коп., часткова сплата — уся сума замовлення.
 */
export function checkUrl(receipt, prroFiscalNumber) {
  if (receipt.mode !== 'production' || !receipt.fiscalNumber || !prroFiscalNumber) return null
  const stamp = kyivStamp(new Date(receipt.createdAt))
  const date = `${stamp.date.slice(4)}${stamp.date.slice(2, 4)}${stamp.date.slice(0, 2)}`
  const time = stamp.time
  const sum = (Number.isFinite(Number(receipt.fiscalSum)) && receipt.fiscalSum != null ? Number(receipt.fiscalSum) : fiscalSumOf(receipt)).toFixed(2)
  const mac = receipt.offline && receipt.mac ? `mac=${encodeURIComponent(receipt.mac)}&` : ''
  return `https://cabinet.tax.gov.ua/cashregs/check?${mac}id=${encodeURIComponent(receipt.fiscalNumber)}&fn=${encodeURIComponent(prroFiscalNumber)}&date=${date}&time=${time}&sm=${sum}`
}

/**
 * Чек продажу або повернення EBox → документ ДПС.
 * Сума чека — до сплати (готівка заокруглена до 10 коп.); знижка — у кожному рядку (DISCOUNTTYPE 0, DISCOUNTSUM: своя знижка
 * позиції + частка знижки чека / бонусів, lib/vat lineDiscounts), у CHECKTOTAL DISCOUNTSUM — їх сума, до копійки.
 */
export function checkDocument(ctx, receipt) {
  const isReturn = receipt.type === 'return'
  const { cash, card } = payOf(receipt)
  const sum = round2(cash + card)
  const pays = []
  if (cash > 0) {
    const received = !isReturn && receipt.payments?.received != null ? receipt.payments.received : null
    pays.push({ ...PAY_FORMS.cash, sum: cash, ...(received != null ? { provided: received, remains: receipt.payments.change ?? 0 } : {}) })
  }
  if (card > 0) pays.push({ ...PAY_FORMS.card, sum: card, paySys: paySysOf(receipt.card, card) })
  const part = receipt.partPay
  // знижки рядків: часткова сплата — без бонусів (сервер не дає), лише знижки позицій (receipt.discount повернення передоплати —
  // «сума без знижок − повернуто», це не знижка); звичайний чек — знижка чека (позицій + бонуси)
  const discounts = lineDiscounts(receipt.lines, part ? 0 : (receipt.discount ?? 0))
  const discountSum = round2(discounts.reduce((a, b) => a + b, 0))
  // CODE — внутрішній код товару (артикул; немає — штрихкод, як було), BARCODE — штрихкод з упаковки (рішення власника
  // 2026-11-22: поле «Штрихкод» товару — окремим полем чека; лише цифри EAN / UPC, 8–14 знаків)
  const rows = receipt.lines.map((line, i) => ({
    code: line.sku || line.code || null,
    barcode: /^\d{8,14}$/.test(String(line.code ?? '').trim()) ? String(line.code).trim() : null,
    name: line.name,
    unitName: UNIT_NAMES[line.unit] ?? UNITS[line.unit]?.short ?? null,
    amount: line.quantity,
    price: line.price,
    cost: round2(line.price * line.quantity),
    letters: lineLetters(line, receipt.vatPayer),
    discountSum: discounts[i] > 0 ? discounts[i] : null,
    // підакцизний: код УКТЗЕД (обов’язковий, Закон 265/95 ст. 3 п. 11) і марки акцизу (алкоголь; серія й номер, як відскановано)
    uktzed: /^\d{10}$/.test(String(line.uktzed ?? '')) ? String(line.uktzed) : null,
    stamps: Array.isArray(line.stamps) ? line.stamps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()) : [],
  }))
  // платник ПДВ: податки за ставками (ціни з ПДВ, знижка ділиться між ставками); підакцизне — ще й акциз 5 % (будь-хто);
  // часткова сплата — податок лише з цієї частини, як в офіційних прикладах ДПС (lib/vat receiptTaxesOf)
  const taxes = receiptTaxesOf(receipt)
  let total = { sum, noRndSum: receipt.total, discountSum }
  if (part) {
    // часткова сплата (відкладений кошик з передоплатою, PRRO-DPS.md «Часткова сплата»): SUM — уся сума замовлення, PARTPAYSUM —
    // гроші цієї частини (після заокруглення готівки), NORNDSUM — частина до заокруглення; у рядках — їхні частки цієї частини
    const order = round2(part.order)
    const shares = partShares(receipt.lines, discounts, round2(receipt.total))
    rows.forEach((row, i) => {
      row.partPaySum = shares[i]
    })
    total = {
      sum: order,
      noRndSum: round2(receipt.total),
      discountSum,
      partPay: { type: PART_TYPE[part.kind], percent: order > 0 ? round2((sum / order) * 100) : null, sum, ...(part.kind !== 'prepay' && part.prepayNum ? { prepayNum: part.prepayNum } : {}) },
    }
  }
  return (doc) => ({
    // контрольне число офлайн документа — з CHECKTOTAL/SUM (PRRO-DPS.md): у часткової сплати це сума замовлення
    sum: money(total.sum),
    build: (offline) =>
      checkXml(ctx.head, {
        docType: DOC.SALE,
        docSubtype: isReturn ? SUBTYPE.RETURN : SUBTYPE.SALE,
        ...doc,
        offline,
        retNum: isReturn ? receipt.refundOf?.fiscalNumber : null,
        total,
        pays,
        rows,
        taxes,
      }),
  })
}

/** Службове внесення (type 'in') / видача ('out') готівки. */
export function serviceCashDocument(ctx, type, amount) {
  return (doc) => ({
    sum: money(amount),
    build: (offline) =>
      serviceCashXml(ctx.head, { docType: DOC.SALE, docSubtype: type === 'in' ? SUBTYPE.SERVICE_IN : SUBTYPE.SERVICE_OUT, ...doc, offline, sum: amount }),
  })
}

/** Z-звіт зміни: підсумки продажів і повернень за формами оплати. */
export function zReportDocument(ctx, shift) {
  const part = (receipts) => {
    let cash = 0
    let card = 0
    for (const r of receipts) {
      const pay = payOf(r)
      cash += pay.cash
      card += pay.card
    }
    return {
      sum: round2(cash + card),
      count: receipts.length,
      // часткова сплата — податок лише з її частини (lib/vat receiptTaxesOf): замовлення в Z — один раз, а не з кожної частини
      taxes: sumTaxes(receipts.map((r) => receiptTaxesOf(r, { forZ: true }))),
      payForms: [
        { ...PAY_FORMS.cash, sum: round2(cash) },
        { ...PAY_FORMS.card, sum: round2(card) },
      ],
    }
  }
  // старі чеки без фіскалізації (nofiscal — до 2026-12-12 галочку «Фіскалізувати чек» можна було зняти) у ДПС не йшли — у Z-звіт не входять
  const fiscal = shift.receipts.filter((r) => !r.nofiscal)
  const realiz = part(fiscal.filter((r) => r.type !== 'return'))
  const ret = part(fiscal.filter((r) => r.type === 'return'))
  const service = (type) => round2((shift.service ?? []).filter((s) => s.type === type).reduce((acc, s) => acc + s.amount, 0))
  return (doc) => ({
    sum: null,
    build: (offline) => zReportXml(ctx.head, { ...doc, offline, realiz, ret, serviceInput: service('in'), serviceOutput: service('out') }),
  })
}
