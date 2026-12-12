/**
 * «Звіти» (варіант A «Огляд на одній сторінці», власник 2026-12-12): підсумки продажу за період із чеків змін — продажі й
 * повернення. Чисті обчислення без React: сторінка (pages/reports-page.jsx) дає зміни, точки й період.
 *
 * Виручка — гроші: чеки продажу мінус чеки повернення (і передоплати — це теж гроші, що прийшли).
 * Товари — лише чеки, що рухають товар (lib/shifts movesStock: остаточний розрахунок замовлення, звичайний продаж): гроші чека
 * розкладено по позиціях пропорційно їхній сумі зі знижками (бонуси й знижка чека — теж знижка).
 * Прибуток = гроші за товар − собівартість (cost — ціна закупівлі на момент продажу, у рядку чека; без неї прибутку товару немає).
 * Входять усі чеки: фіскальні (робоча каса), не фіскальні («без ДПС») і тестові (тестова каса) — вкладка «Чеки» показує
 * їх окремо (власник 2026-12-12: «отображай все просто сделай пометки»).
 */
import { groupsOf } from '@/lib/discounts-core'
import { modeOf } from '@/lib/fiscal/docs'
import { getProductById } from '@/lib/products'
import { movesStock, receiptParts } from '@/lib/shifts'
import { UNITS } from '@/lib/units'

const DAY = 86400000
const round2 = (v) => Math.round(v * 100) / 100
const DOW = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']
const MONTHS = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.']

/** Період: «Сьогодні», «Тиждень» (7 днів із сьогодні), «Місяць» (30 днів), «Свій період» (дати з … по …). */
export const REPORT_PERIODS = [
  { value: 'today', label: 'Сьогодні' },
  { value: 'week', label: 'Тиждень' },
  { value: 'month', label: 'Місяць' },
  { value: 'custom', label: 'Свій період' },
]

const startOfDay = (d) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
/** «5–11 груд.», «28 лист. – 4 груд.», «5 груд.» */
export function rangeText(from, toIncl) {
  const a = `${from.getDate()} ${MONTHS[from.getMonth()]}`
  if (from.toDateString() === toIncl.toDateString()) return a
  if (from.getMonth() === toIncl.getMonth() && from.getFullYear() === toIncl.getFullYear()) return `${from.getDate()}–${toIncl.getDate()} ${MONTHS[toIncl.getMonth()]}`
  return `${a} – ${toIncl.getDate()} ${MONTHS[toIncl.getMonth()]}`
}
export const dayText = (d) => `${DOW[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`

/**
 * Межі періоду й стовпчики графіка. Попередній період — такої ж довжини одразу перед ним і «до того ж часу»: сьогодні до 14:05 —
 * з учора до 14:05 (порівнювати неповний день із повним — нечесно).
 * custom — { from: Date, to: Date } (по — включно).
 * → { from, to, prevFrom, prevTo, days, unit: 'hour' | 'day' | 'week', buckets: [{ key, label, from, to }], label, prevLabel, vs }
 */
export function periodRange(period, custom, now = new Date()) {
  const today = startOfDay(now)
  let from
  let to
  let days
  if (period === 'custom' && custom) {
    from = startOfDay(custom.from)
    const end = addDays(startOfDay(custom.to), 1)
    days = Math.max(1, Math.round((end - from) / DAY))
    to = end > now ? now : end
  } else {
    days = period === 'today' ? 1 : period === 'month' ? 30 : 7
    from = addDays(today, -(days - 1))
    to = now
  }
  const prevFrom = addDays(from, -days)
  const prevTo = addDays(to, -days)
  const unit = days === 1 ? 'hour' : days <= 62 ? 'day' : 'week'
  const buckets = []
  if (unit === 'hour') {
    for (let h = 0; h < 24; h++) {
      const a = new Date(from)
      a.setHours(h)
      const b = new Date(from)
      b.setHours(h + 1)
      buckets.push({ key: h, label: String(h), from: a, to: b })
    }
  } else {
    const step = unit === 'week' ? 7 : 1
    const end = addDays(from, days)
    for (let a = from, i = 0; a < end; a = addDays(a, step), i++) {
      const b = addDays(a, step)
      const label = unit === 'week' ? `${a.getDate()} ${MONTHS[a.getMonth()]}` : days > 7 ? String(a.getDate()) : `${DOW[a.getDay()]} ${a.getDate()}`
      buckets.push({ key: i, label, title: unit === 'week' ? rangeText(a, addDays(b > end ? end : b, -1)) : dayText(a), from: a, to: b > end ? end : b })
    }
  }
  const lastDay = addDays(from, days - 1)
  const prevLast = addDays(prevFrom, days - 1)
  const names = {
    today: { label: 'Сьогодні', prevLabel: 'Вчора', vs: 'до вчора' },
    week: { label: 'Останні 7 днів', prevLabel: 'Попередні 7 днів', vs: 'до минулого тижня' },
    month: { label: 'Останні 30 днів', prevLabel: 'Попередні 30 днів', vs: 'до минулого місяця' },
  }
  const text = names[period === 'custom' ? '' : period] ?? { label: rangeText(from, lastDay), prevLabel: rangeText(prevFrom, prevLast), vs: `до ${rangeText(prevFrom, prevLast)}` }
  return { from, to, prevFrom, prevTo, days, unit, buckets, ...text }
}

/** Спосіб оплати чека: «Готівка», «Картка», «Змішана», «Бонуси». */
function payOf(receipt) {
  const { cash, card } = receiptParts(receipt)
  if (cash > 0 && card > 0) return 'Змішана'
  if (card > 0) return 'Картка'
  if (cash > 0) return 'Готівка'
  return receipt.method === 'bonus' ? 'Бонуси' : 'Готівка'
}

/** Вид чека за режимом каси: fiscal — робоча каса (у податковій), plain — без ДПС (не фіскальний), test — тестова каса. */
export const RECEIPT_KINDS = [
  { value: 'fiscal', label: 'Фіскальні' },
  { value: 'plain', label: 'Не фіскальні' },
  { value: 'test', label: 'Тестові' },
]
export function kindOf(receipt, shift) {
  const mode = modeOf(receipt.mode ?? shift.mode)
  return mode === 'production' ? 'fiscal' : mode === 'off' ? 'plain' : 'test'
}

/** Чеки змін точок stores за [from, to): { receipt, shift, t, kind }; kinds — лише ці види (немає — усі). */
export function receiptsIn(shifts, storeIds, from, to, kinds = null) {
  const ids = new Set(storeIds)
  const a = from.getTime()
  const b = to.getTime()
  const out = []
  for (const shift of shifts) {
    if (!ids.has(shift.storeId)) continue
    for (const receipt of shift.receipts ?? []) {
      const kind = kindOf(receipt, shift)
      if (kinds && !kinds.includes(kind)) continue
      const t = new Date(receipt.createdAt).getTime()
      if (t >= a && t < b) out.push({ receipt, shift, t, kind })
    }
  }
  return out
}

/** Позиції чека, що рухає товар: [{ productId, name, unit, qty, money, cost }] (qty і money — зі знаком: повернення від’ємні). */
function goodsOf(receipt) {
  if (!movesStock(receipt)) return []
  const sign = receipt.type === 'return' ? -1 : 1
  const lines = receipt.lines ?? []
  const gross = lines.map((l) => Math.max(0, (Number(l.price) || 0) * (Number(l.quantity) || 0) - (Number(l.discount) || 0)))
  const sum = gross.reduce((s, x) => s + x, 0)
  // гроші за товар: продаж замовлення частинами — уся сума замовлення; інакше — сума чека (після бонусів і знижок)
  const money = receipt.type !== 'return' && receipt.partPay ? Number(receipt.partPay.order) || receipt.total : receipt.total
  const k = sum > 0 ? money / sum : 0
  return lines.map((l, i) => ({
    productId: String(l.productId ?? l.name ?? i),
    name: l.name ?? 'Товар',
    unit: UNITS[l.unit]?.short ?? l.unit ?? '',
    qty: sign * (Number(l.quantity) || 0),
    money: sign * gross[i] * k,
    cost: typeof l.cost === 'number' && Number.isFinite(l.cost) ? sign * l.cost * (Number(l.quantity) || 0) : null,
  }))
}

const sellerKey = (receipt, shift) => receipt.sellerId ?? receipt.sellerName ?? shift.openedBy ?? shift.cashierName ?? '—'
const sellerName = (receipt, shift) => receipt.sellerName ?? shift.openedByName ?? shift.cashierName ?? '—'

/** Лише підсумки (для попереднього періоду). */
export function totalsOf(list) {
  let sales = 0
  let returns = 0
  let count = 0
  let returnsCount = 0
  let cost = 0
  let goods = 0
  for (const { receipt } of list) {
    if (receipt.type === 'return') {
      returns += receipt.total
      returnsCount += 1
    } else {
      sales += receipt.total
      count += 1
    }
    for (const g of goodsOf(receipt)) {
      if (g.cost == null) continue
      goods += g.money
      cost += g.cost
    }
  }
  return {
    revenue: round2(sales - returns),
    sales: round2(sales),
    returns: round2(returns),
    count,
    returnsCount,
    avg: count ? sales / count : 0,
    profit: round2(goods - cost),
  }
}

/**
 * Повний звіт за період: підсумки, товари, продавці, групи, оплати, стовпчики графіка; items — позиції (для панелі товару).
 * network — для груп товарів.
 */
export function buildReport(list, range, network) {
  const totals = totalsOf(list)
  const products = new Map()
  const sellers = new Map()
  const payments = new Map()
  const kinds = new Map()
  const items = []
  const buckets = range.buckets.map((b) => ({ ...b, value: 0, prev: 0 }))
  const bucketOf = (t) => {
    for (let i = 0; i < buckets.length; i++) if (t >= buckets[i].from.getTime() && t < buckets[i].to.getTime()) return i
    return -1
  }
  for (const { receipt, shift, t, kind } of list) {
    const sign = receipt.type === 'return' ? -1 : 1
    const b = bucketOf(t)
    if (b >= 0) buckets[b].value += sign * receipt.total
    // продавці: виручка й чеки (повернення — тому, хто продав: так у видатковому чеку)
    const sk = sellerKey(receipt, shift)
    const s = sellers.get(sk) ?? { id: sk, name: sellerName(receipt, shift), revenue: 0, count: 0, sales: 0, goods: 0, cost: 0 }
    s.revenue += sign * receipt.total
    if (sign > 0) {
      s.count += 1
      s.sales += receipt.total
    }
    sellers.set(sk, s)
    // оплати
    const pk = payOf(receipt)
    const p = payments.get(pk) ?? { id: pk, name: pk, revenue: 0, count: 0, sales: 0 }
    p.revenue += sign * receipt.total
    if (sign > 0) {
      p.count += 1
      p.sales += receipt.total
    }
    payments.set(pk, p)
    // види чеків: фіскальні, не фіскальні, тестові
    const kk = kind ?? 'fiscal'
    const k = kinds.get(kk) ?? { id: kk, name: RECEIPT_KINDS.find((x) => x.value === kk)?.label ?? kk, revenue: 0, count: 0, sales: 0 }
    k.revenue += sign * receipt.total
    if (sign > 0) {
      k.count += 1
      k.sales += receipt.total
    }
    kinds.set(kk, k)
    // товари
    for (const g of goodsOf(receipt)) {
      const x = products.get(g.productId) ?? { id: g.productId, name: g.name, unit: g.unit, qty: 0, revenue: 0, goods: 0, cost: 0, noCost: false }
      x.qty += g.qty
      x.revenue += g.money
      if (g.cost == null) x.noCost = true
      else {
        x.goods += g.money
        x.cost += g.cost
        s.goods += g.money
        s.cost += g.cost
      }
      products.set(g.productId, x)
      items.push({ ...g, t, bucket: b, sellerId: sk, sellerName: s.name, receipt })
    }
  }
  const finish = (x) => ({ ...x, revenue: round2(x.revenue), profit: x.goods || x.cost ? round2(x.goods - x.cost) : null })
  const productList = [...products.values()]
    .map((x) => ({ ...finish(x), qty: Math.round(x.qty * 1000) / 1000, markup: x.cost > 0 ? ((x.goods - x.cost) / x.cost) * 100 : null }))
    .sort((a, b) => b.revenue - a.revenue)
  // групи: верхня група товару (підгрупи — у своїй верхній); товару без групи чи видаленого — «Без групи»
  const groups = groupsOf(network)
  const byId = new Map(groups.map((g) => [g.id, g]))
  const rootOf = (id) => {
    let g = byId.get(id)
    while (g?.parentId && byId.get(g.parentId)) g = byId.get(g.parentId)
    return g ?? null
  }
  const groupMap = new Map()
  for (const x of productList) {
    const root = rootOf(getProductById(x.id)?.groupId)
    const key = root?.id ?? ''
    const g = groupMap.get(key) ?? { id: key || 'none', name: root?.name ?? 'Без групи', muted: !root, count: 0, revenue: 0, goods: 0, cost: 0 }
    g.count += 1
    g.revenue += x.revenue
    g.goods += x.goods
    g.cost += x.cost
    groupMap.set(key, g)
  }
  const groupList = [...groupMap.values()].map(finish).sort((a, b) => (a.muted - b.muted) || b.revenue - a.revenue)
  const sellerList = [...sellers.values()].map((x) => ({ ...finish(x), avg: x.count ? x.sales / x.count : 0 })).sort((a, b) => b.revenue - a.revenue)
  const paymentList = [...payments.values()].map((x) => ({ ...x, revenue: round2(x.revenue), avg: x.count ? x.sales / x.count : 0 })).sort((a, b) => b.revenue - a.revenue)
  return {
    totals,
    // товари без ціни закупівлі (прибуток без них неповний)
    noCost: productList.filter((x) => x.noCost).length,
    goodsRevenue: round2(productList.reduce((s, x) => s + x.revenue, 0)),
    products: productList,
    sellers: sellerList,
    groups: groupList,
    payments: paymentList,
    kinds: [...kinds.values()].map((x) => ({ ...x, revenue: round2(x.revenue), avg: x.count ? x.sales / x.count : 0 })).sort((a, b) => b.revenue - a.revenue),
    chart: buckets,
    items,
  }
}

/** Стовпчики попереднього періоду — у ті самі місця (той самий порядковий номер стовпчика). */
export function addPrevious(chart, prevList, range) {
  const shift = (d) => addDays(d, -range.days)
  const bounds = chart.map((b) => [shift(b.from).getTime(), shift(b.to).getTime()])
  for (const { receipt, t } of prevList) {
    const i = bounds.findIndex(([a, b]) => t >= a && t < b)
    if (i >= 0) chart[i].prev += (receipt.type === 'return' ? -1 : 1) * receipt.total
  }
  return chart
}

/** «Сьогодні» — години без продажів по краях не показуємо (але не менше 8:00–20:00 і до поточної години). */
export function trimHours(chart, now = new Date()) {
  const has = chart.map((b, i) => (b.value || b.prev ? i : -1)).filter((i) => i >= 0)
  const first = Math.min(8, ...has)
  const last = Math.max(20, now.getHours(), ...has)
  return chart.slice(first, last + 1)
}

/** Панель товару: підсумок, стовпчики по днях / годинах, хто продав, повернення. */
export function productDetails(report, productId) {
  const product = report.products.find((x) => x.id === productId)
  if (!product) return null
  const own = report.items.filter((x) => x.productId === productId)
  const chart = report.chart.map((b) => ({ ...b, value: 0, prev: 0 }))
  const sellers = new Map()
  const returns = []
  for (const x of own) {
    if (x.bucket >= 0) chart[x.bucket].value += x.money
    const s = sellers.get(x.sellerId) ?? { id: x.sellerId, name: x.sellerName, qty: 0, money: 0 }
    s.qty += x.qty
    s.money += x.money
    sellers.set(x.sellerId, s)
    if (x.qty < 0) returns.push({ id: `${x.receipt.id}-${returns.length}`, at: new Date(x.t), who: x.receipt.refundedBy ?? x.sellerName, qty: -x.qty, money: -x.money })
  }
  return {
    product,
    chart,
    sellers: [...sellers.values()].filter((s) => Math.abs(s.qty) > 0.0005 || Math.abs(s.money) > 0.005).sort((a, b) => b.money - a.money),
    returns: returns.sort((a, b) => b.at - a.at),
  }
}
