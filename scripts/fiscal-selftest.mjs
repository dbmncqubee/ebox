// Самоперевірка фіскального модуля (node scripts/fiscal-selftest.mjs):
// контрольне число на офіційному прикладі ДПС (4758), кодування 1251, XML документів.
import assert from 'node:assert/strict'

import { controlNumber, crc32, decodeCp1251, dpsCrc32, encodeCp1251 } from '../src/lib/fiscal/codec.js'
import { checkXml, DOC, kyivStamp, PAY_FORMS, serviceCashXml, serviceDocXml, SUBTYPE, xmlBytes, xmlValue, zReportXml } from '../src/lib/fiscal/xml.js'
import { lineDiscounts, parseVat, receiptTaxes, receiptTaxesOf, sumTaxes } from '../src/lib/vat.js'
import { checkDocument, checkUrl, fiscalSumOf, saleWithoutDps, zReportDocument } from '../src/lib/fiscal/docs.js'
import { refundSplitOf } from '../src/lib/refund-core.js'
import { validateDpsXml } from './fiscal-schema.mjs'

// Офіційний приклад зі специфікації: документ 103, ORDERTAXNUM 5008.3.4758
const sample =
  '179625192271939,20082020,142338,10,4000002411,10,cdd68bb111f8993f3603f0179341571b35b73a07d5acee9b28fbfb714698e1b3'
assert.equal(crc32(new TextEncoder().encode(sample)), 0xa6bddbbd) // стандартний CRC32
assert.equal(dpsCrc32(new TextEncoder().encode(sample)), 3185294758) // як у специфікації (0xbddbbda6)
assert.equal(
  controlNumber({
    seed: '179625192271939',
    date: '20082020',
    time: '142338',
    localNum: 10,
    registrarFiscal: '4000002411',
    registrarLocal: 10,
    prevHash: 'cdd68bb111f8993f3603f0179341571b35b73a07d5acee9b28fbfb714698e1b3',
  }),
  4758
)

// 1251: українські літери туди й назад
const text = 'Готівка ЄІЇҐ єіїґ «№»'
assert.equal(decodeCp1251(encodeCp1251(text)), text)
assert.equal(encodeCp1251('Ї')[0], 0xaf)

// XML документів — за схемами ДПС (порядок елементів, обов’язкові поля, типи)
const head = {
  tin: '3012345678',
  ipn: null,
  orgName: 'ФОП Тестовий & Син "Каса"',
  pointName: 'Магазин «Сонце»',
  pointAddr: 'м. Київ, вул. Сонячна, 27',
  registrarLocal: 1,
  registrarFiscal: '4000123456',
  cashier: 'Іваненко І. І.',
  testing: true,
}
const stamp = kyivStamp(new Date('2026-11-14T10:05:09Z'))
assert.deepEqual(stamp, { date: '14112026', time: '120509' }) // Київ — UTC+2 узимку
const docs = {
  open: serviceDocXml(head, { docType: DOC.OPEN_SHIFT, uid: 'A', ...stamp, localNum: 5 }),
  begin: serviceDocXml(head, { docType: DOC.OFFLINE_BEGIN, uid: 'B', ...stamp, localNum: 6, offline: { taxNum: '777.1.12' } }),
  sale: checkXml(head, {
    docType: DOC.SALE,
    docSubtype: SUBTYPE.SALE,
    uid: 'C',
    ...stamp,
    localNum: 7,
    offline: { taxNum: '777.3.4321', prevHash: 'ab'.repeat(32) },
    total: { sum: 12.6, noRndSum: 12.57, discountSum: 1 },
    pays: [{ ...PAY_FORMS.cash, sum: 12.6, provided: 20, remains: 7.4 }],
    rows: [{ code: 'SKU-1', barcode: '4820000011051', name: 'Мило <дитяче>', unitName: 'шт', amount: 1, price: 13.57, cost: 13.57 }],
  }),
  ret: checkXml(head, {
    docType: DOC.SALE,
    docSubtype: SUBTYPE.RETURN,
    uid: 'D',
    ...stamp,
    localNum: 8,
    retNum: '123456',
    total: { sum: 5 },
    pays: [{ ...PAY_FORMS.card, sum: 5 }],
    rows: [{ name: 'Хліб', unitName: 'кг', amount: 0.5, price: 10, cost: 5 }],
  }),
  z: zReportXml(head, {
    uid: 'E',
    ...stamp,
    localNum: 9,
    realiz: { sum: 12.6, count: 1, payForms: [{ code: 0, name: 'Готівка', sum: 12.6 }, { code: 1, name: 'Картка', sum: 0 }] },
    ret: { sum: 5, count: 1, payForms: [{ code: 1, name: 'Картка', sum: 5 }] },
  }),
  zEmpty: zReportXml(head, { uid: 'F', ...stamp, localNum: 10, realiz: null, ret: null }),
}
for (const [name, xml] of Object.entries(docs)) {
  assert.deepEqual(validateDpsXml(xml), [], `${name}: ${xml}`)
  assert.equal(decodeCp1251(xmlBytes(xml)), xml, `${name}: 1251`)
}
assert.match(docs.sale, /<SUM>12\.60<\/SUM><RNDSUM>-0\.03<\/RNDSUM><NORNDSUM>12\.57<\/NORNDSUM>/)
assert.match(docs.sale, /<ORDERTAXNUM>777\.3\.4321<\/ORDERTAXNUM><OFFLINE>true<\/OFFLINE><PREVDOCHASH>/)
assert.ok(!docs.begin.includes('TESTING'), '102 — без TESTING')
assert.match(docs.begin, /<REVOKELASTONLINEDOC>false<\/REVOKELASTONLINEDOC>/)
assert.equal(xmlValue(docs.sale, 'NAME'), 'Мило <дитяче>')
// перевірка ловить помилки порядку й типів
assert.ok(validateDpsXml(docs.open.replace('<UID>A</UID>', '')).length > 0)
assert.ok(validateDpsXml(docs.sale.replace('<SUM>12.60</SUM>', '<SUM>12.6</SUM>')).length > 0)

// ПДВ: податок усередині ціни, знижка на чек ділиться між ставками пропорційно вартості
assert.deepEqual(
  receiptTaxes([{ price: 100, quantity: 1, vat: '20' }]).map((t) => [t.letter, t.turnover, t.sourceSum, t.sum]),
  [['А', 100, 100, 16.67]] // як в офіційному прикладі «Засоби оплат»
)
const taxes = receiptTaxes(
  [
    { price: 50, quantity: 2, vat: '20' },
    { price: 200, quantity: 1, vat: '7' },
    { price: 10, quantity: 1, vat: 'free' },
  ],
  31
)
assert.deepEqual(
  taxes.map((t) => [t.letter, t.turnover, t.sourceSum, t.sum]),
  [
    ['А', 100, 90, 15], // 31 × 100/310 = 10 → 90 × 20/120
    ['Б', 200, 180, 11.78], // 20 → 180 × 7/107
    ['Д', 10, 9, 0], // решта знижки — останній ставці
  ]
)
assert.equal(parseVat('20%'), '20')
assert.equal(parseVat('без ПДВ'), 'free')
assert.equal(parseVat('15'), null)
const vatSale = checkXml({ ...head, ipn: '301234567890' }, {
  docType: DOC.SALE,
  docSubtype: SUBTYPE.SALE,
  uid: 'G',
  ...stamp,
  localNum: 11,
  total: { sum: 279, discountSum: 31 },
  pays: [{ ...PAY_FORMS.card, sum: 279 }],
  rows: [{ name: 'Товар', unitName: 'шт', amount: 2, price: 50, letters: 'А', cost: 100 }],
  taxes,
})
assert.deepEqual(validateDpsXml(vatSale), [], vatSale)
assert.match(vatSale, /<CHECKTAX><ROW ROWNUM="1"><TYPE>0<\/TYPE><NAME>ПДВ<\/NAME><LETTER>А<\/LETTER><PRC>20\.00<\/PRC><TURNOVER>100\.00<\/TURNOVER><SOURCESUM>90\.00<\/SOURCESUM><SUM>15\.00<\/SUM>/)
const vatZ = zReportXml(head, { uid: 'H', ...stamp, localNum: 12, realiz: { sum: 279, count: 1, payForms: [{ code: 1, name: 'Картка', sum: 279 }], taxes: sumTaxes([taxes, taxes]) }, ret: null })
assert.deepEqual(validateDpsXml(vatZ), [], vatZ)
assert.match(vatZ, /<TAXES><ROW ROWNUM="1"><TYPE>0<\/TYPE><NAME>ПДВ<\/NAME><LETTER>А<\/LETTER><PRC>20\.00<\/PRC><TURNOVER>200\.00<\/TURNOVER><SOURCESUM>180\.00<\/SOURCESUM><SUM>30\.00<\/SUM>/)
// роздрібний акциз 5 % усередині ціни, база ПДВ — без акцизу (офіційний приклад ДПС «Два податки»: 259,90 → 12,38 і 41,25)
const exciseTaxes = receiptTaxes([{ price: 259.9, quantity: 1, vat: '20', excise: 5 }])
assert.deepEqual(
  exciseTaxes.map((t) => [t.type, t.name, t.letter, t.prc, t.turnover, t.sourceSum, t.sum]),
  [
    [0, 'ПДВ', 'А', 20, 259.9, 247.52, 41.25],
    [1, 'Акциз', 'Е', 5, 259.9, 259.9, 12.38],
  ]
)
// неплатник ПДВ — лише акциз; без підакцизного — нічого
assert.deepEqual(receiptTaxes([{ price: 105, quantity: 1, excise: 5 }, { price: 10, quantity: 1 }], 0, { vatPayer: false }).map((t) => [t.letter, t.turnover, t.sum]), [['Е', 105, 5]])
assert.deepEqual(receiptTaxes([{ price: 10, quantity: 1 }], 0, { vatPayer: false }), [])
// чек з горілкою: УКТЗЕД, марки (ROW / EXCISELABEL), літери «АЕ», податки TYPE 0 і 1 — за схемою ДПС
const exciseDoc = checkDocument({ head: { ...head, ipn: '301234567890' } }, {
  type: 'sale',
  total: 519.8,
  method: 'card',
  vatPayer: true,
  lines: [{ name: 'Горілка 0,5 л', unit: 'pcs', quantity: 2, price: 259.9, vat: '20', excise: 5, uktzed: '2208601100', stamps: ['AATE508932 0000412167', 'AATE508933 0000412168'] }],
})({ uid: 'X', ...stamp, localNum: 20 })
const exciseXml = exciseDoc.build(false)
assert.deepEqual(validateDpsXml(exciseXml), [], exciseXml)
assert.match(exciseXml, /<UKTZED>2208601100<\/UKTZED><NAME>/)
assert.match(exciseXml, /<LETTERS>АЕ<\/LETTERS>/)
assert.match(exciseXml, /<EXCISELABELS><ROW ROWNUM="1"><EXCISELABEL>AATE508932 0000412167<\/EXCISELABEL><\/ROW><ROW ROWNUM="2"><EXCISELABEL>AATE508933 0000412168<\/EXCISELABEL><\/ROW><\/EXCISELABELS><\/ROW>/)
assert.match(exciseXml, /<ROW ROWNUM="2"><TYPE>1<\/TYPE><NAME>Акциз<\/NAME><LETTER>Е<\/LETTER><PRC>5\.00<\/PRC><TURNOVER>519\.80<\/TURNOVER><SOURCESUM>519\.80<\/SOURCESUM><SUM>24\.75<\/SUM>/)
const storno = serviceDocXml(head, { docType: DOC.SALE, docSubtype: SUBTYPE.STORNO, uid: 'I', ...stamp, localNum: 13, stornoNum: '1006' })
assert.deepEqual(validateDpsXml(storno), [], storno)
assert.match(storno, /<DOCSUBTYPE>5<\/DOCSUBTYPE>.*<ORDERSTORNUM>1006<\/ORDERSTORNUM>/)

// службове внесення / видача (0/2, 0/4: заголовок + сума) і Z-звіт із ними
for (const [docSubtype, sum] of [[SUBTYPE.SERVICE_IN, 600.53], [SUBTYPE.SERVICE_OUT, 250.5]]) {
  const xml = serviceCashXml(head, { docType: DOC.SALE, docSubtype, uid: 'S', ...stamp, localNum: 14, sum })
  assert.deepEqual(validateDpsXml(xml), [], xml)
  assert.match(xml, new RegExp(`<DOCSUBTYPE>${docSubtype}</DOCSUBTYPE>.*<CHECKTOTAL><SUM>${sum.toFixed(2).replace('.', '\\.')}</SUM></CHECKTOTAL></CHECK>$`))
}
const zService = zReportXml(head, { uid: 'Z', ...stamp, localNum: 15, realiz: null, ret: null, serviceInput: 600.53, serviceOutput: 250.5 })
assert.deepEqual(validateDpsXml(zService), [], zService)
assert.match(zService, /<ZREPBODY><SERVICEINPUT>600\.53<\/SERVICEINPUT><SERVICEOUTPUT>250\.50<\/SERVICEOUTPUT><\/ZREPBODY>/)

// часткова сплата — як в офіційних прикладах ДПС (583353.zip): замовлення 115,00, передплата 15,00, остаточний 85,00
const partRow = { code: '1', name: 'Товар', unitName: 'шт', amount: 1, price: 115, cost: 115 }
const prepay = checkXml(head, {
  docType: DOC.SALE,
  docSubtype: SUBTYPE.SALE,
  uid: 'P1',
  ...stamp,
  localNum: 16,
  total: { sum: 115, partPay: { type: 1, percent: 13.04, sum: 15 } },
  pays: [{ ...PAY_FORMS.cash, sum: 15, provided: 15, remains: 0 }],
  rows: [{ ...partRow, partPaySum: 15 }],
})
assert.deepEqual(validateDpsXml(prepay), [], prepay)
assert.match(prepay, /<CHECKTOTAL><SUM>115\.00<\/SUM><PARTPAYTYPE>1<\/PARTPAYTYPE><PARTPAYPERCENT>13\.04<\/PARTPAYPERCENT><PARTPAYSUM>15\.00<\/PARTPAYSUM><\/CHECKTOTAL><CHECKPAY>.*<SUM>15\.00<\/SUM>/)
assert.match(prepay, /<COST>115\.00<\/COST><PARTPAYSUM>15\.00<\/PARTPAYSUM><\/ROW>/)
const final = checkXml(head, {
  docType: DOC.SALE,
  docSubtype: SUBTYPE.SALE,
  uid: 'P2',
  ...stamp,
  localNum: 17,
  total: { sum: 115, partPay: { type: 2, percent: 73.91, sum: 85, prepayNum: '1317959' } },
  pays: [{ ...PAY_FORMS.cash, sum: 85 }],
  rows: [{ ...partRow, partPaySum: 85 }],
})
assert.deepEqual(validateDpsXml(final), [], final)
assert.match(final, /<PARTPAYTYPE>2<\/PARTPAYTYPE><PARTPAYPERCENT>73\.91<\/PARTPAYPERCENT><PARTPAYSUM>85\.00<\/PARTPAYSUM><PARTPAYORDPREPAYNUM>1317959<\/PARTPAYORDPREPAYNUM><\/CHECKTOTAL>/)
// чек EBox з часткою (lib/fiscal/docs checkDocument): замовлення 1 500,00 (1 570,00 і знижка 70,00), передоплата 333,33 готівкою → 333,30
const partReceipt = {
  type: 'sale',
  total: 333.33,
  discount: 70,
  payments: { cash: 333.3, card: 0, received: 400, change: 66.7 },
  lines: [
    { name: 'Кавоварка', price: 1200, quantity: 1, discount: 70 },
    { name: 'Мед', price: 185, quantity: 2 },
  ],
  partPay: { kind: 'prepay', order: 1500, paid: 0 },
}
const partDoc = checkDocument({ head }, partReceipt)({ uid: 'P3', ...stamp, localNum: 18 })
const partXml = partDoc.build(false)
assert.deepEqual(validateDpsXml(partXml), [], partXml)
// контрольне число офлайн документа — з CHECKTOTAL/SUM (PRRO-DPS.md), у часткової сплати це сума замовлення
assert.equal(partDoc.sum, '1500.00')
assert.ok(partXml.includes('<CHECKTOTAL><SUM>1500.00</SUM><RNDSUM>0.03</RNDSUM><NORNDSUM>333.33</NORNDSUM><DISCOUNTSUM>70.00</DISCOUNTSUM><PARTPAYTYPE>1</PARTPAYTYPE><PARTPAYPERCENT>22.22</PARTPAYPERCENT><PARTPAYSUM>333.30</PARTPAYSUM></CHECKTOTAL>'), partXml)
// частки рядків — пропорційно сумам зі знижкою (1 130 і 370), разом — уся частина
const rowParts = partXml.split('<CHECKBODY>')[1].split('</ROW>').slice(0, -1).map((row) => Number(row.split('<PARTPAYSUM>')[1]?.split('<')[0]))
assert.deepEqual(rowParts, [251.11, 82.22])
const finalDoc = checkDocument({ head }, { ...partReceipt, total: 1166.67, payments: { cash: 0, card: 1166.67 }, partPay: { kind: 'final', order: 1500, paid: 333.33, prepayNum: '4471' } })({ uid: 'P4', ...stamp, localNum: 19 })
const finalXml = finalDoc.build(false)
assert.deepEqual(validateDpsXml(finalXml), [], finalXml)
assert.ok(finalXml.includes('<SUM>1500.00</SUM><DISCOUNTSUM>70.00</DISCOUNTSUM><PARTPAYTYPE>2</PARTPAYTYPE><PARTPAYPERCENT>77.78</PARTPAYPERCENT><PARTPAYSUM>1166.67</PARTPAYSUM><PARTPAYORDPREPAYNUM>4471</PARTPAYORDPREPAYNUM>'), finalXml)
// звичайний чек — без жодного PARTPAY
assert.ok(!docs.sale.includes('PARTPAY'))

// оплата карткою з термінала: реквізити (Наказ № 13, рядки 12–17) — у CHECKPAY/ROW/PAYSYS за check01.xsd
const cardReceipt = {
  type: 'sale',
  total: 250,
  payments: { cash: 0, card: 250 },
  lines: [{ name: 'Мед', price: 125, quantity: 2 }],
  card: { bank: 'ПриватБанк', paymentSystem: 'MasterCard', pan: '5168********1234', authCode: 'A1B2C3', rrn: '123456789012', terminalId: 'S1T00001', merchant: 'M000123', date: '06.12.2026', time: '21:43:10', invoiceNumber: '000045' },
}
const cardXml = checkDocument({ head }, cardReceipt)({ uid: 'P5', ...stamp, localNum: 20 }).build(false)
assert.deepEqual(validateDpsXml(cardXml), [], cardXml)
assert.ok(
  cardXml.includes('<PAYSYS><ROW ROWNUM="1"><NAME>MasterCard</NAME><ACQUIREID>M000123</ACQUIREID><ACQUIRENM>ПриватБанк</ACQUIRENM><ACQUIRETRANSID>123456789012</ACQUIRETRANSID><POSTRANSDATE>06122026214310</POSTRANSDATE><POSTRANSNUM>000045</POSTRANSNUM><DEVICEID>S1T00001</DEVICEID><EPZDETAILS>5168********1234</EPZDETAILS><AUTHCD>A1B2C3</AUTHCD><SUM>250.00</SUM></ROW></PAYSYS>'),
  cardXml
)
// картка без даних термінала (ввели вручну) — без PAYSYS; незрозуміла дата — без POSTRANSDATE
assert.ok(!checkDocument({ head }, { ...cardReceipt, card: undefined })({ uid: 'P6', ...stamp, localNum: 21 }).build(false).includes('PAYSYS'))
const oddDate = checkDocument({ head }, { ...cardReceipt, card: { ...cardReceipt.card, date: 'вчора' } })({ uid: 'P7', ...stamp, localNum: 22 }).build(false)
assert.ok(!oddDate.includes('POSTRANSDATE') && oddDate.includes('<AUTHCD>A1B2C3</AUTHCD>'))
assert.deepEqual(validateDpsXml(oddDate), [], oddDate)

// старі чеки без фіскалізації (nofiscal, до 2026-12-12 — галочку «Фіскалізувати чек» прибрано): у Z-звіт не входять, повертаються без ДПС
const zShift = {
  receipts: [
    { type: 'sale', total: 100, payments: { cash: 100, card: 0 }, lines: [{ name: 'А', price: 100, quantity: 1 }] },
    { type: 'sale', total: 50, payments: { cash: 50, card: 0 }, lines: [{ name: 'Б', price: 50, quantity: 1 }], nofiscal: true },
    { type: 'return', total: 50, payments: { cash: 50, card: 0 }, lines: [{ name: 'Б', price: 50, quantity: 1 }], nofiscal: true },
  ],
  service: [],
}
const zXml = zReportDocument({ head }, zShift)({ uid: 'ZN', ...stamp, localNum: 23 }).build(false)
assert.deepEqual(validateDpsXml(zXml), [], zXml)
assert.ok(zXml.includes('<SUM>100.00</SUM>') && !zXml.includes('<SUM>150.00</SUM>') && !zXml.includes('<ZREPRETURN>'), zXml)
assert.ok(saleWithoutDps({ nofiscal: true, mode: 'production' }) && !saleWithoutDps({ mode: 'production' }))

// повернення — тим самим способом, що й оплата (lib/refund-core; та сама функція на касі й на сервері)
const mixedSale = { total: 200, payments: { cash: 80, card: 120 } }
assert.deepEqual(refundSplitOf(mixedSale, [], 100), { cash: 0, card: 100 })
assert.deepEqual(refundSplitOf(mixedSale, [{ payments: { cash: 0, card: 100 } }], 100), { cash: 80, card: 20 })
assert.deepEqual(refundSplitOf({ total: 30, method: 'card' }, [], 30), { cash: 0, card: 30 }) // старий чек без payments
assert.deepEqual(refundSplitOf({ total: 30, payments: { cash: 30, card: 0 } }, [], 30), { cash: 30, card: 0 })

/* ---------- власник 2026-12-12: QR чека, знижки рядків, передоплата ---------- */
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map((m) => m[1])
const totalOf = (xml) => xml.split('<CHECKTOTAL>')[1].split('</CHECKTOTAL>')[0]
const bodyOf = (xml) => xml.split('<CHECKBODY>')[1]
const cents = (list) => Math.round(list.reduce((a, v) => a + Number(v), 0) * 100)

// знижка рядка: своя знижка позиції + частка бонусів (як ділить vat.js між ставками); разом — рівно DISCOUNTSUM чека
const discounted = {
  type: 'sale', vatPayer: true, total: 300.03, subtotal: 345.5, discount: 45.47, manualDiscount: 20,
  payments: { cash: 300, card: 0, received: 300, change: 0, rounding: -0.03 },
  lines: [
    { name: 'Кава', price: 100, quantity: 1, vat: '20', discount: 20 },
    { name: 'Хліб', price: 33.3, quantity: 3, vat: '7' },
    { name: 'Сир', price: 72.75, quantity: 2, vat: '20' },
  ],
}
const discXml = checkDocument({ head }, discounted)({ uid: 'D1', ...stamp, localNum: 30 }).build(false)
assert.deepEqual(validateDpsXml(discXml), [], discXml)
assert.equal(tags(totalOf(discXml), 'DISCOUNTSUM')[0], '45.47')
assert.equal(cents(tags(bodyOf(discXml), 'DISCOUNTSUM')), 4547, discXml)
assert.equal(tags(bodyOf(discXml), 'DISCOUNTTYPE').length, 3) // у кожному рядку зі знижкою — DISCOUNTTYPE 0
assert.ok(/<COST>100\.00<\/COST><DISCOUNTTYPE>0<\/DISCOUNTTYPE><DISCOUNTSUM>2[0-9]\.\d\d<\/DISCOUNTSUM><\/ROW>/.test(discXml), discXml)
// за кожною ставкою: обіг − знижки її рядків = SOURCESUM податку (знижки рядків і податки ділять бонуси однаково)
const perLine = lineDiscounts(discounted.lines, discounted.discount)
for (const tax of receiptTaxes(discounted.lines, discounted.discount)) {
  const net = discounted.lines.reduce((acc, l, i) => (l.vat === tax.key ? acc + l.price * l.quantity - perLine[i] : acc), 0)
  assert.equal(Math.round(net * 100), Math.round(tax.sourceSum * 100), tax.letter)
}
// повернення — те саме: знижка рядків разом = DISCOUNTSUM
const backXml = checkDocument({ head }, { ...discounted, type: 'return', refundOf: { fiscalNumber: '555' } })({ uid: 'D2', ...stamp, localNum: 31 }).build(false)
assert.deepEqual(validateDpsXml(backXml), [], backXml)
assert.equal(cents(tags(bodyOf(backXml), 'DISCOUNTSUM')), Math.round(Number(tags(totalOf(backXml), 'DISCOUNTSUM')[0]) * 100))

// QR (sm) — рівно SUM документа ДПС: готівка із заокругленням (300,03 → 300,00) і часткова сплата (уся сума замовлення);
// дата й час — київські, як ORDERDATE / ORDERTIME
const fiscalNumberOf = { mode: 'production', fiscalNumber: '123456', createdAt: '2026-11-14T22:30:05Z' }
const qrOf = (receipt) => new URL(checkUrl({ ...receipt, ...fiscalNumberOf }, '4000000009')).searchParams
assert.equal(qrOf(discounted).get('sm'), tags(totalOf(discXml), 'SUM')[0])
assert.equal(qrOf(discounted).get('sm'), '300.00')
assert.deepEqual([qrOf(discounted).get('date'), qrOf(discounted).get('time')], ['20261115', '003005']) // 22:30 UTC = 00:30 у Києві, наступного дня
assert.equal(qrOf({ ...discounted, fiscalSum: 300 }).get('sm'), '300.00')
assert.equal(qrOf(partReceipt).get('sm'), tags(totalOf(partXml), 'SUM')[0])
assert.equal(qrOf(partReceipt).get('sm'), '1500.00')
assert.equal(fiscalSumOf(partReceipt), 1500)

// передоплата з акцизом (ДПС: податок частини — SOURCESUM частина, SUM податок з неї; TURNOVER — обіг замовлення); у Z-звіті податок
// замовлення — один раз (передоплата + остаточний), а не з кожної частини
const orderLines = [
  { name: 'Горілка', price: 259.9, quantity: 2, excise: 5, uktzed: '2208601100' },
  { name: 'Сік', price: 40, quantity: 1, discount: 10 },
]
const ORDER = 549.8 // 519,80 + 40 − 10
const prePart = { type: 'sale', total: 150, discount: 10, subtotal: 559.8, manualDiscount: 10, payments: { cash: 150, card: 0 }, lines: orderLines, partPay: { kind: 'prepay', order: ORDER, paid: 0 } }
const finPart = { ...prePart, total: 399.8, payments: { cash: 0, card: 399.8 }, partPay: { kind: 'final', order: ORDER, paid: 150, prepayNum: '9001' } }
const whole = receiptTaxes(orderLines, 10, { vatPayer: false })
const wholeExcise = whole.find((t) => t.key === 'excise')
const preXml = checkDocument({ head }, prePart)({ uid: 'X1', ...stamp, localNum: 32 }).build(false)
assert.deepEqual(validateDpsXml(preXml), [], preXml)
const preTax = receiptTaxesOf(prePart)[0]
assert.ok(preTax.sum > 0 && preTax.sum < wholeExcise.sum, 'передоплата — податок лише з частини')
assert.equal(preTax.turnover, wholeExcise.turnover) // TURNOVER — обіг замовлення, як у прикладі ДПС
assert.ok(preXml.includes('<CHECKTAX><ROW ROWNUM="1"><TYPE>1</TYPE><NAME>Акциз</NAME><LETTER>Е</LETTER>'), preXml)
assert.ok(preXml.includes(`<TURNOVER>${wholeExcise.turnover.toFixed(2)}</TURNOVER><SOURCESUM>${preTax.sourceSum.toFixed(2)}</SOURCESUM><SUM>${preTax.sum.toFixed(2)}</SUM>`), preXml)
const finTax = receiptTaxesOf(finPart)[0]
// разом — податок замовлення (до копійки заокруглення частин)
assert.ok(Math.abs(preTax.sum + finTax.sum - wholeExcise.sum) <= 0.011, `${preTax.sum} + ${finTax.sum} ≠ ${wholeExcise.sum}`)
assert.equal(Math.round((preTax.sourceSum + finTax.sourceSum) * 100), Math.round(wholeExcise.sourceSum * 100))
const zPart = zReportDocument({ head }, { receipts: [prePart, finPart], service: [] })({ uid: 'Z2', ...stamp, localNum: 33 }).build(false)
assert.deepEqual(validateDpsXml(zPart), [], zPart)
const zTaxes = zPart.split('<ZREPREALIZ>')[1].split('</ZREPREALIZ>')[0].split('<TAXES>')[1]
assert.ok(Math.abs(Number(tags(zTaxes, 'SUM')[0]) - wholeExcise.sum) <= 0.011, zTaxes)
assert.ok(Math.abs(Number(tags(zTaxes, 'TURNOVER')[0]) - wholeExcise.turnover) <= 0.011, zTaxes) // обіг — теж один раз
assert.equal(tags(zPart.split('<ZREPREALIZ>')[1], 'SUM')[0], '549.80') // гроші — передоплата + остаточний
// повернення передоплати — той самий податок частини (Z: продаж і повернення взаємно гасяться)
const preBack = { ...prePart, type: 'return', discount: 409.8, refundOf: { fiscalNumber: '9001' } }
assert.deepEqual(receiptTaxesOf(preBack, { forZ: true }), receiptTaxesOf(prePart, { forZ: true }))
const preBackXml = checkDocument({ head }, preBack)({ uid: 'X2', ...stamp, localNum: 34 }).build(false)
assert.deepEqual(validateDpsXml(preBackXml), [], preBackXml)
assert.equal(tags(totalOf(preBackXml), 'DISCOUNTSUM')[0], '10.00') // знижка — позицій, а не «сума без знижок − повернуто»
// повернення остаточного розрахунку (ДПС «Повернення — Остаточний розрахунок»): PARTPAYTYPE 2, № чека передоплати, SUM — замовлення
const finBack = { ...finPart, type: 'return', total: 259.9, payments: { cash: 0, card: 259.9 }, lines: [{ ...orderLines[0], quantity: 1 }], refundOf: { fiscalNumber: '9002' } }
const finBackXml = checkDocument({ head }, finBack)({ uid: 'X3', ...stamp, localNum: 35 }).build(false)
assert.deepEqual(validateDpsXml(finBackXml), [], finBackXml)
assert.ok(finBackXml.includes('<ORDERRETNUM>9002</ORDERRETNUM>') && finBackXml.includes('<SUM>549.80</SUM><PARTPAYTYPE>2</PARTPAYTYPE><PARTPAYPERCENT>47.27</PARTPAYPERCENT><PARTPAYSUM>259.90</PARTPAYSUM><PARTPAYORDPREPAYNUM>9001</PARTPAYORDPREPAYNUM>'), finBackXml)

const extra = process.argv.slice(2)
for (const file of extra) await import(new URL(file, import.meta.url))

console.log('fiscal self-test: OK')
