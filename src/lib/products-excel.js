/**
 * Товари ↔ Excel (SheetJS, бібліотека вантажиться лише при натисканні — окремий шматок програми).
 *
 * Вивантаження (.xlsx), аркуш «Товари», стовпці:
 *   ID · Артикул · Штрихкод (старі файли — «Код товару») · Назва · Одиниця · Ціна закупівлі · Валюта закупівлі ·
 *   Ціна продажу · Валюта продажу · Кількість (тут) · Мінімальний залишок (тут) · Характеристики (якщо є хоч в одного товару:
 *   «Назва: значення; Розділ / Назва: значення» за абеткою — вкладка «Характеристики» вікна товару)
 * Без правила «Бачити ціну закупівлі» — без двох стовпців закупівлі. Валюта — код (UAH, USD…),
 * одиниця — коротко (шт, кг…). Є фото хоч в одного товару — архів .zip: таблиця + папка «Фото»
 * (файли «<артикул>.webp», «<артикул>-2.webp»…, старі фото — .jpg; головне — перше), у таблиці стовпець «Фото» з назвами файлів.
 *
 * Завантаження (.xlsx, .xls, .csv, .zip; можна вибрати таблицю разом із фото): перший аркуш, перший рядок —
 * назви стовпців (порядок і регістр не важливі; зайві стовпці пропускаються; ID можна не заповнювати).
 * Товар знаходимо за ID → артикулом → кодом; немає — новий. Немає стовпця — це поле не змінюємо.
 * Фото товару (рішення власника 2026-11-18 — одразу з фото, а не вручную під кожен товар):
 *   стовпець «Фото» — назви файлів (з .zip або вибраних разом із таблицею) чи посилання http(s), через «;»;
 *   без стовпця — файли, названі артикулом або кодом («4820…17.jpg», «4820…17-2.jpg», «4820…17 (2).jpg»).
 *   Лише фото без таблиці — фото до наявних товарів за артикулом / кодом.
 * Товар з характеристиками (рішення власника 2026-11-22, lib/variants.js): стовпець «Товар з варіантами» — назва товару
 * без характеристик (однакова в усіх варіантах), стовпці «Характеристика: Колір», «Характеристика: Розмір»… (старі файли —
 * «Ознака: …») — значення варіанту. Кожен рядок — один варіант (свій артикул, код, ціни, фото, кількість); рядки з однаковим
 * «Товар з варіантами» — один товар. Порожньо — звичайний товар. Вивантаження пише ці стовпці, якщо такі товари є.
 */
import { BASE_CURRENCY, catalogCurrency } from '@/lib/currencies'
import { canNetwork, ownStockSight } from '@/lib/networks'
import { stockAt, minStockAt, UNITS } from '@/lib/products'
import { parseVat, vatKey } from '@/lib/vat'
import { ensureGroupPath, groupPath, groupsOf } from '@/lib/discounts'
import { MAX_PRODUCT_PHOTOS, MAX_SPECS, normalizeSpecs, sortSpecs } from '@/lib/products'
import { photoBlob } from '@/lib/photos'
import { variantGroups, optionsOf } from '@/lib/variants'
import { variantName } from '@/lib/products'
import { makeZip, readZip } from '@/lib/zip'

const loadXlsx = () => import('xlsx')

/** Стовпці файлу: key — поле, header — назва в першому рядку, aliases — інші назви при завантаженні. */
const COLUMNS = [
  { key: 'id', header: 'ID', aliases: ['id товару'] },
  // переїзд з інших програм (рішення власника 2026-11-30): назви стовпців Poster, Checkbox, Prom, Horoshop, Rozetka, 1С/BAS і російською
  { key: 'sku', header: 'Артикул', aliases: ['sku', 'артикул товару', 'артикул виробника', 'артикул продавця', 'код постачальника', 'vendor code', 'article', 'артикул (sku)', 'артикул товара'] },
  { key: 'code', header: 'Штрихкод', aliases: ['код товару', 'код', 'штрих-код', 'штрих код', 'штрихкоди', 'штрихкод товару', 'ean', 'ean-13', 'ean13', 'gtin', 'upc', 'barcode', 'barcodes', 'code', 'штрихкод (ean)', 'штрих-код товара'] },
  { key: 'name', header: 'Назва', aliases: ['назва товару', 'name', 'найменування', 'найменування товару', 'назва позиції', 'назва (укр)', 'назва товару (укр)', 'товар', 'product', 'product name', 'title', 'название', 'наименование', 'название товара', 'наименование товара'] },
  // товар з характеристиками: назва без характеристик (однакова в усіх варіантах); характеристики — стовпцями «Характеристика: …»
  { key: 'variantBase', header: 'Товар з варіантами', aliases: ['товар (без ознак)', 'товар (без характеристик)', 'модель', 'варіанти товару'], variant: true },
  // шлях групи «Напої / Пиво» (lib/discounts); яких груп немає — створюються
  { key: 'group', header: 'Група', aliases: ['група товарів', 'групи', 'категорія', 'категорія товару', 'назва групи', 'розділ', 'category', 'group', 'категория', 'группа', 'раздел'] },
  { key: 'unit', header: 'Одиниця', aliases: ['одиниця виміру', 'од.', 'од', 'од. виміру', 'unit', 'ед. изм.', 'ед.изм.', 'единица измерения', 'ед. измерения'] },
  { key: 'purchasePrice', header: 'Ціна закупівлі', aliases: ['закупівля', 'собівартість', 'ціна закупки', 'закупівельна ціна', 'вхідна ціна', 'purchase price', 'cost', 'cost price', 'себестоимость', 'закупочная цена', 'цена закупки'], purchase: true },
  { key: 'purchaseCurrency', header: 'Валюта закупівлі', aliases: ['purchase currency'], purchase: true },
  { key: 'salePrice', header: 'Ціна продажу', aliases: ['ціна', 'роздрібна ціна', 'ціна роздрібна', 'ціна з пдв', 'price', 'sale price', 'retail price', 'цена', 'цена продажи', 'розничная цена'] },
  { key: 'saleCurrency', header: 'Валюта продажу', aliases: ['валюта', 'currency', 'sale currency'] },
  { key: 'quantity', header: 'Кількість', aliases: ['кількість (тут)', 'залишок', 'залишки', 'залишок на складі', 'кількість на складі', 'quantity', 'qty', 'stock', 'in stock', 'остаток', 'остатки', 'количество'] },
  { key: 'minStock', header: 'Мінімальний залишок', aliases: ['мінімальний залишок (тут)', 'мін. залишок', 'min stock', 'минимальный остаток', 'мин. остаток'] },
  // лише для мережі-платника ПДВ (lib/vat.js): 20, 7, 14, 0 або «Без ПДВ»
  { key: 'vat', header: 'Ставка ПДВ', aliases: ['пдв', 'ставка пдв, %', 'пдв, %', 'vat', 'ндс', 'ставка ндс'], vat: true },
  // назви файлів фото (з .zip) або посилання, через «;» — головне перше
  // характеристики товару (вкладка «Характеристики»): «Назва: значення; Назва: значення»
  { key: 'specs', header: 'Характеристики', aliases: ['характеристики товару', 'властивості', 'параметри', 'specs', 'specifications'], specs: true },
  { key: 'photos', header: 'Фото', aliases: ['фото товару', 'зображення', 'картинка', 'картинки', 'посилання зображення', 'посилання на зображення', 'image', 'images', 'image url', 'photo', 'photos', 'picture', 'изображение', 'изображения'], photo: true },
]

/**
 * Характеристики → текст клітинки, за абеткою (lib/products sortSpecs): «Вага: 1300 г; Розміри / Довжина: 51 мм;
 * Розміри / Ширина: 42 мм» — розділ перед назвою через « / ».
 */
const specsText = (specs) => sortSpecs(specs ?? []).map((s) => `${s.group ? `${s.group} / ` : ''}${s.name}: ${s.value}`).join('; ')

/**
 * Текст клітинки → характеристики: пари «Назва: значення» або «Розділ / Назва: значення» через «;» (або з нового рядка);
 * назва — до першої «:», розділ — до першого « / » (з пробілами: «Висота (пружина/тарілка)» — одна назва).
 * → { specs, bad } — bad: шматки без двокрапки (пропускаються). Повтор назви в розділі — лишається перша (normalizeSpecs).
 */
function parseSpecsCell(raw) {
  const specs = []
  const bad = []
  for (const part of String(raw ?? '').split(/;|\r?\n/)) {
    const text = part.trim()
    if (!text) continue
    const i = text.indexOf(':')
    const head = i > 0 ? text.slice(0, i).trim() : ''
    const value = i > 0 ? text.slice(i + 1).trim() : ''
    const slash = head.search(/\s+\/\s+/)
    const group = slash > 0 ? head.slice(0, slash).trim() : ''
    const name = slash > 0 ? head.slice(slash).replace(/^\s+\/\s+/, '').trim() : head
    if (!name || !value) bad.push(text)
    else specs.push(group ? { group, name, value } : { name, value })
  }
  return { specs, bad }
}

const norm = (text) => String(text ?? '').trim().toLocaleLowerCase('uk').replace(/\s+/g, ' ')
/** Назва стовпця без одиниць і «_» (Prom: «Назва_позиції», «Ціна, грн», «Залишок (шт)») — лише для заголовків. */
const normHeader = (text) =>
  norm(String(text ?? '').replace(/_/g, ' ')).replace(/\s*[,(]\s*(грн|uah|₴|шт|од|%)\.?\s*\)?$/u, '').trim()
const headerKey = new Map(COLUMNS.flatMap((c) => [[normHeader(c.header), c.key], ...c.aliases.map((a) => [normHeader(a), c.key])]))
const headerOf = (h) => (attributeOf(h) ? `attr:${attributeOf(h)}` : (headerKey.get(normHeader(h)) ?? null))
/** Стовпець характеристики: «Характеристика: Колір» (або старе «Ознака: Колір») → «Колір» (інакше null). */
const ATTRIBUTE_PREFIX = 'Характеристика: '
const attributeOf = (header) => {
  const m = String(header ?? '').trim().match(/^(?:характеристика|ознака)\s*[:-]\s*(.+)$/i)
  return m ? m[1].trim() : null
}

const fileDate = () => {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const safe = (text) => String(text).replace(/[\\/:*?"<>|]+/g, ' ').trim()

const fileStem = (text) => safe(text).replace(/\s+/g, ' ').slice(0, 60).trim()

function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Вивантажити товари точки (файл зберігається одразу): без фото — .xlsx; з фото — .zip (таблиця + «Фото/»).
 * → { count, photos, missing } (missing — фото, яких немає ні на пристрої, ні на сервері / немає зв’язку)
 */
export async function exportProductsXlsx({ network, store, products: list, showPurchase, vatPayer = false }) {
  let products = list
  const XLSX = await loadXlsx()
  const groups = groupsOf(network)
  const withPhotos = products.some((p) => p.photos?.length)
  const withSpecs = products.some((p) => p.specs?.length)
  // товари з характеристиками: «Товар з варіантами» + «Характеристика: …» (усі характеристики точки, у заданому порядку)
  const vGroups = variantGroups(products)
  const attributeNames = [...new Set([...vGroups.values()].flatMap((g) => g.attributes.map((a) => a.name)))]
  // де людині видно лише «є / немає» (lib/rules stockMode) — без кількості й мінімуму
  const exact = !store || ownStockSight(network, store.id) === 'qty'
  const base = COLUMNS.filter((c) => (showPurchase || !c.purchase) && (vatPayer || !c.vat) && (withPhotos || !c.photo) && (withSpecs || !c.specs) && (vGroups.size > 0 || !c.variant) && (exact || (c.key !== 'quantity' && c.key !== 'minStock')))
  const columns = base.flatMap((c) => (c.key === 'variantBase' ? [c, ...attributeNames.map((name) => ({ key: `attr:${name}`, header: `${ATTRIBUTE_PREFIX}${name}` }))] : [c]))
  // варіанти одного товару — поруч, у порядку характеристик (S, M, L…)
  const order = new Map()
  for (const g of vGroups.values()) g.variants.forEach((p, i) => order.set(p.id, i))
  const firstIndex = new Map()
  const rank = new Map()
  products.forEach((p, i) => {
    const gid = p.variant?.groupId
    if (gid && !firstIndex.has(gid)) firstIndex.set(gid, i)
    rank.set(p.id, gid ? firstIndex.get(gid) : i)
  })
  products = [...products].sort((a, b) => rank.get(a.id) - rank.get(b.id) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  // назви файлів фото: «<артикул | код | назва>.webp» (розширення — за видом фото), далі «-2», «-3»…; головне фото — перше
  const photoFiles = new Map()
  if (withPhotos) {
    const used = new Set()
    for (const p of products) {
      if (!p.photos?.length) continue
      let stem = fileStem(p.sku || p.code || p.name) || p.id
      if (used.has(stem.toLowerCase())) stem = `${stem}-${String(p.id).slice(-6)}`
      used.add(stem.toLowerCase())
      const main = Math.min(p.mainPhoto ?? 0, p.photos.length - 1)
      const ordered = [p.photos[main], ...p.photos.filter((_, i) => i !== main)]
      const list = []
      for (const [i, ref] of ordered.entries()) {
        const blob = await photoBlob(ref)
        list.push({ blob, name: `${stem}${i ? `-${i + 1}` : ''}.${IMAGE_EXT[blob?.type] ?? 'jpg'}` })
      }
      photoFiles.set(p.id, list)
    }
  }
  const value = (p, key) => {
    switch (key) {
      case 'unit':
        return UNITS[p.unit]?.short ?? p.unit
      case 'purchasePrice':
      case 'salePrice':
        return Number(p[key] ?? 0)
      case 'purchaseCurrency':
      case 'saleCurrency':
        return p[key] || BASE_CURRENCY
      case 'quantity':
        return stockAt(p, store.id)
      case 'minStock':
        return minStockAt(p, store.id) || ''
      case 'vat':
        return vatKey(p.vat) === 'free' ? 'Без ПДВ' : Number(vatKey(p.vat))
      case 'group':
        return groupPath(groups, p.groupId)
      case 'photos':
        return (photoFiles.get(p.id) ?? []).map((f) => f.name).join('; ')
      case 'specs':
        return specsText(p.specs)
      case 'variantBase':
        return p.variant?.base ?? ''
      default:
        if (key.startsWith('attr:')) return optionsOf(p).find((o) => o.name === key.slice(5))?.value ?? ''
        return p[key] ?? ''
    }
  }
  const rows = [columns.map((c) => c.header), ...products.map((p) => columns.map((c) => value(p, c.key)))]
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  // ширина стовпців — за найдовшим значенням (не менше назви)
  sheet['!cols'] = columns.map((_, i) => ({
    wch: Math.min(60, Math.max(8, ...rows.map((r) => String(r[i] ?? '').length + 2))),
  }))
  sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: columns.length - 1 } }) }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Товари')
  const title = `Товари — ${safe(store.name)} — ${fileDate()}`
  if (!withPhotos) {
    XLSX.writeFile(book, `${title}.xlsx`, { compression: true })
    return { count: products.length, photos: 0, missing: 0 }
  }
  const files = [{ name: `${title}.xlsx`, data: new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true })) }]
  let missing = 0
  for (const list of photoFiles.values()) {
    for (const { blob, name } of list) {
      if (blob) files.push({ name: `Фото/${name}`, data: new Uint8Array(await blob.arrayBuffer()) })
      else missing++
    }
  }
  download(makeZip(files), `${title}.zip`)
  return { count: products.length, photos: files.length - 1, missing }
}

/**
 * Шаблон для заповнення: ті самі стовпці, що й у вивантаженні (без ID), і один рядок-приклад.
 */
// що писати в стовпці — у перегляді шаблону (components/template-preview.jsx)
const HINTS = {
  sku: 'Ваш внутрішній код товару (літери й цифри). Можна порожньо, можна однаковий у кількох товарів. Товар оновиться за ID чи штрихкодом, а за артикулом — якщо такий артикул лише в одного товару',
  code: 'Штрихкод з упаковки. Можна порожньо. За ним теж знаходимо товар, що вже є',
  name: 'Обов’язково. Як товар називатиметься на касі й у чеку',
  group: 'Можна порожньо. Підгрупа — через «/»: «Напої / Пиво». Нової групи немає — створиться',
  unit: 'шт, кг, г, л, мл, м, м², уп. Порожньо — шт',
  purchasePrice: 'Число, за скільки купуєте. Можна порожньо',
  purchaseCurrency: 'UAH, USD, EUR… Порожньо — гривня',
  salePrice: 'Число, за скільки продаєте',
  saleCurrency: 'UAH, USD, EUR… Порожньо — гривня',
  quantity: 'Скільки є зараз у цьому магазині чи складі. Можна порожньо',
  minStock: 'Менше цього — товар закінчується. Можна порожньо',
  vat: '20, 7, 14, 0 або «Без ПДВ»',
  photos: 'Назва файлу фото з архіву .zip або посилання; кілька — через «;». Можна порожньо',
  specs: `«Назва: значення», кілька — через «;»: «Бренд: Bosch; Вага: 1,2 кг». Розділ — перед назвою через « / »: «Розміри / Ширина: 42 мм». До ${MAX_SPECS}. Порожньо — без характеристик`,
  variantBase: 'Для товару з характеристиками: назва без кольору й розміру, однакова в усіх варіантах; значення — у стовпцях «Характеристика: …». Звичайний товар — порожньо',
}

/** Шаблон товарів (lib/excel-template): стовпці як у вивантаженні, рядок-приклад і підказки. */
export function productsTemplate({ network, showPurchase, vatPayer = false }) {
  const columns = COLUMNS.filter((c) => c.key !== 'id' && (showPurchase || !c.purchase) && (vatPayer || !c.vat))
  const sample = {
    sku: '4820000000017',
    code: '',
    name: 'Молоко 2,5% 900 г',
    group: groupsOf(network)[0]?.name ?? 'Молочне',
    unit: 'шт',
    purchasePrice: 35,
    purchaseCurrency: BASE_CURRENCY,
    salePrice: 46,
    saleCurrency: BASE_CURRENCY,
    quantity: 20,
    minStock: 5,
    vat: 20,
    specs: 'Виробник: Галичина; Склад / Жирність: 2,5 %',
    photos: '4820000000017.jpg',
  }
  return {
    title: 'Шаблон товарів',
    sheet: 'Товари',
    fileName: 'Шаблон товарів EBox.xlsx',
    columns: columns.map((c) => ({ key: c.key, header: c.header, sample: sample[c.key] ?? '', hint: HINTS[c.key] ?? '', required: c.key === 'name' })),
  }
}

const unitKey = (raw) => {
  const text = norm(raw)
  if (!text) return null
  for (const [key, unit] of Object.entries(UNITS)) {
    if (text === key || text === norm(unit.short) || text === norm(unit.label) || text === norm(unit.short) + '.') return key
  }
  return undefined
}

// знаки поширених валют → код
const SIGNS = { $: 'USD', '€': 'EUR', '£': 'GBP', 'ZŁ': 'PLN', '¥': 'JPY', '₿': 'BTC' }

/**
 * Валюта з клітинки → { code, add }: є в мережі — її код; немає, але є в списку валют (USD, EUR, BTC…) —
 * код і add: true (додамо в «Валюти» мережі з офіційним курсом). Невідома — undefined; порожньо — null.
 */
const currencyCode = (raw, network) => {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const upper = text.toUpperCase()
  if (['UAH', 'ГРН', '₴', 'ГРН.'].includes(upper)) return { code: BASE_CURRENCY, add: false }
  const found = (network.currencies ?? []).find((c) => c.code.toUpperCase() === upper || c.symbol === text)
  if (found) return { code: found.code, add: false }
  const code = SIGNS[upper] ?? upper
  return catalogCurrency(code) ? { code, add: true } : undefined
}

const numberText = (raw) => {
  if (raw === null || raw === undefined) return ''
  if (typeof raw === 'number') return String(raw)
  return String(raw).trim().replace(/\s/g, '').replace(/[₴$€]|грн\.?/gi, '')
}
const isNumber = (text) => text === '' || /^\d+([.,]\d+)?$/.test(text)

/* ---------- фото під час завантаження ---------- */

const TABLE_RE = /\.(xlsx|xls|csv)$/i
const IMAGE_RE = /\.(jpe?g|png|webp|gif)$/i
const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
const IMAGE_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }
const baseName = (path) => String(path).split(/[\\/]/).pop()
const stemOf = (name) => name.replace(/\.[^.]+$/, '')
const isUrl = (text) => /^https?:\/\//i.test(text)

/**
 * Вибрані файли → { table: File | null, images: Map(назва файлу → { name, load }) }.
 * .zip розпаковується (фото — лише коли знадобляться); службові файли (__MACOSX, «~$…») пропускаються.
 */
async function collectFiles(files) {
  let table = null
  const images = new Map()
  const addImage = (name, load) => {
    const key = norm(name)
    if (!images.has(key)) images.set(key, { name, load })
  }
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      for (const entry of readZip(await file.arrayBuffer())) {
        const name = baseName(entry.name)
        if (!name || name.startsWith('.') || name.startsWith('~$') || entry.name.includes('__MACOSX')) continue
        if (TABLE_RE.test(name)) {
          if (!table) table = new File([await entry.bytes()], name)
        } else if (IMAGE_RE.test(name)) {
          const type = IMAGE_MIME[name.split('.').pop().toLowerCase()]
          addImage(name, async () => new File([await entry.bytes()], name, { type }))
        }
      }
    } else if (TABLE_RE.test(file.name)) {
      if (!table) table = file
    } else if (IMAGE_RE.test(file.name) || file.type.startsWith('image/')) {
      addImage(file.name, async () => file)
    }
  }
  return { table, images }
}

/** Фото, названі артикулом / кодом: «K.jpg», «K-2.jpg», «K_2.jpg», «K (2).jpg» → [{ name, load }] (головне перше). */
function photosByKey(images, keys) {
  if (!images.size) return []
  const byStem = new Map()
  for (const image of images.values()) {
    const stem = norm(stemOf(image.name))
    if (!byStem.has(stem)) byStem.set(stem, image)
  }
  for (const raw of keys) {
    const key = norm(raw)
    if (!key) continue
    const found = []
    if (byStem.has(key)) found.push(byStem.get(key))
    for (let n = 1; n <= MAX_PRODUCT_PHOTOS + 1 && found.length < MAX_PRODUCT_PHOTOS; n++) {
      const image = byStem.get(`${key}-${n}`) ?? byStem.get(`${key}_${n}`) ?? byStem.get(`${key} (${n})`)
      if (image && !found.includes(image)) found.push(image)
    }
    if (found.length) return found
  }
  return []
}

/** Клітинка «Фото» → { sources, missing }: назви файлів (з розширенням чи без) або посилання, через «;» / новий рядок / кому. */
function photosFromCell(text, images) {
  const tokens = String(text)
    .split(/[;\n]+/)
    .flatMap((part) => (isUrl(part.trim()) ? [part] : part.split(',')))
    .map((t) => t.trim())
    .filter(Boolean)
  const sources = []
  const missing = []
  for (const token of tokens) {
    if (isUrl(token)) {
      sources.push({ url: token, name: token })
      continue
    }
    const key = norm(baseName(token))
    const image = images.get(key) ?? ['jpg', 'jpeg', 'png', 'webp'].map((ext) => images.get(`${key}.${ext}`)).find(Boolean)
    if (image) sources.push(image)
    else missing.push(token)
  }
  return { sources: sources.slice(0, MAX_PRODUCT_PHOTOS), missing }
}

/**
 * Прочитати вибрані файли (таблиця .xlsx / .xls / .csv, архів .zip, фото) →
 *   { items, errors, warnings, total, newCurrencies, photoCount, tableName, photosOnly? }:
 *   items    — [{ row, id?, card, quantity?, minStock?, action: 'add' | 'update', existing?, name, photoSources? }]
 *              existing — товар, що вже є (за ID / артикулом / кодом): { name, sku, code, salePrice, saleCurrency }
 *   errors   — [{ row, message, name?, sku?, code? }] (рядки з помилкою не завантажуються; повтор артикулу чи коду
 *              в тому ж файлі — теж помилка, щоб не вийшло двох однакових товарів)
 *   warnings — [текст] (фото не знайдено — товар завантажиться без нових фото)
 */
export async function parseProductsFiles(files, ctx, { onProgress, signal } = {}) {
  onProgress?.({ stage: 'read' })
  const { table, images } = await collectFiles(files)
  if (signal?.aborted) throw abortError()
  if (!table) {
    if (!images.size) throw new Error('Не знайдено таблиці (.xlsx, .xls, .csv) чи фото')
    return photosOnly(images, ctx)
  }
  const parsed = await parseProductsFile(table, ctx, images, { onProgress, signal })
  return { ...parsed, tableName: table.name }
}

/** Скасували (закрили вікно, поки файл читався) — ця помилка не показується. */
const abortError = () => Object.assign(new Error('Скасовано'), { name: 'AbortError' })

/** Віддати хід інтерфейсу між частинами рядків (вікно живе, лічильник оновлюється). */
// звичайне завдання через MessageChannel: без затримки таймера (setTimeout після кількох вкладених викликів чекає ≥4 мс) і без
// переваги над іншими завданнями (scheduler.yield ставить продовження поперед таймерів і перемальовування — вікно завмирало)
const uiChannel = typeof MessageChannel === 'undefined' ? null : new MessageChannel()
const uiWaiting = []
if (uiChannel) uiChannel.port1.onmessage = () => uiWaiting.shift()?.()
const yieldToUi = () =>
  new Promise((resolve) => {
    if (!uiChannel) return setTimeout(resolve, 0)
    uiWaiting.push(resolve)
    uiChannel.port2.postMessage(0)
  })
/** Розбір рядків — не довше SLICE_MS поспіль; прочитані рядки у вікні — не частіше ніж раз на SHOW_MS. */
const SLICE_MS = 12
const SHOW_MS = 400

/** Лише фото, без таблиці: до наявних товарів мережі за артикулом / кодом. */
function photosOnly(images, { network, products }) {
  const items = []
  const used = new Set()
  products
    .filter((p) => p.networkId === network.id)
    .forEach((p, index) => {
      const sources = photosByKey(images, [p.sku, p.code])
      if (!sources.length) return
      sources.forEach((s) => used.add(s))
      items.push({
        row: index + 1,
        id: p.id,
        name: p.name,
        action: 'update',
        existing: { name: p.name, sku: p.sku ?? '', code: p.code ?? '', salePrice: p.salePrice, saleCurrency: p.saleCurrency },
        card: {
          name: p.name,
          sku: p.sku ?? '',
          code: p.code ?? '',
          unit: p.unit,
          purchaseCurrency: p.purchaseCurrency,
          salePrice: String(p.salePrice ?? ''),
          saleCurrency: p.saleCurrency,
        },
        photoSources: sources,
      })
    })
  const unused = [...images.values()].filter((i) => !used.has(i)).map((i) => i.name)
  return {
    items,
    errors: [],
    warnings: unused.length
      ? [`Не знайшли товару з таким артикулом чи кодом для ${unused.length} фото: ${unused.slice(0, 10).join(', ')}${unused.length > 10 ? '…' : ''}`]
      : [],
    total: images.size,
    newCurrencies: [],
    photoCount: items.reduce((sum, i) => sum + i.photoSources.length, 0),
    photosOnly: true,
  }
}

/** .csv → текст: UTF-8 (з позначкою чи без) або Windows-1251 (старий Excel); кирилиця не ламається. */
async function csvText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

/**
 * Таблиця → рядки для перевірки. Великі файли (тисячі товарів) — шматками за часом (SLICE_MS), прочитане — onProgress
 * ({ stage: 'rows', items, errors, done, total }) — вікно показує вже прочитані рядки й лічильник (рішення власника
 * 2026-11-27: вікно відкривається одразу, товари підвантажуються, а не «чекаємо все»). signal — скасувати.
 */
/**
 * Таблиця → рядки (масиви клітинок) у фоновому потоці (lib/xlsx-worker.js): розбір великого файлу не зупиняє вікна й
 * таблиці (рішення власника 2026-12-04). Немає потоків (старий браузер) — тут, як раніше. signal — зупинити потік.
 */
async function readSheetRows(file, signal) {
  const csv = /\.csv$/i.test(file.name)
  // CSV — як текст (raw): «99,50» інакше стає 9950 (кома — як роздільник тисяч); числа з комою розбирає numberText
  const input = csv ? { csv: await csvText(file) } : { buffer: await file.arrayBuffer() }
  if (signal?.aborted) throw abortError()
  let worker = null
  try {
    worker = typeof Worker === 'undefined' ? null : new Worker(new URL('./xlsx-worker.js', import.meta.url), { type: 'module' })
  } catch {
    worker = null
  }
  if (worker) {
    try {
      return await new Promise((resolve, reject) => {
        const stop = () => reject(abortError())
        signal?.addEventListener('abort', stop, { once: true })
        worker.onmessage = ({ data }) => {
          signal?.removeEventListener('abort', stop)
          if (data.error) reject(new Error(data.error))
          else resolve(data.rows)
        }
        worker.onerror = (event) => {
          event.preventDefault?.()
          signal?.removeEventListener('abort', stop)
          reject(Object.assign(new Error('worker'), { worker: true }))
        }
        worker.postMessage({ id: 1, ...input }, input.buffer ? [input.buffer] : [])
      })
    } catch (err) {
      // потік не запустився — читаємо тут; інші помилки (файл пошкоджений, скасували) — як є
      if (!err?.worker) throw err
      if (input.buffer) input.buffer = await file.arrayBuffer() // буфер уже передано в потік — читаємо ще раз
    } finally {
      worker.terminate()
    }
  }
  const XLSX = await loadXlsx()
  const book = csv ? XLSX.read(input.csv, { type: 'string', raw: true }) : XLSX.read(input.buffer, { type: 'array', dense: true })
  const sheet = book.Sheets[book.SheetNames[0]]
  if (!sheet) throw new Error('У файлі немає аркушів')
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false })
}

async function parseProductsFile(file, { network, products, showPurchase }, images = new Map(), { onProgress, signal } = {}) {
  const rows = await readSheetRows(file, signal)
  if (signal?.aborted) throw abortError()
  onProgress?.({ stage: 'rows', items: [], errors: [], done: 0, total: Math.max(0, rows.length - 1) })
  if (rows.length === 0) throw new Error('Файл порожній')
  // рядок заголовків — перший із «Назва» / «Артикул» / «Штрихкод» / «ID» серед перших 15 (вивантаження інших програм
  // часто мають над таблицею назву звіту, дату, магазин)
  const KEYS = ['name', 'id', 'sku', 'code']
  const headerAt = rows.slice(0, 15).findIndex((r) => r.map(headerOf).some((k) => KEYS.includes(k)))
  if (headerAt === -1) throw new Error('Не знайдено стовпців «Назва», «Артикул», «Штрихкод» або «ID» у перших рядках')
  const header = rows[headerAt].map(headerOf)
  const attributeColumns = rows[headerAt].map((h, i) => ({ name: attributeOf(h), i })).filter((c) => c.name)
  const has = (key) => header.includes(key) && (showPurchase || !COLUMNS.find((c) => c.key === key)?.purchase)

  const inNetwork = products.filter((p) => p.networkId === network.id)
  const lower = (t) => norm(t)
  // покажчики товарів мережі за ID / артикулом / кодом — один раз (раніше кожен рядок перебирав усі товари:
  // 6 500 рядків × 6 500 товарів — десятки секунд до відкриття вікна)
  const byId = new Map()
  const bySku = new Map()
  const byCode = new Map()
  for (const p of inNetwork) {
    byId.set(p.id, p)
    const s = lower(p.sku)
    const c = lower(p.code)
    // артикул може повторюватись (рішення власника 2026-11-29): null — у кількох товарів, за ним товар не шукаємо
    if (s) bySku.set(s, bySku.has(s) ? null : p)
    if (c && !byCode.has(c)) byCode.set(c, p)
  }
  // група з файлу: чи створиться нова — один раз на шлях
  const groupCreates = new Map()
  const items = []
  const errors = []
  const warnings = []
  // валюти зі списку, яких ще немає в мережі — додамо перед товарами
  const newCurrencies = new Set()
  const mayAddCurrency = canNetwork(network, 'currencies')
  // групи: нових (яких немає в мережі) — лише з правом «Групи товарів і знижки»
  const mayAddGroups = canNetwork(network, 'productGroups')
  const groups = groupsOf(network)
  // артикули й коди рядків, що вже завантажаться: повтор у тому ж файлі — помилка рядка (інакше два однакові товари)
  const seen = new Map()

  const columnOf = new Map(header.map((key, i) => [key, i]).filter(([key]) => key).reverse())
  const body = rows.slice(headerAt + 1)
  // розбір шматками за часом (не довше SLICE_MS поспіль — вікна й прокрутка не завмирають), прочитане показуємо не частіше
  // ніж раз на SHOW_MS (кожен показ перемальовує таблицю) — рішення власника 2026-12-04: «чтобы программа не лагала»
  let sliceAt = performance.now()
  let shownAt = sliceAt
  for (let index = 0; index < body.length; index++) {
    if (performance.now() - sliceAt > SLICE_MS) {
      if (performance.now() - shownAt > SHOW_MS) {
        onProgress?.({ stage: 'rows', items: items.slice(), errors: errors.slice(), done: index, total: body.length })
        shownAt = performance.now()
      }
      await yieldToUi()
      if (signal?.aborted) throw abortError()
      sliceAt = performance.now()
    }
    parseRow(body[index], index)
  }

  function parseRow(cells, index) {
    const row = headerAt + index + 2 // номер рядка як в Excel
    const get = (key) => {
      const i = columnOf.get(key)
      return i === undefined ? undefined : cells[i]
    }
    if (cells.every((c) => String(c ?? '').trim() === '')) return
    const problems = []
    const id = String(get('id') ?? '').trim() || null
    const sku = String(get('sku') ?? '').trim()
    const code = String(get('code') ?? '').trim()
    // ID → штрихкод (унікальний) → артикул, лише якщо він в одного товару
    const exact = (id && byId.get(id)) || (code && byCode.get(lower(code))) || (sku && bySku.get(lower(sku))) || null
    // навхрест: код постачальника в одному файлі — «Артикул», а в EBox він записаний у «Штрихкод» (чи навпаки).
    // Такий товар теж той самий — не дублюємо; його артикул і штрихкод лишаються як були
    const crossMatch = !exact && ((sku && byCode.get(lower(sku))) || (code && bySku.get(lower(code))) || null)
    const current = exact || crossMatch || null
    // ID не з EBox (файл з іншої програми, «1», «2»…) — не заважає: шукаємо за артикулом / кодом,
    // не знайшли — новий товар

    // варіант товару: «Товар з варіантами» + значення характеристик; назва порожня — «Товар (Колір Розмір)»
    const variantBase = has('variantBase') ? String(get('variantBase') ?? '').trim() : ''
    const options = variantBase
      ? attributeColumns.map((c) => ({ name: c.name, value: String(cells[c.i] ?? '').trim() })).filter((o) => o.value)
      : []
    if (variantBase && !options.length) problems.push('товар з варіантами — заповніть хоч одну характеристику («Характеристика: …»)')
    const variantKey = variantBase && `variant:${lower(variantBase)}|${options.map((o) => lower(o.value)).join('|')}`
    if (variantKey && seen.has(variantKey)) problems.push(`такий самий варіант, як у рядку ${seen.get(variantKey)}`)
    const nameCell = has('name') ? String(get('name') ?? '').trim() : ''
    const name = nameCell || (variantBase ? variantName(variantBase, options) : (current?.name ?? ''))
    if (!name) problems.push('немає назви')
    const codeKey = code && `code:${lower(code)}`
    // артикул у кількох рядках — можна (кілька товарів); штрихкод — ні; той самий наявний товар двічі — ні
    const sameKey = current && `id:${current.id}`
    if (codeKey && seen.has(codeKey)) problems.push(`такий самий штрихкод, як у рядку ${seen.get(codeKey)}`)
    else if (sameKey && seen.has(sameKey)) problems.push(`той самий товар, що й у рядку ${seen.get(sameKey)}`)

    let unit = current?.unit ?? 'pcs'
    if (has('unit')) {
      const key = unitKey(get('unit'))
      if (key === undefined) problems.push(`невідома одиниця «${get('unit')}» (можна: ${Object.values(UNITS).map((u) => u.short).join(', ')})`)
      else if (key) unit = key
    }

    const money = (key) => {
      if (!has(key)) return undefined
      const text = numberText(get(key))
      if (!isNumber(text)) problems.push(`«${COLUMNS.find((c) => c.key === key).header}»: не число («${get(key)}»)`)
      return text
    }
    const currency = (key, fallback) => {
      if (!has(key)) return fallback
      const found = currencyCode(get(key), network)
      if (found === undefined) {
        problems.push(`невідома валюта «${get(key)}» — такої немає в списку валют`)
        return fallback || BASE_CURRENCY
      }
      if (found?.add) {
        // немає в мережі — додамо сама (потрібне право «Валюти»)
        if (!mayAddCurrency) problems.push(`валюти ${found.code} немає в мережі, а додавати валюти ви не можете`)
        else newCurrencies.add(found.code)
      }
      return found?.code || fallback || BASE_CURRENCY
    }
    const purchasePrice = money('purchasePrice')
    const salePrice = money('salePrice')
    // валюти — ДО перевірки помилок (невідома валюта — помилка рядка, а не тихо гривня)
    const purchaseCurrency = currency('purchaseCurrency', current?.purchaseCurrency)
    const saleCurrency = currency('saleCurrency', current?.saleCurrency)
    const quantity = has('quantity') ? numberText(get('quantity')) : undefined
    if (quantity !== undefined && !isNumber(quantity)) problems.push(`«Кількість»: не число («${get('quantity')}»)`)
    const minStock = has('minStock') ? numberText(get('minStock')) : undefined
    if (minStock !== undefined && !isNumber(minStock)) problems.push(`«Мінімальний залишок»: не число («${get('minStock')}»)`)
    let vat
    if (has('vat') && String(get('vat') ?? '').trim() !== '') {
      vat = parseVat(get('vat'))
      if (!vat) problems.push(`«Ставка ПДВ»: невідома ставка «${get('vat')}» (можна: 20, 7, 14, 0, Без ПДВ)`)
    }

    // група: порожня клітинка — без групи; немає стовпця — як була
    const groupText = has('group') ? String(get('group') ?? '').trim() : undefined
    if (groupText && !mayAddGroups && !groupCreates.has(groupText)) groupCreates.set(groupText, ensureGroupPath(groups, groupText).created > 0)
    if (groupText && !mayAddGroups && groupCreates.get(groupText)) {
      problems.push(`групи «${groupText}» немає, а створювати групи ви не можете`)
    }

    // характеристики: є стовпець — замінюють старі (порожня клітинка — без характеристик); немає — як були
    let specs
    if (has('specs')) {
      const parsed = parseSpecsCell(get('specs'))
      if (parsed.bad.length) {
        warnings.push(`Рядок ${row}: у «Характеристиках» немає «Назва: значення» — пропущено ${parsed.bad.slice(0, 3).map((b) => `«${b}»`).join(', ')}${parsed.bad.length > 3 ? '…' : ''}`)
      }
      if (parsed.specs.length > MAX_SPECS) warnings.push(`Рядок ${row}: характеристик ${parsed.specs.length} — збережуться перші ${MAX_SPECS}`)
      specs = normalizeSpecs(parsed.specs)
    }

    if (problems.length) {
      // name / sku / code — щоб рядок з помилкою було видно в таблиці перевірки
      errors.push({ row, message: [...new Set(problems)].join('; '), name, sku, code })
      return
    }
    if (sameKey) seen.set(sameKey, row)
    if (codeKey) seen.set(codeKey, row)
    if (variantKey) seen.set(variantKey, row)

    // фото: стовпець «Фото» (файли / посилання); порожньо чи немає стовпця — файли, названі артикулом або кодом
    const photoCell = header.includes('photos') ? String(get('photos') ?? '').trim() : ''
    let photoSources = []
    if (photoCell) {
      const { sources, missing } = photosFromCell(photoCell, images)
      photoSources = sources
      if (missing.length) warnings.push(`Рядок ${row}: немає файлу фото ${missing.map((m) => `«${m}»`).join(', ')}`)
    } else {
      photoSources = photosByKey(images, [sku, code, current?.sku, current?.code])
    }
    items.push({
      row,
      id: current?.id ?? null,
      name,
      action: current ? 'update' : 'add',
      // товар, який уже є (той самий ID, артикул чи код), — у таблиці перевірки: «Замінити» чи «Пропустити»
      existing: current
        ? { name: current.name, sku: current.sku ?? '', code: current.code ?? '', salePrice: current.salePrice, saleCurrency: current.saleCurrency }
        : null,
      card: {
        name,
        sku: has('sku') && !crossMatch ? sku : (current?.sku ?? ''),
        code: has('code') && !crossMatch ? code : (current?.code ?? ''),
        unit,
        purchasePrice: purchasePrice ?? (current ? undefined : ''),
        purchaseCurrency,
        salePrice: salePrice ?? (current ? String(current.salePrice ?? '') : ''),
        saleCurrency,
        ...(vat ? { vat } : {}),
        ...(groupText !== undefined ? { groupPath: groupText } : {}),
        ...(specs !== undefined ? { specs } : {}),
        ...(variantBase ? { variantInfo: { base: variantBase, options } } : {}),
      },
      quantity: quantity === '' ? undefined : quantity,
      minStock,
      ...(photoSources.length ? { photoSources } : {}),
    })
  }

  // характеристики кожного товару — у порядку стовпців, значення — як уперше трапились у файлі (S, M, L…)
  const attributesOf = new Map()
  for (const item of items) {
    const info = item.card.variantInfo
    if (!info) continue
    const key = lower(info.base)
    if (!attributesOf.has(key)) attributesOf.set(key, attributeColumns.map((c) => ({ name: c.name, values: [] })))
    const list = attributesOf.get(key)
    for (const o of info.options) {
      const a = list.find((x) => x.name === o.name)
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
    info.attributes = list
  }
  for (const list of attributesOf.values()) list.splice(0, list.length, ...list.filter((a) => a.values.length))

  // валюта лише з рядків, що завантажаться (рядок з помилкою — не додає валюту)
  const used = new Set(items.flatMap((i) => [i.card.purchaseCurrency, i.card.saleCurrency]))
  return {
    items,
    errors,
    warnings,
    total: rows.length - 1,
    newCurrencies: [...newCurrencies].filter((code) => used.has(code)),
    photoCount: items.reduce((sum, i) => sum + (i.photoSources?.length ?? 0), 0),
  }
}
