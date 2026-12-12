// «Прихід з накладної» з файлу (власник 2026-12-12: «удали фото только файл … нужно чтобы именно товар сканировался») —
// без браузера: числа й назви стовпців; «брудні» накладні з реквізитами (BAS / 1С, M.E.Doc, прайс-лист, CSV у Windows-1251,
// PDF з текстом на дві сторінки) — рахуємо рядки товарів і перевіряємо, що телефони, IBAN, ЄДРПОУ, покупець у товари не
// потрапили; звірка рядків з товарами (усі гілки), сума, постачальник, файли pdf.js.
//   node scripts/invoice-selftest.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import * as XLSX from 'xlsx'

const SRC = path.resolve(import.meta.dirname, '../src')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})

const { parseAmount, barcodeOf, columnOf, docFields, parseInvoiceRows } = await import('@/lib/invoice-parse')
const { matchLines, checkMath, nameSimilarity, matchSupplier, reconcile, skuKey } = await import('@/lib/invoice-match')
const { readSheetRows } = await import('@/lib/xlsx-file')
const { MIN_TEXT_CHARS, pageViewport, pdfPageWords, pdfRows, textCharsOf } = await import('@/lib/invoice-pdf')
const { makeTextPdf } = await import(pathToFileURL(path.resolve(import.meta.dirname, 'invoice-pdf-make.mjs')).href)
const pdfjs = await import(pathToFileURL(path.resolve(import.meta.dirname, '../node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
const { ocrFile, PDF_VERSION: SERVER_PDF_VERSION } = await import(pathToFileURL(path.resolve(import.meta.dirname, '../server/ocr-files.js')).href)
const pdfSource = readFileSync(path.join(SRC, 'lib/invoice-pdf-load.js'), 'utf8')

let passed = 0
const pending = []
const test = (name, fn) =>
  pending.push(
    Promise.resolve()
      .then(fn)
      .then(
        () => (passed += 1),
        (err) => {
          console.error(`✗ ${name}: ${err.message.split('\n').slice(0, 12).join(' ')}`)
          throw err
        }
      )
  )
const ean = (b) => b + String((10 - ([...b].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10)
/** Скільки рядків прочитала кожна накладна — у підсумку перевірки. */
const counts = []

/** Рядки товарів без сміття: жодного телефону, IBAN, ЄДРПОУ / ІПН, слів реквізитів у полях. */
function assertClean(lines, forbidden) {
  for (const l of lines) {
    const text = JSON.stringify([l.name, l.sku, l.code, l.unit])
    const digits = text.replace(/\D/g, '')
    for (const f of forbidden) assert.ok(!digits.includes(f.replace(/\D/g, '')) || !/\d/.test(f), `«${f}» у рядку ${l.n}: ${text}`)
    assert.doesNotMatch(l.name, /(постачальник|покупець|одержувач|разом|всього|пдв|тел\.|iban|договір|підстава|адреса)/iu, `реквізит у назві: ${l.name}`)
  }
}
const table = (lines) => lines.map((l) => [l.name, l.sku, l.code, l.unit, l.qty, l.price, l.sum])
const head = ({ number, date, supplier, taxId, total }) => ({ number, date, supplier, taxId, total })

/** Таблиця → файл → ті самі рядки, що читає браузер (lib/xlsx-file readSheetRows; фонового потоку в Node немає). */
async function xlsxRows(rows, { merges = [], name = 'nakladna.xlsx' } = {}) {
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  if (merges.length) sheet['!merges'] = merges.map((m) => XLSX.utils.decode_range(m))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Накладна')
  return readSheetRows(new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], name))
}

/* ---------- числа, штрихкоди, назви стовпців ---------- */

test('числа: тисячі, коми й крапки; дати, телефони, IBAN — не числа', () => {
  assert.equal(parseAmount('1 080,00'), 1080)
  assert.equal(parseAmount('1.080,50'), 1080.5)
  assert.equal(parseAmount('1,080.50'), 1080.5)
  assert.equal(parseAmount('1.080.000'), 1080000)
  assert.equal(parseAmount('54,00'), 54)
  assert.equal(parseAmount('0,125'), 0.125)
  assert.equal(parseAmount('5 шт'), 5)
  assert.equal(parseAmount('1 150,00 грн'), 1150)
  assert.equal(parseAmount(12), 12)
  for (const bad of ['10.12.2026', '067 123 45 67', '+380671234567', 'UA213223130000026007233566001', '5 10', 'РН-12', '20%', '']) assert.equal(parseAmount(bad), null, bad)
})

test('штрихкод — лише 8 / 12 / 13 / 14 цифр з правильною контрольною цифрою', () => {
  assert.equal(barcodeOf(ean('482024510006')), ean('482024510006'))
  assert.equal(barcodeOf(`4820 2451 0006 ${ean('482024510006').at(-1)}`), ean('482024510006'))
  assert.equal(barcodeOf(Number(ean('482024510006'))), ean('482024510006'))
  assert.equal(barcodeOf('4820245100061'), '', 'контрольна цифра не та')
  assert.equal(barcodeOf('6506101000'), '', 'УКТ ЗЕД — 10 цифр')
  assert.equal(barcodeOf('43219876'), '', 'ЄДРПОУ')
})

test('назви стовпців: синоніми, ПДВ, шапка з переносом; УКТ ЗЕД і сума ПДВ — не наші', () => {
  const k = (t) => (columnOf(t) ? `${columnOf(t).key}${columnOf(t).vat ? `:${columnOf(t).vat}` : ''}` : null)
  assert.equal(k('Найменування товару (робіт, послуг)'), 'name')
  assert.equal(k('Номенклатура'), 'name')
  assert.equal(k('Товар'), 'name')
  assert.equal(k('Артикул'), 'sku')
  assert.equal(k('Код'), 'codeLike')
  assert.equal(k('Код товару'), 'codeLike')
  assert.equal(k('Штрихкод'), 'code')
  assert.equal(k('EAN-13'), 'code')
  assert.equal(k('Од. вим.'), 'unit')
  assert.equal(k('К-сть'), 'qty')
  assert.equal(k('Кіль- кість'), 'qty')
  assert.equal(k('Ціна без ПДВ, грн'), 'price:without')
  assert.equal(k('Ціна з ПДВ'), 'price:with')
  assert.equal(k('Сума з урахуванням ПДВ'), 'sum:with')
  assert.equal(k('Сума'), 'sum')
  assert.equal(k('№ п/п'), 'n')
  for (const no of ['Сума ПДВ', 'ПДВ', 'Ставка ПДВ', 'Код товару згідно з УКТ ЗЕД', 'Знижка', 'Примітка']) assert.equal(k(no), null, no)
})

/* ---------- «брудні» накладні ---------- */

test('xlsx BAS / 1С «Видаткова накладна»: реквізити, покупець, договір, «Разом / ПДВ / Всього з ПДВ», підписи', async () => {
  const c1 = ean('482024510006')
  const c3 = ean('482024510001')
  const rows = await xlsxRows([
    ['', 'Видаткова накладна № РН-0000123 від 10 грудня 2026 р.'],
    [],
    ['', 'Постачальник:', '', 'ТОВ «Мото-Трейд»'],
    ['', '', '', 'ЄДРПОУ 43219876, ІПН 432198726543, тел. +38 (067) 123-45-67'],
    ['', '', '', 'IBAN UA213223130000026007233566001, АТ КБ «ПриватБанк», МФО 305299'],
    ['', '', '', 'Адреса: 01001, м. Київ, вул. Хрещатик, 1'],
    ['', 'Покупець:', '', 'ФОП Іваненко Петро Петрович'],
    ['', '', '', 'РНОКПП 3012345678, тел. 050 987 65 43'],
    ['', 'Договір:', '', 'Договір поставки № 15 від 01.01.2026'],
    ['', 'Підстава:', '', 'Рахунок-фактура № СФ-0000098 від 09.12.2026'],
    [],
    ['', '№', 'Код', 'Артикул', 'Товар', 'Од.', 'Кількість', 'Ціна без ПДВ', 'Сума без ПДВ'],
    ['', 1, Number(c1), '1407', 'Свічка запалювання NGK CR7HSA', 'шт', 20, 45, 900],
    ['', 2, '', '1435', 'Масло моторне 4T 10W-40, 1 л', 'шт', 12, 76.67, 920.04],
    ['', 3, Number(c3), '1428', 'Колодки гальмівні передні', 'компл', 10, 225, 2250],
    ['', 4, '', '1442', 'Камера 3.00-18', 'шт', 10, 301.67, 3016.7],
    ['', 5, '', '1470', 'Дзеркало ліве M10', 'шт', 6, 154.17, 925.02],
    ['', '', '', '', '', '', '', 'Разом:', 8011.76],
    ['', '', '', '', '', '', '', 'Сума ПДВ:', 1602.35],
    ['', '', '', '', '', '', '', 'Всього з ПДВ:', 9614.11],
    [],
    ['', 'Всього найменувань 5, на суму 9 614,11 грн.'],
    ['', 'Дев’ять тисяч шістсот чотирнадцять гривень 11 копійок, у т.ч. ПДВ: 1 602,35 грн.'],
    [],
    ['', 'Від постачальника*', '', '', 'Отримав(ла)'],
    ['', 'Директор ________ Петренко О.О.', '', '', '________ Іваненко П.П.'],
    ['', '* Відповідальний за здійснення господарської операції і правильність її оформлення'],
  ])
  const { header, lines, found } = parseInvoiceRows(rows)
  counts.push(['xlsx BAS / 1С', lines.length])
  assert.equal(found, true)
  assert.deepEqual(head(header), { number: 'РН-0000123', date: '10.12.2026', supplier: 'ТОВ «Мото-Трейд»', taxId: '43219876', total: 8011.76 })
  assert.deepEqual(table(lines), [
    ['Свічка запалювання NGK CR7HSA', '1407', c1, 'шт', 20, 45, 900],
    ['Масло моторне 4T 10W-40, 1 л', '1435', '', 'шт', 12, 76.67, 920.04],
    ['Колодки гальмівні передні', '1428', c3, 'компл', 10, 225, 2250],
    ['Камера 3.00-18', '1442', '', 'шт', 10, 301.67, 3016.7],
    ['Дзеркало ліве M10', '1470', '', 'шт', 6, 154.17, 925.02],
  ])
  assertClean(lines, ['0671234567', '0509876543', '43219876', '3012345678', '432198726543', '213223130000026007233566001', '305299', '01001'])
})

test('xlsx M.E.Doc: шапка у два рядки (об’єднані «Ціна» / «Сума» над «без ПДВ» і «з ПДВ»), УКТ ЗЕД, нумерація стовпців, покупець першим', async () => {
  const a = ean('590123412345')
  const b = ean('482000123456')
  const rows = await xlsxRows(
    [
      ['ВИДАТКОВА НАКЛАДНА № 457'],
      ['від 11.12.2026'],
      ['Місце складання: м. Львів'],
      ['Одержувач:', 'ТОВ «Велосвіт»'],
      ['', 'Код ЄДРПОУ 39876543, тел. (032) 245-11-22, м. Львів, вул. Городоцька, 12'],
      ['Постачальник:', 'ФОП Коваленко Ірина Олегівна'],
      ['', 'РНОКПП 2987654321, IBAN UA903052990000026004011234567, тел. +380931112233'],
      ['Умова продажу: безготівковий розрахунок'],
      [],
      ['№', 'Найменування товару', 'Код товару згідно з УКТ ЗЕД', 'Штрихкод', 'Од. вим.', 'Кількість', 'Ціна', '', 'Сума', ''],
      ['', '', '', '', '', '', 'без ПДВ', 'з ПДВ', 'без ПДВ', 'з ПДВ'],
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [1, 'Шолом відкритий LS2 OF600, розмір M', '6506101000', a, 'шт', 2, 1500, 1800, 3000, 3600],
      [2, 'Рукавиці мото шкіряні', '4203290000', '', 'пара', 5, 400, 480, 2000, 2400],
      [3, 'Ланцюг привідний 428H-120', '7315119000', b, 'шт', 3, 350, 420, 1050, 1260],
      ['Разом', '', '', '', '', 10, '', '', 6050, 7260],
      ['Сума ПДВ', '', '', '', '', '', '', '', '', 1210],
      ['Всього з ПДВ', '', '', '', '', '', '', '', '', 7260],
      [],
      ['Відвантажив(ла): ________ Коваленко І.О.', '', '', '', '', 'Отримав(ла): ________'],
    ],
    { merges: ['G10:H10', 'I10:J10', 'A10:A11', 'B10:B11'] }
  )
  const { header, lines } = parseInvoiceRows(rows)
  counts.push(['xlsx M.E.Doc', lines.length])
  assert.deepEqual(head(header), { number: '457', date: '11.12.2026', supplier: 'ФОП Коваленко Ірина Олегівна', taxId: '2987654321', total: 7260 })
  // дві ціни: та, з якою сходиться сума; сходяться обидві — з ПДВ (її платить магазин)
  assert.deepEqual(table(lines), [
    ['Шолом відкритий LS2 OF600, розмір M', '', a, 'шт', 2, 1800, 3600],
    ['Рукавиці мото шкіряні', '', '', 'пара', 5, 480, 2400],
    ['Ланцюг привідний 428H-120', '', b, 'шт', 3, 420, 1260],
  ])
  assertClean(lines, ['39876543', '0322451122', '2987654321', '903052990000026004011234567', '0931112233', '6506101000', '4203290000', '7315119000'])
})

test('xlsx прайс-лист: шапка після реквізитів, підзаголовок розділу, неправильний штрихкод, штрихкод в «Артикулі», телефон знизу', async () => {
  const good = ean('482024510007')
  const inSku = ean('482024510008')
  const bad = `${good.slice(0, 12)}${(Number(good.at(-1)) + 1) % 10}`
  const rows = await xlsxRows([
    ['Прайс-лист ТОВ «Авто-Деталь»'],
    ['тел. 067 555 44 33, www.auto-detal.ua, e-mail: sale@auto-detal.ua'],
    ['Ціни дійсні з 01.12.2026'],
    [],
    ['Артикул', 'Назва', 'Штрихкод', 'К-сть', 'Ціна, грн'],
    ['AD-001', 'Фільтр масляний', good, 4, '120,50'],
    ['AD-002', 'Фільтр повітряний', bad, 2, '95'],
    ['', 'Мастила'],
    ['AD-010', 'Олива трансмісійна 1 л', '', 6, '210,00'],
    [inSku, 'Антифриз G12 5 л', '', 1, '380'],
    ['Тел. для замовлень: 0675554433', '', '', '', ''],
  ])
  const { header, lines } = parseInvoiceRows(rows)
  counts.push(['xlsx прайс-лист', lines.length])
  assert.deepEqual(head(header), { number: '', date: '', supplier: 'ТОВ «Авто-Деталь»', taxId: '', total: null })
  assert.deepEqual(table(lines), [
    ['Фільтр масляний', 'AD-001', good, '', 4, 120.5, null],
    ['Фільтр повітряний', 'AD-002', '', '', 2, 95, null],
    ['Олива трансмісійна 1 л', 'AD-010', '', '', 6, 210, null],
    ['Антифриз G12 5 л', '', inSku, '', 1, 380, null],
  ])
  assertClean(lines, ['0675554433'])
})

/** Текст → байти Windows-1251 (старий Excel зберігає CSV саме так). */
function cp1251(text) {
  const special = { 'І': 0xb2, 'і': 0xb3, 'Ї': 0xaf, 'ї': 0xbf, 'Є': 0xaa, 'є': 0xba, 'Ґ': 0xa5, 'ґ': 0xb4, '№': 0xb9, '«': 0xab, '»': 0xbb, '’': 0x92 }
  return Uint8Array.from([...text].map((ch) => {
    const cp = ch.codePointAt(0)
    if (cp < 128) return cp
    if (special[ch]) return special[ch]
    if (cp >= 0x410 && cp <= 0x44f) return cp - 0x410 + 0xc0
    throw new Error(`немає в Windows-1251: ${ch}`)
  }))
}

test('csv «;» у Windows-1251: реквізити в одній клітинці, покупець, порожній рядок, «Разом», підписи', async () => {
  const csv = [
    'Видаткова накладна № 0912 від 09.12.2026;;;;;;',
    'Постачальник: ТОВ «Смарт-Опт», код ЄДРПОУ 41234567, тел. 044 222-33-44;;;;;;',
    'Одержувач: ПП «Мотомаг», код ЄДРПОУ 38765432;;;;;;',
    '№;Найменування;Артикул;Од.;К-сть;Ціна з ПДВ;Сума з ПДВ',
    '1;Акумулятор 12V 7Ah;YTX7A-BS;шт;2;"1 150,00";"2 300,00"',
    '2;Лампа H4 12V 60/55W;H4-12;шт;10;85,50;855,00',
    ';;;;;;',
    'Разом;;;;;;"3 155,00"',
    'Відвантажив ________;;;Отримав ________;;;',
  ].join('\r\n')
  const rows = await readSheetRows(new File([cp1251(csv)], 'nakladna.csv'))
  const { header, lines } = parseInvoiceRows(rows)
  counts.push(['csv ; Windows-1251', lines.length])
  assert.deepEqual(head(header), { number: '0912', date: '09.12.2026', supplier: 'ТОВ «Смарт-Опт»', taxId: '41234567', total: 3155 })
  assert.deepEqual(table(lines), [
    ['Акумулятор 12V 7Ah', 'YTX7A-BS', '', 'шт', 2, 1150, 2300],
    ['Лампа H4 12V 60/55W', 'H4-12', '', 'шт', 10, 85.5, 855],
  ])
  assertClean(lines, ['41234567', '38765432', '0442223344'])
})

test('файл без таблиці товарів — found: false', () => {
  const r = parseInvoiceRows([['Рахунок № 5'], ['Постачальник: ФОП Петренко'], ['Сума до сплати: 500,00']])
  assert.equal(r.found, false)
  assert.equal(r.lines.length, 0)
})

test('реквізити: продавець, не покупець — і коли вони поруч в одному рядку', () => {
  const f = docFields([
    ['Покупець:', 'ТОВ «Велосвіт», ЄДРПОУ 39876543', '', 'Продавець:', 'ТОВ «Мото-Трейд», ЄДРПОУ 43219876'],
    ['Видаткова накладна №12 від 10.12.26'],
  ])
  assert.deepEqual([f.supplier, f.taxId, f.number, f.date], ['ТОВ «Мото-Трейд»', '43219876', '12', '10.12.2026'])
  const g = docFields([['Постачальник:', 'ТОВ «Мото-Трейд»', 'Покупець:', 'ФОП Іваненко'], ['', 'код 43219876', '', 'РНОКПП 3012345678']])
  assert.deepEqual([g.supplier, g.taxId], ['ТОВ «Мото-Трейд»', '43219876'])
})

/* ---------- PDF з текстом (lib/invoice-pdf: текст pdf.js → клітинки за стовпцями → той самий розбір) ---------- */

/** PDF → сторінки зі словами, як у браузері (lib/invoice-pdf-load). */
async function pdfPages(data) {
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: path.resolve(import.meta.dirname, '../node_modules/pdfjs-dist/standard_fonts') + '/',
    verbosity: 0,
  })
  const doc = await task.promise
  try {
    const pages = []
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i)
      const viewport = pageViewport(page)
      pages.push({ words: pdfPageWords(pdfjs, await page.getTextContent(), viewport), width: viewport.width })
    }
    return pages
  } finally {
    await task.destroy()
  }
}

/** Рядок тексту на сторінці: top — від верху аркуша (A4: 842). */
const at = (x, top, text, size = 8) => ({ x, y: 842 - top, text, size })
const COLX = { n: 40, name: 56, sku: 232, unit: 282, qty: 318, net: 372, gross: 418, sum: 470 }
const PDF_GOODS = [
  ['1', ['Свічка запалювання NGK CR7HSA'], '1407', 'шт', '20', '45,00', '54,00', '1 080,00'],
  ['2', ['Масло моторне 4T 10W-40, 1 л'], '1435', 'шт', '12', '76,67', '92,00', '1 104,00'],
  ['3', ['Колодки гальмівні передні', '(комплект 4 шт)'], '1428', 'компл', '10', '225,00', '270,00', '2 700,00'],
  ['4', ['Камера 3.00-18'], '1442', 'шт', '10', '301,67', '362,00', '3 620,00'],
  ['5', ['Дзеркало ліве M10'], '1470', 'шт', '6', '154,17', '185,00', '1 110,00'],
  ['6', ['Трос зчеплення CG 150'], '1449', 'шт', '8', '37,50', '45,00', '360,00'],
]
/** Шапка таблиці у два рядки: «Ціна» над «без ПДВ» і «з ПДВ», «Кіль-» / «кість» з переносом. */
const pdfHead = (top) => [
  at(COLX.n, top, '№'),
  at(COLX.name, top, 'Найменування'),
  at(COLX.sku, top, 'Артикул'),
  at(COLX.unit, top, 'Од.'),
  at(COLX.qty, top, 'Кіль-'),
  at(COLX.qty, top + 9, 'кість'),
  at(398, top, 'Ціна'),
  at(COLX.net, top + 9, 'без ПДВ'),
  at(COLX.gross + 4, top + 9, 'з ПДВ'),
  at(COLX.sum, top, 'Сума з ПДВ'),
]
const pdfRow = (top, [n, name, sku, unit, qty, net, gross, sum]) => [
  at(COLX.n, top, n),
  ...name.map((part, i) => at(COLX.name, top + i * 9, part)),
  at(COLX.sku, top, sku),
  at(COLX.unit, top, unit),
  at(COLX.qty, top, qty),
  at(COLX.net, top, net),
  at(COLX.gross, top, gross),
  at(COLX.sum, top, sum),
]

test('PDF з текстом на 2 сторінки: реквізити продавця й покупця поруч, дві ціни, перенос назви, та сама шапка на 2-й сторінці', async () => {
  let top = 166
  const rowsOf = (goods) =>
    goods.flatMap((g) => {
      const items = pdfRow(top, g)
      top += 14 + (g[1].length - 1) * 9
      return items
    })
  const page1 = [
    at(40, 50, 'Видаткова накладна № РН-0501 від 12 грудня 2026 р.', 12),
    at(40, 80, 'Постачальник:'),
    at(110, 80, 'ТОВ «Мото-Трейд»'),
    at(320, 80, 'Покупець:'),
    at(380, 80, 'ФОП Іваненко П.П.'),
    at(110, 92, 'ЄДРПОУ 43219876, тел. +380671234567'),
    at(380, 92, 'РНОКПП 3012345678, тел. 0509876543'),
    at(110, 104, 'IBAN UA213223130000026007233566001'),
    at(380, 104, 'м. Київ, вул. Січова, 5'),
    at(40, 122, 'Договір: № 15 від 01.01.2026'),
    ...pdfHead(144),
    ...rowsOf(PDF_GOODS.slice(0, 4)),
    at(40, 810, 'Сторінка 1 з 2'),
  ]
  top = 80
  const page2 = [
    at(40, 40, 'Видаткова накладна № РН-0501 (продовження)'),
    ...pdfHead(58),
    ...rowsOf(PDF_GOODS.slice(4)),
    at(372, 120, 'Разом без ПДВ:'),
    at(470, 120, '8 311,76'),
    at(372, 132, 'ПДВ:'),
    at(470, 132, '1 662,24'),
    at(372, 144, 'Всього з ПДВ:'),
    at(470, 144, '9 974,00'),
    at(40, 166, 'Всього на суму: дев’ять тисяч дев’ятсот сімдесят чотири гривні 00 копійок'),
    at(40, 196, 'Відвантажив: ________ Петренко О.О.'),
    at(320, 196, 'Отримав: ________'),
    at(40, 210, 'Від постачальника: тел. 0671234567, sale@moto-trade.ua'),
    at(40, 810, 'Сторінка 2 з 2'),
  ]
  const pages = await pdfPages(makeTextPdf([page1, page2]))
  assert.equal(pages.length, 2)
  assert.ok(textCharsOf(pages) >= MIN_TEXT_CHARS, 'текст є')
  const { header, lines } = parseInvoiceRows(pdfRows(pages))
  counts.push(['PDF з текстом, 2 сторінки', lines.length])
  assert.deepEqual(head(header), { number: 'РН-0501', date: '12.12.2026', supplier: 'ТОВ «Мото-Трейд»', taxId: '43219876', total: 9974 })
  assert.deepEqual(table(lines), [
    ['Свічка запалювання NGK CR7HSA', '1407', '', 'шт', 20, 54, 1080],
    ['Масло моторне 4T 10W-40, 1 л', '1435', '', 'шт', 12, 92, 1104],
    ['Колодки гальмівні передні (комплект 4 шт)', '1428', '', 'компл', 10, 270, 2700],
    ['Камера 3.00-18', '1442', '', 'шт', 10, 362, 3620],
    ['Дзеркало ліве M10', '1470', '', 'шт', 6, 185, 1110],
    ['Трос зчеплення CG 150', '1449', '', 'шт', 8, 45, 360],
  ])
  assertClean(lines, ['0671234567', '0509876543', '43219876', '3012345678', '213223130000026007233566001'])
})

test('PDF: 2-га сторінка без шапки (лише назва документа й номер аркуша) — рядки тієї ж таблиці; телефон постачальника — не ЄДРПОУ', async () => {
  const X = [40, 56, 232, 282, 318, 380, 470]
  const headRow = (top) => ['№', 'Товар', 'Артикул', 'Од.', 'К-сть', 'Ціна', 'Сума'].map((t, i) => at(X[i], top, t))
  const row = (top, n, name, q, p, sum) => [String(n), name, `A-${n}`, 'шт', q, p, sum].map((t, i) => at(X[i], top, t))
  const p1 = [
    at(40, 40, 'Видаткова накладна № 77 від 01.12.2026', 12),
    at(40, 60, 'Постачальник: ФОП Сидоренко, тел. 0631234567'),
    ...headRow(90),
    ...row(110, 1, 'Гвинт М6', '100', '1,20', '120,00'),
    ...row(124, 2, 'Шайба 6 мм', '200', '0,30', '60,00'),
  ]
  const p2 = [
    at(40, 40, 'Видаткова накладна № 77 від 01.12.2026, аркуш 2'),
    ...row(70, 3, 'Гайка М6', '100', '0,90', '90,00'),
    ...row(84, 4, 'Болт М8х40', '50', '3,10', '155,00'),
    at(300, 110, 'Разом:'),
    at(470, 110, '425,00'),
    at(40, 140, 'Тел. 0631234567, адреса: м. Дніпро, вул. Центральна, 12'),
  ]
  const { header, lines } = parseInvoiceRows(pdfRows(await pdfPages(makeTextPdf([p1, p2]))))
  counts.push(['PDF, 2-га сторінка без шапки', lines.length])
  assert.deepEqual(head(header), { number: '77', date: '01.12.2026', supplier: 'ФОП Сидоренко', taxId: '', total: 425 })
  assert.deepEqual(lines.map((l) => [l.name, l.sku, l.qty, l.price, l.sum]), [
    ['Гвинт М6', 'A-1', 100, 1.2, 120],
    ['Шайба 6 мм', 'A-2', 200, 0.3, 60],
    ['Гайка М6', 'A-3', 100, 0.9, 90],
    ['Болт М8х40', 'A-4', 50, 3.1, 155],
  ])
  assertClean(lines, ['0631234567'])
})

test('PDF: номери рядків без назви «№» у шапці — не в назві товару («5 кг цукру» лишається)', async () => {
  const read = async (rows, xs) =>
    parseInvoiceRows(
      pdfRows(
        await pdfPages(
          makeTextPdf([
            ...['Товар', 'К-сть', 'Ціна', 'Сума'].map((text, i) => at([70, 300, 360, 430][i], 120, text, 10)),
            ...rows.flatMap((r, j) => r.map((text, i) => at(xs[i], 140 + j * 20, text, 10))),
          ])
        )
      )
    ).lines.map((l) => [l.name, l.qty, l.sum])
  // номер прилип до назви одним шматком тексту — прибираємо, лише коли це номер саме цього рядка
  assert.deepEqual(
    await read([['1 Ланцюг привідний 428H-120', '6', '387,00', '2 322,00'], ['5 кг цукру', '1', '30,00', '30,00']], [56, 300, 360, 430]),
    [['Ланцюг привідний 428H-120', 6, 2322], ['5 кг цукру', 1, 30]]
  )
  // номери окремим стовпцем без назви — не беремо
  assert.deepEqual(
    await read([['1', 'Ланцюг привідний 428H-120', '6', '387,00', '2 322,00'], ['2', '5 кг цукру', '1', '30,00', '30,00']], [50, 70, 300, 360, 430]),
    [['Ланцюг привідний 428H-120', 6, 2322], ['5 кг цукру', 1, 30]]
  )
})

test('PDF без тексту (скан) — тексту менше за поріг, не читаємо', async () => {
  const pages = await pdfPages(makeTextPdf([], { lines: [[40, 700, 550, 700], [40, 680, 550, 680]] }))
  assert.equal(pages.length, 1)
  assert.ok(textCharsOf(pages) < MIN_TEXT_CHARS)
})

/* ---------- звірка з товарами ---------- */

const products = [
  { id: 'p1', name: 'Свічка запалювання NGK CR7HSA', sku: '1407', code: '', altCodes: [], purchasePrice: 50 },
  { id: 'p2', name: 'Масло моторне 4T 10W-40, 1 л', sku: '1435', code: ean('482024510005'), altCodes: [] },
  { id: 'p3', name: 'Колодки гальмівні передні', sku: '1428', code: '', altCodes: [] },
  { id: 'p4', name: 'Камера 3.00-18', sku: '1442', code: ean('482024510002'), altCodes: [] },
  { id: 'p5', name: 'Горілка Тест 0,5 л', sku: '', code: ean('482000000001'), altCodes: [] },
  { id: 'p6', name: 'Трос зчеплення CG 150', sku: '1449', code: '', altCodes: [] },
]
const one = (line, memory) => matchLines([{ n: 1, sku: '', code: '', ...line }], products, { memory })[0].match
const kinds = (m) => m.reasons.map((r) => r.kind)

test('штрихкод з бази, назва й артикул не суперечать → «Знайдено»', () => {
  const m = one({ name: 'Масло моторне 4T 10W-40 1л', sku: '1435', code: ean('482024510005'), qty: 12, price: 92, sum: 1104 })
  assert.equal(m.status, 'ok')
  assert.equal(m.productId, 'p2')
})

test('штрихкод з бази, але інший товар → сумнів «Це штрихкод «…»»', () => {
  const m = one({ name: 'Трос зчеплення CG 150', sku: '1449', code: ean('482000000001'), qty: 1, price: 10, sum: 10 })
  assert.equal(m.status, 'doubt')
  assert.deepEqual(kinds(m), ['codeOther'])
  assert.match(m.reasons[0].text, /Горілка Тест/)
  assert.equal(m.codeOwnerId, 'p5')
  assert.equal(m.productId, 'p6', 'пропонує товар за артикулом')
})

test('штрихкоду немає, артикул і назва збігаються → «Знайдено»', () => {
  const m = one({ name: 'Камера 3.00-18', sku: '1442', qty: 10, price: 362, sum: 3620 })
  assert.equal(m.status, 'ok')
  assert.equal(m.productId, 'p4')
})

test('артикул той, назва інша → сумнів', () => {
  const m = one({ name: 'Фільтр повітряний', sku: '1442', qty: 1, price: 1, sum: 1 })
  assert.equal(m.status, 'doubt')
  assert.deepEqual(kinds(m), ['skuName'])
})

test('схожий лише за назвою → сумнів з відсотком', () => {
  const m = one({ name: 'Колодки гальм. перед. CG125', sku: 'КС-125Р', qty: 10, price: 270, sum: 2700 })
  assert.equal(m.status, 'doubt')
  assert.equal(m.productId, 'p3')
  assert.deepEqual(kinds(m), ['name'])
  assert.match(m.reasons[0].text, /%/)
})

test('нічого схожого → «Новий»', () => {
  const m = one({ name: 'Дзеркало ліве M10', sku: '1470', qty: 6, price: 185, sum: 1110 })
  assert.equal(m.status, 'new')
  assert.equal(m.productId, null)
})

test('штрихкоду з накладної немає в базі → спитати (додати до товару)', () => {
  const m = one({ name: 'Свічка запалювання NGK CR7HSA', sku: '1407', code: ean('482024510006'), qty: 20, price: 54, sum: 1080 })
  assert.equal(m.status, 'doubt')
  assert.deepEqual(kinds(m), ['codeNew'])
  assert.equal(m.addCode, ean('482024510006'))
  assert.equal(m.freeCode, ean('482024510006'))
})

test('у товару інший штрихкод → спитати', () => {
  const m = one({ name: 'Камера 3.00-18', sku: '1442', code: ean('482024510099'), qty: 1, price: 1, sum: 1 })
  assert.equal(m.status, 'doubt')
  assert.equal(m.reasons[0].text, 'У товару інший штрихкод')
})

test('запам’ятований артикул постачальника → «Знайдено» без питань', () => {
  const m = one({ name: 'Колодки гальм. перед. CG125', sku: 'КС-125Р', qty: 10, price: 270, sum: 2700 }, { [skuKey('КС-125Р')]: 'p3' })
  assert.equal(m.status, 'ok')
  assert.equal(m.productId, 'p3')
})

test('кирилиця й латиниця, що однаково виглядають: «КС-125Р» = «KC-125P»', () => {
  assert.equal(skuKey('КС-125Р'), skuKey('KC-125P'))
  assert.notEqual(skuKey('КС-125Р'), skuKey('KS-125R'))
  assert.ok(nameSimilarity('Масло моторне 4T 10W-40 1л', 'Масло моторне 4T 10W-40, 1 л') >= 0.9)
  assert.ok(nameSimilarity('Камера 3.00-18', 'Горілка Тест 0,5 л') < 0.3)
})

test('кількість × ціна ≠ сума → сумнів з підказкою «10 чи 16?»', () => {
  const m = checkMath({ qty: 10, price: 37.5, sum: 600 })
  assert.equal(m.ok, false)
  assert.equal(m.qty, 16)
  assert.equal(m.hint, '10 чи 16? З 16 сума сходиться')
  const m2 = checkMath({ qty: null, price: 120, sum: 600 })
  assert.equal(m2.qty, 5)
  assert.match(m2.hint, /Немає кількості/)
  const m3 = checkMath({ qty: 8, price: 244, sum: 1950 })
  assert.equal(m3.ok, false)
  assert.equal(m3.price, 243.75)
  assert.ok(checkMath({ qty: 3, price: 0.333, sum: 1 }).ok, 'копійки — у допуску')
  assert.ok(checkMath({ qty: 4, price: 120.5, sum: null }).ok, 'суми немає — звіряти нічого')
  // рядок з неправильною сумою — сумнів, навіть коли товар знайдено
  assert.deepEqual(kinds(one({ name: 'Камера 3.00-18', sku: '1442', qty: 10, price: 362, sum: 3600 })), ['math'])
})

test('звірка суми й постачальник за ЄДРПОУ / назвою', () => {
  assert.deepEqual(reconcile(1000, [{ sum: 600 }, { sum: 400 }]), { total: 1000, lines: 1000, diff: 0, ok: true })
  assert.equal(reconcile(1000, [{ sum: 600 }]).ok, false)
  assert.equal(reconcile(1000, [{ sum: 600 }]).diff, -400)
  const suppliers = [
    { id: 's1', networkId: 'n', name: 'Мото-Трейд', taxId: '43219876' },
    { id: 's2', networkId: 'n', name: 'ФОП Іваненко', taxId: '' },
  ]
  assert.equal(matchSupplier({ taxId: '43219876', supplier: 'Щось інше' }, suppliers, 'n').id, 's1')
  assert.equal(matchSupplier({ supplier: 'ТОВ «Мото-Трейд»' }, suppliers, 'n').id, 's1')
  assert.equal(matchSupplier({ supplier: 'Мото-Трейд ТОВ' }, suppliers, 'n').id, 's1')
  assert.equal(matchSupplier({ supplier: 'ТОВ «Авто-Світ»' }, suppliers, 'n'), null)
})

/* ---------- файли pdf.js (server/ocr-files.js) ---------- */

test('файли pdf.js: лише перелічені, версія та сама, що в інтерфейсі', () => {
  assert.equal(SERVER_PDF_VERSION, /PDF_VERSION = '([^']+)'/.exec(pdfSource)?.[1], 'версія pdfjs-dist у lib/invoice-pdf-load.js = встановленій')
  const v = `pdfjs/${SERVER_PDF_VERSION}`
  for (const ok of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'standard_fonts/FoxitSerif.pfb', 'standard_fonts/LiberationSans-Regular.ttf', 'cmaps/78-H.bcmap']) {
    assert.ok(ocrFile(`${v}/${ok}`), ok)
  }
  for (const bad of ['pdf.mjs', 'pdf.sandbox.min.mjs', 'wasm/openjpeg.wasm', '../package.json', 'cmaps/../../package.json', 'web/viewer.mjs']) assert.equal(ocrFile(`${v}/${bad}`), null, bad)
  assert.equal(ocrFile('pdfjs/0.0.1/pdf.min.mjs'), null)
  assert.equal(ocrFile('7.0.0/worker.min.js'), null, 'розпізнавача фото більше немає')
})

const settled = await Promise.allSettled(pending)
if (settled.some((r) => r.status === 'rejected')) process.exit(1)
for (const [name, n] of counts) console.log(`  ${name}: рядків товарів ${n}`)
console.log(`Прихід з накладної — гаразд (перевірок: ${passed})`)
