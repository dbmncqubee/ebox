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
import { newId } from '@/lib/utils'
import { normalizeRule } from '@/lib/discounts'
import { cleanRule } from '@/lib/payroll'
import { UNITS } from '@/lib/units'
import { isLegacyPhoto, isPhoto, isPhotoRef, storePhoto, storePhotos } from '@/lib/photos'
import { instanceConflicts, instanceIndex, instancesOf, mergeInstances, normalizeInstances, normalizeSerial, serialFields } from '@/lib/serial-core'
import { parsedOf, rememberParsed, stringifyList } from '@/lib/json-cache'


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

/** Старые товары (один магазин: storeId + quantity) → товар сети с остатком в этом магазине. */
function migrate(product) {
  if (product.stock) return product
  const { storeId, quantity, ...rest } = product
  return { ...rest, stock: storeId ? { [storeId]: Number(quantity) || 0 } : {} }
}

/** Товари з рядка сховища: уже розібраний (lib/json-cache — записали тут чи в lib/sync) або розбираємо. */
function parseAll(raw) {
  try {
    if (!raw) return []
    const hinted = parsedOf(PRODUCTS_KEY, raw)
    if (Array.isArray(hinted)) return hinted.every((p) => p.stock) ? hinted : hinted.map(migrate)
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
 * Мінімальний залишок товару в точці (свій у кожного магазину / складу, як і кількість):
 * product.minStock = { [locationId]: число }; 0 / немає — не задано.
 */
export function minStockAt(product, locationId) {
  return Number(product?.minStock?.[locationId] ?? 0)
}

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
  return {
    sku: data.sku?.trim() ?? '',
    code: data.code?.trim() ?? '',
    name: data.name.trim(),
    unit: UNITS[data.unit] ? data.unit : 'pcs',
    purchasePrice: toNumber(data.purchasePrice, 'purchasePrice'),
    purchaseCurrency: toCurrency(networkId, data.purchaseCurrency, 'purchaseCurrency'),
    salePrice: toNumber(data.salePrice, 'salePrice'),
    saleCurrency: toCurrency(networkId, data.saleCurrency, 'saleCurrency'),
    // ставка ПДВ (lib/vat.js) — для чеків платника ПДВ; не задано — 20 %
    vat: vatKey(data.vat),
    // група товарів (lib/discounts.js; '' — без групи) і своє правило знижки на касі ('inherit' — як у групи)
    groupId: typeof data.groupId === 'string' ? data.groupId : '',
    discount: normalizeRule(data.discount),
    photos,
    // номер главного фото; порядок фото не меняется
    mainPhoto: Math.min(Math.max(0, Math.trunc(Number(data.mainPhoto) || 0)), Math.max(photos.length - 1, 0)),
    // варіант товару (колір, розмір…) — лише якщо передали: інакше (Excel, документи) позначка лишається як була
    ...(data.variant !== undefined ? { variant: normalizeVariant(data.variant) } : {}),
    // характеристики (Бренд → Bosch…) — так само: не передали — лишаються як були
    ...(data.specs !== undefined ? { specs: normalizeSpecs(data.specs) } : {}),
    // зарплата продавцю за товар (lib/payroll; вікно товару з правилом «Фінанси») — не передали — лишається як була
    ...(data.payroll !== undefined ? { payroll: cleanRule(data.payroll) } : {}),
    // унікальні номери (lib/serial-core.js): назви номерів і екземпляри — лише якщо передали (вікно товару)
    ...(data.serial !== undefined ? { serial: normalizeSerial(data.serial) } : {}),
    ...(data.instances !== undefined ? { instances: normalizeInstances(data.instances, normalizeSerial(data.serial)?.fields.length ?? 0) } : {}),
    ...(data.instancesRemoved !== undefined ? { instancesRemoved: (data.instancesRemoved ?? []).map(String) } : {}),
  }
}

/**
 * Екземпляри товару після збереження у вікні: продане — як зараз у товарі (його могли продати, поки вікно було відкрите),
 * решта — з вікна (serial-core mergeInstances, те саме робить сервер); номери не повторюються в мережі.
 */
function withInstances(all, networkId, current, next) {
  if (next.serial === undefined && next.instances === undefined && !current?.serial) return next
  const { data, changed } = mergeInstances(current, next)
  if (changed.length) {
    const index = instanceIndex(all.filter((p) => p.id !== current?.id && p.id !== next.id), networkId)
    const fields = serialFields(data)
    const problem = instanceConflicts(
      instancesOf(data).map((item) => ({ item, fields })),
      index
    )[0]
    if (problem) throw new ProductError(problem.message, { code: 'INSTANCE_TAKEN', field: 'instances' })
  }
  return data
}

/**
 * Товар з характеристиками (рішення власника 2026-11-22, варіант «А»): товар — назва, одиниця, ПДВ, група, знижка,
 * ціни й фото «за замовчуванням»; варіанти — всередині. Для чеків, залишків, етикеток і ДПС КОЖЕН варіант — окремий
 * запис товару (свій id, артикул, код, залишок), назва «Шолом Virtue MD-905 (Синій M)».
 * variant = { groupId — спільний для всіх варіантів товару, base — назва без характеристик,
 *             options: [{ name: «Колір», value: «Синій» }, …],
 *             attributes: [{ name, values }] — усі характеристики товару в заданому порядку (S, M, L — не за абеткою),
 *             own: { sale, purchase, photos } — у варіанту СВОЯ ціна продажу / закупівлі / фото; решта — «як у товару»
 *                  (змінили ціну чи фото товару — змінилось у всіх варіантах без своїх) }
 * або null — звичайний товар. ownPhotos — стара позначка (= own.photos).
 */
export function normalizeVariant(variant) {
  if (!variant || typeof variant !== 'object' || !variant.groupId) return null
  const options = (Array.isArray(variant.options) ? variant.options : [])
    .map((o) => ({ name: String(o?.name ?? '').trim(), value: String(o?.value ?? '').trim() }))
    .filter((o) => o.name && o.value)
  const attributes = (Array.isArray(variant.attributes) ? variant.attributes : [])
    .map((a) => ({ name: String(a?.name ?? '').trim(), values: (Array.isArray(a?.values) ? a.values : []).map((v) => String(v).trim()).filter(Boolean) }))
    .filter((a) => a.name && a.values.length)
  const own = variant.own && typeof variant.own === 'object' ? variant.own : {}
  const photos = Boolean(own.photos ?? variant.ownPhotos)
  return {
    groupId: String(variant.groupId),
    base: String(variant.base ?? '').trim(),
    options,
    attributes,
    own: { sale: Boolean(own.sale), purchase: Boolean(own.purchase), photos },
    ownPhotos: photos,
  }
}

/** Назва варіанту (рішення власника 2026-11-20): «Шолом Virtue MD-905 (Синій M)» — назва й значення характеристик у дужках. */
export function variantName(base, options = []) {
  const name = String(base ?? '').trim()
  const values = options.map((o) => String(o.value ?? '').trim()).filter(Boolean)
  return values.length ? `${name} (${values.join(' ')})` : name
}

/**
 * Зберегти товар з характеристиками ОДНИМ записом (усе або нічого).
 *   shared — товар: name (без характеристик), unit, vat, groupId, discount, minStock, ціни за замовчуванням
 *            (salePrice/saleCurrency, purchasePrice/purchaseCurrency — немає правила «Бачити ціну закупівлі» — не передають),
 *            photos + mainPhoto (для варіантів без своїх), attributes;
 *   items  — [{ id?, options, sku, code, salePrice ('' — як у товару), saleCurrency, purchasePrice?, purchaseCurrency?,
 *              photos (свої; null — як у товару), mainPhoto, quantity?, minStock? ('' — як у товару) }];
 *   removeIds — збережені варіанти, які прибрали (правило «Видаляти товари»);
 *   plain — лишився один варіант без характеристик: він знову звичайний товар (variant: null, назва — без дужок).
 * З id — змінити (правило «Змінювати товари»), без — новий (правило «Додавати товари», кількість — у цій точці).
 * → { created: [товар], updated: [товар] }
 */
export async function saveVariantGroup(networkId, storeId, { groupId, shared: sharedIn, items, removeIds = [], plain = false }) {
  const { attributes = [], ...shared } = sharedIn
  if (!items.length) throw new ProductError('Додайте хоча б один варіант', { code: 'INVALID', field: 'variants' })
  if (removeIds.length) requireRule(networkId, storeId, 'productsDelete')
  const sharedPhotos = await storePhotos(shared.photos ?? [])
  const ownPhotos = []
  for (const item of items) ownPhotos.push(item.photos ? await storePhotos(item.photos) : null)
  const removed = new Set(removeIds)
  let all = readAll().filter((p) => !(p.networkId === networkId && removed.has(p.id)))
  const created = []
  const updated = []
  const base = String(shared.name ?? '').trim()
  const filled = (value) => value != null && String(value).trim() !== ''
  const withPurchase = shared.purchasePrice !== undefined
  items.forEach((item, index) => {
    const photos = ownPhotos[index]
    // мінімальний залишок варіанту в цій точці: свій або товару
    const min = filled(item.minStock) ? item.minStock : shared.minStock
    const ownSale = filled(item.salePrice)
    const ownPurchase = withPurchase && filled(item.purchasePrice)
    const variant = plain ? null : { groupId, base, options: item.options, attributes, own: { sale: ownSale, purchase: ownPurchase, photos: Boolean(photos) } }
    const data = {
      ...shared,
      photos: photos ?? sharedPhotos,
      mainPhoto: photos ? item.mainPhoto : shared.mainPhoto,
      name: plain ? base : variantName(base, item.options),
      sku: item.sku,
      code: item.code,
      salePrice: ownSale ? item.salePrice : shared.salePrice,
      saleCurrency: ownSale ? item.saleCurrency || shared.saleCurrency : shared.saleCurrency,
      ...(withPurchase
        ? {
            purchasePrice: ownPurchase ? item.purchasePrice : shared.purchasePrice,
            purchaseCurrency: ownPurchase ? item.purchaseCurrency || shared.purchaseCurrency : shared.purchaseCurrency,
          }
        : {}),
      variant,
      // унікальні номери: екземпляри цього варіанту (назви номерів — у shared, спільні для групи)
      ...(item.instances !== undefined ? { instances: item.instances, instancesRemoved: item.instancesRemoved ?? [] } : {}),
    }
    const label = item.options.map((o) => o.value).join(' · ')
    // помилка варіанту — з його назвою: «Варіант «Синій · M»: товар з таким штрихкодом уже є»
    const fail = (error) => {
      const text = String(error?.message ?? 'Не вдалося зберегти')
      throw new ProductError(label ? `Варіант «${label}»: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text, { code: error?.code, field: 'variants' })
    }
    if (item.id) {
      const current = all.find((p) => p.id === item.id)
      if (!current) throw new ProductError(`Варіант «${label}» не знайдено`, { code: 'NOT_FOUND', field: 'variants' })
      requireRule(current.networkId, storeId, 'productsEdit')
      let card
      try {
        card = cleanCard(networkId, { purchasePrice: String(current.purchasePrice ?? ''), purchaseCurrency: current.purchaseCurrency, ...data })
        assertUnique(all, networkId, card, current.id)
      } catch (error) {
        fail(error)
      }
      let next = {
        ...current,
        ...card,
        minStock: min !== undefined ? withMinStock(current.minStock, storeId, min) : current.minStock,
      }
      try {
        next = withInstances(all, networkId, current, next)
      } catch (error) {
        fail(error)
      }
      all = all.map((p) => (p.id === current.id ? next : p))
      updated.push(next)
    } else {
      requireRule(networkId, storeId, 'productsAdd')
      let card
      let quantity
      try {
        card = cleanCard(networkId, data)
        assertUnique(all, networkId, card)
        quantity = toNumber(item.quantity, 'quantity')
      } catch (error) {
        fail(error)
      }
      let next = {
        id: newId(),
        networkId,
        ...card,
        stock: { [storeId]: quantity },
        minStock: withMinStock({}, storeId, min),
        createdAt: new Date().toISOString(),
      }
      try {
        next = withInstances(all, networkId, null, next)
      } catch (error) {
        fail(error)
      }
      all = [...all, next]
      created.push(next)
    }
  })
  writeAll(all)
  return { created, updated }
}

// штрихкод малими літерами — раз на об’єкт товару (товари не змінюються на місці): перевірка на 20 000 товарів миттєва
const lowerCodes = new WeakMap()
function lowerCode(product) {
  let value = lowerCodes.get(product)
  if (value === undefined) {
    value = String(product.code ?? '').toLocaleLowerCase('uk')
    lowerCodes.set(product, value)
  }
  return value
}

/** Штрихкод у мережі не повторюється (порожній — можна); артикул — може (рішення власника 2026-11-29). */
function assertUnique(products, networkId, product, exceptId) {
  const same = (field) => {
    if (!product[field]) return false
    const value = product[field].toLocaleLowerCase('uk')
    return products.some((p) => p.networkId === networkId && p.id !== exceptId && lowerCode(p) === value)
  }
  if (same('code')) {
    throw new ProductError('Товар з таким штрихкодом уже є', {
      code: 'CODE_TAKEN',
      field: 'code',
    })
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
  const created = withInstances(all, networkId, null, {
    id: newId(),
    networkId,
    ...card,
    stock: { [storeId]: toNumber(data.quantity, 'quantity') },
    minStock: withMinStock({}, storeId, data.minStock),
    createdAt: new Date().toISOString(),
  })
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
  const updated = withInstances(all, current.networkId, current, {
    ...current,
    ...card,
    stock: hasQuantity ? { ...current.stock, [storeId]: toNumber(data.quantity, 'quantity') } : current.stock,
    // мінімальний залишок — для цієї точки, якщо передано
    minStock: data.minStock !== undefined ? withMinStock(current.minStock, storeId, data.minStock) : current.minStock,
  })
  writeAll(all.map((p) => (p.id === productId ? updated : p)))
  return updated
}

/**
 * Імпорт товарів з Excel (lib/products-excel.js) — одним записом. items:
 *   [{ row, id?, card: { name, sku, code, unit, purchasePrice?, purchaseCurrency?, salePrice, saleCurrency }, minStock? }]
 * Існуючий товар — за ID, інакше за артикулом, інакше за кодом (правило «Змінювати товари»);
 * немає — новий (правило «Додавати товари»). Порожня ціна закупівлі (немає стовпця / немає правила
 * «Бачити ціну закупівлі») — лишається як була. Фото — лише якщо у файлі є фото товару (card.photos, уже «ph:…»). Кількість — окремо (stock-docs).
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
  // товари з характеристиками з файлу (card.variantInfo): один groupId на товар — той, що вже є в мережі
  // (у знайденого варіанту або товару з такою самою назвою без характеристик), інакше новий
  const groupIdOf = new Map()
  const variantGroupId = (info, current) => {
    const key = lower(info.base)
    if (groupIdOf.has(key)) return groupIdOf.get(key)
    const existing =
      current?.variant?.groupId ||
      all.find((p) => p.networkId === networkId && p.variant && lower(p.variant.base) === key)?.variant.groupId ||
      newId()
    groupIdOf.set(key, existing)
    return existing
  }
  // покажчики товарів мережі за id / артикулом / кодом — один раз на весь файл (рішення власника 2026-11-20: тисячі
  // товарів; раніше кожен рядок перебирав усі товари мережі — на 3000+ це секунди)
  const at = new Map() // id → позиція в all
  const byId = new Map()
  // артикул може повторюватись (рішення власника 2026-11-29): за артикулом знаходимо товар, лише коли він в одного товару
  const bySku = new Map() // артикул → [товари]
  const byCode = new Map()
  const index = (p) => {
    byId.set(p.id, p)
    const sku = lower(p.sku)
    const code = lower(p.code)
    if (sku) bySku.set(sku, [...(bySku.get(sku) ?? []), p])
    if (code && !byCode.has(code)) byCode.set(code, p)
  }
  const unindex = (p) => {
    const sku = lower(p.sku)
    if (sku && bySku.has(sku)) {
      const left = bySku.get(sku).filter((x) => x !== p)
      if (left.length) bySku.set(sku, left)
      else bySku.delete(sku)
    }
    if (byCode.get(lower(p.code)) === p) byCode.delete(lower(p.code))
  }
  const onlyBySku = (sku) => {
    const list = sku ? bySku.get(lower(sku)) : null
    return list?.length === 1 ? list[0] : null
  }
  all.forEach((p, i) => {
    at.set(p.id, i)
    if (p.networkId === networkId) index(p)
  })
  // те саме, що assertUnique, але за покажчиками
  const assertFree = (card, exceptId) => {
    const taken = (map, value) => {
      const hit = value && map.get(lower(value))
      return Boolean(hit && hit.id !== exceptId)
    }
    if (taken(byCode, card.code)) throw new ProductError('Товар з таким штрихкодом уже є', { code: 'CODE_TAKEN', field: 'code' })
  }
  for (const item of items) {
    try {
      const current =
        (item.id && byId.get(item.id)) ||
        (item.card.code && byCode.get(lower(item.card.code))) ||
        onlyBySku(item.card.sku) ||
        null
      if (current && !canEditHere) throw new ProductError('Немає правила «Змінювати товари»', { code: 'FORBIDDEN' })
      if (!current && !canAddHere) throw new ProductError('Немає правила «Додавати товари»', { code: 'FORBIDDEN' })
      const data = {
        ...item.card,
        purchasePrice: item.card.purchasePrice ?? (current ? String(current.purchasePrice ?? '') : ''),
        purchaseCurrency: item.card.purchaseCurrency ?? current?.purchaseCurrency,
        // немає стовпця «ПДВ» — ставка лишається як була
        vat: item.card.vat ?? current?.vat,
        // немає стовпця «Група» — група лишається як була; правило знижки з Excel не змінюється
        groupId: item.card.groupId ?? current?.groupId ?? '',
        discount: current?.discount,
        // фото з Excel (стовпець «Фото», файли в .zip, посилання) — замість старих; немає — як були
        photos: item.card.photos ?? current?.photos ?? [],
        mainPhoto: item.card.photos ? 0 : (current?.mainPhoto ?? 0),
        ...(item.card.variantInfo
          ? {
              variant: {
                groupId: variantGroupId(item.card.variantInfo, current),
                base: item.card.variantInfo.base,
                options: item.card.variantInfo.options,
                attributes: item.card.variantInfo.attributes ?? [],
                // ціни з файлу: «своя» — та, що відрізняється від найчастішої в товарі (рахує вікно товару);
                // фото — свої, якщо є у файлі
                own: {
                  sale: false,
                  purchase: false,
                  photos: Boolean(item.card.photos?.length) || Boolean(current?.variant?.own?.photos ?? current?.variant?.ownPhotos),
                },
              },
            }
          : {}),
      }
      const card = cleanCard(networkId, data)
      assertFree(card, current?.id)
      if (current) {
        const next = {
          ...current,
          ...card,
          minStock: item.minStock !== undefined ? withMinStock(current.minStock, storeId, item.minStock) : current.minStock,
        }
        all[at.get(current.id)] = next
        unindex(current)
        index(next)
        updated.push({ row: item.row, product: next })
      } else {
        const created = {
          id: newId(),
          networkId,
          ...card,
          stock: { [storeId]: 0 },
          minStock: withMinStock({}, storeId, item.minStock),
          createdAt: new Date().toISOString(),
        }
        at.set(created.id, all.length)
        all.push(created)
        index(created)
        added.push({ row: item.row, product: created })
      }
    } catch (err) {
      errors.push({ row: item.row, message: err?.message || 'Не вдалося зберегти рядок' })
    }
  }
  if (added.length || updated.length) writeAll(all)
  return { added, updated, errors }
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
  const set = new Set(ids)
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
 * Продажа: уменьшить количество проданных товаров в магазине (не ниже нуля).
 * Вызывает только сервис смен (lib/shifts) — он сам проверяет право продавать.
 * @param {{ productId: string, quantity: number }[]} lines
 */
export function applySale(storeId, lines) {
  const sold = new Map(lines.map((line) => [line.productId, line.quantity]))
  writeAll(
    readAll().map((p) =>
      sold.has(p.id)
        ? {
            ...p,
            stock: {
              ...p.stock,
              [storeId]: Math.max(0, Math.round((stockAt(p, storeId) - sold.get(p.id)) * 1000) / 1000),
            },
          }
        : p,
    ),
  )
}

/**
 * Повернення: повернути товар на залишок магазину.
 * Викликає лише сервіс змін (lib/shifts) — він сам перевіряє право і кількість.
 * @param {{ productId: string, quantity: number }[]} lines
 */
export function applyReturn(storeId, lines) {
  const back = new Map()
  for (const line of lines) back.set(line.productId, (back.get(line.productId) ?? 0) + line.quantity)
  writeAll(
    readAll().map((p) =>
      back.has(p.id)
        ? {
            ...p,
            stock: {
              ...p.stock,
              [storeId]: Math.round((stockAt(p, storeId) + back.get(p.id)) * 1000) / 1000,
            },
          }
        : p,
    ),
  )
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
