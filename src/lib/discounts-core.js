/**
 * ГРУПИ ТОВАРІВ і ЗНИЖКИ НА КАСІ (рішення власника 2026-11-17). Чисті функції без залежностей: програма (lib/discounts) і сервер
 * (server/pricing.js) рахують однаково.
 *
 * Групи — дерево будь-якої глибини, спільне для мережі: network.productGroups =
 *   [{ id, name, parentId: string | null, discount: Rule }]
 * Товар — у будь-якій групі (product.groupId; немає — без групи) і зі своїм правилом знижки (product.discount).
 *
 * Правило знижки Rule = { mode, value }:
 *   'inherit' — як вище (товар → його група → батьківська група → … → мережа);
 *   'off'     — заборонено;
 *   'percent' — не більше value % від суми позиції;
 *   'amount'  — не більше value ₴ на одиницю товару.
 * Діє НАЙБЛИЖЧЕ правило, що не «як вище».
 *
 * Мережа: network.discountPolicy = { enabled, maxPercent: number | null, maxAmount: number | null, notBelowCost }
 *   enabled      — знижки на касі взагалі (вимкнено — ніде не можна);
 *   maxPercent   — максимум для всіх товарів, %, де нижче не задано свого (null — без обмежень);
 *   maxAmount    — або максимум у ₴ на одиницю товару (рішення власника 2026-11-30; діє, лише коли maxPercent — null);
 *   notBelowCost — ціна зі знижкою не нижча за ціну закупівлі (діє для будь-якої знижки).
 *
 * Хто дає знижку: правило учасника «Давати знижку» (rules.js 'discount') і його особистий максимум
 * у точці (discountLimit, %; немає — без обмежень). Власник — без особистого обмеження.
 * На касі діє найменше з обмежень: товару (групи / мережі), учасника й «не нижче закупівлі».
 */
import { roundingOf, roundPrice } from './rounding-core.js'
const round2 = (value) => Math.round(value * 100) / 100
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

export const DISCOUNT_MODES = ['inherit', 'off', 'percent', 'amount']
export const INHERIT = Object.freeze({ mode: 'inherit', value: 0 })

/** Максимум суми на одиницю (₴) — щоб не ввели нереальне. */
const MAX_AMOUNT = 1_000_000

/* ---------- правила ---------- */

/** Правило знижки в чистому вигляді (невідоме / неправильне — «як вище»). */
export function normalizeRule(raw) {
  const mode = DISCOUNT_MODES.includes(raw?.mode) ? raw.mode : 'inherit'
  if (mode === 'inherit' || mode === 'off') return { mode, value: 0 }
  const n = Number(raw?.value)
  const max = mode === 'percent' ? 100 : MAX_AMOUNT
  if (!Number.isFinite(n) || n < 0) return { ...INHERIT }
  return { mode, value: Math.min(max, round2(n)) }
}

export function policyOf(network) {
  const raw = network?.discountPolicy ?? {}
  const max = Number(raw.maxPercent)
  return {
    enabled: raw.enabled === undefined ? true : Boolean(raw.enabled),
    maxPercent: raw.maxPercent == null || !Number.isFinite(max) || max < 0 ? null : Math.min(100, round2(max)),
    maxAmount: raw.maxPercent == null && raw.maxAmount != null && Number(raw.maxAmount) >= 0 && Number.isFinite(Number(raw.maxAmount)) ? Math.min(MAX_AMOUNT, round2(Number(raw.maxAmount))) : null,
    notBelowCost: Boolean(raw.notBelowCost),
  }
}

const pct = (n) => `${String(round2(n)).replace('.', ',')}%`
const uah = (n) => `${round2(n).toFixed(2).replace('.', ',')} ₴`

/** Коротко про правило: «до 5%», «до 10,00 ₴ за од.», «Заборонено», «Як вище». */
export function ruleText(rule) {
  const r = normalizeRule(rule)
  if (r.mode === 'off') return 'Без знижок'
  if (r.mode === 'percent') return `Знижка до ${pct(r.value)}`
  if (r.mode === 'amount') return `Знижка до ${uah(r.value)} за од.`
  return 'Знижка як вище'
}

/* ---------- групи ---------- */

/** Групи мережі в чистому вигляді (батько, якого немає, — верхній рівень; цикли розриваються). */
export function groupsOf(network) {
  const raw = Array.isArray(network?.productGroups) ? network.productGroups : []
  const list = raw
    .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && g.name.trim())
    .map((g) => ({ id: g.id, name: g.name.trim().slice(0, 100), parentId: typeof g.parentId === 'string' ? g.parentId : null, discount: normalizeRule(g.discount) }))
  const ids = new Set(list.map((g) => g.id))
  const byId = new Map(list.map((g) => [g.id, g]))
  for (const g of list) {
    if (g.parentId && !ids.has(g.parentId)) g.parentId = null
    // цикл (a → b → a) — розриваємо на цій групі
    const seen = new Set([g.id])
    let p = g.parentId
    while (p) {
      if (seen.has(p)) {
        g.parentId = null
        break
      }
      seen.add(p)
      p = byId.get(p)?.parentId ?? null
    }
  }
  return list
}

const collator = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' })

/**
 * Дерево плоским списком у порядку показу (за абеткою, підгрупи — одразу під батьком):
 * [{ ...група, depth, path: 'Напої / Пиво', hasChildren }]
 */
export function groupTree(groups) {
  const children = new Map()
  for (const g of groups) {
    const key = g.parentId ?? ''
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(g)
  }
  const out = []
  const walk = (parentId, depth, prefix) => {
    const list = (children.get(parentId ?? '') ?? []).slice().sort((a, b) => collator.compare(a.name, b.name))
    for (const g of list) {
      const path = prefix ? `${prefix} / ${g.name}` : g.name
      out.push({ ...g, depth, path, hasChildren: children.has(g.id) })
      walk(g.id, depth + 1, path)
    }
  }
  walk(null, 0, '')
  return out
}

/** Група і всі її підгрупи (id). */
export function withDescendants(groups, groupId) {
  const out = new Set([groupId])
  let grew = true
  while (grew) {
    grew = false
    for (const g of groups) {
      if (g.parentId && out.has(g.parentId) && !out.has(g.id)) {
        out.add(g.id)
        grew = true
      }
    }
  }
  return out
}

/** Шлях групи: «Напої / Пиво» ('' — немає такої). */
export function groupPath(groups, groupId) {
  const byId = new Map(groups.map((g) => [g.id, g]))
  const names = []
  const seen = new Set()
  let id = groupId
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id)
    names.unshift(byId.get(id).name)
    id = byId.get(id).parentId
  }
  return names.join(' / ')
}

/**
 * Групи за шляхом «Напої / Пиво» (імпорт з Excel): знаходить існуючі (без різниці великих літер),
 * яких немає — додає. → { groups: новий список, id: група шляху | null, created: скільки додано }
 */
export function ensureGroupPath(groups, path) {
  const names = String(path ?? '')
    .split('/')
    .map((s) => s.trim().replace(/\s+/g, ' ').slice(0, 100))
    .filter(Boolean)
  let list = groups
  let parentId = null
  let created = 0
  for (const name of names) {
    const lower = name.toLocaleLowerCase('uk')
    let found = list.find((g) => (g.parentId ?? null) === parentId && g.name.toLocaleLowerCase('uk') === lower)
    if (!found) {
      found = { id: newId(), name, parentId, discount: { ...INHERIT } }
      list = [...list, found]
      created++
    }
    parentId = found.id
  }
  return { groups: list, id: parentId, created }
}

/* ---------- обмеження знижки ---------- */

/**
 * Яке правило діє для товару: { rule, source: 'product' | 'group' | 'network', name? }.
 * rule.mode — 'off' | 'percent' | 'amount' | 'none' (мережа без максимуму).
 */
export function effectiveRule(network, product, groups = groupsOf(network)) {
  const own = normalizeRule(product?.discount)
  if (own.mode !== 'inherit') return { rule: own, source: 'product' }
  const byId = new Map(groups.map((g) => [g.id, g]))
  const seen = new Set()
  let id = product?.groupId
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id)
    const g = byId.get(id)
    if (g.discount.mode !== 'inherit') return { rule: g.discount, source: 'group', name: g.name }
    id = g.parentId
  }
  const policy = policyOf(network)
  if (!policy.enabled) return { rule: { mode: 'off', value: 0 }, source: 'network' }
  if (policy.maxPercent != null) return { rule: { mode: 'percent', value: policy.maxPercent }, source: 'network' }
  if (policy.maxAmount != null) return { rule: { mode: 'amount', value: policy.maxAmount }, source: 'network' }
  return { rule: { mode: 'none', value: 0 }, source: 'network' }
}

/** Те саме, але для поля товару «Як у групи (…)»: що діє без власного правила товару. */
export function inheritedText(network, groupId, groups = groupsOf(network)) {
  const { rule } = effectiveRule(network, { groupId, discount: INHERIT }, groups)
  if (rule.mode === 'off') return 'заборонено'
  if (rule.mode === 'percent') return `до ${pct(rule.value)}`
  if (rule.mode === 'amount') return `до ${uah(rule.value)} за од.`
  return 'без обмежень'
}

const floorCents = (value) => Math.max(0, Math.floor(value * 100 + 1e-6) / 100)

/**
 * Скільки максимум знижки можна дати на позицію (₴, на всю кількість) і чому менше:
 *   price, quantity — ціна (₴) і кількість у кошику; cost — ціна закупівлі (₴) або null (невідома);
 *   memberLimit — особистий максимум учасника, % (null — без обмежень).
 * → { cap, gross, blocked: 'причина' | '' }
 */
export function lineCap({ network, product, price, quantity, cost = null, memberLimit = null, groups }) {
  const gross = round2((Number(price) || 0) * (Number(quantity) || 0))
  const { rule, source, name } = effectiveRule(network, product, groups)
  if (rule.mode === 'off') {
    const blocked =
      source === 'product' ? 'Знижку на цей товар заборонено' : source === 'group' ? `Знижки заборонено для групи «${name}»` : 'Знижки на касі вимкнено'
    return { cap: 0, gross, blocked }
  }
  let cap = gross
  if (rule.mode === 'percent') cap = Math.min(cap, (gross * rule.value) / 100)
  if (rule.mode === 'amount') cap = Math.min(cap, rule.value * (Number(quantity) || 0))
  if (memberLimit != null) cap = Math.min(cap, (gross * memberLimit) / 100)
  if (policyOf(network).notBelowCost && cost != null && Number.isFinite(cost)) {
    cap = Math.min(cap, Math.max(0, gross - cost * (Number(quantity) || 0)))
  }
  cap = floorCents(cap)
  return { cap, gross, blocked: cap > 0 ? '' : gross > 0 ? 'Знижку не можна: нижче ціни закупівлі' : '' }
}

/**
 * ЗНИЖКА ПОКУПЦЯ (lib/customers: customer.discount, %): діє сама на кожну позицію, щойно в кошику покупець, і НЕ
 * обмежується правилами товару / групи / мережі, особистим максимумом чи «не нижче закупівлі» (рішення власника
 * 2026-11-18: може бути більшою за правила магазину). Знижка касира — понад неї, лише в межах, що лишились (cap − частка покупця).
 * → ₴ на всю позицію (копійки вниз).
 */
export function customerPart(gross, pct) {
  if (!(pct > 0) || !(gross > 0)) return 0
  return Math.min(round2(gross), floorCents((gross * Math.min(100, pct)) / 100))
}

/** Знижка, введена касиром ({ type: 'percent' | 'amount', value }), → ₴ від бази. */
export function discountAmount(entry, base) {
  if (!entry || !(Number(entry.value) > 0) || !(base > 0)) return 0
  return entry.type === 'percent' ? round2((base * Math.min(100, Number(entry.value))) / 100) : round2(Number(entry.value))
}

/**
 * Знижки кошика: на позиції (своя кожної) і на весь чек (ділиться між позиціями, де ще можна).
 * items: [{ gross, cap, discount?: { type, value } }]; receipt: { type, value } | null.
 * → { lines: [{ own, extra, total }], manual: ₴ разом, room: скільки ще можна на чек після знижок позицій,
 *     receiptWanted: скільки просили на чек (₴), receiptApplied: скільки вийшло }
 * Знижка на чек у відсотках — кожній позиції її відсоток (не більше дозволеного їй);
 * сумою — пропорційно сумам позицій, не більше дозволеного кожній; копійки — по черзі.
 */
export function allocateDiscounts(items, receipt) {
  const own = items.map((it) => Math.min(it.cap, discountAmount(it.discount, it.gross)))
  const net = items.map((it, i) => round2(it.gross - own[i]))
  const roomOf = items.map((it, i) => Math.max(0, round2(it.cap - own[i])))
  const room = round2(roomOf.reduce((a, b) => a + b, 0))
  const extra = items.map(() => 0)
  let receiptWanted = 0
  if (receipt && Number(receipt.value) > 0) {
    if (receipt.type === 'percent') {
      const p = Math.min(100, Number(receipt.value))
      receiptWanted = round2((net.reduce((a, b) => a + b, 0) * p) / 100)
      items.forEach((_, i) => {
        extra[i] = Math.min(roomOf[i], round2((net[i] * p) / 100))
      })
    } else {
      receiptWanted = round2(Number(receipt.value))
      // у копійках: пропорційно залишку суми, не більше дозволеного; що не вмістилось — далі по колу
      let left = Math.round(Math.min(receiptWanted, room) * 100)
      const capC = roomOf.map((r) => Math.round(r * 100))
      const got = capC.map(() => 0)
      let active = capC.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0)
      while (left > 0 && active.length) {
        const weight = active.reduce((a, i) => a + Math.max(net[i], 0.01), 0)
        let spent = 0
        for (const i of active) {
          const share = Math.min(capC[i] - got[i], Math.floor((left * Math.max(net[i], 0.01)) / weight))
          got[i] += share
          spent += share
        }
        left -= spent
        if (spent === 0) {
          // залишились копійки — по одній, поки є куди
          for (const i of active) {
            if (left === 0) break
            if (got[i] < capC[i]) {
              got[i] += 1
              left -= 1
            }
          }
        }
        active = active.filter((i) => got[i] < capC[i])
      }
      got.forEach((c, i) => {
        extra[i] = c / 100
      })
    }
  }
  const lines = items.map((_, i) => ({ own: own[i], extra: extra[i], total: round2(own[i] + extra[i]) }))
  const manual = round2(lines.reduce((a, l) => a + l.total, 0))
  const receiptApplied = round2(extra.reduce((a, b) => a + b, 0))
  return { lines, manual, room, receiptWanted, receiptApplied }
}

/* ---------- акції ---------- */

/*
 * АКЦІЇ (рішення власника 2026-11-30): автоматична знижка на період — network.promos =
 *   [{ id, name, on, from, to ('YYYY-MM-DD', обидва дні включно, за Києвом), storeIds ([] — усі магазини),
 *      all (усі товари) | groupIds (з підгрупами) | productIds, discount: { type: 'percent' | 'amount' (₴ за од.), value } }].
 * Діє сама, як знижка покупця: без правил і меж касира (власник сам вирішив). Акція й знижка покупця НЕ сумуються —
 * на позицію береться більша (autoPart). Знижка касира — понад неї, у межах, що лишились. Каса (sale-page, lib/shifts) і
 * сервер (server/pricing, server/cash) рахують тими самими функціями.
 */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const idList = (v) => (Array.isArray(v) ? [...new Set(v.map(String).filter(Boolean))].slice(0, 5000) : [])

/** Акція в чистому вигляді або null (неправильні дати, без знижки, без товарів). */
export function cleanPromo(raw) {
  if (!raw || typeof raw !== 'object') return null
  const from = String(raw.from ?? '')
  const to = String(raw.to ?? '')
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || to < from) return null
  const type = raw.discount?.type === 'amount' ? 'amount' : 'percent'
  const value = round2(Number(raw.discount?.value))
  if (!(value > 0) || (type === 'percent' && value > 100) || value > MAX_AMOUNT) return null
  const all = Boolean(raw.all)
  const groupIds = all ? [] : idList(raw.groupIds)
  const productIds = all ? [] : idList(raw.productIds)
  if (!all && !groupIds.length && !productIds.length) return null
  return {
    id: String(raw.id || newId()).slice(0, 60),
    name: String(raw.name ?? '').trim().slice(0, 80) || 'Акція',
    on: raw.on !== false,
    from,
    to,
    storeIds: idList(raw.storeIds),
    all,
    groupIds,
    productIds,
    discount: { type, value },
  }
}

const promoCache = new WeakMap()
/** Акції мережі в чистому вигляді (кеш на об’єкт мережі — каса рахує їх на кожну позицію). */
export function promosOf(network) {
  if (!network || typeof network !== 'object') return []
  if (!promoCache.has(network)) promoCache.set(network, (Array.isArray(network.promos) ? network.promos : []).map(cleanPromo).filter(Boolean))
  return promoCache.get(network)
}

/** День за Києвом «YYYY-MM-DD» (і на касі, і на сервері — однаково). */
export const kyivDay = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(at instanceof Date ? at : new Date(at))

/** Чи діє акція в цей день у цьому магазині. */
export const promoActive = (promo, storeId, day) => promo.on && promo.from <= day && day <= promo.to && (!promo.storeIds.length || promo.storeIds.includes(storeId))

/** Чи стосується акція товару: усі / сам товар / його група чи будь-яка вища. */
function promoCovers(promo, product, groupsById) {
  if (promo.all) return true
  if (product && promo.productIds.includes(product.id)) return true
  const seen = new Set()
  for (let id = product?.groupId || null; id && !seen.has(id); id = groupsById.get(id)?.parentId ?? null) {
    seen.add(id)
    if (promo.groupIds.includes(id)) return true
  }
  return false
}

/**
 * Знижка акції на позицію: найбільша з чинних, ₴ на всю кількість (копійки вниз). → { part, promo }.
 * gross — ціна × кількість; at — момент продажу (Date / ISO), за замовчуванням зараз.
 */
export function promoPart({ network, product, gross, quantity, storeId, at = new Date(), groups }) {
  const list = promosOf(network)
  if (!list.length || !(gross > 0)) return { part: 0, promo: null }
  const day = kyivDay(at)
  const groupsById = new Map((groups ?? groupsOf(network)).map((g) => [g.id, g]))
  let best = { part: 0, promo: null }
  for (const promo of list) {
    if (!promoActive(promo, storeId, day) || !promoCovers(promo, product, groupsById)) continue
    const raw = promo.discount.type === 'percent' ? (gross * promo.discount.value) / 100 : promo.discount.value * (Number(quantity) || 0)
    const part = Math.min(round2(gross), floorCents(raw))
    if (part > best.part) best = { part, promo }
  }
  return best
}

/**
 * Автоматична частина знижки позиції — більша з акції й знижки покупця (не сумуються).
 * → { auto, promo (₴ акції або 0), buyer (₴ покупця або 0), promoName }
 */
export function autoPart({ network, product, gross, quantity, storeId, at, groups, buyerPct = 0 }) {
  const p = promoPart({ network, product, gross, quantity, storeId, at, groups })
  const b = customerPart(gross, buyerPct)
  // заокруглення мережі (власник 2026-12-03: «и на сумму со скидкой»): сума позиції після знижки — за тим самим правилом, що й ціни
  // (1 570 − 7 % = 1 460,10 → 1 460 / 1 461 ₴); сервер рахує так само (server/pricing, server/cash)
  const fit = (part) => (part > 0 ? roundedDiscount(network, gross, part) : part)
  return p.part > b ? { auto: fit(p.part), promo: fit(p.part), buyer: 0, promoName: p.promo.name } : { auto: fit(b), promo: 0, buyer: fit(b), promoName: null }
}

/**
 * Знижка позиції з заокругленням мережі: сума після знижки (gross − discount) — за кроком і напрямом заокруглення цін
 * (lib/rounding-core). Вимкнено — як є. Не більша за gross і не менша за нуль; max — межа знижки (₴): заокруглення не виводить
 * за неї (тоді сума заокруглюється вгору — знижка менша).
 */
export function roundedDiscount(network, gross, discount, max = Infinity) {
  const rounding = roundingOf(network)
  if (!rounding.on || !(discount > 0) || !(gross > 0)) return discount
  const net = Math.max(0, round2(gross - discount))
  if (net === 0) return round2(gross)
  let out = round2(gross - roundPrice(net, rounding))
  if (out > max + 0.001) out = round2(gross - roundPrice(net, { ...rounding, priceMode: 'up' }))
  return Math.min(round2(gross), Math.max(0, out))
}

/** Особистий максимум учасника в точці (%), null — без обмежень (власник — завжди null). */
export function memberLimitOf(network, locationId) {
  if (network?.access?.isOwner) return null
  const n = Number(network?.access?.locations?.[locationId]?.discountLimit)
  return Number.isFinite(n) && n > 0 ? Math.min(100, n) : null
}
