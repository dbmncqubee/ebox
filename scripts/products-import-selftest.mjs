// Завантаження товарів з Excel / CSV / .zip інших програм (src/lib/products-columns.js, src/lib/products-excel.js) — без
// браузера й сервера: файли робимо тут (SheetJS), читаємо тим самим розбором, що й сторінка «Товари».
//   node scripts/products-import-selftest.mjs
// Власник 2026-12-09: «не только загрузку по нашему шаблону таблицы а к примеру с чекбокс чтобы программа сама четко
// понимала что ей куда нужно поместить». Назви стовпців — як у вивантаженнях Checkbox, Poster, Prom, Horoshop, 1С/BAS.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import * as XLSX from 'xlsx'

const SRC = path.resolve(import.meta.dirname, '../src')
const stub = (code) => ({
  url: `data:text/javascript,${encodeURIComponent(code)}`,
  shortCircuit: true,
})
registerHooks({
  resolve(specifier, context, next) {
    // мережа й права — усе можна; фото — без пристрою й сервера; таблиці — тут, без фонового потоку
    if (specifier === '@/lib/networks')
      return stub(
        `export const canNetwork = () => true; export const ownStockSight = () => 'qty'; export const hasRule = () => true; export const getNetworkCurrencies = () => []; export const subscribe = () => () => {}`
      )
    if (specifier === '@/lib/photos')
      return stub(
        `export const photoBlobs = async () => new Map(); export const storePhoto = async () => null; export const storePhotos = async () => []; export const isPhoto = () => false; export const isPhotoRef = () => false; export const isLegacyPhoto = () => false`
      )
    if (specifier === '@/lib/xlsx-file')
      return {
        url: pathToFileURL(path.join(import.meta.dirname, 'products-import-xlsx-stub.mjs')).href,
        shortCircuit: true,
      }
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})
globalThis.localStorage ??= {
  getItem: () => null,
  setItem() {},
  removeItem() {},
}
globalThis.window ??= { addEventListener() {}, removeEventListener() {} }

const { detectColumns, isBarcode, cleanHeader } = await import('@/lib/products-columns')
const { parseProductsFiles, productsTemplate } = await import('@/lib/products-excel')
const { makeZip } = await import('@/lib/zip')

const bookOf = (rows) => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Аркуш1')
  return book
}
const xlsxFile = (rows, name) => new File([XLSX.write(bookOf(rows), { type: 'array', bookType: 'xlsx' })], name)
const csvFile = (text, name) => new File([new TextEncoder().encode(text)], name)

const network = { id: 'n1', currencies: [], productGroups: [] }
const ctx = { network, products: [], showPurchase: true }
const read = (files, options) => parseProductsFiles(files, ctx, options)
const mapOf = (parsed) => Object.fromEntries(parsed.columns.filter((c) => c.key).map((c) => [c.header, c.key]))
let checks = 0
const ok = (name, fn) =>
  Promise.resolve(fn()).then(
    () => {
      checks++
      console.log(`  ✓ ${name}`)
    },
    (err) => {
      console.error(`  ✗ ${name}`)
      throw err
    }
  )

// ---------- дрібниці ----------
await ok('штрихкод: контрольна цифра', () => {
  assert.equal(isBarcode('4820000000017'), true)
  assert.equal(isBarcode(4820024700016), true)
  assert.equal(isBarcode('4820000000018'), false)
  assert.equal(isBarcode('96385074'), true) // EAN-8
  assert.equal(isBarcode('00012'), false)
  assert.equal(isBarcode('ABC-12'), false)
})
await ok('назва стовпця: «_», «*», «, грн», мова', () => {
  assert.deepEqual(cleanHeader('Назва_позиції_укр'), {
    text: 'назва позиції',
    lang: 'uk',
  })
  assert.deepEqual(cleanHeader('Название (RU)'), {
    text: 'название',
    lang: 'ru',
  })
  assert.deepEqual(cleanHeader('Ціна, грн*'), { text: 'ціна', lang: null })
})

// ---------- Checkbox (зразок wiki.checkbox.ua/portal/good_tax/excel.xlsx): «Код*» — код товару в Checkbox, не штрихкод ----------
await ok('Checkbox xlsx: «Ім’я товару*», «Код*» → артикул, «Ціна (в гривнях)*», «Ваговий товар» → кг', async () => {
  const rows = [
    [
      "Ім'я товару*",
      'Код*',
      'Група товарів',
      'Штрихкод',
      'Штрихкоди',
      'УКТ ЗЕД',
      'Ціна (в гривнях)*',
      'Ваговий товар',
      'Тип товару',
      'Податкові ставки',
      'Залишок',
    ],
    ['Кава лате 300 мл', 101, 'Кава', '4820000000017', '4820024700016, 96385074', '', 65, 'false', 'товар', 'А', 10],
    ['Круасан', 102, 'Випічка', '', '', '', '42,50', 'false', 'товар', 'А А+', ''],
    ['Цукор ваговий', 103, 'Бакалія', '2000000000015', '', '1701991000', 38, 'true', 'товар', 'Б', '12,5'],
  ]
  const parsed = await read([xlsxFile(rows, 'checkbox-goods.xlsx')])
  assert.equal(parsed.source, 'Checkbox')
  assert.deepEqual(mapOf(parsed), {
    "Ім'я товару*": 'name',
    'Код*': 'sku',
    'Група товарів': 'group',
    Штрихкод: 'code',
    'Ціна (в гривнях)*': 'salePrice',
    'Ваговий товар': 'weighed',
    Залишок: 'quantity',
  })
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  const [a, b, c] = parsed.items.map((i) => i.card)
  assert.deepEqual(
    [a.sku, a.code, a.name, a.salePrice, a.unit, a.groupPath, parsed.items[0].quantity],
    ['101', '4820000000017', 'Кава лате 300 мл', '65', 'pcs', 'Кава', '10']
  )
  assert.equal(b.salePrice, '42,50')
  assert.deepEqual([c.unit, parsed.items[2].quantity], ['kg', '12,5'])
})

await ok('Checkbox CSV (як у вивантаженні): малими літерами, «код» — номер Checkbox (uuid) не потрібен', async () => {
  const text =
    "ім'я товару,код,група товарів,штрихкод,штрихкоди,уктзед,ціна,ваговий товар,тип товару,податкові ставки,залишок\n" +
    'Молоко 2.5%,c2aac066-d26a-4b1e-9d1c-0a5c1e2f3a4b,Молочне,4820000000017,,,46.00,false,good,А,20\n' +
    'Кефір,7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f,Молочне,4820024700016,,,39.90,false,good,А,\n'
  const parsed = await read([csvFile(text, 'checkbox-export.csv')])
  assert.equal(parsed.source, 'Checkbox')
  const map = mapOf(parsed)
  assert.equal(map['код'], undefined)
  assert.equal(map['штрихкод'], 'code')
  assert.equal(map['ціна'], 'salePrice')
  assert.deepEqual(
    parsed.items.map((i) => [i.card.name, i.card.code, i.card.sku, i.card.salePrice]),
    [
      ['Молоко 2.5%', '4820000000017', '', '46.00'],
      ['Кефір', '4820024700016', '', '39.90'],
    ]
  )
})

await ok('CSV через «;», лише «Код товару» зі штрихкодами (старі файли EBox) → штрихкод', async () => {
  const text = 'Код товару;Назва товару;Ціна;Одиниця виміру\n4820000000017;Молоко 2,5%;46,00;шт\n4820024700016;Кефір;39,90;шт\n96385074;Жуйка;12;шт\n'
  const parsed = await read([csvFile(text, 'checkbox.csv')])
  assert.deepEqual(mapOf(parsed), {
    'Код товару': 'code',
    'Назва товару': 'name',
    Ціна: 'salePrice',
    'Одиниця виміру': 'unit',
  })
  assert.deepEqual(
    parsed.items.map((i) => i.card.code),
    ['4820000000017', '4820024700016', '96385074']
  )
  assert.equal(parsed.items[0].card.salePrice, '46,00')
})

// ---------- Prom: «Код_товару» — артикул продавця, дві назви (рос. і укр.), посилання на фото через кому ----------
await ok('Prom: назва укр., артикул, ціна, кількість, група, посилання на фото', async () => {
  const rows = [
    [
      'Код_товару',
      'Назва_позиції',
      'Назва_позиції_укр',
      'Пошукові_запити',
      'Опис',
      'Тип_товару',
      'Ціна',
      'Валюта',
      'Одиниця_виміру',
      'Оптова_ціна',
      'Посилання_зображення',
      'Наявність',
      'Кількість',
      'Номер_групи',
      'Назва_групи',
      'Ідентифікатор_товару',
      'Унікальний_ідентифікатор',
      'Виробник',
      'Код_маркування_(GTIN)',
      'Номер_пристрою_(MPN)',
      'Назва_Характеристики',
      'Одиниця_виміру_Характеристики',
      'Значення_Характеристики',
    ],
    [
      'MLK-25',
      'Молоко 2,5%',
      'Молоко 2,5% 900 г',
      'молоко',
      '<p>Свіже</p>',
      'r',
      46,
      'UAH',
      'шт.',
      44,
      'https://images.prom.ua/1.jpg, https://images.prom.ua/2.jpg',
      '+',
      20,
      '123',
      'Молочне',
      'A1',
      '987654',
      'Галичина',
      '4820000000017',
      '',
      'Жирність',
      '%',
      '2,5',
    ],
  ]
  const parsed = await read([xlsxFile(rows, 'export-products.xlsx')])
  assert.equal(parsed.source, 'Prom')
  const map = mapOf(parsed)
  assert.equal(map['Назва_позиції_укр'], 'name')
  assert.equal(map['Назва_позиції'], undefined)
  assert.equal(map['Код_товару'], 'sku')
  assert.equal(map['Код_маркування_(GTIN)'], 'code')
  assert.equal(map['Назва_Характеристики'], undefined)
  assert.equal(map['Одиниця_виміру_Характеристики'], undefined)
  assert.equal(map['Одиниця_виміру'], 'unit')
  assert.equal(map['Ціна'], 'salePrice')
  assert.equal(map['Оптова_ціна'], undefined)
  assert.equal(map['Наявність'], undefined)
  assert.equal(map['Кількість'], 'quantity')
  assert.equal(map['Назва_групи'], 'group')
  assert.equal(map['Номер_групи'], undefined)
  assert.equal(map['Ідентифікатор_товару'], undefined)
  assert.equal(map['Унікальний_ідентифікатор'], undefined)
  const [item] = parsed.items
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  assert.deepEqual(
    [item.card.name, item.card.sku, item.card.code, item.card.salePrice, item.card.groupPath, item.quantity],
    ['Молоко 2,5% 900 г', 'MLK-25', '4820000000017', '46', 'Молочне', '20']
  )
  assert.deepEqual(
    item.photoSources.map((s) => s.url),
    ['https://images.prom.ua/1.jpg', 'https://images.prom.ua/2.jpg']
  )
})

await ok('Prom російською', async () => {
  const rows = [
    ['Код_товара', 'Название_позиции', 'Цена', 'Валюта', 'Единица_измерения', 'Ссылка_изображения', 'Наличие', 'Количество', 'Название_группы'],
    ['A-7', 'Чайник', '999,90', 'UAH', 'шт.', 'https://x.ua/a.png', '+', 3, 'Кухня'],
  ]
  const parsed = await read([xlsxFile(rows, 'prom-ru.xlsx')])
  assert.equal(parsed.source, 'Prom')
  assert.deepEqual(mapOf(parsed), {
    Код_товара: 'sku',
    Название_позиции: 'name',
    Цена: 'salePrice',
    Валюта: 'saleCurrency',
    Единица_измерения: 'unit',
    Ссылка_изображения: 'photos',
    Количество: 'quantity',
    Название_группы: 'group',
  })
  assert.equal(parsed.items[0].card.salePrice, '999,90')
})

// ---------- Horoshop: «Назва (UA)» / «Назва (RU)», «Розділ», «Стара ціна» ----------
await ok('Horoshop: назва UA, артикул, розділ, без старої ціни', async () => {
  const rows = [
    ['Артикул', 'Назва (RU)', 'Назва (UA)', 'Розділ', 'Бренд', 'Ціна', 'Стара ціна', 'Валюта', 'Наявність', 'Фото', 'Залишок'],
    [
      'HS-1',
      'Фен',
      'Фен для волосся',
      'Техніка / Догляд',
      'Bosch',
      1299,
      1499,
      'UAH',
      'В наявності',
      'https://cdn.horoshop.ua/a.jpg;https://cdn.horoshop.ua/b.jpg',
      4,
    ],
  ]
  const parsed = await read([xlsxFile(rows, 'horoshop.xlsx')])
  assert.equal(parsed.source, 'Horoshop')
  const map = mapOf(parsed)
  assert.equal(map['Назва (UA)'], 'name')
  assert.equal(map['Назва (RU)'], undefined)
  assert.equal(map['Розділ'], 'group')
  assert.equal(map['Стара ціна'], undefined)
  assert.equal(map['Бренд'], undefined)
  assert.equal(map['Залишок'], 'quantity')
  const [item] = parsed.items
  assert.deepEqual(
    [item.card.name, item.card.sku, item.card.salePrice, item.card.groupPath, item.quantity],
    ['Фен для волосся', 'HS-1', '1299', 'Техніка / Догляд', '4']
  )
  assert.equal(item.photoSources.length, 2)
})

// ---------- 1С / BAS: шапка звіту над таблицею, «Код» — внутрішній 00000012, є «Артикул» ----------
await ok('1С: шапка звіту, внутрішній код пропускаємо, одиниця «шт.», ціна «1 234,50»', async () => {
  const rows = [
    ['Прайс-лист'],
    ['Дата: 09.12.2026', '', 'Склад: Основний'],
    [],
    ['Код', 'Наименование', 'Артикул', 'Штрихкод', 'Ед. изм.', 'Цена', 'Остаток'],
    ['00000012', 'Шуруповерт', 'BS-12', '4820000000017', 'шт.', '1 234,50', 2],
    ['00000013', 'Кабель ПВС 2х1,5', 'KB-2', '', 'м', '25', '150,5'],
  ]
  const parsed = await read([xlsxFile(rows, '1c-price.xlsx')])
  assert.equal(parsed.source, '1С / BAS')
  assert.deepEqual(mapOf(parsed), {
    Наименование: 'name',
    Артикул: 'sku',
    Штрихкод: 'code',
    'Ед. изм.': 'unit',
    Цена: 'salePrice',
    Остаток: 'quantity',
  })
  const code = parsed.columns.find((c) => c.header === 'Код')
  assert.equal(code.key, null)
  assert.match(code.note, /внутрішній/)
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  assert.deepEqual(
    parsed.items.map((i) => [i.card.sku, i.card.unit, i.card.salePrice, i.quantity]),
    [
      ['BS-12', 'pcs', '1234,50', '2'],
      ['KB-2', 'm', '25', '150,5'],
    ]
  )
})

// ---------- Poster: «Назва», «Категорія», «Собівартість», «Ціна», «Цех» ----------
await ok('Poster: собівартість → закупівля, категорія → група', async () => {
  const rows = [
    ['Назва', 'Категорія', 'Цех', 'Штрихкод', 'Артикул', 'Собівартість', 'Ціна', 'Податок'],
    ['Американо', 'Кава', 'Бар', '', 'P-1', 12.5, 45, 'ПДВ 20%'],
  ]
  const parsed = await read([xlsxFile(rows, 'poster.xlsx')])
  assert.equal(parsed.source, 'Poster')
  const map = mapOf(parsed)
  assert.equal(map['Собівартість'], 'purchasePrice')
  assert.equal(map['Категорія'], 'group')
  assert.equal(map['Цех'], undefined)
  assert.deepEqual([parsed.items[0].card.purchasePrice, parsed.items[0].card.salePrice, parsed.items[0].card.groupPath], ['12.5', '45', 'Кава'])
})

// шаблони joinposter.com/i/templates/{ua,ru,en}/products_*.xls
await ok('Poster (шаблон UA / RU / EN): цех не група, «Ваговий товар: Так» → кг', async () => {
  const files = {
    ua: [
      ['Назва', 'Категорія', 'Цех приготування', 'Штрихкод', 'Тип', 'Ціна', 'Ваговий товар'],
      ['Сир твердий', 'Сири', 'Кухня', '2000000000015', 'Товар', 420, 'Так'],
    ],
    ru: [
      ['Название', 'Категория', 'Цех', 'Штрихкод', 'Тип', 'Цена', 'Весовой продукт'],
      ['Сыр твердый', 'Сыры', 'Кухня', '2000000000015', 'Товар', 420, 'Да'],
    ],
    en: [
      ['Name', 'Category', 'Station', 'Barcode', 'Type', 'Price', 'Weight product (goods)'],
      ['Hard cheese', 'Cheese', 'Kitchen', '2000000000015', 'Goods', 420, 'Yes'],
    ],
  }
  for (const [lang, rows] of Object.entries(files)) {
    const parsed = await read([xlsxFile(rows, `products_${lang}.xls`)])
    assert.equal(parsed.source, 'Poster', lang)
    assert.deepEqual(Object.values(mapOf(parsed)), ['name', 'group', 'code', 'salePrice', 'weighed'], lang)
    const [item] = parsed.items
    assert.deepEqual([item.card.code, item.card.salePrice, item.card.unit], ['2000000000015', '420', 'kg'], lang)
  }
})

// шаблон Horoshop (help.horoshop.ua/uk/articles/1703614) — російською, «(ru)» / «(ua)» малими
await ok('Horoshop (шаблон рос.): «Название (ua)», «Раздел», без «Родительский артикул» і «Старая цена»', async () => {
  const rows = [
    [
      'Артикул',
      'Родительский артикул',
      'Название (ru)',
      'Название (ua)',
      'Алиас',
      'Бренд',
      'Раздел',
      'Дополнительные разделы',
      'Цена',
      'Старая цена',
      'Валюта',
      'Количество',
      'Наличие',
      'Отображать',
      'Фото',
      'Title',
    ],
    [
      'HS-2',
      'HS',
      'Чайник',
      'Чайник електричний',
      'chainik',
      'Tefal',
      'Кухня/Чайники',
      'Акції',
      899,
      999,
      'ГРН',
      7,
      'В наявності',
      'Да',
      'https://cdn.x/1.jpg;https://cdn.x/2.jpg',
      'Купити чайник',
    ],
  ]
  const parsed = await read([xlsxFile(rows, 'horoshop-ru.xlsx')])
  assert.equal(parsed.source, 'Horoshop')
  assert.deepEqual(mapOf(parsed), {
    Артикул: 'sku',
    'Название (ua)': 'name',
    Раздел: 'group',
    Цена: 'salePrice',
    Валюта: 'saleCurrency',
    Количество: 'quantity',
    Фото: 'photos',
  })
  const [item] = parsed.items
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  assert.deepEqual(
    [item.card.name, item.card.sku, item.card.groupPath, item.card.saleCurrency, item.quantity, item.photoSources.length],
    ['Чайник електричний', 'HS-2', 'Кухня/Чайники', 'UAH', '7', 2]
  )
})

// ---------- схожі назви — «перевірте»; виправлення людиною ----------
await ok('схожа назва → поле з позначкою «перевірте»; людина виправила стовпець', async () => {
  const rows = [
    ['Найменування для чека', 'Роздрібна ціна з ПДВ, грн', 'Примітка'],
    ['Хліб', '28,00', 'свіжий'],
  ]
  const file = xlsxFile(rows, 'other.xlsx')
  const parsed = await read([file])
  const price = parsed.columns.find((c) => c.index === 1)
  assert.equal(price.key, 'salePrice')
  assert.equal(price.sure, false)
  assert.equal(parsed.columns[2].key, null)
  // «Примітка» → «Артикул» (вибрали у вікні)
  const fixed = await read([file], { columns: { 2: 'sku' } })
  assert.equal(fixed.items[0].card.sku, 'свіжий')
  // ціну прибрали — ціни немає
  const noPrice = await read([file], { columns: { 1: null } })
  assert.equal(noPrice.columns[1].key, null)
})

// ---------- наш шаблон — як і був ----------
await ok('наш шаблон: стовпці 1:1 і приклад завантажується', async () => {
  const template = productsTemplate({
    network,
    showPurchase: true,
    vatPayer: false,
  })
  const rows = [template.columns.map((c) => c.header), template.columns.map((c) => c.sample)]
  const parsed = await read([xlsxFile(rows, 'Шаблон товарів EBox.xlsx')])
  for (const c of parsed.columns) assert.equal(c.key, template.columns[c.index].key, c.header)
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
})

// ---------- архів .zip: таблиця + папка з фото, як у шаблоні ----------
await ok('архів .zip як у шаблоні: «товари.xlsx» + «фото/…» — фото знайдено за шляхом у «Фото» і за артикулом', async () => {
  const template = productsTemplate({
    network,
    showPurchase: true,
    vatPayer: false,
  })
  const sample = Object.fromEntries(template.columns.map((c) => [c.key, c.sample]))
  const header = template.columns.map((c) => c.header)
  const second = template.columns.map((c) =>
    c.key === 'name' ? 'Кефір 1%' : c.key === 'code' ? '' : c.key === 'sku' ? 'KF-1' : c.key === 'photos' ? '' : c.sample
  )
  const table = XLSX.write(bookOf([header, template.columns.map((c) => c.sample), second]), { type: 'array', bookType: 'xlsx' })
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  const names = String(sample.photos)
    .split(';')
    .map((s) => s.trim())
  // архів — рівно як на схемі в шаблоні (archive): таблиця + папка з усіма файлами
  const { archive } = template
  assert.deepEqual(
    names,
    archive.files.filter((f) => f.row === 2).map((f) => `${archive.folder}/${f.name}`)
  )
  const zip = await makeZip([
    { name: archive.table, data: new Uint8Array(table) },
    ...archive.files.map((f) => ({
      name: `${archive.folder}/${f.name}`,
      data: jpg,
    })),
  ])
  const parsed = await read([new File([zip], archive.zip)])
  assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors))
  assert.equal(parsed.warnings.length, 0, JSON.stringify(parsed.warnings))
  assert.deepEqual(
    parsed.items.map((i) => i.photoSources?.length ?? 0),
    [names.length, 1]
  )
})

await ok('одиниці (власник 2026-12-12): «1,5» штук — помилка рядка, 0,122 кг — так, 0,1225 кг — ні', async () => {
  const rows = [
    ['Назва', 'Артикул', 'Ціна', 'Одиниця', 'Кількість'],
    ['Цвяхи', 'U-1', 10, 'шт', '1,5'],
    ['Сир', 'U-2', 200, 'кг', '0,122'],
    ['Сир твердий', 'U-3', 300, 'кг', '0,1225'],
    ['Болти', 'U-4', 5, 'шт', 3],
  ]
  const parsed = await read([xlsxFile(rows, 'units.xlsx')])
  assert.deepEqual(parsed.items.map((i) => [i.card.sku, i.card.unit, i.quantity]), [['U-2', 'kg', '0,122'], ['U-4', 'pcs', '3']])
  assert.deepEqual(parsed.errors.map((e) => e.row), [2, 4])
  assert.match(parsed.errors[0].message, /«Кількість»: штуки — лише цілі числа \(«1,5»\)/)
  assert.match(parsed.errors[1].message, /не більше 3 знаків після коми \(грами\)/)
})

console.log(`\nЗавантаження товарів з інших програм: ${checks} перевірок — усе гаразд`)
// розбір файлу тримає канал повідомлень (lib/products-excel yieldToUi) — без явного виходу процес не закінчиться
process.exit(0)
