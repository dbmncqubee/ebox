/**
 * Товар з характеристиками (рішення власника 2026-11-22, варіант «А»): товар і його варіанти (колір, розмір, об’єм…).
 * Для чеків, залишків, етикеток і ДПС КОЖЕН варіант — окремий запис товару (свій артикул, код, залишок), а на сторінці
 * «Товари», на касі й у документах обліку варіанти одного товару показуються РАЗОМ: один рядок / вибір у списку / сітка.
 * Зв’язок — product.variant = { groupId, base, options: [{ name, value }], attributes, own } (lib/products normalizeVariant).
 */
import { stockAt } from '@/lib/products'

/** Значення характеристик варіанту — завжди масив (зіпсований запис не валить сторінку). */
export const optionsOf = (product) => (Array.isArray(product?.variant?.options) ? product.variant.options : [])

/** «Синій · M» — значення характеристик варіанту (без назви товару). */
export const optionLabel = (product) => optionsOf(product).map((o) => o.value).join(' · ')

/** Назва товару без характеристик: «Шолом Virtue MD-905» (звичайний товар — його назва). */
export const baseName = (product) => (product?.variant?.base ? product.variant.base : (product?.name ?? ''))

/**
 * Групи варіантів серед товарів: Map groupId → { groupId, base, attributes: [{ name, values }], variants }.
 * Характеристики й значення — у заданому у вікні товару порядку; варіанти — у тому ж порядку
 * (перша характеристика, потім друга…), щоб «S, M, L, XL» не ставали за абеткою «L, M, S, XL».
 */
export function variantGroups(products) {
  const groups = new Map()
  for (const p of products) {
    const v = p.variant
    if (!v?.groupId) continue
    let g = groups.get(v.groupId)
    if (!g) groups.set(v.groupId, (g = { groupId: v.groupId, base: v.base || p.name, attributes: [], variants: [] }))
    g.variants.push(p)
    for (const a of Array.isArray(v.attributes) ? v.attributes : []) {
      let x = g.attributes.find((y) => y.name === a.name)
      if (!x) g.attributes.push((x = { name: a.name, values: [] }))
      for (const value of Array.isArray(a.values) ? a.values : []) if (!x.values.includes(value)) x.values.push(value)
    }
    for (const o of optionsOf(p)) {
      let a = g.attributes.find((x) => x.name === o.name)
      if (!a) g.attributes.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
  }
  for (const g of groups.values()) {
    // значення, яких не має жоден варіант (прибрали), — не показуємо
    for (const a of g.attributes) a.values = a.values.filter((value) => g.variants.some((p) => optionsOf(p).some((o) => o.name === a.name && o.value === value)))
    g.attributes = g.attributes.filter((a) => a.values.length)
    const rank = (p) =>
      g.attributes.map((a) => {
        const value = optionsOf(p).find((o) => o.name === a.name)?.value
        return a.values.indexOf(value)
      })
    g.variants.sort((x, y) => {
      const rx = rank(x)
      const ry = rank(y)
      for (let i = 0; i < rx.length; i++) if (rx[i] !== ry[i]) return rx[i] - ry[i]
      return 0
    })
  }
  return groups
}

/**
 * Список для показу: товари без варіантів — як є; варіанти одного товару — ОДИН елемент
 * { group, matches } на місці першого з них (matches — ті варіанти групи, що є у list, тобто пройшли пошук і фільтри).
 */
export function collapseVariants(list, groups) {
  const out = []
  const at = new Map()
  for (const p of list) {
    const g = p.variant?.groupId && groups.get(p.variant.groupId)
    if (!g) {
      out.push(p)
      continue
    }
    if (at.has(g.groupId)) out[at.get(g.groupId)].matches.push(p)
    else {
      at.set(g.groupId, out.length)
      out.push({ group: g, matches: [p] })
    }
  }
  for (const x of out) {
    if (!x.group) continue
    const order = new Map(x.group.variants.map((p, i) => [p.id, i]))
    x.matches.sort((a, b) => order.get(a.id) - order.get(b.id))
  }
  return out
}

/** Варіант групи з такими значеннями ({ Колір: 'Синій', Розмір: 'M' }) або undefined. */
export function findVariant(group, picked) {
  return group.variants.find((p) => optionsOf(p).every((o) => picked[o.name] === o.value))
}

/** Найменше й найбільше значення: { min, max } або null. */
export function range(values) {
  const list = values.filter((v) => Number.isFinite(v))
  if (!list.length) return null
  return { min: Math.min(...list), max: Math.max(...list) }
}

/** Разом у точці по всіх варіантах групи. */
export const groupStockAt = (group, locationId) => group.variants.reduce((acc, p) => acc + stockAt(p, locationId), 0)

/**
 * Сітка залишків (рядки — значення першої характеристики, стовпці — другої), коли характеристик рівно дві:
 * { rows: [значення], cols: [значення], cell(row, col) → варіант | undefined }; інакше null.
 */
export function variantGrid(group) {
  if (group.attributes.length !== 2) return null
  const [ra, ca] = group.attributes
  const map = new Map()
  for (const p of group.variants) {
    const o = optionsOf(p)
    map.set(`${o.find((x) => x.name === ra.name)?.value}\u0000${o.find((x) => x.name === ca.name)?.value}`, p)
  }
  return { rowName: ra.name, colName: ca.name, rows: ra.values, cols: ca.values, cell: (r, c) => map.get(`${r}\u0000${c}`) }
}

/** Значення характеристики name у варіанті. */
export const valueOf = (product, name) => optionsOf(product).find((o) => o.name === name)?.value
