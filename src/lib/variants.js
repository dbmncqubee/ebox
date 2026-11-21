/**
 * Варіанти товару (рішення власника 2026-11-20): КОЖЕН варіант — повноцінний товар (свій артикул, код, ціна закупівлі
 * й продажу у своїй валюті, фото, залишок; у чеках, обліку й ДПС — окремо), а на сторінці «Товари», на касі й у приході
 * варіанти одного товару показуються РАЗОМ: один рядок, що розгортається / вікно вибору / сітка кількостей.
 * Зв’язок — product.variant = { groupId, base, options: [{ name, value }], ownPhotos } (lib/products normalizeVariant).
 */

/** «Чорний · M» — значення ознак варіанту (без назви товару). */
/** Значення ознак варіанту — завжди масив (зіпсований запис не валить сторінку). */
export const optionsOf = (product) => (Array.isArray(product?.variant?.options) ? product.variant.options : [])

export const optionLabel = (product) => optionsOf(product).map((o) => o.value).join(' · ')

/**
 * Групи варіантів серед товарів: Map groupId → { groupId, base, attributes: [{ name, values }], variants }.
 * Ознаки й значення — у порядку першої появи (так, як їх задали у вікні товару); варіанти — у тому ж порядку
 * (перша ознака, потім друга…), щоб «S, M, L, XL» не ставали за абеткою «L, M, S, XL».
 */
export function variantGroups(products) {
  const groups = new Map()
  for (const p of products) {
    const v = p.variant
    if (!v?.groupId) continue
    let g = groups.get(v.groupId)
    if (!g) groups.set(v.groupId, (g = { groupId: v.groupId, base: v.base || p.name, attributes: [], variants: [] }))
    g.variants.push(p)
    // збережений порядок ознак і значень (як задали у вікні товару) — першим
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
 * single — якщо з групи у list лише один варіант, показати його самого (пошук за артикулом варіанту).
 */
export function collapseVariants(list, groups, { single = false } = {}) {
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
  // варіанти всередині — у порядку ознак (Чорний S, M, L…), а не за сортуванням таблиці
  for (const x of out) {
    if (!x.group) continue
    const order = new Map(x.group.variants.map((p, i) => [p.id, i]))
    x.matches.sort((a, b) => order.get(a.id) - order.get(b.id))
  }
  if (!single) return out
  return out.map((x) => (x.group && x.matches.length === 1 && x.group.variants.length > 1 ? x.matches[0] : x))
}

/** Варіант групи з такими значеннями ознак ({ Колір: 'Чорний', Розмір: 'M' }) або undefined. */
export function findVariant(group, picked) {
  return group.variants.find((p) => optionsOf(p).every((o) => picked[o.name] === o.value))
}

/** Найменше й найбільше значення: «450–490» або одне число. */
export function range(values) {
  const list = values.filter((v) => Number.isFinite(v))
  if (!list.length) return null
  return { min: Math.min(...list), max: Math.max(...list) }
}
