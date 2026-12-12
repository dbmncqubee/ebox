// «Прихід з накладної» (власник 2026-12-12) — без браузера: розбір чисел і шапки, таблиця з файлу (xlsx / csv), таблиця з
// розпізнаних слів (штучні слова з координатами), PDF з текстом і без (pdf.js, як у браузері), звірка рядків з товарами (усі гілки), сума, постачальник, файли розпізнавача.
//   node scripts/invoice-selftest.mjs
// Справжнє розпізнавання фото — окремо й довше: node scripts/invoice-ocr-run.mjs <фото.png>…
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

const { parseAmount, docFields, parseInvoiceRows, parseOcrPages, isBrokenBarcode } = await import('@/lib/invoice-parse')
const { matchLines, checkMath, nameSimilarity, matchSupplier, reconcile, skuKey } = await import('@/lib/invoice-match')
const { readInvoicePages } = await import('@/lib/invoice-read')
const { sheetRows } = await import('@/lib/xlsx-core')
const { MIN_TEXT_CHARS, pageViewport, pdfPageWords, textCharsOf } = await import('@/lib/invoice-pdf')
const { makeTextPdf } = await import(pathToFileURL(path.resolve(import.meta.dirname, 'invoice-pdf-make.mjs')).href)
const pdfjs = await import(pathToFileURL(path.resolve(import.meta.dirname, '../node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href)
const { ocrFile, OCR_VERSION: SERVER_VERSION, PDF_VERSION: SERVER_PDF_VERSION } = await import(pathToFileURL(path.resolve(import.meta.dirname, '../server/ocr-files.js')).href)
const ocrSource = readFileSync(path.join(SRC, 'lib/invoice-ocr.js'), 'utf8')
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
          console.error(`✗ ${name}: ${err.message.split("\n").slice(0, 6).join(" ")}`)
          throw err
        }
      )
  )
const ean = (b) => b + String((10 - ([...b].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10)

/* ---------- числа й шапка ---------- */

test('числа: пробіли, коми, крапки, схожі на цифри літери', () => {
  assert.equal(parseAmount('1 080,00').value, 1080)
  assert.equal(parseAmount('1.080,50').value, 1080.5)
  assert.equal(parseAmount('1,080.50').value, 1080.5)
  assert.equal(parseAmount('54,00').value, 54)
  assert.equal(parseAmount('12').value, 12)
  const o = parseAmount('1O')
  assert.equal(o.value, 10)
  assert.equal(o.fixed, true)
  assert.equal(parseAmount(''), null)
  assert.equal(parseAmount('шт'), null)
})

test('шапка накладної: №, дата, постачальник, ЄДРПОУ, «Разом»', () => {
  const f = docFields([
    'Постачальник: ТОВ «Мото-Трейд», ЄДРПОУ 43219876',
    'Видаткова накладна № РН-0412',
    'від 10 грудня 2026 р.',
    'Разом: 29 332,00',
  ])
  assert.equal(f.number, 'РН-0412')
  assert.equal(f.date, '10.12.2026')
  assert.match(f.supplier, /Мото-Трейд/)
  assert.equal(f.taxId, '43219876')
  assert.ok(f.totals.includes(29332))
})

test('штрихкод з неправильною контрольною цифрою — зіпсований', () => {
  assert.equal(isBrokenBarcode(ean('482024510006')), false)
  assert.equal(isBrokenBarcode('4820245100061'), true)
  assert.equal(isBrokenBarcode('1407'), false)
})

/* ---------- файл ---------- */

const fileRows = [
  ['ТОВ «Мото-Трейд», ЄДРПОУ 43219876'],
  ['Видаткова накладна № РН-0415 від 11.12.2026'],
  [],
  ['№', 'Найменування', 'Код', 'Штрихкод', 'Од.', 'Кількість', 'Ціна без ПДВ', 'Сума'],
  [1, 'Свічка запалювання NGK CR7HSA', '1407', ean('482024510006'), 'шт', 20, 54, 1080],
  [2, 'Колодки гальм. перед. CG125', 'КГ-125П', '', 'шт', 10, '270,00', '2 700,00'],
  ['', 'Розділ: аксесуари'],
  [3, 'Ручка зчеплення ліва', 'P3-01', ean('482310240014'), 'шт', 5, 120, 600],
  ['', 'Разом', '', '', '', '', '', 4380],
]

test('xlsx: шапка таблиці не в першому рядку, підзаголовки пропущено, «Разом» — сума', () => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(fileRows), 'Накладна')
  const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  const { header, lines, found } = parseInvoiceRows(sheetRows(XLSX, { buffer }))
  assert.equal(found, true)
  assert.equal(lines.length, 3)
  assert.deepEqual(
    lines.map((l) => [l.name, l.sku, l.code, l.qty, l.price, l.sum]),
    [
      ['Свічка запалювання NGK CR7HSA', '1407', ean('482024510006'), 20, 54, 1080],
      ['Колодки гальм. перед. CG125', 'КГ-125П', '', 10, 270, 2700],
      ['Ручка зчеплення ліва', 'P3-01', ean('482310240014'), 5, 120, 600],
    ]
  )
  assert.equal(header.number, 'РН-0415')
  assert.equal(header.date, '11.12.2026')
  assert.equal(header.taxId, '43219876')
  assert.equal(header.total, 4380)
  assert.match(header.supplier, /^ТОВ «Мото-Трейд»$/, 'постачальник без слова «Постачальник» — за «ТОВ»')
})

test('csv: крапка з комою, числа з комою', () => {
  const csv = 'Товар;Артикул;К-сть;Ціна;Сума\nКамера 3.00-18;1442;10;362,00;3620,00\nТрос зчеплення CG 150;1449;10;154;1540\n'
  const { lines } = parseInvoiceRows(sheetRows(XLSX, { csv }))
  assert.deepEqual(lines.map((l) => [l.name, l.sku, l.qty, l.price, l.sum]), [
    ['Камера 3.00-18', '1442', 10, 362, 3620],
    ['Трос зчеплення CG 150', '1449', 10, 154, 1540],
  ])
})

test('файл без таблиці товарів — found: false', () => {
  const { found, lines } = parseInvoiceRows([['Привіт'], ['Просто текст']])
  assert.equal(found, false)
  assert.equal(lines.length, 0)
})

/* ---------- розпізнані слова ---------- */

/** Штучна сторінка: рядки тексту з колонками (x) — як їх віддає розпізнавач (PSM 11, слово за словом). */
function page(rows) {
  const words = []
  rows.forEach((cells, r) => {
    const y = 100 + r * 60
    for (const [text, x] of cells) {
      let cx = x
      for (const part of String(text).split(' ')) {
        const w = part.length * 14
        words.push({ text: part, x0: cx, x1: cx + w, y0: y, y1: y + 24, conf: 92 })
        cx += w + 10
      }
    }
  })
  return { words, width: 1600, height: 100 + rows.length * 60 + 200 }
}
const COLS = { n: 60, name: 120, sku: 700, code: 860, unit: 1080, qty: 1160, price: 1280, sum: 1420 }
const ocrPage = page([
  [['Видаткова накладна № РН-0412', 400]],
  [['від 10.12.2026', 600]],
  [['Постачальник: ТОВ «Мото-Трейд», ЄДРПОУ 43219876', 60]],
  [['№', COLS.n], ['Товар', COLS.name], ['Артикул', COLS.sku], ['Штрихкод', COLS.code], ['Од.', COLS.unit], ['К-сть', COLS.qty], ['Ціна', COLS.price], ['Сума', COLS.sum]],
  [['1', COLS.n], ['Свічка запалювання NGK CR7HSA', COLS.name], ['1407', COLS.sku], [ean('482024510006'), COLS.code], ['шт', COLS.unit], ['20', COLS.qty], ['54,00', COLS.price], ['1 080,00', COLS.sum]],
  [['2', COLS.n], ['Масло моторне 4T 10W-40', COLS.name], ['1435', COLS.sku], [ean('482024510005'), COLS.code], ['шт', COLS.unit], ['12', COLS.qty], ['92,00', COLS.price], ['1 104,00', COLS.sum]],
  [['1 л', COLS.name]],
  [['3', COLS.n], ['Колодки гальм. перед.', COLS.name], ['КГ-125П', COLS.sku], ['шт', COLS.unit], ['10', COLS.qty], ['270,00', COLS.price], ['2 700,00', COLS.sum]],
  [['Разом: 4 884,00', 1200]],
])

test('слова з координатами → рядки таблиці (назва в два рядки, «1 080,00» — одне число, «Разом»)', () => {
  const { header, lines, found } = parseOcrPages([ocrPage])
  if (process.env.DEBUG) console.log(JSON.stringify(lines.map((l) => [l.n, l.name, l.sku, l.code, l.qty, l.price, l.sum])))
  assert.equal(found, true)
  assert.equal(lines.length, 3)
  assert.deepEqual(
    lines.map((l) => [l.n, l.name, l.sku, l.code, l.qty, l.price, l.sum]),
    [
      [1, 'Свічка запалювання NGK CR7HSA', '1407', ean('482024510006'), 20, 54, 1080],
      [2, 'Масло моторне 4T 10W-40 1 л', '1435', ean('482024510005'), 12, 92, 1104],
      [3, 'Колодки гальм. перед.', 'КГ-125П', '', 10, 270, 2700],
    ]
  )
  assert.equal(header.number, 'РН-0412')
  assert.equal(header.date, '10.12.2026')
  assert.equal(header.total, 4884)
  assert.ok(lines[0].box && lines[0].headBox, 'рамка рядка для вирізки з фото')
})

test('читання сторінок (lib/invoice-read): друге читання стовпця «Кількість» заповнює пропущену цифру', async () => {
  // у загальному читанні кількість третього рядка загубилась — друге читання (вузька смуга) її знаходить
  const lost = { ...ocrPage, words: ocrPage.words.filter((w) => !(w.text === '10' && w.x0 === COLS.qty)) }
  const gray = { width: 2000, height: 1000, data: new Uint8ClampedArray(2000 * 1000).fill(255) }
  const calls = []
  const result = await readInvoicePages([gray], {
    recognize: async (_page, { psm, rect }) => {
      calls.push(psm)
      if (!rect) return lost.words
      return ocrPage.words.filter((w) => w.text === '10' && w.x0 === COLS.qty)
    },
  })
  assert.deepEqual(calls, ['11', '6'])
  assert.equal(result.lines[2].qty, 10)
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
const one = (line, memory) => matchLines([{ n: 1, unread: {}, sku: '', code: '', ...line }], products, { memory })[0].match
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
  const m = one({ name: 'Колодки гальм. перед. CG125', sku: 'КГ-125П', qty: 10, price: 270, sum: 2700 })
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

test('зіпсований штрихкод (контрольна цифра) → сумнів «не прочитався»', () => {
  const m = one({ name: 'Камера 3.00-18', sku: '1442', code: '4820245100023', qty: 1, price: 1, sum: 1 })
  assert.equal(m.status, 'doubt')
  assert.deepEqual(kinds(m), ['badCode'])
  assert.equal(m.freeCode, undefined)
})

test('запам’ятований артикул постачальника → «Знайдено» без питань', () => {
  const m = one({ name: 'Колодки гальм. перед. CG125', sku: 'КГ-125П', qty: 10, price: 270, sum: 2700 }, { [skuKey('КГ-125П')]: 'p3' })
  assert.equal(m.status, 'ok')
  assert.equal(m.productId, 'p3')
})

test('кирилиця й латиниця, що однаково виглядають: «КГ-125П» = «Kr-125n»', () => {
  assert.equal(skuKey('КГ-125П'), skuKey('Kr-125n'))
  assert.ok(nameSimilarity('Масло моторне 4T 10W-40 1л', 'Масло моторне 4T 10W-40, 1 л') >= 0.9)
  assert.ok(nameSimilarity('Камера 3.00-18', 'Горілка Тест 0,5 л') < 0.3)
})

test('кількість × ціна ≠ сума → сумнів з підказкою «10 чи 16?»', () => {
  const m = checkMath({ qty: 10, price: 37.5, sum: 600, unread: {} })
  assert.equal(m.ok, false)
  assert.equal(m.qty, 16)
  assert.equal(m.hint, '10 чи 16? З 16 сума сходиться')
  const m2 = checkMath({ qty: null, price: 120, sum: 600, unread: { qty: true } })
  assert.equal(m2.qty, 5)
  assert.match(m2.hint, /не прочиталась/)
  const m3 = checkMath({ qty: 8, price: 244, sum: 1950, unread: {} })
  assert.equal(m3.ok, false)
  assert.equal(m3.price, 243.75)
  assert.ok(checkMath({ qty: 3, price: 0.333, sum: 1, unread: {} }).ok, 'копійки — у допуску')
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
  assert.equal(matchSupplier({ supplier: 'ТОВ «Авто-Світ»' }, suppliers, 'n'), null)
})

/* ---------- PDF-накладна (lib/invoice-pdf: текст pdf.js → ті самі слова → той самий розбір) ---------- */

/** PDF → сторінки зі словами, як у браузері (lib/invoice-pdf-load), але без малювання. */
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
      pages.push({ words: pdfPageWords(pdfjs, await page.getTextContent(), viewport), width: Math.round(viewport.width), height: Math.round(viewport.height), extra: [] })
    }
    return pages
  } finally {
    await task.destroy()
  }
}

test('PDF з текстом: шапка, рядки, числа «1 080,00», порожній штрихкод — без розпізнавання', async () => {
  const X = [40, 60, 250, 300, 380, 410, 450, 510]
  const rows = [
    ['1', 'Свічка запалювання NGK CR7HSA', '1407', '4820245100060', 'шт', '20', '54,00', '1 080,00'],
    ['2', 'Масло моторне 4T 10W-40 1л', '1435', '4820245100053', 'шт', '12', '92,00', '1 104,00'],
    ['3', 'Ланцюг привідний 428H-120', '1414', '', 'шт', '6', '387,00', '2 322,00'],
  ]
  const data = makeTextPdf([
    { x: 40, y: 790, text: 'Видаткова накладна № РН-0501 від 11.12.2026', size: 14 },
    { x: 40, y: 760, text: 'Постачальник: ТОВ «Мото-Трейд», код ЄДРПОУ 43219876' },
    ...['№', 'Товар', 'Артикул', 'Штрихкод', 'Од.', 'К-сть', 'Ціна', 'Сума'].map((text, i) => ({ x: X[i], y: 720, text })),
    ...rows.flatMap((r, j) => r.map((text, i) => ({ x: X[i], y: 700 - j * 20, text })).filter((it) => it.text)),
    { x: 450, y: 630, text: 'Разом: 4 506,00' },
  ])
  const pages = await pdfPages(data)
  assert.ok(textCharsOf(pages) >= MIN_TEXT_CHARS, 'текст є — читаємо без розпізнавання')
  const { header, lines } = parseOcrPages(pages)
  assert.deepEqual(
    { number: header.number, date: header.date, supplier: header.supplier, taxId: header.taxId, total: header.total },
    { number: 'РН-0501', date: '11.12.2026', supplier: 'ТОВ «Мото-Трейд»', taxId: '43219876', total: 4506 }
  )
  assert.deepEqual(
    lines.map((l) => [l.name, l.sku, l.code, l.qty, l.price, l.sum]),
    [
      ['Свічка запалювання NGK CR7HSA', '1407', '4820245100060', 20, 54, 1080],
      ['Масло моторне 4T 10W-40 1л', '1435', '4820245100053', 12, 92, 1104],
      ['Ланцюг привідний 428H-120', '1414', '', 6, 387, 2322],
    ]
  )
  assert.ok(lines.every((l) => l.box && l.headBox), 'координати рядків — для вирізки зі сторінки')
  // стовпець «№» без назви в шапці прилип до назви — номер прибираємо (лише коли це номер саме цього рядка)
  const glued = parseOcrPages(
    await pdfPages(
      makeTextPdf([
        ...['Товар', 'К-сть', 'Ціна', 'Сума'].map((text, i) => ({ x: [70, 300, 360, 430][i], y: 720, text })),
        ...[['1 Ланцюг привідний 428H-120', '6', '387,00', '2 322,00'], ['5 кг цукру', '1', '30,00', '30,00']].flatMap((r, j) =>
          r.map((text, i) => ({ x: [56, 300, 360, 430][i], y: 700 - j * 20, text }))
        ),
      ])
    )
  ).lines
  assert.deepEqual(glued.map((l) => l.name), ['Ланцюг привідний 428H-120', '5 кг цукру'])
})

test('PDF без тексту (скан) — читаємо картинкою', async () => {
  const pages = await pdfPages(makeTextPdf([], { lines: [[40, 700, 550, 700], [40, 680, 550, 680]] }))
  assert.equal(pages.length, 1)
  assert.ok(textCharsOf(pages) < MIN_TEXT_CHARS)
})

/* ---------- файли розпізнавача (server/ocr-files.js) ---------- */

test('файли розпізнавача: лише перелічені, версія та сама, що в інтерфейсі', () => {
  assert.equal(SERVER_VERSION, /OCR_VERSION = '([^']+)'/.exec(ocrSource)?.[1], 'версія tesseract.js у lib/invoice-ocr.js = встановленій')
  assert.ok(ocrFile(`${SERVER_VERSION}/worker.min.js`))
  assert.ok(ocrFile(`${SERVER_VERSION}/lang/ukr.traineddata.gz`))
  assert.ok(ocrFile(`${SERVER_VERSION}/lang/eng.traineddata.gz`))
  assert.ok(ocrFile(`${SERVER_VERSION}/core/tesseract-core-simd-lstm.wasm.js`))
  assert.equal(ocrFile(`${SERVER_VERSION}/lang/rus.traineddata.gz`), null)
  assert.equal(ocrFile(`${SERVER_VERSION}/../package.json`), null)
  assert.equal(ocrFile(`${SERVER_VERSION}/core/../../xlsx/package.json`), null)
  assert.equal(ocrFile('0.0.1/worker.min.js'), null)
})

test('файли pdf.js: лише перелічені, версія та сама, що в інтерфейсі', () => {
  assert.equal(SERVER_PDF_VERSION, /PDF_VERSION = '([^']+)'/.exec(pdfSource)?.[1], 'версія pdfjs-dist у lib/invoice-pdf-load.js = встановленій')
  const v = `pdfjs/${SERVER_PDF_VERSION}`
  for (const ok of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'wasm/openjpeg.wasm', 'wasm/jbig2.wasm', 'standard_fonts/FoxitSerif.pfb', 'standard_fonts/LiberationSans-Regular.ttf', 'cmaps/78-H.bcmap']) {
    assert.ok(ocrFile(`${v}/${ok}`), ok)
  }
  for (const bad of ['pdf.mjs', 'pdf.sandbox.min.mjs', '../package.json', 'cmaps/../../package.json', 'wasm/../build/pdf.mjs', 'web/viewer.mjs']) assert.equal(ocrFile(`${v}/${bad}`), null, bad)
  assert.equal(ocrFile('pdfjs/0.0.1/pdf.min.mjs'), null)
})

await Promise.all(pending)
console.log(`Прихід з накладної — гаразд (перевірок: ${passed})`)
