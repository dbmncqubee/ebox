/**
 * Товар з варіантами (власник 2026-12-16, варіант Б: «чтобы вариантный товар сперва нужно было включить … каждая вкладка
 * отвечает за каждый свой вариант»): у кожного варіанта (колір, розмір, об’єм…) свої штрихкоди, артикул, ціни, ПДВ, УКТЗЕД,
 * залишок, характеристики й фото; спільні — назва, група, знижка, одиниця й загальні фото.
 *
 * Для чеків, залишків, документів, етикеток і ДПС КОЖЕН варіант — окремий запис товару (свій id). Зв’язок — поле
 *   product.variant = { groupId — спільний для всіх варіантів товару, base — назва товару без характеристик,
 *                       options: [{ name: 'Колір', value: 'Чорний' }, …], pos — порядок варіанта в товарі,
 *                       common: ['ph:…'] — загальні фото, commonMain — номер головного з них };
 *   product.name = «Футболка базова, чорний, M» — так варіант називається всюди, де він сам по собі (чек, документ, етикетка);
 *   product.photos = свої фото варіанта, далі загальні: фото живі, доки вони є в photos хоч одного товару (server/photos.js).
 * Старий вигляд (до 2026-12-06, без common) — не варіант: lib/products його відкидає.
 */

/** Найбільше характеристик, що відрізняють варіанти (Колір, Розмір…), і варіантів в одному товарі. */
export const MAX_OPTIONS = 4
export const MAX_VARIANTS = 200

const tidy = (text, max) => String(text ?? '').trim().replace(/\s+/g, ' ').slice(0, max)
const lower = (text) => String(text ?? '').trim().toLocaleLowerCase('uk')

/** Запис варіанта — новий вигляд (з загальними фото). */
export const isVariantData = (variant) => Boolean(variant && typeof variant === 'object' && variant.groupId && Array.isArray(variant.common))
export const isVariant = (product) => isVariantData(product?.variant)

/** [{ name, value }] — без порожніх і без повторів назви. */
export function normalizeOptions(options) {
  const seen = new Set()
  const out = []
  for (const o of Array.isArray(options) ? options : []) {
    const name = tidy(o?.name, 40)
    const value = tidy(o?.value, 60)
    if (!name || !value || seen.has(lower(name))) continue
    seen.add(lower(name))
    out.push({ name, value })
    if (out.length >= MAX_OPTIONS) break
  }
  return out
}

/** Значення характеристик варіанта — завжди масив. */
export const optionsOf = (product) => (isVariant(product) && Array.isArray(product.variant.options) ? product.variant.options : [])

/** «Чорний, M» — підпис варіанта (вкладка вікна, рядок під товаром). */
export const labelOf = (options) => options.map((o) => o.value).filter(Boolean).join(', ')
export const optionLabel = (product) => labelOf(optionsOf(product))

/** Назва товару без характеристик (звичайний товар — його назва). */
export const baseName = (product) => (isVariant(product) ? product.variant.base || product.name : (product?.name ?? ''))

// «Чорний» → «чорний»: звичайне українське слово з великої; «M», «XL», «Bosch» — як є
const inName = (value) => (/^[А-ЯІЇЄҐ][а-яіїєґ'’ʼ\s-]+$/u.test(value) ? value.charAt(0).toLocaleLowerCase('uk') + value.slice(1) : value)
/** Назва варіанта для чека, документа й етикетки: «Футболка базова, чорний, M». */
export const variantName = (base, options) => [String(base ?? '').trim(), ...options.map((o) => inName(o.value))].filter(Boolean).join(', ')

/** Однакові варіанти — ті самі назви й значення без регістру, у будь-якому порядку. */
export const optionsKey = (options) =>
  options
    .map((o) => `${lower(o.name)}\u0001${lower(o.value)}`)
    .sort()
    .join('\u0000')

/** Загальні фото товару й власні фото варіанта (звичайний товар — усі власні). */
export const commonPhotosOf = (product) => (isVariant(product) ? product.variant.common : [])
export const ownPhotosOf = (product) => {
  const photos = product?.photos ?? []
  if (!isVariant(product)) return photos
  const common = new Set(product.variant.common)
  return photos.filter((p) => !common.has(p))
}
/** Свої + загальні → { photos, mainPhoto } запису: спершу свої; своїх немає — головне загальне. */
export function joinPhotos(own, ownMain, common, commonMain) {
  const mine = own.filter((p) => !common.includes(p))
  const main = mine.length ? mine.indexOf(own[ownMain] ?? own[0]) : commonMain
  return { photos: [...mine, ...common], mainPhoto: Math.max(0, main) }
}

const byPos = (a, b) => (a.variant.pos ?? 0) - (b.variant.pos ?? 0)

/**
 * Варіанти серед товарів: Map groupId → { groupId, key, base, names: [назви характеристик], variants (за порядком), face }.
 * face — «товар» для мініатюри рядка: загальне фото, а немає — фото першого варіанта.
 */
export function variantGroups(products) {
  const groups = new Map()
  for (const p of products) {
    if (!isVariant(p)) continue
    const { groupId } = p.variant
    const g = groups.get(groupId)
    if (g) g.variants.push(p)
    else groups.set(groupId, { groupId, key: `variants:${groupId}`, variants: [p] })
  }
  for (const g of groups.values()) {
    g.variants.sort(byPos)
    const first = g.variants[0]
    g.base = baseName(first)
    g.names = namesOf(g.variants)
    const common = first.variant.common
    const withPhoto = common.length ? null : g.variants.find((p) => p.photos?.length)
    g.face = { id: g.key, name: g.base, photos: common.length ? common : (withPhoto?.photos ?? []), mainPhoto: common.length ? (first.variant.commonMain ?? 0) : (withPhoto?.mainPhoto ?? 0) }
  }
  return groups
}

/** Назви характеристик варіантів у порядку, як вони вперше трапились. */
export function namesOf(variants) {
  const names = []
  for (const p of variants) for (const o of optionsOf(p)) if (!names.some((n) => lower(n) === lower(o.name))) names.push(o.name)
  return names
}

/** Усі варіанти того самого товару, що й product (за порядком); звичайний товар — [product]. */
export const siblingsOf = (products, product) =>
  isVariant(product) ? products.filter((p) => p.networkId === product.networkId && isVariant(p) && p.variant.groupId === product.variant.groupId).sort(byPos) : [product]

/**
 * Список для показу: звичайні товари — як є; варіанти одного товару — ОДИН елемент { group, matches } на місці першого
 * (matches — ті, що пройшли пошук і фільтри, за порядком). Немає жодного варіанта — той самий масив.
 */
export function collapseVariants(list, groups) {
  if (!groups.size) return list
  const out = []
  const at = new Map()
  for (const p of list) {
    const g = isVariant(p) ? groups.get(p.variant.groupId) : null
    if (!g) {
      out.push(p)
      continue
    }
    const entry = at.get(g.groupId)
    if (entry) entry.matches.push(p)
    else {
      const next = { group: g, matches: [p] }
      at.set(g.groupId, next)
      out.push(next)
    }
  }
  for (const entry of at.values()) entry.matches.sort(byPos)
  return out
}

/**
 * Рядки списку: після розгорнутого товару — його варіанти. open — Set groupId; searching — розгорнуто всі (шукали — показуємо,
 * що знайшлося). → [товар | { group, matches, open } | { child: товар, group, last }]
 */
export function variantRows(entries, open, searching = false) {
  const out = []
  for (const x of entries) {
    if (!x.group) {
      out.push(x)
      continue
    }
    const shown = searching || open.has(x.group.groupId)
    out.push({ ...x, open: shown })
    if (shown) x.matches.forEach((p, i) => out.push({ child: p, group: x.group, last: i === x.matches.length - 1 }))
  }
  return out
}

/** Ключ рядка (id товару чи «variants:…») і товар для його мініатюри. */
export const rowKey = (x) => (x.child ? x.child.id : x.group ? x.group.key : x.id)
export const rowFace = (x) => (x.child ? x.child : x.group ? x.group.face : x)

/** Ціна товару з варіантами: { min, same } — у гривнях функцією uah(товар); same — в усіх однакова. */
export function priceRange(variants, uah) {
  const values = variants.map(uah).filter((v) => Number.isFinite(v))
  if (!values.length) return null
  const min = Math.min(...values)
  return { min, same: values.length === variants.length && Math.max(...values) === min }
}

/** Скільки поєднань дадуть значення (без самих поєднань: 30 × 30 × 30 × 30 — це 810 000). */
const filled = (attributes) => attributes.filter((a) => tidy(a.name, 40) && a.values.length)
export const combineCount = (attributes) => {
  const list = filled(attributes)
  return list.length ? list.reduce((n, a) => n * a.values.length, 1) : 0
}

/** Усі поєднання значень: [{ name, values }] → [[{ name, value }, …], …] (перша характеристика — зовнішня). */
export function combine(attributes) {
  return filled(attributes)
    .reduce((acc, a) => acc.flatMap((row) => a.values.map((value) => [...row, { name: tidy(a.name, 40), value }])), [[]])
    .filter((row) => row.length)
}
