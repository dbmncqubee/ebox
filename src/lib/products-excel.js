/**
 * Товари ↔ Excel (SheetJS, бібліотека вантажиться лише при натисканні — окремий шматок програми).
 *
 * Вивантаження (.xlsx), аркуш «Товари», стовпці:
 *   ID · Артикул · Штрихкод (старі файли — «Код товару») · Назва · Одиниця · Ціна закупівлі · Валюта закупівлі ·
 *   Ціна продажу · Валюта продажу · Кількість (тут) · Мінімальний залишок (тут) · Код УКТЗЕД · Характеристики (якщо є хоч в одного товару:
 *   «Назва: значення; Розділ / Назва: значення» за абеткою — вкладка «Характеристики» вікна товару)
 * Без правила «Бачити ціну закупівлі» — без двох стовпців закупівлі. Валюта — код (UAH, USD…),
 * одиниця — коротко (шт, кг…). Є фото хоч в одного товару — архів .zip: таблиця + папка «Фото»
 * (файли «<артикул>.webp», «<артикул>-2.webp»…, старі фото — .jpg; головне — перше), у таблиці стовпець «Фото» з назвами файлів.
 *
 * Завантаження (.xlsx, .xls, .csv, .zip; можна вибрати таблицю разом із фото): перший аркуш, перший рядок —
 * назви стовпців (порядок і регістр не важливі; зайві стовпці пропускаються; ID можна не заповнювати).
 * Товар знаходимо за ID → штрихкодом (і додатковим) → артикулом; немає — новий. Немає стовпця — це поле не змінюємо;
 * порожня клітинка в товару, що вже є, — теж не змінюємо (ціна не стає 0, штрихкод і артикул не стираються); у нового — порожньо.
 * Кілька штрихкодів в одній клітинці («4820…17, 4820…24») — перший головний, решта — додаткові (до наявних, без повторів).
 * Код УКТЗЕД — 4–10 цифр; ставку ПДВ, яку визначає код (алкоголь, тютюн, зерно), бере з коду, а не зі стовпця «ПДВ».
 * Фото товару (рішення власника 2026-11-18 — одразу з фото, а не вручную під кожен товар):
 *   стовпець «Фото» — назви файлів (з .zip або вибраних разом із таблицею) чи посилання http(s), через «;»;
 *   без стовпця — файли, названі артикулом або кодом («4820…17.jpg», «4820…17-2.jpg», «4820…17 (2).jpg»).
 *   Лише фото без таблиці — фото до наявних товарів за артикулом / кодом.
 * Товар з варіантами (власник 2026-12-16, lib/variants): кожен варіант — свій рядок зі своїми кодами, ціною, залишком, УКТЗЕД,
 * характеристиками й «Фото»; «Назва» — спільна назва товару, а що відрізняє варіант — у стовпцях «Варіант: Колір»,
 * «Варіант: Розмір»… (будь-які; у файлі — лише якщо такі товари є). «Загальне фото» — спільні фото товару. Рядки з однаковою
 * «Назвою» і заповненими «Варіант: …» — один товар. Варіант, що вже є, знаходимо за ID → штрихкодом → назвою й значеннями → артикулом.
 * Файл без цих стовпців завантажується, як звичайний: варіанти лишаються варіантами зі своєю назвою.
 */
import { BASE_CURRENCY, catalogCurrency } from '@/lib/currencies'
import { canNetwork, ownStockSight } from '@/lib/networks'
import { stockAt, minStockAt, UNITS } from '@/lib/products'
import { parseVat, vatKey } from '@/lib/vat'
import { uktzedDigits, vatByCode } from '@/lib/excise'
import { qtyError } from '@/lib/units'
import { ensureGroupPath, groupPath, groupsOf } from '@/lib/discounts'
import { MAX_PRODUCT_PHOTOS, MAX_SPECS, normalizeSpecs, sortSpecs } from '@/lib/products'
import { photoBlobs } from '@/lib/photos'
import { makeZip, readZip } from '@/lib/zip'
import { abortError, download, readSheetRows, saveXlsx, writeXlsx } from '@/lib/xlsx-file'
// стовпці файлу ↔ поля (і впізнавання стовпців Checkbox, Prom, 1С…) — lib/products-columns
import { COLUMNS, detectColumns, isBarcode, unitKeyOf, VARIANT_HEADER, variantNameOf } from '@/lib/products-columns'
import { baseName as productBase, collapseVariants, isVariant, labelOf, MAX_OPTIONS, normalizeOptions, optionsKey, optionsOf, ownPhotosOf, variantGroups, variantName } from '@/lib/variants'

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
const fileDate = () => {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const safe = (text) => String(text).replace(/[\\/:*?"<>|]+/g, ' ').trim()

/** Загальні фото товару з варіантами (variantGroups). */
const commonOf = (group) => group.variants[0].variant.common
// без «,» і «;»: у комірці «Фото» ними розділяють кілька файлів («Футболка базова, білий, L» — це не три фото)
const fileStem = (text) => safe(text).replace(/[,;\s]+/g, ' ').slice(0, 60).trim()

/**
 * Вивантажити товари точки (файл зберігається одразу): без фото — .xlsx; з фото — .zip (таблиця + «Фото/»).
 * → { count, photos, missing } (missing — фото, яких немає ні на пристрої, ні на сервері / немає зв’язку)
 */
export async function exportProductsXlsx({ network, store, products: list, showPurchase, vatPayer = false }) {
  const groups = groupsOf(network)
  // варіанти одного товару — поруч і за порядком; їхні характеристики — стовпцями «Варіант: …» після «Назви»
  const sets = variantGroups(list)
  const products = collapseVariants(list, sets).flatMap((x) => (x.group ? x.matches : [x]))
  const optionNames = [...new Map([...sets.values()].flatMap((g) => g.names).map((name) => [norm(name), name])).values()]
  const withPhotos = products.some((p) => p.photos?.length)
  const withSpecs = products.some((p) => p.specs?.length)
  // де людині видно лише «є / немає» (lib/rules stockMode) — без кількості й мінімуму
  const exact = !store || ownStockSight(network, store.id) === 'qty'
  const columns = COLUMNS.filter((c) => (showPurchase || !c.purchase) && (vatPayer || !c.vat) && (withPhotos || !c.photo) && (withSpecs || !c.specs) && (exact || (c.key !== 'quantity' && c.key !== 'minStock')) && (c.key !== 'commonPhotos' || [...sets.values()].some((g) => commonOf(g).length))).flatMap((c) =>
    c.key === 'name' ? [c, ...optionNames.map((name) => ({ key: `variant:${name}`, header: `${VARIANT_HEADER}${name}` }))] : [c]
  )
  // назви файлів фото: «<артикул | код | назва>.webp» (розширення — за видом фото), далі «-2», «-3»…; головне фото — перше
  const photoFiles = new Map()
  if (withPhotos) {
    // усі фото — одним заходом (пачками з пристрою, з сервера паралельно), а не по одному
    const blobs = await photoBlobs(products.flatMap((p) => p.photos ?? []))
    const used = new Set()
    const addFiles = (key, title, photos, mainPhoto) => {
      if (!photos.length) return
      let stem = fileStem(title) || key
      if (used.has(stem.toLowerCase())) stem = `${stem}-${String(key).slice(-6)}`
      used.add(stem.toLowerCase())
      const main = Math.min(mainPhoto ?? 0, photos.length - 1)
      const ordered = [photos[main], ...photos.filter((_, i) => i !== main)]
      const files = []
      for (const [i, ref] of ordered.entries()) {
        const blob = blobs.get(ref) ?? null
        files.push({ blob, name: `${stem}${i ? `-${i + 1}` : ''}.${IMAGE_EXT[blob?.type] ?? 'jpg'}` })
      }
      photoFiles.set(key, files)
    }
    // загальні фото — один раз на товар, названі його назвою; у варіанта — лише свої
    for (const g of sets.values()) addFiles(g.key, g.base, commonOf(g), g.variants[0].variant.commonMain)
    for (const p of products) addFiles(p.id, p.sku || p.code || p.name, ownPhotosOf(p), p.mainPhoto)
  }
  const value = (p, key) => {
    const option = variantNameOf(key)
    if (option) return optionsOf(p).find((o) => norm(o.name) === norm(option))?.value ?? ''
    switch (key) {
      case 'name':
        return productBase(p)
      case 'commonPhotos':
        return isVariant(p) ? (photoFiles.get(sets.get(p.variant.groupId).key) ?? []).map((f) => f.name).join('; ') : ''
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
      default:
        return p[key] ?? ''
    }
  }
  const rows = [columns.map((c) => c.header), ...products.map((p) => columns.map((c) => value(p, c.key)))]
  // таблиця — у фоновому потоці (lib/xlsx-file): тисячі товарів не зупиняють вікна
  const table = { rows, sheet: 'Товари', widths: 'auto', filter: true }
  const title = `Товари — ${safe(store.name)} — ${fileDate()}`
  if (!withPhotos) {
    await saveXlsx(table, `${title}.xlsx`)
    return { count: products.length, photos: 0, missing: 0 }
  }
  const files = [{ name: `${title}.xlsx`, data: await writeXlsx(table) }]
  let missing = 0
  for (const list of photoFiles.values()) {
    for (const { blob, name } of list) {
      if (blob) files.push({ name: `Фото/${name}`, data: new Uint8Array(await blob.arrayBuffer()) })
      else missing++
    }
  }
  download(await makeZip(files), `${title}.zip`)
  return { count: products.length, photos: files.length - 1, missing }
}

/** Картинка-приклад для архіву шаблону: світлий квадрат з назвою файлу (JPEG / PNG). */
async function sampleImage(text, type) {
  const size = 480
  const canvas = typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width: size, height: size }) : new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e8f0ff'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = '#2457e6'
  ctx.font = '600 30px Inter, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(text, size / 2, size / 2)
  const blob = canvas.convertToBlob ? await canvas.convertToBlob({ type, quality: 0.85 }) : await new Promise((resolve) => canvas.toBlob(resolve, type, 0.85))
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * «Приклад архіву .zip» у вікні шаблону: рівно те, що на схемі (template.archive) — «товари.xlsx» (стовпці шаблону, рядок 2 —
 * молоко зі шляхами фото в «Фото», рядок 3 — кефір без «Фото», його фото названо артикулом) і папка «фото/» з картинками.
 * Розпакували, поклали свої товари й фото, стиснули назад — і «Завантажити з Excel».
 */
export async function downloadTemplateArchive(template) {
  const { archive, columns } = template
  const kefir = { sku: 'KF-1', code: '', name: 'Кефір 1% 900 г', salePrice: 39, purchasePrice: 30, quantity: 12, photos: '' }
  const rows = [columns.map((c) => c.header), columns.map((c) => c.sample ?? ''), columns.map((c) => (c.key in kefir ? kefir[c.key] : (c.sample ?? '')))]
  const files = [{ name: archive.table, data: await writeXlsx({ rows, sheet: template.sheet, widths: 'auto' }) }]
  for (const f of archive.files) {
    const type = /\.png$/i.test(f.name) ? 'image/png' : 'image/jpeg'
    files.push({ name: `${archive.folder}/${f.name}`, data: await sampleImage(f.name, type) })
  }
  download(await makeZip(files), archive.zip)
}

/** Папка з фото в архіві шаблону (інша назва теж підійде — фото шукаємо за назвою файлу). */
const PHOTO_FOLDER = 'фото'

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
  vat: '20, 7, 14, 0 або «Без ПДВ». Алкоголю, тютюну й зерну ставку дає код УКТЗЕД',
  uktzed: 'З накладної постачальника, 10 цифр. Для алкоголю, пива й тютюну — обов’язково. Можна порожньо',
  photos: 'Шлях до фото в архіві .zip — «фото/4820000000017.jpg» — або посилання https://…; кілька — через «;», головне перше. Порожньо — шукаємо в архіві фото, назване штрихкодом чи артикулом',
  variant: 'Лише для товару з варіантами: кожен варіант — окремим рядком з однаковою назвою. Інша характеристика — допишіть стовпець «Варіант: Об’єм». Порожньо — звичайний товар',
  specs: `«Назва: значення», кілька — через «;»: «Бренд: Bosch; Вага: 1,2 кг». Розділ — перед назвою через « / »: «Розміри / Ширина: 42 мм». До ${MAX_SPECS}. Порожньо — без характеристик`,
}

/** Шаблон товарів (lib/excel-template): стовпці як у вивантаженні, рядок-приклад і підказки. */
export function productsTemplate({ network, showPurchase, vatPayer = false }) {
  // «Варіант: …» — одразу в шаблоні (порожні в прикладі); «Загальне фото» рідкісне — лише у вивантаженні
  const columns = COLUMNS.filter((c) => c.key !== 'id' && c.key !== 'commonPhotos' && (showPurchase || !c.purchase) && (vatPayer || !c.vat)).flatMap((c) =>
    c.key === 'name' ? [c, ...['Колір', 'Розмір'].map((name) => ({ key: `variant:${name}`, header: `${VARIANT_HEADER}${name}` }))] : [c]
  )
  const sample = {
    sku: 'MLK-25',
    code: '4820000000017',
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
    // шлях фото в архіві .zip — так, як лежить файл (власник 2026-12-09: «в примеру четко указать имена файлов и пути»)
    photos: `${PHOTO_FOLDER}/4820000000017.jpg; ${PHOTO_FOLDER}/4820000000017-2.jpg`,
  }
  return {
    title: 'Шаблон товарів',
    sheet: 'Товари',
    fileName: 'Шаблон товарів EBox.xlsx',
    columns: columns.map((c) => ({ key: c.key, header: c.header, sample: sample[c.key] ?? '', hint: HINTS[variantNameOf(c.key) ? 'variant' : c.key] ?? '', required: c.key === 'name' })),
    // як скласти архів з фото (components/template-archive.jsx) — точні імена, як їх шукає завантаження (collectFiles,
    // photosFromCell, photosByKey): таблиця — будь-де в архіві; фото — за шляхом у «Фото» або за назвою файлу = штрихкод /
    // артикул («-2» — ще одне)
    archive: {
      zip: 'товари.zip',
      table: 'товари.xlsx',
      folder: PHOTO_FOLDER,
      sample: { code: sample.code, name: sample.name, photos: sample.photos },
      files: [
        { name: '4820000000017.jpg', row: 2, note: 'головне фото молока (рядок 2)' },
        { name: '4820000000017-2.jpg', row: 2, note: 'друге фото того ж товару' },
        { name: 'KF-1.png', row: 3, note: 'фото товару з артикулом KF-1' },
      ],
      rules: [
        `Фото — у папці «${PHOTO_FOLDER}» поруч із таблицею, а в стовпці «Фото» — шлях: «${PHOTO_FOLDER}/4820000000017.jpg».`,
        'Стовпець «Фото» можна не заповнювати: тоді назвіть фото штрихкодом або артикулом товару — «4820000000017.jpg», «KF-1.png».',
        'Кілька фото одного товару — «-2», «-3»: «4820000000017-2.jpg». Головне — без номера.',
        'Фото .jpg, .png, .webp. Посилання https://… теж можна — тоді архів не потрібен, досить таблиці.',
      ],
    },
  }
}

const unitKey = (raw) => unitKeyOf(raw, UNITS)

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
/**
 * Клітинка «Штрихкод» → штрихкоди, без повторів: через «,», «;» чи з нового рядка; через пробіл — лише якщо всі вони штрихкоди
 * («4820…17 4820…24»), а не код з пробілом («AB 12»).
 */
function splitCodes(raw) {
  const text = String(raw ?? '').trim()
  let parts = text.split(/[,;\r\n]+/).map((c) => c.trim()).filter(Boolean)
  // «AB,12» — один код постачальника, а не два: ділимо лише тоді, коли кожна частина — штрихкод
  if (parts.length > 1 && !parts.every(isBarcode)) parts = [text]
  if (parts.length === 1) {
    const words = text.split(/\s+/)
    if (words.length > 1 && words.every(isBarcode)) parts = words
  }
  const seen = new Set()
  return parts.filter((c) => !seen.has(c.toLocaleLowerCase('uk')) && seen.add(c.toLocaleLowerCase('uk')))
}
const isNumber = (text) => text === '' || /^\d+([.,]\d+)?$/.test(text)
const same = (text, value) => Math.abs(Number(String(text).replace(',', '.')) - (Number(value) || 0)) < 0.0005
/** «штуки — лише цілі числа (1,5)» — для рядка з помилкою. */
const unitProblem = (text, unit) => {
  const problem = qtyError(text, unit)
  return `${problem.charAt(0).toLocaleLowerCase('uk')}${problem.slice(1)} («${String(text).replace('.', ',')}»)`
}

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
    // посилання через кому чи пробіл (Prom: «https://…/1.jpg, https://…/2.jpg») — кожне окремо
    .flatMap((part) => (isUrl(part.trim()) ? part.split(/[,\s]+(?=https?:\/\/)/i) : part.split(',')))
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
 *   columns  — що куди лягло: [{ index, header, key, sure, note, sample }] (lib/products-columns detectColumns); source — звідки файл
 * columns (параметр) — { номер стовпця: поле | null }: людина виправила у вікні — читаємо файл ще раз так.
 */
export async function parseProductsFiles(files, ctx, { onProgress, signal, columns = null } = {}) {
  onProgress?.({ stage: 'read' })
  const { table, images } = await collectFiles(files)
  if (signal?.aborted) throw abortError()
  if (!table) {
    if (!images.size) throw new Error('Не знайдено таблиці (.xlsx, .xls, .csv) чи фото')
    return photosOnly(images, ctx)
  }
  const parsed = await parseProductsFile(table, ctx, images, { onProgress, signal, columns })
  return { ...parsed, tableName: table.name }
}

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

async function parseProductsFile(file, { network, products, showPurchase, storeId = null }, images = new Map(), { onProgress, signal, columns: override = null } = {}) {
  const rows = await readSheetRows(file, signal)
  if (signal?.aborted) throw abortError()
  onProgress?.({ stage: 'rows', items: [], errors: [], done: 0, total: Math.max(0, rows.length - 1) })
  if (rows.length === 0) throw new Error('Файл порожній')
  // рядок заголовків і що в якому стовпці (наш шаблон, Checkbox, Prom, 1С…; «Код» — за вмістом) — lib/products-columns;
  // override — людина виправила у вікні завантаження
  const detected = detectColumns(rows, { override })
  const { headerAt } = detected
  if (headerAt === -1) throw new Error('Не знайдено стовпців «Назва», «Артикул», «Штрихкод» або «ID» у перших рядках')
  const header = rows[headerAt].map((_, i) => detected.columns.find((c) => c.index === i)?.key ?? null)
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
  // додаткові штрихкоди (altCodes) — теж знаходять товар (головний штрихкод іншого товару — важливіший)
  for (const p of inNetwork) {
    for (const alt of p.altCodes ?? []) {
      const c = lower(alt)
      if (c && !byCode.has(c)) byCode.set(c, p)
    }
  }
  // варіанти: назва товару + значення → варіант; назва → товар (groupId). Стовпці «Варіант: …» — за порядком у файлі
  const variantColumns = detected.columns.filter((c) => variantNameOf(c.key)).map((c) => ({ name: variantNameOf(c.key), index: c.index }))
  const byVariant = new Map()
  const groupOfBase = new Map()
  const variantKey = (base, options) => `${lower(base)}|${optionsKey(options)}`
  for (const p of inNetwork) {
    if (!isVariant(p)) continue
    const key = variantKey(productBase(p), optionsOf(p))
    if (!byVariant.has(key)) byVariant.set(key, p)
    if (!groupOfBase.has(lower(productBase(p)))) groupOfBase.set(lower(productBase(p)), p.variant.groupId)
  }
  // спільне для варіантів одного товару (назва, група, одиниця) — як у першому його рядку; інше — помилка рядка
  const sharedOf = new Map()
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
    // кілька штрихкодів в одній клітинці (Checkbox, 1С: «4820…17, 4820…24») — перший головний, решта — додаткові (altCodes)
    const codeParts = splitCodes(get('code'))
    const code = codeParts[0] ?? ''
    const nameCell = has('name') ? String(get('name') ?? '').trim() : ''
    const fileOptions = normalizeOptions(variantColumns.map((c) => ({ name: c.name, value: cells[c.index] })))
    // артикул буває один на всі варіанти: за ним — лише звичайний товар (ще не взятий іншим рядком) або той самий варіант
    const sku1 = () => {
      const p = (sku && bySku.get(lower(sku))) || null
      if (!p || !fileOptions.length) return p
      return isVariant(p) ? (optionsKey(optionsOf(p)) === optionsKey(fileOptions) ? p : null) : seen.has(`id:${p.id}`) ? null : p
    }
    // ID → штрихкод (перший у клітинці; збіг і з додатковим штрихкодом товару) → артикул, лише якщо він в одного товару.
    // Решта штрихкодів клітинки товар не шукають: чужий — помилка рядка (lib/products importProducts), а не інший товар
    const exact = (id && byId.get(id)) || (code && byCode.get(lower(code))) || (fileOptions.length > 0 && byVariant.get(variantKey(nameCell, fileOptions))) || sku1() || null
    // навхрест: код постачальника в одному файлі — «Артикул», а в EBox він записаний у «Штрихкод» (чи навпаки).
    // Такий товар теж той самий — не дублюємо; його артикул і штрихкод лишаються як були
    const crossMatch = !exact && !fileOptions.length && ((sku && byCode.get(lower(sku))) || (code && bySku.get(lower(code))) || null)
    const current = exact || crossMatch || null
    // ID не з EBox (файл з іншої програми, «1», «2»…) — не заважає: шукаємо за артикулом / кодом,
    // не знайшли — новий товар

    // рядок варіанта: заповнено хоч один «Варіант: …» або товар уже варіант (порожня клітинка — значення як було;
    // файл без цих стовпців назву варіанта не змінює)
    let variant = null
    if (fileOptions.length || (current && isVariant(current))) {
      const had = current ? optionsOf(current) : []
      const same = (a, b) => lower(a) === lower(b)
      const options = normalizeOptions([...had.map((o) => fileOptions.find((f) => same(f.name, o.name)) ?? o), ...fileOptions.filter((f) => !had.some((o) => same(o.name, f.name)))])
      const renamed = variantColumns.length > 0 && nameCell && nameCell !== current?.name
      variant = { base: renamed || !current ? nameCell : productBase(current), options }
      if (variantColumns.filter((c) => String(cells[c.index] ?? '').trim()).length > MAX_OPTIONS) problems.push(`варіант — до ${MAX_OPTIONS} характеристик`)
    }
    const name = variant ? (variant.base ? variantName(variant.base, variant.options) : '') : nameCell || (current?.name ?? '')
    if (!name) problems.push('немає назви')
    const comboKey = variant && `variant:${(current && isVariant(current) && current.variant.groupId) || groupOfBase.get(lower(variant.base)) || lower(variant.base)}|${optionsKey(variant.options)}`
    if (comboKey && seen.has(comboKey)) problems.push(`такий самий варіант «${labelOf(variant.options)}», як у рядку ${seen.get(comboKey)}`)
    const codeKeys = codeParts.map((c) => `code:${lower(c)}`)
    const takenKey = codeKeys.find((k) => seen.has(k))
    // артикул у кількох рядках — можна (кілька товарів); штрихкод — ні; той самий наявний товар двічі — ні
    const sameKey = current && `id:${current.id}`
    if (takenKey) problems.push(`такий самий штрихкод, як у рядку ${seen.get(takenKey)}`)
    else if (sameKey && seen.has(sameKey)) problems.push(`той самий товар, що й у рядку ${seen.get(sameKey)}`)

    let unit = current?.unit ?? 'pcs'
    if (has('unit')) {
      const key = unitKey(get('unit'))
      if (key === undefined) problems.push(`невідома одиниця «${get('unit')}» (можна: ${Object.values(UNITS).map((u) => u.short).join(', ')})`)
      else if (key) unit = key
    } else if (header.includes('weighed')) {
      // «Ваговий товар» (Checkbox, Poster): так — кілограми; ні — як був (новий — штуки)
      const raw = String(get('weighed') ?? '').trim().toLocaleLowerCase('uk')
      if (['true', 'так', 'да', 'yes', '1', '+', 'ваговий', 'весовой'].includes(raw)) unit = 'kg'
    }

    // порожня клітинка в товару, що вже є, — поле як було (а не 0 чи «без групи»); у нового — порожньо, як і раніше
    const keep = (text) => text === '' && Boolean(current)
    const money = (key) => {
      if (!has(key)) return undefined
      const text = numberText(get(key))
      if (keep(text)) return undefined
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
    // точність одиниці (lib/units): «1,5» штуки — помилка рядка (а не тихо 2), кг — до 3 знаків
    // (той самий залишок, що вже є, — старий «2,5 шт» — не помилка: його й не змінять)
    else if (quantity && qtyError(quantity, unit) && !(current && storeId && same(quantity, stockAt(current, storeId)))) problems.push(`«Кількість»: ${unitProblem(quantity, unit)}`)
    const minText = has('minStock') ? numberText(get('minStock')) : undefined
    const minStock = minText !== undefined && keep(minText) ? undefined : minText
    if (minStock !== undefined && !isNumber(minStock)) problems.push(`«Мінімальний залишок»: не число («${get('minStock')}»)`)
    else if (minStock && qtyError(minStock, unit) && !(current && storeId && same(minStock, minStockAt(current, storeId)))) problems.push(`«Мінімальний залишок»: ${unitProblem(minStock, unit)}`)
    let vat
    if (has('vat') && String(get('vat') ?? '').trim() !== '') {
      vat = parseVat(get('vat'))
      if (!vat) problems.push(`«Ставка ПДВ»: невідома ставка «${get('vat')}» (можна: 20, 7, 14, 0, Без ПДВ)`)
    }
    // код УКТЗЕД: 4–10 цифр (пробіли, крапки, дефіси з накладної — геть); порожньо — як був
    let uktzed
    if (has('uktzed')) {
      const raw = get('uktzed')
      let digits = String(raw ?? '').trim().replace(/[\s.\-]/g, '')
      // Excel зберіг код числом — нуль на початку загубився (0401… → 401…): коди мають парну кількість цифр
      if (typeof raw === 'number' && digits.length % 2 === 1) digits = `0${digits}`
      if (digits && /^\d{4,10}$/.test(digits)) uktzed = uktzedDigits(digits)
      else if (digits) problems.push(`«Код УКТЗЕД»: потрібно 4–10 цифр («${raw}»)`)
    }
    // ставку ПДВ, яку визначає закон за кодом (алкоголь і тютюн — 20 %, зерно — 14 %), — з коду, а не зі стовпця «ПДВ»
    const vatRule = has('vat') ? vatByCode(uktzed ?? current?.uktzed) : null
    if (vatRule?.fixed) vat = vatRule.vat

    // група: порожня клітинка — без групи (у товару, що вже є, — як була); немає стовпця — як була
    const groupCell = has('group') ? String(get('group') ?? '').trim() : undefined
    const groupText = groupCell !== undefined && keep(groupCell) ? undefined : groupCell
    if (groupText && !mayAddGroups && !groupCreates.has(groupText)) groupCreates.set(groupText, ensureGroupPath(groups, groupText).created > 0)
    if (groupText && !mayAddGroups && groupCreates.get(groupText)) {
      problems.push(`групи «${groupText}» немає, а створювати групи ви не можете`)
    }

    // характеристики: є стовпець — замінюють старі (порожня клітинка в товару, що вже є, — як були); немає — як були
    let specs
    if (has('specs') && !keep(String(get('specs') ?? '').trim())) {
      const parsed = parseSpecsCell(get('specs'))
      if (parsed.bad.length) {
        warnings.push(`Рядок ${row}: у «Характеристиках» немає «Назва: значення» — пропущено ${parsed.bad.slice(0, 3).map((b) => `«${b}»`).join(', ')}${parsed.bad.length > 3 ? '…' : ''}`)
      }
      if (parsed.specs.length > MAX_SPECS) warnings.push(`Рядок ${row}: характеристик ${parsed.specs.length} — збережуться перші ${MAX_SPECS}`)
      specs = normalizeSpecs(parsed.specs)
    }

    // назва, група й одиниця — одні на товар: у рядках його варіантів мають збігатися (порожні — не порівнюємо)
    const shared = variant && variantColumns.length > 0 && variant.base ? { key: comboKey.split('|')[0], base: variant.base, unit: has('unit') && String(get('unit') ?? '').trim() ? unit : null, group: groupText || null } : null
    const first = shared && sharedOf.get(shared.key)
    if (first) {
      const differs = [
        first.base !== shared.base && 'назва',
        first.group && shared.group && norm(first.group) !== norm(shared.group) && 'група',
        first.unit && shared.unit && first.unit !== shared.unit && 'одиниця',
      ].filter(Boolean)
      if (differs.length) problems.push(`${differs.join(', ')} — не як у рядку ${first.row}, а це варіанти одного товару`)
    }

    if (problems.length) {
      // name / sku / code — щоб рядок з помилкою було видно в таблиці перевірки
      errors.push({ row, message: [...new Set(problems)].join('; '), name, sku, code })
      return
    }
    if (sameKey) seen.set(sameKey, row)
    if (comboKey) seen.set(comboKey, row)
    if (shared && !first) sharedOf.set(shared.key, { ...shared, row })
    for (const k of codeKeys) seen.set(k, row)
    // штрихкоди з файлу: «навхрест» (код постачальника в артикулі) — лишаються як були; порожньо в товару, що вже є, — теж
    const fileCodes = has('code') && !crossMatch ? codeParts : []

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
    // загальні фото товару з варіантами
    const commonCell = variant && header.includes('commonPhotos') ? String(get('commonPhotos') ?? '').trim() : ''
    const commonFound = commonCell ? photosFromCell(commonCell, images) : { sources: [], missing: [] }
    if (commonFound.missing.length) warnings.push(`Рядок ${row}: немає файлу фото ${commonFound.missing.map((m) => `«${m}»`).join(', ')}`)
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
        sku: has('sku') && !crossMatch && sku ? sku : (current?.sku ?? ''),
        code: fileCodes[0] ?? current?.code ?? '',
        // решта штрихкодів клітинки — додаткові (lib/products importProducts: до наявних, без повторів)
        ...(fileCodes.length > 1 ? { addCodes: fileCodes.slice(1) } : {}),
        unit,
        purchasePrice: purchasePrice ?? (current ? undefined : ''),
        purchaseCurrency,
        salePrice: salePrice ?? (current ? String(current.salePrice ?? '') : ''),
        saleCurrency,
        ...(vat ? { vat } : {}),
        ...(uktzed !== undefined ? { uktzed } : {}),
        ...(groupText !== undefined ? { groupPath: groupText } : {}),
        ...(specs !== undefined ? { specs } : {}),
      },
      quantity: quantity === '' ? undefined : quantity,
      minStock,
      ...(photoSources.length ? { photoSources } : {}),
      ...(variant ? { variant } : {}),
      ...(commonFound.sources.length ? { commonSources: commonFound.sources } : {}),
    })
  }

  // валюта лише з рядків, що завантажаться (рядок з помилкою — не додає валюту)
  const used = new Set(items.flatMap((i) => [i.card.purchaseCurrency, i.card.saleCurrency]))
  return {
    items,
    errors,
    warnings,
    total: rows.length - 1,
    // що куди лягло (вікно завантаження: «Стовпці файлу», можна виправити) і звідки файл
    columns: detected.columns,
    source: detected.source,
    newCurrencies: [...newCurrencies].filter((code) => used.has(code)),
    photoCount: items.reduce((sum, i) => sum + (i.photoSources?.length ?? 0), 0),
  }
}
