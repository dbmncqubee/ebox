// Самоперевірка фіскального модуля (node scripts/fiscal-selftest.mjs):
// контрольне число на офіційному прикладі ДПС (4758), кодування 1251, XML документів.
import assert from 'node:assert/strict'

import { controlNumber, crc32, decodeCp1251, dpsCrc32, encodeCp1251 } from '../src/lib/fiscal/codec.js'
import { checkXml, DOC, kyivStamp, PAY_FORMS, serviceCashXml, serviceDocXml, SUBTYPE, xmlBytes, xmlValue, zReportXml } from '../src/lib/fiscal/xml.js'
import { parseVat, receiptTaxes, sumTaxes } from '../src/lib/vat.js'
import { checkDocument, saleWithoutDps, zReportDocument } from '../src/lib/fiscal/docs.js'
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
assert.equal(partDoc.sum, '333.30')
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

const extra = process.argv.slice(2)
for (const file of extra) await import(new URL(file, import.meta.url))

console.log('fiscal self-test: OK')
