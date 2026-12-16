/**
 * Стовпці файлу товарів → поля EBox (лише lib/vat: і в сторінці, і в перевірці scripts/products-import-selftest.mjs).
 *
 * Переїзд з інших програм (власник 2026-12-09: «не только загрузку по нашему шаблону таблицы а к примеру с чекбокс чтобы
 * программа сама четко понимала что ей куда нужно поместить»): стовпці впізнаємо
 *   1) за назвою — наша, Checkbox, Poster, Prom, Horoshop, Rozetka, 1С/BAS, українською й російською; регістр, «_», «*»,
 *      «, грн», «(шт)», «(UA)» / «(RU)» не важливі;
 *   2) за схожою назвою («Ціна продажу з ПДВ, грн» → ціна продажу) — такий стовпець позначаємо «перевірте»;
 *   3) за вмістом, де назва двозначна: «Код» / «Код товару» у Checkbox, 1С, Prom — це код товару в ТІЙ програмі, а не
 *      штрихкод. Значення схожі на штрихкоди (8, 12, 13, 14 цифр із правильною контрольною цифрою) — «Штрихкод»;
 *      інакше — «Артикул» (якщо окремого артикулу немає) або не завантажуємо (внутрішній номер програми).
 * Два стовпці на одне поле (Prom: «Назва_позиції» і «Назва_позиції_укр», Horoshop: «Назва (RU)» і «Назва (UA)») —
 * береться український, другий пропускаємо. Що куди лягло — видно у вікні завантаження, там же можна виправити.
 */
import { parseVat } from '@/lib/vat'

/** Поля товару: key — поле, header — назва в нашому файлі, aliases — точні назви з інших програм. */
export const COLUMNS = [
  { key: 'id', header: 'ID', aliases: ['id товару', 'ebox id'] },
  {
    key: 'sku',
    header: 'Артикул',
    aliases: [
      'sku',
      'артикул товару',
      'артикул виробника',
      'артикул продавця',
      'артикул постачальника',
      'код постачальника',
      'vendor code',
      'vendorcode',
      'article',
      'артикул (sku)',
      'артикул товара',
      'артикул производителя',
      'артикул поставщика',
      'код поставщика',
      'внутрішній код',
      'внутренний код',
      'код артикулу',
      'part number',
      'mpn',
    ],
  },
  {
    key: 'code',
    header: 'Штрихкод',
    aliases: [
      'штрих-код',
      'штрих код',
      'штрихкод товару',
      'штрих-код товара',
      'штрихкод товара',
      'ean',
      'ean-13',
      'ean13',
      'ean-8',
      'gtin',
      'upc',
      'barcode',
      'bar code',
      'штрихкод (ean)',
      'основний штрихкод',
      'основной штрихкод',
      // Prom: «Код_маркування_(GTIN)» — це і є штрихкод
      'код маркування (gtin)',
      'код маркировки (gtin)',
      'код маркування',
      'код маркировки',
    ],
  },
  {
    key: 'name',
    header: 'Назва',
    aliases: [
      // Checkbox: «Ім'я товару*»
      "ім'я товару",
      "ім'я",
      'назва товару',
      'name',
      'найменування',
      'найменування товару',
      'назва позиції',
      'назва (укр)',
      'назва товару (укр)',
      'товар',
      'product',
      'product name',
      'название',
      'наименование',
      'название товара',
      'наименование товара',
      'название позиции',
      'номенклатура',
      'назва номенклатури',
      'повна назва',
      'полное наименование',
      'повне найменування',
      'назва в чеку',
      'назва для чека',
      'найменування для чека',
      'наименование для чека',
      'товар/послуга',
      'товар / послуга',
      'товары',
      'товари',
      'позиція',
      'позиция',
    ],
  },
  // шлях групи «Напої / Пиво» (lib/discounts); яких груп немає — створюються
  // (після «Назви» — ще стовпці варіантів «Варіант: Колір», «Варіант: Розмір»…: будь-яка характеристика, variantColumn нижче)
  {
    key: 'group',
    header: 'Група',
    aliases: [
      'група товарів',
      'групи',
      'категорія',
      'категорія товару',
      'назва групи',
      'розділ',
      'category',
      'group',
      'категория',
      'группа',
      'раздел',
      'название группы',
      'группа товаров',
      'батьківська група',
      'родитель',
      'батько',
      'категорії',
      'категории',
      'підкатегорія',
      'подкатегория',
      'папка',
      'каталог',
      'розділ сайту',
      'раздел сайта',
      'category name',
    ],
  },
  {
    key: 'unit',
    header: 'Одиниця',
    aliases: [
      'одиниця виміру',
      'од.',
      'од',
      'од. виміру',
      'од.виміру',
      'од вим',
      'од. вим.',
      'unit',
      'units',
      'ед. изм.',
      'ед.изм.',
      'ед изм',
      'единица измерения',
      'ед. измерения',
      'единица',
      'одиниця',
      'базова одиниця',
      'базовая единица',
      'одиниця виміру товару',
      'measure',
      'uom',
    ],
  },
  {
    key: 'purchasePrice',
    header: 'Ціна закупівлі',
    aliases: [
      'закупівля',
      'собівартість',
      'ціна закупки',
      'закупівельна ціна',
      'вхідна ціна',
      'purchase price',
      'cost',
      'cost price',
      'себестоимость',
      'закупочная цена',
      'цена закупки',
      'ціна закупівельна',
      'ціна приходу',
      'цена прихода',
      'входная цена',
      'ціна постачальника',
      'цена поставщика',
      'закупка',
      'собівартість одиниці',
      'себестоимость единицы',
    ],
    purchase: true,
  },
  {
    key: 'purchaseCurrency',
    header: 'Валюта закупівлі',
    aliases: ['purchase currency', 'валюта закупки', 'валюта закупки товара'],
    purchase: true,
  },
  {
    key: 'salePrice',
    header: 'Ціна продажу',
    aliases: [
      'ціна',
      'роздрібна ціна',
      'ціна роздрібна',
      'ціна з пдв',
      'price',
      'sale price',
      'retail price',
      'цена',
      'цена продажи',
      'розничная цена',
      'цена розничная',
      'ціна продажу з пдв',
      'цена с ндс',
      'ціна реалізації',
      'цена реализации',
      'ціна за одиницю',
      'цена за единицу',
      'вартість',
      'стоимость',
      'ціна, грн',
      'роздріб',
      'розница',
      'ціна товару',
      'цена товара',
    ],
  },
  {
    key: 'saleCurrency',
    header: 'Валюта продажу',
    aliases: ['валюта', 'currency', 'sale currency', 'валюта ціни', 'валюта цены', 'валюта продажи'],
  },
  {
    key: 'quantity',
    header: 'Кількість',
    aliases: [
      'кількість (тут)',
      'залишок',
      'залишки',
      'залишок на складі',
      'кількість на складі',
      'quantity',
      'qty',
      'stock',
      'in stock',
      'остаток',
      'остатки',
      'количество',
      'остаток на складе',
      'количество на складе',
      'кінцевий залишок',
      'конечный остаток',
      'кількість в наявності',
      'количество в наличии',
      'доступно',
      'фактичний залишок',
      'фактический остаток',
    ],
  },
  {
    key: 'minStock',
    header: 'Мінімальний залишок',
    aliases: [
      'мінімальний залишок (тут)',
      'мін. залишок',
      'min stock',
      'минимальный остаток',
      'мин. остаток',
      'мінімальна кількість',
      'минимальное количество',
    ],
  },
  // код УКТЗЕД (lib/excise.js): за ним — акциз, марки й ставка ПДВ; 4–10 цифр
  {
    key: 'uktzed',
    header: 'Код УКТЗЕД',
    aliases: [
      'уктзед',
      'укт зед',
      'укт-зед',
      'код укт зед',
      'код укт-зед',
      'код за уктзед',
      'код товару за уктзед',
      'код уктзед/дкпп',
      'уктзед/дкпп',
      'uktzed',
      'ukt zed',
      'код uktzed',
      'уктвэд',
      'укт вэд',
      'код уктвэд',
      'код укт вэд',
    ],
  },
  // лише для мережі-платника ПДВ (lib/vat.js): 20, 7, 14, 0 або «Без ПДВ»
  {
    key: 'vat',
    header: 'Ставка ПДВ',
    aliases: ['пдв', 'ставка пдв, %', 'пдв, %', 'vat', 'ндс', 'ставка ндс', 'ставка пдв %', 'пдв %', 'ндс %'],
    vat: true,
  },
  // характеристики товару (вкладка «Характеристики»): «Назва: значення; Назва: значення»
  {
    key: 'specs',
    header: 'Характеристики',
    aliases: ['характеристики товару', 'властивості', 'параметри', 'specs', 'specifications'],
    specs: true,
  },
  // назви файлів фото (з .zip) або посилання, через «;» — головне перше
  {
    key: 'photos',
    header: 'Фото',
    aliases: [
      'фото товару',
      'зображення',
      'картинка',
      'картинки',
      'посилання зображення',
      'посилання на зображення',
      'image',
      'images',
      'image url',
      'photo',
      'photos',
      'picture',
      'pictures',
      'изображение',
      'изображения',
      'ссылка изображения',
      'ссылка на изображение',
      'фотографії',
      'фотографии',
      'фото (посилання)',
      'посилання на фото',
      'ссылка на фото',
      'основне фото',
      'основное фото',
    ],
    photo: true,
  },
  // спільні фото товару з варіантами (у «Фото» — свої фото варіанта)
  {
    key: 'commonPhotos',
    header: 'Загальне фото',
    aliases: ['загальні фото', 'общее фото', 'общие фото'],
    photo: true,
    variant: true,
  },
]

/** Стовпець варіанта: «Варіант: Колір» → поле «variant:Колір»; інакше null. */
const VARIANT_KEY = 'variant:'
export const VARIANT_HEADER = 'Варіант: '
const variantKeyOf = (raw) => {
  const m = String(raw ?? '')
    .trim()
    .match(/^вар[іи]ант\s*:\s*(\S.*)$/iu)
  return m ? `${VARIANT_KEY}${m[1].trim().replace(/\s+/g, ' ').slice(0, 40)}` : null
}
/** «variant:Колір» → «Колір»; звичайне поле — null. */
export const variantNameOf = (key) => (key?.startsWith(VARIANT_KEY) ? key.slice(VARIANT_KEY.length) : null)

/**
 * Поля, яких немає у вивантаженні, але є в інших програмах: «Ваговий товар» (Checkbox, Poster: так / ні) — одиниця «кг»,
 * якщо в файлі немає стовпця одиниці.
 */
const WEIGHED = new Set([
  'ваговий товар',
  'ваговий',
  'вагові',
  'весовой продукт',
  'весовой товар',
  'весовой',
  'weight product (goods)',
  'weight product',
  'weight item',
  'weighted',
])
/** Додаткові штрихкоди (Checkbox «Штрихкоди»: «1481…, 4607…») — лише якщо немає основного стовпця штрихкоду. */
const EXTRA_CODES = new Set(['штрихкоди', 'штрих-коди', 'штрихкоды', 'штрих-коды', 'barcodes', 'додаткові штрихкоди', 'дополнительные штрихкоды'])

/** Назва поля для людини (вікно завантаження: «що куди лягло»). */
export const FIELD_LABELS = {
  ...Object.fromEntries(COLUMNS.map((c) => [c.key, c.header])),
  weighed: 'Ваговий (так — кг)',
}

export const fieldLabel = (key) => (variantNameOf(key) ? `${VARIANT_HEADER}${variantNameOf(key)}` : FIELD_LABELS[key])

/**
 * «Код» без уточнення — двозначний: у Checkbox, 1С/BAS, Prom («Код_товару»), Poster це код товару в тій програмі
 * (артикул чи порядковий номер), а в старих файлах EBox — штрихкод. Вирішуємо за вмістом (resolveCode).
 */
const CODE_LIKE = new Set([
  'код',
  'код товару',
  'код товара',
  'code',
  'product code',
  'код позиції',
  'код позиции',
  'код номенклатури',
  'код номенклатуры',
  'код у касі',
  'код в кассе',
])

/** Чужі службові стовпці, які схожі на наші, але НЕ наші (щоб схожа назва не потягнула їх у поле). */
const NOT_OURS = [
  /стар(а|ая) ціна|стар(а|ая) цена|old price|price old|опт|wholesale|знижк|скидк|акці|акци|promo|discount/u, // не ціна продажу
  /номер груп|номер_груп|id груп|ідентифікатор груп|идентификатор груп|group id|код груп/u, // номер групи, а не її назва
  /ідентифікатор|идентификатор|унікальн|уникальн|\buuid\b|guid/u, // номери в чужій програмі
  /наявн|наличи|availability|presence/u, // «+», «-», «!», а не кількість
  /опис|описани|description|пошуков|поисков|keywords|meta|seo|url|посилання на товар|ссылка на товар|link/u,
  /виробник|производител|бренд|brand|країна|страна|country/u,
  /податк|налог|\btax\b|укт ?зед|уктзед|акциз/u, // літери податків Checkbox, УКТЗЕД
  /цех|station/u, // цех приготування Poster — не група
  /характеристик|родительск|батьківськ|parent|дополнительн|додатков|алиас|аліас|alias|відображ|отображ|^тип\b|\btype\b/u,
]

/** Схожі назви (без точного збігу) → поле; такий стовпець позначаємо «перевірте». Порядок важливий. */
const FUZZY = [
  ['minStock', /мін.*(залиш|кільк)|мин.*(остат|колич)|min.*stock/u],
  ['code', /штрих|barcode|\bean\b|gtin/u],
  ['sku', /артикул|\bsku\b|vendor.?code/u],
  ['purchaseCurrency', /валют.*(закуп|собів|себест)/u],
  ['purchasePrice', /закуп|собівар|себестоим|вхідн.*цін|входн.*цен|purchase|\bcost\b|прихід|приход/u],
  ['saleCurrency', /валют|currency/u],
  ['vat', /^(ставка\s*)?(пдв|ндс|vat)\b/u],
  ['salePrice', /ціна|цена|price|роздріб|розниц/u],
  ['quantity', /залиш|остат|кільк|колич|\bqty\b|stock|quantity/u],
  ['photos', /фото|зображ|изображ|картин|image|photo|picture/u],
  ['unit', /одиниц|единиц|од\.?\s*вим|ед\.?\s*изм|\bunit/u],
  ['group', /груп|катег|розділ|раздел|category/u],
  ['name', /назв|наймен|наимен|\bname\b|title|номенклатур/u],
]

const norm = (text) =>
  String(text ?? '')
    .trim()
    .toLocaleLowerCase('uk')
    .replace(/\s+/g, ' ')

/**
 * Назва стовпця → { text, lang }: без «_», «*», «:», одиниць наприкінці («Ціна, грн», «Залишок (шт)») і позначки мови
 * («Назва (UA)», «Назва_позиції_укр», «Название (RU)») — lang: 'uk' | 'ru' | null.
 */
export function cleanHeader(raw) {
  // апостроф — один (Checkbox: «Ім'я товару», «Ім’я товару»)
  let text = norm(
    String(raw ?? '')
      .replace(/_/g, ' ')
      .replace(/[’ʼ`´]/gu, "'")
      .replace(/[*:]+\s*$/u, '')
  )
  let lang = null
  const langRe = /\s*[(\[]?\s*(ua|uk|укр\.?|ukr|українською|украинский|ru|рус\.?|рос\.?|russian|російською)\s*[)\]]?$/u
  const m = text.match(langRe)
  if (m && text.length > m[0].length) {
    lang = /^(ua|uk|укр|ukr|україн|украин)/u.test(m[1]) ? 'uk' : 'ru'
    text = text.slice(0, -m[0].length).trim()
  }
  text = text
    .replace(/\s*[,(]\s*(в гривнях|у гривнях|в гривнах|гривень|грн|uah|₴|шт|од|%|kg|кг)\.?\s*\)?$/u, '')
    .replace(/\s*\*$/, '')
    .trim()
  return { text, lang }
}

const exactKey = new Map(COLUMNS.flatMap((c) => [[cleanHeader(c.header).text, c.key], ...c.aliases.map((a) => [cleanHeader(a).text, c.key])]))

/** Назва стовпця → { key, sure, ambiguous? } (key null — не наш стовпець). */
export function headerKey(raw) {
  const { text, lang } = cleanHeader(raw)
  if (!text) return { key: null, sure: true, lang }
  const variant = variantKeyOf(raw)
  if (variant) return { key: variant, sure: true, lang: null }
  if (CODE_LIKE.has(text)) return { key: 'code', sure: false, ambiguous: true, lang }
  if (WEIGHED.has(text)) return { key: 'weighed', sure: true, lang }
  if (EXTRA_CODES.has(text)) return { key: 'code', sure: true, extra: true, lang }
  const exact = exactKey.get(text)
  if (exact) return { key: exact, sure: true, lang }
  if (NOT_OURS.some((re) => re.test(text))) return { key: null, sure: true, lang }
  for (const [key, re] of FUZZY) if (re.test(text)) return { key, sure: false, lang }
  return { key: null, sure: true, lang }
}

/** Штрихкод EAN-8 / UPC-A / EAN-13 / GTIN-14: лише цифри і правильна контрольна цифра. */
export function isBarcode(value) {
  const text = String(value ?? '').trim()
  if (!/^(\d{8}|\d{12,14})$/.test(text)) return false
  const digits = [...text].map(Number)
  const check = digits.pop()
  let sum = 0
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)))
  return (10 - (sum % 10)) % 10 === check
}

const isNumberCell = (raw) => {
  if (typeof raw === 'number') return true
  const text = String(raw ?? '')
    .trim()
    .replace(/\s/g, '')
    .replace(/[₴$€]|грн\.?|uah/giu, '')
  return /^-?\d+([.,]\d+)?$/.test(text)
}

const NUMERIC = new Set(['purchasePrice', 'salePrice', 'quantity', 'minStock'])
// ставка ПДВ — 20, 7, 14, 0, «Без ПДВ» (а не літери податків Checkbox «А», «Б»)
const isVatCell = (raw) => Boolean(parseVat(raw))

/** Непорожні значення стовпця (до 300 перших) — для перевірки вмісту. */
const valuesOf = (body, index) => {
  const out = []
  for (const row of body) {
    const value = row?.[index]
    if (value === undefined || value === null || String(value).trim() === '') continue
    out.push(value)
    if (out.length >= 300) break
  }
  return out
}
const isUuid = (raw) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(raw).trim())
const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0)

/** Звідки файл — за характерними стовпцями (лише підпис у вікні: «Файл Prom — стовпці впізнали»). */
const SOURCES = [
  ['EBox', (h) => h.has('id') && h.has('штрихкод') && h.has('ціна продажу')],
  ['Prom', (h) => h.has('назва позиції') || h.has('название позиции') || h.has('посилання зображення') || h.has('ссылка изображения')],
  ['Horoshop', (h, raw) => raw.some((t) => /\((ua|ru)\)$/iu.test(t)) && (h.has('артикул') || h.has('розділ') || h.has('раздел'))],
  [
    '1С / BAS',
    (h) => h.has('номенклатура') || (h.has('наименование') && h.has('код') && h.has('артикул')) || (h.has('найменування') && h.has('код') && h.has('артикул')),
  ],
  ['Poster', (h) => h.has('цех') || h.has('цех приготування') || h.has('station') || h.has('весовой продукт') || h.has('weight product (goods)')],
  ['Checkbox', (h) => h.has("ім'я товару") || h.has('податкові ставки') || (h.has('код') && (h.has('уктзед') || h.has('укт зед') || h.has('ваговий товар')))],
]

/**
 * Рядки таблиці → { headerAt, columns, source }:
 *   headerAt — індекс рядка заголовків (інші програми часто мають над таблицею назву звіту, дату, магазин) або -1;
 *   columns  — [{ index, header, key, sure, note }] по одному на стовпець файлу: key — поле EBox чи null (не завантажуємо),
 *              sure: false — впізнали не точно (схожа назва, вміст), у вікні — «перевірте»; note — чому так;
 *   source   — 'Checkbox' | 'Prom' | … | null.
 * override — [key | null] за номером стовпця (людина виправила у вікні) — замість впізнаного.
 */
/** Приклад для вікна: true / false з файлів Checkbox — «так» / «ні», не сире англійське. */
const sampleText = (value) => {
  const text = String(value ?? '').slice(0, 60)
  return { true: 'так', false: 'ні', TRUE: 'так', FALSE: 'ні' }[text] ?? text
}

export function detectColumns(rows, { override = null } = {}) {
  // заголовки — рядок серед перших 15, у якому найбільше наших стовпців (і є назва, артикул, код чи ID)
  const KEYS = ['name', 'id', 'sku', 'code']
  let headerAt = -1
  let best = 0
  rows.slice(0, 15).forEach((row, i) => {
    const keys = (row ?? []).map((cell) => headerKey(cell).key)
    if (!keys.some((k) => KEYS.includes(k))) return
    const count = keys.filter(Boolean).length
    if (count > best) {
      best = count
      headerAt = i
    }
  })
  if (headerAt === -1) return { headerAt, columns: [], source: null }
  const headerRow = rows[headerAt] ?? []
  const body = rows.slice(headerAt + 1, headerAt + 1 + 1000)
  const columns = headerRow.map((cell, index) => {
    const header = String(cell ?? '').trim()
    const found = headerKey(header)
    return {
      index,
      header,
      key: found.key,
      sure: found.sure,
      ambiguous: Boolean(found.ambiguous),
      extra: Boolean(found.extra),
      lang: found.lang,
      note: '',
    }
  })

  // вміст: числові поля, де майже немає чисел, — не ті стовпці (напр. «Ціна» з текстом «за домовленістю»)
  for (const c of columns) {
    if (!c.key || !NUMERIC.has(c.key)) continue
    const values = valuesOf(body, c.index)
    if (values.length >= 3 && share(values, isNumberCell) < 0.5) {
      c.note = `«${c.header}»: тут не числа — не завантажуємо`
      c.key = null
      c.sure = false
    }
  }
  for (const c of columns) {
    if (c.key !== 'vat') continue
    const values = valuesOf(body, c.index)
    if (values.length && share(values, isVatCell) < 0.8) {
      c.note = 'тут не ставки ПДВ (20, 7, 0, «Без ПДВ») — не завантажуємо'
      c.key = null
      c.sure = false
    }
  }

  // «Код» — за вмістом: штрихкоди → «Штрихкод»; інакше — «Артикул», якщо окремого немає; ні — не завантажуємо
  const explicit = (key) => columns.some((c) => c.key === key && !c.ambiguous && !c.extra)
  for (const c of columns.filter((col) => col.ambiguous)) {
    const values = valuesOf(body, c.index)
    const barcodes = share(values, isBarcode)
    if (values.length && share(values, isUuid) >= 0.8) {
      // Checkbox у вивантаженні пише в «Код» свій номер на кшталт «c2aac066-d26a-…» — ні артикул, ні штрихкод
      c.key = null
      c.sure = true
      c.note = 'внутрішній номер іншої програми — не потрібен'
    } else if (values.length && barcodes >= 0.8 && !explicit('code')) {
      c.key = 'code'
      c.sure = true
      c.note = 'тут штрихкоди'
    } else if (!explicit('sku')) {
      c.key = 'sku'
      c.sure = true
      c.note = values.length && barcodes >= 0.8 ? 'штрихкод уже є в іншому стовпці — тут артикул' : 'код товару в іншій програмі — записуємо як артикул'
    } else {
      c.key = null
      c.sure = true
      c.note = 'внутрішній код іншої програми — не потрібен'
    }
  }
  // ще кілька «Код» — перший уже взяв поле
  const seenAmbiguous = new Set()
  for (const c of columns.filter((col) => col.ambiguous && col.key)) {
    if (seenAmbiguous.has(c.key)) {
      c.key = null
      c.note = 'ще один код — не потрібен'
    }
    seenAmbiguous.add(c.key)
  }

  // два стовпці на одне поле: точна назва краща за схожу, українська — за російську, далі — перший
  const score = (c) => (c.extra ? -8 : 0) + (c.sure ? 4 : 0) + (c.lang === 'uk' ? 2 : c.lang === null ? 1 : 0)
  const byKey = new Map()
  for (const c of columns) {
    if (!c.key) continue
    const other = byKey.get(c.key)
    if (!other || score(c) > score(other)) byKey.set(c.key, c)
  }
  for (const c of columns) {
    if (c.key && byKey.get(c.key) !== c) {
      c.note = `поле «${fieldLabel(c.key)}» вже бере стовпець «${byKey.get(c.key).header}»`
      c.key = null
      c.sure = true
    }
  }

  // людина виправила у вікні
  if (override) {
    for (const c of columns) {
      if (!(c.index in override)) continue
      const key = override[c.index] || null
      if (key === c.key) continue
      // поле забрали в іншого стовпця — той більше не завантажується
      if (key) for (const o of columns) if (o !== c && o.key === key) Object.assign(o, { key: null, sure: true, note: '' })
      Object.assign(c, { key, sure: true, note: 'вибрали ви' })
    }
  }

  const headersText = new Set(columns.map((c) => cleanHeader(c.header).text).filter(Boolean))
  const source =
    SOURCES.find(([, test]) =>
      test(
        headersText,
        columns.map((c) => c.header)
      )
    )?.[0] ?? null
  return {
    headerAt,
    // sample — перше непорожнє значення (у вікні під стовпцем: «Приклад: Кава лате 300 мл»)
    columns: columns.map(({ index, header, key, sure, note }) => ({
      index,
      header,
      key,
      sure,
      note,
      sample: sampleText(valuesOf(body, index)[0]),
    })),
    source,
  }
}

/* ---------- одиниці з інших програм ---------- */

const UNIT_WORDS = {
  pcs: [
    'шт',
    'шт.',
    'штука',
    'штуки',
    'штук',
    'pcs',
    'pc',
    'pce',
    'piece',
    'pieces',
    'од',
    'од.',
    'одиниця',
    'ед',
    'ед.',
    'единица',
    'h87',
    'c62',
  ],
  kg: ['кг', 'кг.', 'кілограм', 'кілограми', 'килограмм', 'килограммы', 'kg', 'кгм', 'вагові', 'ваговий', 'весовой'],
  g: ['г', 'г.', 'гр', 'гр.', 'грам', 'грами', 'грамм', 'граммы', 'g', 'grm'],
  l: ['л', 'л.', 'літр', 'літри', 'литр', 'литры', 'l', 'ltr'],
  ml: ['мл', 'мл.', 'мілілітр', 'миллилитр', 'ml', 'mlt'],
  m: ['м', 'м.', 'метр', 'метри', 'метры', 'пог. м', 'пог.м', 'п.м', 'п.м.', 'м.п.', 'mtr'],
  m2: ['м²', 'м2', 'м.кв', 'м.кв.', 'кв.м', 'кв.м.', 'кв. м', 'кв м', 'mtk'],
  set: ['компл', 'компл.', 'комплект', 'комплекти', 'набір', 'набор', 'set'],
  pair: ['пара', 'пари', 'пар', 'пар.', 'pair', 'pr'],
  pack: ['уп', 'уп.', 'упак', 'упак.', 'упаковка', 'упаковки', 'пач', 'пач.', 'пачка', 'pack', 'pk'],
}
const unitByWord = new Map(Object.entries(UNIT_WORDS).flatMap(([key, words]) => words.map((w) => [norm(w), key])))

/** Одиниця з клітинки → ключ (pcs, kg…), null — порожньо, undefined — невідома. units — UNITS (lib/units). */
export function unitKeyOf(raw, units) {
  const text = norm(raw)
  if (!text) return null
  for (const [key, unit] of Object.entries(units)) {
    if (text === key || text === norm(unit.short) || text === norm(unit.label) || text === norm(unit.short) + '.') return key
  }
  return unitByWord.get(text) ?? unitByWord.get(text.replace(/\.$/, '')) ?? undefined
}
