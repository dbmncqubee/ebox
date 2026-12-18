/**
 * Мок-сервис товаров торговой сети.
 *
 * Товар — один на всю сеть (каталог): артикул, код, название, единица, цены закупки и продажи
 * (каждая в своей валюте — гривна или валюта сети), фото. Одинаков во всех магазинах и складах;
 * отличается только КОЛИЧЕСТВО: stock = { [storeId | warehouseId]: количество }.
 * Цены и количество необязательны: пустое = 0.
 *
 * Права: видеть — у кого есть доступ к магазину; добавлять / менять / удалять товар —
 * владелец сети и участник с доступом «Перегляд і налаштування» к магазину (количество
 * меняется для этого магазина, карточка товара — общая для сети).
 *
 * Страницы обращаются только к функциям из этого файла — потом реализацию можно
 * заменить на настоящий API. Данные хранятся в localStorage — только для разработки.
 */

import { BASE_CURRENCY, parseDecimal } from '@/lib/currencies'
import {
  hasRule,
  getNetworkCurrencies,
  subscribe as subscribeNetworks,
} from '@/lib/networks'
import { PRODUCTS_KEY } from '@/lib/mock-keys'
import { vatKey } from '@/lib/vat'
import { isUktzed, uktzedDigits } from '@/lib/excise'
import { newId } from '@/lib/utils'
import { normalizeRule } from '@/lib/discounts'
import { UNITS } from '@/lib/units'
import { isLegacyPhoto, isPhoto, isPhotoRef, storePhoto, storePhotos } from '@/lib/photos'
import { parsedOf, rememberParsed, stringifyList } from '@/lib/json-cache'
import { baseName, isVariant, isVariantData, joinPhotos, labelOf, MAX_VARIANTS, normalizeOptions, optionsKey, optionsOf, ownPhotosOf, variantName } from '@/lib/variants'


/** Сколько фото можно добавить к товару. */
export const MAX_PRODUCT_PHOTOS = 8

/** Единицы измерения: значение → подпись в таблице и в списке (тут ще й перевірка одиниці товару — тому import, а не лише реекспорт). */
export { UNITS }

export class ProductError extends Error {
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'ProductError'
    this.code = code
    this.field = field
  }
}

/* ---------- хранилище и подписка ---------- */

function readRaw() {
  try {
    return localStorage.getItem(PRODUCTS_KEY)
  } catch {
    return null
  }
}

/**
 * Старі товари (один магазин: storeId + quantity) → товар мережі із залишком у цьому магазині. Варіанти старого вигляду
 * (до 2026-12-06) — звичайні товари зі своєю назвою, артикулом, ціною й залишком: їхній зв’язок product.variant відкидаємо;
 * нові (lib/variants, власник 2026-12-16) — лишаються.
 */
const isCurrent = (product) => Boolean(product.stock) && (!product.variant || isVariantData(product.variant))
function migrate(product) {
  if (isCurrent(product)) return product
  const { storeId, quantity, variant: _variant, ...rest } = product
  return product.stock ? rest : { ...rest, stock: storeId ? { [storeId]: Number(quantity) || 0 } : {} }
}

/** Товари з рядка сховища: уже розібраний (lib/json-cache — записали тут чи в lib/sync) або розбираємо. */
function parseAll(raw) {
  try {
    if (!raw) return []
    const hinted = parsedOf(PRODUCTS_KEY, raw)
    if (Array.isArray(hinted)) return hinted.every(isCurrent) ? hinted : hinted.map(migrate)
    const parsed = JSON.parse(raw)
    const list = parsed.map(migrate)
    // старі товари перетворено — це вже не те, що в рядку: не запам’ятовуємо
    if (list.every((p, i) => p === parsed[i])) rememberParsed(PRODUCTS_KEY, raw, list)
    return list
  } catch {
    return []
  }
}

/**
 * Усі товари для зміни — поточний знімок (той самий масив, що бачать сторінки). Зміни — лише новими об’єктами й новим
 * масивом (map / filter / [...]), знімок на місці не змінюємо: незмінені товари лишаються тими самими об’єктами.
 */
const readAll = () => getProductsSnapshot()

const listeners = new Set()

function writeAll(products) {
  try {
    // рядок — з готових рядків незмінених товарів (lib/json-cache); sync бере масив, а не розбирає рядок заново
    const raw = stringifyList(products)
    rememberParsed(PRODUCTS_KEY, raw, products)
    localStorage.setItem(PRODUCTS_KEY, raw)
    // те, що щойно записали, — і є новий знімок: не розбираємо весь каталог заново, а незмінені товари
    // лишаються тими самими об’єктами (рядки таблиці й кеш пошуку не перераховуються)
    cachedRaw = raw
    cachedProducts = products
  } catch (error) {
    if (error?.name === 'QuotaExceededError') {
      throw new ProductError(
        'Не вистачає місця для збереження. Зменште кількість фото або видаліть непотрібні товари.',
        { code: 'STORAGE_FULL' },
      )
    }
    throw new ProductError('Не вдалося зберегти дані. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
  listeners.forEach((listener) => listener())
}

/** Подписка на изменения товаров (а также сетей и профиля — от них зависит доступ). */
export function subscribe(listener) {
  listeners.add(listener)
  const unsubscribeNetworks = subscribeNetworks(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === PRODUCTS_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    unsubscribeNetworks()
    window.removeEventListener('storage', onStorage)
  }
}

let cachedRaw = null
let cachedProducts = []

/** Все товары (фильтр по сети — в хуке). Один и тот же массив, пока данные не изменились. */
export function getProductsSnapshot() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedProducts = parseAll(raw)
    cachedRaw = raw
  }
  return cachedProducts
}

let indexFor = null
let index = new Map()
/**
 * Товар за id (покажчик на весь знімок). Новий знімок з тими самими товарами на тих самих місцях (змінились ціни,
 * залишки) — оновлюємо лише змінені, а не будуємо 20 000 заново.
 */
export function getProductById(id) {
  const all = getProductsSnapshot()
  if (indexFor !== all) {
    let same = Boolean(indexFor) && indexFor.length === all.length
    for (let i = 0; same && i < all.length; i++) {
      const was = indexFor[i]
      const now = all[i]
      if (was === now) continue
      if (was?.id !== now?.id) same = false
      else index.set(now.id, now)
    }
    if (!same) index = new Map(all.map((p) => [p.id, p]))
    indexFor = all
  }
  return index.get(id) ?? null
}

/** Количество товара в магазине / на складе (нет записи — 0). */
export function stockAt(product, locationId) {
  return Number(product?.stock?.[locationId] ?? 0)
}

/**
 * Чи є товар у цій точці (власник 2026-12-16: «когда мы выбираем конкретный магазин … нужно отображать товар именно выбора а не
 * всегда весь»): тут його додали чи завантажили з Excel (placedAt), тут є чи був залишок (запис залишку лишається й нулем —
 * розпродане видно як «Немає») або задано мінімум. Лише залишку мало: без руху сервер записів залишку не тримає.
 */
export function isPlacedAt(product, locationId) {
  return Boolean(product?.placedAt?.[locationId] || product?.stock?.[locationId] !== undefined || product?.minStock?.[locationId] > 0)
}

/** Товари точки; у товару з варіантами — усі варіанти, якщо тут є хоч один. Усі тут — той самий масив. */
export function productsAt(products, locationId, has = isPlacedAt) {
  const groups = new Set()
  for (const p of products) if (isVariant(p) && has(p, locationId)) groups.add(p.variant.groupId)
  const list = products.filter((p) => (isVariant(p) ? groups.has(p.variant.groupId) : has(p, locationId)))
  return list.length === products.length ? products : list
}

/**
 * Товари мережі, які не належать жодній з її точок (locationIds): додані з нульовою кількістю ще до того, як товар став пам’ятати
 * свій магазин (placedAt), або їхній магазин видалено. Видно в «Уся мережа»; у магазин — placeProducts.
 */
export function unplacedProducts(products, locationIds, has = isPlacedAt) {
  const placed = productsAt(products, null, (p) => locationIds.some((id) => has(p, id)))
  if (placed === products) return []
  const ids = new Set(placed.map((p) => p.id))
  return products.filter((p) => !ids.has(p.id))
}

/**
 * Каталог очима точки locationId: { products — її товари, unplaced — товари без точки }. points — усі точки мережі [{ id, kind }].
 * Магазин у мережі один — товари без точки, певна річ, його: вони вже в products, а unplaced порожній.
 * has — очима людини (hooks/use-stock-here placed). Залишків складу працівник не бачить зовсім — давній товар складу (без placedAt) для
 * нього теж без точки, тож лишається в касі єдиного магазину: краще зайвий рядок «Немає», ніж товар, який не пробити.
 */
export function pointProducts(catalogue, locationId, points, has = isPlacedAt) {
  const stores = points.filter((x) => x.kind === 'stores')
  const unplaced = unplacedProducts(catalogue, points.map((x) => x.id), has)
  if (stores.length !== 1) return { products: productsAt(catalogue, locationId, has), unplaced }
  const mine = stores[0].id === locationId ? new Set(unplaced) : null
  return { products: productsAt(catalogue, locationId, mine?.size ? (p, id) => mine.has(p) || has(p, id) : has), unplaced: [] }
}

/** «Додати в магазин»: товари каталогу тепер і в цій точці (кількість не міняється). Одним записом. */
export function placeProducts(networkId, storeId, ids) {
  requireRule(networkId, storeId, 'productsEdit')
  const set = new Set(ids)
  writeAll(readAll().map((p) => (p.networkId === networkId && set.has(p.id) ? { ...p, placedAt: { ...p.placedAt, [storeId]: true } } : p)))
}

/**
 * Мінімальний залишок товару в точці (свій у кожного магазину / складу, як і кількість):
 * product.minStock = { [locationId]: число }; 0 / немає — не задано.
 */
export function minStockAt(product, locationId) {
  return Number(product?.minStock?.[locationId] ?? 0)
}

/**
 * Стан залишку для мітки (рішення власника 2026-12-02, components/stock-badge): 'out' — немає (0 і менше), 'low' — є, але
 * не більше мінімуму (мінімум задано), 'ok' — інакше. Infinity («є», точної кількості не видно) — 'ok'.
 */
export function stockState(qty, min = 0) {
  if (!(qty > 0)) return 'out'
  if (min > 0 && Number.isFinite(qty) && qty <= min) return 'low'
  return 'ok'
}

/** Закінчується в цій точці: мінімум задано, а залишок — на ньому чи нижче (і «немає»). Одне правило для «Товарів» і «Обліку». */
export const isLowAt = (product, locationId) => minStockAt(product, locationId) > 0 && stockAt(product, locationId) <= minStockAt(product, locationId)

/** Мінімальний залишок з форми → product.minStock (порожньо / 0 — прибрати для цієї точки). */
function withMinStock(current, locationId, raw) {
  const value = toNumber(raw, 'minStock')
  const next = { ...(current ?? {}) }
  if (value > 0) next[locationId] = value
  else delete next[locationId]
  return next
}

/* ---------- операции ---------- */

const FORBIDDEN = () => new ProductError('Немає прав на цю дію', { code: 'FORBIDDEN' })

/** Правило учасника в точці (lib/rules.js): productsAdd / productsEdit / productsDelete. */
function requireRule(networkId, storeId, rule) {
  if (!hasRule(networkId, storeId, rule)) throw FORBIDDEN()
}

/** Число из строки формы: «125,50» → 125.5, пустое → 0. */
function toNumber(value, field) {
  const number = parseDecimal(value)
  if (!Number.isFinite(number) || number < 0) {
    throw new ProductError('Введіть число не менше нуля', { code: 'INVALID', field })
  }
  return number
}

/** Валюта цены — гривна или одна из валют сети. */
function toCurrency(networkId, code, field) {
  const value = code || BASE_CURRENCY
  if (value === BASE_CURRENCY) return value
  if (getNetworkCurrencies(networkId).some((c) => c.code === value)) return value
  throw new ProductError('Цієї валюти вже немає — оберіть іншу', {
    code: 'UNKNOWN_CURRENCY',
    field,
  })
}

/** Найбільше характеристик у товару. */
export const MAX_SPECS = 40

const specCollator = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' })

/**
 * Порядок характеристик (рішення власника 2026-11-27): у всіх товарів однаковий — за абеткою.
 * Спершу без розділу, далі розділи за абеткою («Електрика», «Загальні», «Розміри»…), у розділі — назви за абеткою.
 */
export function sortSpecs(specs) {
  return [...specs].sort(
    (a, b) => (a.group ? 1 : 0) - (b.group ? 1 : 0) || specCollator.compare(a.group ?? '', b.group ?? '') || specCollator.compare(a.name, b.name)
  )
}

/**
 * Характеристики товару (вкладка «Характеристики»): [{ group?, name, value }] — group — розділ («Розміри» → Ширина,
 * Довжина, Товщина); без порожніх, без повторів назви в розділі (перша лишається), назва й розділ до 60 символів,
 * значення до 200, не більше MAX_SPECS; за абеткою (sortSpecs).
 */
export function normalizeSpecs(specs) {
  const seen = new Set()
  const out = []
  for (const s of Array.isArray(specs) ? specs : []) {
    const group = String(s?.group ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
    const name = String(s?.name ?? '').trim().slice(0, 60)
    const value = String(s?.value ?? '').trim().slice(0, 200)
    const k = `${group}\u0000${name}`.toLocaleLowerCase('uk')
    if (!name || !value || seen.has(k)) continue
    seen.add(k)
    out.push(group ? { group, name, value } : { name, value })
    if (out.length >= MAX_SPECS) break
  }
  return sortSpecs(out)
}

/** Характеристики розділами в порядку показу: [{ group: '' | 'Розміри', items: [{ name, value }] }]. */
export function specSections(specs) {
  const sections = []
  for (const s of sortSpecs(specs ?? [])) {
    const group = s.group ?? ''
    const last = sections.at(-1)
    if (last && last.group === group) last.items.push(s)
    else sections.push({ group, items: [s] })
  }
  return sections
}

function cleanCard(networkId, data) {
  // фото — «ph:…» (файл, lib/photos.js) або старий data-URL
  const photos = (data.photos ?? []).filter(isPhoto)
  if (photos.length > MAX_PRODUCT_PHOTOS) {
    throw new ProductError(`Не більше ${MAX_PRODUCT_PHOTOS} фото`, { code: 'INVALID', field: 'photos' })
  }
  // усі штрихкоди з вікна (codes): перший — головний, решта — altCodes; не передали (Excel, інші вікна) — лишаються як були
  const codes = Array.isArray(data.codes) ? [...new Set(data.codes.map((c) => String(c ?? '').trim()).filter(Boolean))] : null
  return {
    sku: data.sku?.trim() ?? '',
    code: codes ? (codes[0] ?? '') : (data.code?.trim() ?? ''),
    ...(codes ? { altCodes: codes.slice(1, 20) } : {}),
    // податки й акциз (lib/excise.js) — так само: не передали — як були
    ...(data.uktzed !== undefined ? exciseCard(data) : {}),
    name: data.name.trim(),
    unit: UNITS[data.unit] ? data.unit : 'pcs',
    purchasePrice: toNumber(data.purchasePrice, 'purchasePrice'),
    purchaseCurrency: toCurrency(networkId, data.purchaseCurrency, 'purchaseCurrency'),
    salePrice: toNumber(data.salePrice, 'salePrice'),
    saleCurrency: toCurrency(networkId, data.saleCurrency, 'saleCurrency'),
    // оптова ціна (видаткові накладні) — не передали (Excel, інші вікна) — лишається як була
    ...(data.wholesalePrice !== undefined ? { wholesalePrice: String(data.wholesalePrice).trim() === '' ? null : toNumber(data.wholesalePrice, 'wholesalePrice') } : {}),
    // ставка ПДВ (lib/vat.js) — для чеків платника ПДВ; не задано — 20 %
    vat: vatKey(data.vat),
    // група товарів (lib/discounts.js; '' — без групи) і своє правило знижки на касі ('inherit' — як у групи)
    groupId: typeof data.groupId === 'string' ? data.groupId : '',
    discount: normalizeRule(data.discount),
    photos,
    // номер главного фото; порядок фото не меняется
    mainPhoto: Math.min(Math.max(0, Math.trunc(Number(data.mainPhoto) || 0)), Math.max(photos.length - 1, 0)),
    // характеристики (Бренд → Bosch…) — так само: не передали — лишаються як були
    ...(data.specs !== undefined ? { specs: normalizeSpecs(data.specs) } : {}),
  }
}

/**
 * Податки й акциз товару: УКТЗЕД — цифри коду або '' (вікно дає лише повний код, 10 цифр; Excel — і неповний, 4–9 цифр: тоді
 * підакцизне на касі просить повний код). Підакцизність і марки — лише за кодом (власник 2026-12-12, 2026-12-13): exciseStamps
 * прибираємо; стару позначку exciseKind — лише коли код є. Без коду вона лишається, і каса не продає товар, поки код не впишуть
 * (lib/excise exciseProblem): без коду не зрозуміло, чи потрібні акциз і марки.
 */
function exciseCard(data) {
  const digits = uktzedDigits(data.uktzed)
  const uktzed = isUktzed(digits) || /^\d{4,9}$/.test(digits) ? digits : ''
  return {
    uktzed,
    ...(uktzed ? { exciseKind: undefined } : {}),
    exciseStamps: undefined,
  }
}

// штрихкоди малими літерами — раз на об’єкт товару (товари не змінюються на місці): перевірка на 20 000 товарів миттєва
const lowerCodes = new WeakMap()
function lowerCodesOf(product) {
  let value = lowerCodes.get(product)
  if (value === undefined) {
    value = [product.code, ...(product.altCodes ?? [])].map((c) => String(c ?? '').trim().toLocaleLowerCase('uk')).filter(Boolean)
    lowerCodes.set(product, value)
  }
  return value
}

/** Штрихкоди в мережі не повторюються (жоден із них; порожній — можна); артикул — може (рішення власника 2026-11-29). */
function assertUnique(products, networkId, product, exceptId) {
  const mine = [product.code, ...(product.altCodes ?? [])].filter(Boolean)
  for (const code of mine) {
    const value = code.toLocaleLowerCase('uk')
    const taken = products.find((p) => p.networkId === networkId && p.id !== exceptId && lowerCodesOf(p).includes(value))
    if (taken) {
      throw new ProductError(`Штрихкод ${code} уже є в товарі «${taken.name}»`, {
        code: 'CODE_TAKEN',
        field: 'codes',
      })
    }
  }
}

/** Добавить товар в каталог сети; количество — для этого магазина. */
export async function addProduct(networkId, storeId, data) {
  requireRule(networkId, storeId, 'productsAdd')
  // нові фото — окремими файлами (у товарі лише «ph:…»)
  const photos = await storePhotos(data.photos)
  const all = readAll()
  const card = cleanCard(networkId, { ...data, photos })
  assertUnique(all, networkId, card)
  const created = {
    id: newId(),
    networkId,
    ...card,
    placedAt: { [storeId]: true },
    stock: { [storeId]: toNumber(data.quantity, 'quantity') },
    minStock: withMinStock({}, storeId, data.minStock),
    createdAt: new Date().toISOString(),
  }
  writeAll([...all, created])
  return created
}

/**
 * Изменить товар (карточка — для всей сети). Количество в магазине — только если передано
 * (обычно его меняют документы «Облік»: прихід, списання, інвентаризація).
 */
export async function updateProduct(productId, storeId, data) {
  // нові фото — окремими файлами (у товарі лише «ph:…»)
  if (data.photos !== undefined) data = { ...data, photos: await storePhotos(data.photos) }
  const all = readAll()
  const current = all.find((p) => p.id === productId)
  if (!current) throw new ProductError('Товар не знайдено', { code: 'NOT_FOUND' })
  requireRule(current.networkId, storeId, 'productsEdit')
  // не передали групу чи правило знижки — лишаються як були
  const card = cleanCard(current.networkId, { groupId: current.groupId, discount: current.discount, ...data })
  assertUnique(all, current.networkId, card, productId)
  const hasQuantity = data.quantity !== undefined && data.quantity !== null
  const updated = {
    ...current,
    ...card,
    stock: hasQuantity ? { ...current.stock, [storeId]: toNumber(data.quantity, 'quantity') } : current.stock,
    // мінімальний залишок — для цієї точки, якщо передано
    minStock: data.minStock !== undefined ? withMinStock(current.minStock, storeId, data.minStock) : current.minStock,
  }
  writeAll(all.map((p) => (p.id === productId ? updated : p)))
  return updated
}

/**
 * Зберегти товар з варіантами ОДНИМ записом (усе або нічого; lib/variants). Загальне — однакове в усіх варіантах.
 *   common — { name (без характеристик), unit, groupId, discount, photos, mainPhoto };
 *   items  — варіанти за порядком: [{ id? (без нього — новий), options: [{ name, value }], card: { codes, sku, uktzed, ціни, vat,
 *            photos (свої), mainPhoto, specs, minStock, quantity (лише в нового — залишок у цій точці) } }];
 *            keep: true замість card — варіант у вікні не чіпали: свої дані лишаються такими, як зараз у каталозі (хтось міг
 *            змінити їх з іншого пристрою, поки вікно було відкрите), нове — лише загальне;
 *   variantGroupId — немає — новий товар з варіантами (зокрема звичайний товар, у якому щойно ввімкнули варіанти);
 *   removeIds — прибрані варіанти (правило «Видаляти товари»);
 *   plain — варіанти вимкнули: лишився один, і він знову звичайний товар.
 * Немає правила «Бачити ціну закупівлі» — purchasePrice не передають, вона лишається як була.
 * Помилка варіанта — ProductError з item (номер у items). → [товар] за порядком items
 */
export async function saveVariants(networkId, storeId, { variantGroupId = null, common, items, removeIds = [], plain = false }) {
  if (!items.length) throw new ProductError('Додайте хоча б один варіант', { code: 'INVALID', field: 'variants' })
  if (items.length > MAX_VARIANTS) throw new ProductError(`В одному товарі — до ${MAX_VARIANTS} варіантів`, { code: 'INVALID', field: 'variants' })
  if (removeIds.length) requireRule(networkId, storeId, 'productsDelete')
  if (items.some((x) => x.id)) requireRule(networkId, storeId, 'productsEdit')
  if (items.some((x) => !x.id)) requireRule(networkId, storeId, 'productsAdd')
  const commonPhotos = (await storePhotos(common.photos ?? [])).filter(isPhoto)
  const ownPhotos = []
  for (const item of items) ownPhotos.push((await storePhotos(item.card?.photos ?? [])).filter(isPhoto))
  // усе, що нижче, — без очікувань: між читанням і записом каталог не зміниться
  const all = readAll()
  const byId = new Map(all.map((p) => [p.id, p]))
  const gone = new Set(removeIds)
  const mine = new Set([...items.map((x) => x.id).filter(Boolean), ...gone])
  const others = all.filter((p) => p.networkId === networkId && !mine.has(p.id))
  const groupKey = variantGroupId ?? newId()
  const commonMain = Math.min(Math.max(0, Math.trunc(Number(common.mainPhoto) || 0)), Math.max(commonPhotos.length - 1, 0))
  const base = common.name.trim()
  const now = new Date().toISOString()
  const seen = new Map()
  const saved = []
  items.forEach((item, pos) => {
    try {
      const current = item.id ? byId.get(item.id) : null
      if (item.id && (!current || current.networkId !== networkId)) throw new ProductError('Цей варіант уже видалили на іншому пристрої. Приберіть його й збережіть ще раз', { code: 'NOT_FOUND' })
      const keep = Boolean(item.keep && current && isVariant(current) && !plain)
      const options = keep ? optionsOf(current) : normalizeOptions(item.options)
      if (!plain) {
        if (!options.length) throw new ProductError('Впишіть значення варіанта', { code: 'INVALID', field: 'options' })
        const key = optionsKey(options)
        if (seen.has(key)) throw new ProductError(`Варіант «${labelOf(options)}» уже є`, { code: 'INVALID', field: 'options' })
        seen.set(key, pos)
      }
      const variant = { groupId: groupKey, base, options, pos, common: commonPhotos, commonMain }
      const own = keep ? ownPhotosOf(current) : ownPhotos[pos]
      const photos = joinPhotos(own, (keep ? current.mainPhoto : item.card.mainPhoto) ?? 0, commonPhotos, commonMain)
      if (photos.photos.length > MAX_PRODUCT_PHOTOS) {
        throw new ProductError(`Не більше ${MAX_PRODUCT_PHOTOS} фото разом із загальними (їх ${commonPhotos.length})`, { code: 'INVALID', field: 'photos' })
      }
      if (keep) {
        saved.push({ ...current, name: variantName(base, options), unit: UNITS[common.unit] ? common.unit : 'pcs', groupId: typeof common.groupId === 'string' ? common.groupId : '', discount: normalizeRule(common.discount), ...photos, variant })
        return
      }
      const hidden = item.card.purchasePrice === undefined
      const card = cleanCard(networkId, {
        ...item.card,
        ...(hidden ? { purchasePrice: current?.purchasePrice == null ? '' : String(current.purchasePrice), purchaseCurrency: current?.purchaseCurrency } : {}),
        unit: common.unit,
        groupId: common.groupId,
        discount: common.discount,
        ...photos,
        name: plain ? base : variantName(base, options),
      })
      assertUnique([...others, ...saved], networkId, card)
      const { variant: _was, ...rest } = current ?? { id: newId(), networkId }
      saved.push({
        ...rest,
        ...card,
        ...(current ? {} : { placedAt: { [storeId]: true } }),
        stock: current ? current.stock : { [storeId]: toNumber(item.card.quantity, 'quantity') },
        minStock: item.card.minStock !== undefined ? withMinStock(current?.minStock, storeId, item.card.minStock) : (current?.minStock ?? {}),
        createdAt: current?.createdAt ?? now,
        ...(plain ? {} : { variant }),
      })
    } catch (error) {
      error.item = pos
      throw error
    }
  })
  const next = new Map(saved.map((p) => [p.id, p]))
  const added = saved.filter((p) => !byId.has(p.id))
  // варіант, який тим часом додали з іншого пристрою (у вікні його не було), — загальне теж нове
  const sibling = (p) => !plain && isVariant(p) && p.variant.groupId === groupKey && p.networkId === networkId
  writeAll([...all.filter((p) => !gone.has(p.id)).map((p) => next.get(p.id) ?? (sibling(p) ? withCommon(p, saved[0]) : p)), ...added])
  return saved
}

/** Загальне товару (назва, одиниця, група, знижка, загальні фото) — як у варіанта from; нічого не змінилось — той самий об’єкт. */
function withCommon(product, from) {
  const { base, common, commonMain } = from.variant
  const v = product.variant
  const same =
    v.base === base && product.unit === from.unit && product.groupId === from.groupId && JSON.stringify(product.discount) === JSON.stringify(from.discount) && v.commonMain === commonMain && v.common.length === common.length && v.common.every((p, i) => p === common[i])
  if (same) return product
  const own = ownPhotosOf(product)
  return {
    ...product,
    name: variantName(base, optionsOf(product)),
    unit: from.unit,
    groupId: from.groupId,
    discount: from.discount,
    ...joinPhotos(own.slice(0, MAX_PRODUCT_PHOTOS - common.length), own.length ? (product.mainPhoto ?? 0) : 0, common, commonMain),
    variant: { ...v, base, common, commonMain },
  }
}

/** Товари ids і всі варіанти тих самих товарів (група товару, назва — спільні для варіантів). */
function withSiblings(all, ids) {
  const set = new Set(ids)
  const groups = new Set(all.filter((p) => set.has(p.id) && isVariant(p)).map((p) => p.variant.groupId))
  if (groups.size) for (const p of all) if (isVariant(p) && groups.has(p.variant.groupId)) set.add(p.id)
  return set
}

/**
 * Імпорт товарів з Excel (lib/products-excel.js) — одним записом. items:
 *   [{ row, id?, card: { name, sku, code, addCodes?, unit, purchasePrice?, purchaseCurrency?, salePrice, saleCurrency, uktzed? }, minStock? }]
 * Існуючий товар — за ID, інакше за штрихкодом (головним чи додатковим), інакше за артикулом (правило «Змінювати товари»);
 * немає — новий (правило «Додавати товари»). Порожня ціна (немає стовпця, порожня клітинка, немає правила
 * «Бачити ціну закупівлі») — у товару, що вже є, лишається як була. variant: { base, options } — рядок варіанта (стовпці «Варіант: …»):
 * рядки з тією самою назвою — один товар (той, що вже є в мережі, або новий); назва, група й одиниця — спільні для всіх його варіантів. addCodes — до додаткових штрихкодів. Фото — лише якщо у файлі є фото товару (card.photos, уже «ph:…»). Кількість — окремо (stock-docs).
 * → { added: [товар], updated: [товар], errors: [{ row, message }] }
 */
export async function importProducts(networkId, storeId, items) {
  const canAddHere = hasRule(networkId, storeId, 'productsAdd')
  const canEditHere = hasRule(networkId, storeId, 'productsEdit')
  // копія: нижче рядки змінюються на місці (знімок не чіпаємо)
  const all = [...readAll()]
  const added = []
  const updated = []
  const errors = []
  const lower = (text) => String(text ?? '').trim().toLocaleLowerCase('uk')
  // покажчики товарів мережі за id / артикулом / кодом — один раз на весь файл (рішення власника 2026-11-20: тисячі
  // товарів; раніше кожен рядок перебирав усі товари мережі — на 3000+ це секунди)
  const at = new Map() // id → позиція в all
  const byId = new Map()
  // артикул може повторюватись (рішення власника 2026-11-29): за артикулом знаходимо товар, лише коли він в одного товару
  const bySku = new Map() // артикул → [товари]
  // штрихкод → товар: і головний, і додаткові (altCodes) — рядок з додатковим штрихкодом знаходить той самий товар, а не новий
  const byCode = new Map()
  const index = (p) => {
    byId.set(p.id, p)
    const sku = lower(p.sku)
    if (sku) bySku.set(sku, [...(bySku.get(sku) ?? []), p])
    for (const code of lowerCodesOf(p)) if (!byCode.has(code)) byCode.set(code, p)
  }
  const unindex = (p) => {
    const sku = lower(p.sku)
    if (sku && bySku.has(sku)) {
      const left = bySku.get(sku).filter((x) => x !== p)
      if (left.length) bySku.set(sku, left)
      else bySku.delete(sku)
    }
    for (const code of lowerCodesOf(p)) if (byCode.get(code) === p) byCode.delete(code)
  }
  const onlyBySku = (sku) => {
    const list = sku ? bySku.get(lower(sku)) : null
    return list?.length === 1 ? list[0] : null
  }
  all.forEach((p, i) => {
    at.set(p.id, i)
    if (p.networkId === networkId) index(p)
  })
  // те саме, що assertUnique (жоден штрихкод — головний чи додатковий — не в іншого товару), але за покажчиками
  const assertFree = (card, exceptId) => {
    for (const code of [card.code, ...(card.altCodes ?? [])]) {
      const hit = code && byCode.get(lower(code))
      if (hit && hit.id !== exceptId) {
        throw new ProductError(`Штрихкод ${code} уже є в товарі «${hit.name}»`, { code: 'CODE_TAKEN', field: 'code' })
      }
    }
  }
  // товари з варіантами: назва без характеристик → товар (groupId); товар → його варіанти; поєднання значень → варіант
  const groupOfBase = new Map()
  const members = new Map()
  const combo = new Map()
  const join = (p) => {
    const { groupId } = p.variant
    if (!members.has(groupId)) members.set(groupId, new Map())
    members.get(groupId).set(p.id, p)
    combo.set(`${groupId}|${optionsKey(optionsOf(p))}`, p.id)
    if (!groupOfBase.has(lower(baseName(p)))) groupOfBase.set(lower(baseName(p)), groupId)
  }
  const leave = (p) => combo.get(`${p.variant.groupId}|${optionsKey(optionsOf(p))}`) === p.id && combo.delete(`${p.variant.groupId}|${optionsKey(optionsOf(p))}`)
  for (const p of all) if (p.networkId === networkId && isVariant(p)) join(p)
  // рядок з ID варіанта каже, який це товар, — і для нових рядків з такою самою (можливо, новою) назвою
  for (const item of items) {
    const p = item.variant && item.id ? byId.get(item.id) : null
    if (p && isVariant(p)) groupOfBase.set(lower(item.variant.base), p.variant.groupId)
  }
  const changedGroups = new Map() // товар → варіант з файлу, з якого беремо загальне
  // порожня ціна в товару, що вже є, — як була (а не 0)
  const kept = (value, was) => (value === undefined || value === null || value === '' ? String(was ?? '') : value)
  for (const item of items) {
    try {
      const { addCodes = [], ...fromFile } = item.card
      const current =
        (item.id && byId.get(item.id)) ||
        (fromFile.code && byCode.get(lower(fromFile.code))) ||
        // варіант за артикулом не шукаємо: артикул буває один на всі варіанти товару
        (!item.variant && onlyBySku(fromFile.sku)) ||
        null
      if (current && !canEditHere) throw new ProductError('Немає правила «Змінювати товари»', { code: 'FORBIDDEN' })
      if (!current && !canAddHere) throw new ProductError('Немає правила «Додавати товари»', { code: 'FORBIDDEN' })
      // штрихкоди: порожньо в товару, що вже є, — як були; штрихкод з файлу — один із додаткових цього товару — головний не
      // міняється; решта штрихкодів клітинки — до додаткових (без повторів)
      const own = current ? lowerCodesOf(current) : []
      const fileCode = String(fromFile.code ?? '').trim()
      const main = current && (!fileCode || (own.includes(lower(fileCode)) && lower(fileCode) !== lower(current.code))) ? (current.code ?? '') : fileCode
      const extra = [fileCode, ...addCodes].filter((c) => c && lower(c) !== lower(main))
      const codes = extra.length ? { codes: [main, ...(current?.altCodes ?? []), ...extra] } : {}
      const data = {
        ...fromFile,
        code: main,
        ...codes,
        salePrice: current ? kept(fromFile.salePrice, current.salePrice) : fromFile.salePrice,
        purchasePrice: current ? kept(fromFile.purchasePrice, current.purchasePrice) : (fromFile.purchasePrice ?? ''),
        purchaseCurrency: item.card.purchaseCurrency ?? current?.purchaseCurrency,
        // немає стовпця «ПДВ» — ставка лишається як була
        vat: item.card.vat ?? current?.vat,
        // немає стовпця «Група» — група лишається як була; правило знижки з Excel не змінюється
        groupId: item.card.groupId ?? current?.groupId ?? '',
        discount: current?.discount,
        // фото з Excel (стовпець «Фото», файли в .zip, посилання) — замість старих; немає — як були
        photos: item.card.photos ?? current?.photos ?? [],
        mainPhoto: item.card.photos ? 0 : (current?.mainPhoto ?? 0),
      }
      let variant = null
      if (item.variant) {
        const options = normalizeOptions(item.variant.options)
        const base = item.variant.base.trim()
        const groupId = (current && isVariant(current) ? current.variant.groupId : groupOfBase.get(lower(base))) ?? newId()
        const taken = combo.get(`${groupId}|${optionsKey(options)}`)
        if (taken && taken !== current?.id) throw new ProductError(`Варіант «${labelOf(options)}» цього товару вже є`, { code: 'INVALID', field: 'options' })
        const mates = members.get(groupId)
        const first = mates?.values().next().value ?? null
        variant = {
          groupId,
          base: !current && first ? baseName(first) : base,
          options,
          pos: current?.variant?.pos ?? Math.max(-1, ...[...(mates?.values() ?? [])].map((p) => p.variant.pos ?? 0)) + 1,
          common: first?.variant.common ?? [],
          commonMain: first?.variant.commonMain ?? 0,
        }
        data.name = variantName(variant.base, options)
        // новий варіант товару, що вже є, — загальне від товару
        if (!current && first) Object.assign(data, { unit: first.unit, groupId: first.groupId, discount: first.discount, photos: variant.common, mainPhoto: variant.commonMain })
      } else if (current && isVariant(current)) data.name = current.name
      const card = cleanCard(networkId, data)
      assertFree(card, current?.id)
      if (current) {
        const next = {
          ...current,
          ...card,
          // таблицю завантажили в цю точку — її товари тепер і тут
          placedAt: { ...current.placedAt, [storeId]: true },
          minStock: item.minStock !== undefined ? withMinStock(current.minStock, storeId, item.minStock) : current.minStock,
          ...(variant ? { variant } : {}),
        }
        all[at.get(current.id)] = next
        unindex(current)
        index(next)
        if (isVariant(current)) leave(current)
        if (isVariant(next)) {
          join(next)
          if (!changedGroups.has(next.variant.groupId)) changedGroups.set(next.variant.groupId, next)
        }
        updated.push({ row: item.row, product: next })
      } else {
        const created = {
          id: newId(),
          networkId,
          ...card,
          placedAt: { [storeId]: true },
          stock: { [storeId]: 0 },
          minStock: withMinStock({}, storeId, item.minStock),
          createdAt: new Date().toISOString(),
          ...(variant ? { variant } : {}),
        }
        at.set(created.id, all.length)
        all.push(created)
        index(created)
        if (variant) join(created)
        added.push({ row: item.row, product: created })
      }
    } catch (err) {
      errors.push({ row: item.row, message: err?.message || 'Не вдалося зберегти рядок' })
    }
  }
  // назву, групу чи одиницю товару у файлі змінили — однаково в усіх його варіантах, і в тих, яких у файлі немає
  for (const [groupId, from] of changedGroups) {
    for (const id of members.get(groupId).keys()) {
      const i = at.get(id)
      if (id !== from.id) all[i] = withCommon(all[i], from)
    }
  }
  if (added.length || updated.length) writeAll(all)
  return { added, updated, errors }
}

/**
 * Фото з Excel — до вже збережених товарів (components/products/products-excel: спершу товари, фото — у фоні слідом).
 * photosById: Map id товару → ['ph:…'] — замість старих фото товару (у варіанта — замість своїх, загальні лишаються);
 * ключ «variants:<groupId>» — загальні фото товару з варіантами. Одним записом на всю пачку.
 */
export function setImportedPhotos(networkId, storeId, photosById) {
  if (!hasRule(networkId, storeId, 'productsAdd') && !hasRule(networkId, storeId, 'productsEdit')) return 0
  let changed = 0
  const next = readAll().map((p) => {
    const photos = p.networkId === networkId ? photosById.get(p.id) : null
    const common = p.networkId === networkId && isVariant(p) ? photosById.get(`variants:${p.variant.groupId}`) : null
    if (!photos?.length && !common?.length) return p
    changed++
    if (!isVariant(p)) return { ...p, photos, mainPhoto: 0 }
    const variant = common?.length ? { ...p.variant, common: common.slice(0, MAX_PRODUCT_PHOTOS), commonMain: 0 } : p.variant
    const own = (photos?.length ? photos : ownPhotosOf(p)).filter((x) => !variant.common.includes(x)).slice(0, MAX_PRODUCT_PHOTOS - variant.common.length)
    return { ...p, ...joinPhotos(own, 0, variant.common, variant.commonMain ?? 0), variant }
  })
  if (changed) writeAll(next)
  return changed
}

/**
 * Старі фото (data-URL у записі) товарів цих мереж → окремі файли «ph:…» (lib/photo-migrate.js).
 * Записує лише товари, де фото справді перейшли у файли; інші зміни товарів за цей час не губляться
 * (читаємо свіжі дані вже після збереження фото). → кількість переписаних товарів
 */
export async function migrateLegacyPhotos(networkIds) {
  const ids = new Set(networkIds)
  const legacy = readAll().filter((p) => ids.has(p.networkId) && (p.photos ?? []).some(isLegacyPhoto))
  if (!legacy.length) return 0
  const refs = new Map()
  for (const product of legacy) {
    for (const photo of product.photos) {
      if (isLegacyPhoto(photo) && !refs.has(photo)) refs.set(photo, await storePhoto(photo))
    }
  }
  const moved = (photo) => isPhotoRef(refs.get(photo))
  let changed = 0
  const next = readAll().map((p) => {
    if (!ids.has(p.networkId) || !(p.photos ?? []).some(moved)) return p
    changed++
    return { ...p, photos: p.photos.map((photo) => (moved(photo) ? refs.get(photo) : photo)) }
  })
  if (changed) writeAll(next)
  return changed
}

/**
 * Видалили групу (lib/product-groups): товари з неї — у targetId (батьківська група) або без групи ('' / null).
 * Права перевіряє той, хто видаляє групу.
 */
export function moveProductsToGroup(networkId, groupIds, targetId) {
  const from = new Set(groupIds)
  const all = readAll()
  if (!all.some((p) => p.networkId === networkId && from.has(p.groupId))) return
  writeAll(all.map((p) => (p.networkId === networkId && from.has(p.groupId) ? { ...p, groupId: targetId ?? '' } : p)))
}

/**
 * Дії над кількома товарами одразу (сторінка «Товари», галочки в рядках) — одним записом.
 * Група — правило «Змінювати товари»; видалення — «Видаляти товари».
 */
export async function setProductsGroup(networkId, storeId, ids, groupId) {
  requireRule(networkId, storeId, 'productsEdit')
  // група — одна на товар: перенесли один варіант — переносяться всі
  const set = withSiblings(readAll(), ids)
  writeAll(readAll().map((p) => (p.networkId === networkId && set.has(p.id) ? { ...p, groupId: groupId ?? '' } : p)))
}

export async function deleteProducts(networkId, storeId, ids) {
  requireRule(networkId, storeId, 'productsDelete')
  const set = new Set(ids)
  writeAll(readAll().filter((p) => !(p.networkId === networkId && set.has(p.id))))
}

/** Удалить товар из каталога сети (из всех магазинов и складов). */
export async function deleteProduct(productId, storeId) {
  const all = readAll()
  const current = all.find((p) => p.id === productId)
  if (!current) return
  requireRule(current.networkId, storeId, 'productsDelete')
  writeAll(all.filter((p) => p.id !== productId))
}

/**
 * Документ «Облік» проведено: змінити залишки магазину (і ціну закупівлі з приходу).
 * Викликає лише сервіс документів (lib/stock-docs) — він сам перевіряє права.
 * changes: [{ productId, delta? , set?, purchasePrice?, salePrice? }] — delta додає, set ставить залишок.
 */
export function applyStockChanges(storeId, changes) {
  const byId = new Map(changes.map((c) => [c.productId, c]))
  const round = (value) => Math.max(0, Math.round(value * 1000) / 1000)
  writeAll(
    readAll().map((p) => {
      const change = byId.get(p.id)
      if (!change) return p
      const current = stockAt(p, storeId)
      const next = change.set !== undefined ? round(change.set) : round(current + (change.delta ?? 0))
      return {
        ...p,
        ...(change.purchasePrice !== undefined ? { purchasePrice: change.purchasePrice } : {}),
        ...(change.salePrice !== undefined ? { salePrice: change.salePrice } : {}),
        stock: { ...p.stock, [storeId]: next },
      }
    }),
  )
}
