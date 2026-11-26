/**
 * Звіти магазину за період (сторінка «Звіти», файл для бухгалтера): лише розрахунок, без вигляду.
 * Дані — ті самі події магазину, що й на «Чеках» (storeEvents: чеки, повернення, закриття змін).
 * Гроші — у гривнях, заокруглені до копійки; повернення — з мінусом.
 */
import { receiptParts, shiftNumberOf, shiftTotals } from '@/lib/shifts'
import { UNITS } from '@/lib/units'
import { receiptTaxes, sumTaxes } from '@/lib/vat'
import { round2 } from '@/lib/utils'

/* ---------- періоди ---------- */

const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']
const MONTHS_SHORT = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру']
const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })
const dayShort = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' })

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** Дата для поля <input type="date"> (місцевий час): «2026-11-14». */
export const toInputDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** З поля <input type="date"> — початок того дня (місцевий час) або null. */
export function fromInputDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

/**
 * Межі періоду: { from, to (не включно), label, bucket: 'hour' | 'day' | 'month' }.
 * anchor — будь-який день усередині періоду; step — зсув на стільки періодів (‹ ›).
 * custom — { from, to } (дати включно); більше 62 днів — графік за місяцями.
 */
/** Попередній період того ж виду (для порівняння «до попереднього»): місяць — попередній місяць тощо. */
export function previousRange(kind, anchor = new Date(), range) {
  const a = startOfDay(anchor)
  if (kind === 'day') return periodRange('day', addDays(a, -1))
  if (kind === 'week') return periodRange('week', addDays(a, -7))
  if (kind === 'month') return periodRange('month', new Date(a.getFullYear(), a.getMonth() - 1, 1))
  if (kind === 'quarter') return periodRange('quarter', new Date(a.getFullYear(), a.getMonth() - 3, 1))
  if (kind === 'year') return periodRange('year', new Date(a.getFullYear() - 1, 0, 1))
  const len = range.to - range.from
  return { from: new Date(range.from.getTime() - len), to: range.from, label: '', bucket: range.bucket }
}

export function periodRange(kind, anchor = new Date(), custom = null) {
  const a = startOfDay(anchor)
  if (kind === 'day') {
    return { from: a, to: addDays(a, 1), label: dayFmt.format(a), bucket: 'hour' }
  }
  if (kind === 'week') {
    const from = addDays(a, -((a.getDay() + 6) % 7)) // з понеділка
    const to = addDays(from, 7)
    return { from, to, label: `${dayFmt.format(from)} — ${dayFmt.format(addDays(to, -1))}`, bucket: 'day' }
  }
  if (kind === 'month') {
    const from = new Date(a.getFullYear(), a.getMonth(), 1)
    return { from, to: new Date(a.getFullYear(), a.getMonth() + 1, 1), label: `${MONTHS[a.getMonth()]} ${a.getFullYear()}`, bucket: 'day' }
  }
  if (kind === 'quarter') {
    const q = Math.floor(a.getMonth() / 3)
    const from = new Date(a.getFullYear(), q * 3, 1)
    return { from, to: new Date(a.getFullYear(), q * 3 + 3, 1), label: `${q + 1} квартал ${a.getFullYear()}`, bucket: 'month', quarter: q + 1 }
  }
  if (kind === 'year') {
    const from = new Date(a.getFullYear(), 0, 1)
    return { from, to: new Date(a.getFullYear() + 1, 0, 1), label: `${a.getFullYear()} рік`, bucket: 'month' }
  }
  // свій період
  const from = startOfDay(custom?.from ?? a)
  const last = startOfDay(custom?.to ?? custom?.from ?? a)
  const [f, l] = from <= last ? [from, last] : [last, from]
  const to = addDays(l, 1)
  const days = Math.round((to - f) / 86400000)
  return { from: f, to, label: days === 1 ? dayFmt.format(f) : `${dayFmt.format(f)} — ${dayFmt.format(l)}`, bucket: days > 62 ? 'month' : days === 1 ? 'hour' : 'day' }
}

/** Кошики графіка в межах періоду: [{ key, label, short, from, to }]. */
function bucketsOf(range) {
  const out = []
  if (range.bucket === 'hour') {
    for (let h = 0; h < 24; h++) {
      const from = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate(), h)
      out.push({ key: `h${h}`, label: `${String(h).padStart(2, '0')}:00`, short: String(h), from, to: new Date(from.getTime() + 3600000) })
    }
  } else if (range.bucket === 'day') {
    for (let d = range.from; d < range.to; d = addDays(d, 1)) {
      out.push({ key: toInputDate(d), label: dayFmt.format(d), short: String(d.getDate()), long: dayShort.format(d), from: d, to: addDays(d, 1) })
    }
  } else {
    for (let d = new Date(range.from); d < range.to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      out.push({
        key: `${d.getFullYear()}-${d.getMonth() + 1}`,
        label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
        short: MONTHS_SHORT[d.getMonth()],
        from: d,
        to: new Date(d.getFullYear(), d.getMonth() + 1, 1),
      })
    }
  }
  return out
}

/* ---------- звіт ---------- */

// справжні продажі — робоча й вимкнена каса (lib/fiscal/docs isRealMode)
const isProduction = (mode) => mode === 'production' || mode === 'off'

/**
 * Звіт за період.
 * events — storeEvents магазину; range — periodRange; fiscalOnly — лише справжні чеки: робочі й без ДПС (інакше лише тестові);
 * registrarName(id) — назва каси.
 * → {
 *   totals: { sales, salesCount, returns, returnsCount, net, cash, card, discount, average },
 *   buckets: [{ key, label, short, sales, returns, net, cash, card, count }],
 *   receipts: [{ at, type, number, fiscalNumber, registrar, cashier, total, cash, card, discount }],  // для файлу, за часом
 *   zReports: [{ closedAt, openedAt, number, registrar, cashier, zFiscalNumber, sales, returns, net, cash, card, count, returnsCount, auto }],
 *   products: [{ key, name, sku, unit, quantity, sum }],   // продано мінус повернено, за сумою
 *   taxes: [{ key, letter, prc, name, exempt, turnover, sourceSum, sum }] | null,  // лише платник ПДВ
 *   registrars: [{ id, name, net, count }],
 *   sellers: [{ name, net, sales, count, returns, returnsCount, average }],  // хто провів чеки (людина), за виручкою
 *   (products: ще productId і profit — прибуток позиції, null — немає ціни закупівлі)
 *   discounts: { manual, customer, bonus, sellers: [{ name, sum, count }] },  // знижки: на касі (за продавцями), покупцям, бонусами
 * }
 */
export function buildReport(events, range, { fiscalOnly = true, registrarName = (id) => id, costOf = () => null } = {}) {
  const from = range.from.getTime()
  const to = range.to.getTime()
  const inRange = (iso) => {
    const t = new Date(iso).getTime()
    return t >= from && t < to
  }
  const modeOk = (mode) => isProduction(mode) === fiscalOnly

  const buckets = bucketsOf(range).map((b) => ({ ...b, sales: 0, returns: 0, net: 0, cash: 0, card: 0, count: 0 }))
  const bucketOf = (iso) => {
    const t = new Date(iso).getTime()
    return buckets.find((b) => t >= b.from.getTime() && t < b.to.getTime())
  }

  const totals = { sales: 0, salesCount: 0, returns: 0, returnsCount: 0, net: 0, cash: 0, card: 0, discount: 0, profit: 0, profitKnown: true }
  const receipts = []
  const products = new Map()
  const taxLists = []
  const byRegistrar = new Map()
  const discounts = { manual: 0, customer: 0, bonus: 0 }
  const bySeller = new Map()
  const sellers = new Map()
  let vatPayer = false

  for (const event of events) {
    if (event.type !== 'receipt' && event.type !== 'return') continue
    const r = event.receipt
    if (!modeOk(r.mode) || !inRange(event.at)) continue
    const sign = event.type === 'return' ? -1 : 1
    const parts = receiptParts(r)
    const cash = sign * parts.cash
    const card = sign * parts.card
    if (sign > 0) {
      totals.sales += r.total
      totals.salesCount += 1
      totals.discount += r.discount ?? 0
      // manualDiscount — усі знижки позицій; з них customerDiscount — знижка покупця, решта — касира
      const all = r.manualDiscount ?? 0
      const customer = r.customerDiscount ?? 0
      const manual = all - customer
      discounts.manual += manual
      discounts.customer += customer
      discounts.bonus += (r.discount ?? 0) - all
      if (manual > 0) {
        const name = r.sellerName || r.cashierName || '—'
        const seller = bySeller.get(name) ?? { name, sum: 0, count: 0 }
        seller.sum += manual
        seller.count += 1
        bySeller.set(name, seller)
      }
    } else {
      totals.returns += r.total
      totals.returnsCount += 1
    }
    totals.cash += cash
    totals.card += card

    // продавці: хто провів чек (людина), для старих чеків — касир зміни
    const who = r.sellerName || r.cashierName || event.shift.cashierName || '—'
    const seller = sellers.get(who) ?? { name: who, net: 0, sales: 0, count: 0, returns: 0, returnsCount: 0 }
    seller.net += sign * r.total
    if (sign > 0) {
      seller.sales += r.total
      seller.count += 1
    } else {
      seller.returns += r.total
      seller.returnsCount += 1
    }
    sellers.set(who, seller)

    const bucket = bucketOf(event.at)
    if (bucket) {
      if (sign > 0) {
        bucket.sales += r.total
        bucket.count += 1
      } else bucket.returns += r.total
      bucket.cash += cash
      bucket.card += card
    }

    const reg = byRegistrar.get(event.shift.registrarId) ?? { id: event.shift.registrarId, name: registrarName(event.shift.registrarId), net: 0, count: 0 }
    reg.net += sign * r.total
    if (sign > 0) reg.count += 1
    byRegistrar.set(event.shift.registrarId, reg)

    // прибуток: сума рядка (зі знижками, частка чека після бонусів) мінус собівартість (з чека або поточна закупівля)
    const nets = (r.lines ?? []).map((l) => (l.price ?? 0) * (l.quantity ?? 0) - (Number(l.discount) || 0))
    const netSum = nets.reduce((a, b) => a + b, 0)
    const k = netSum > 0 ? r.total / netSum : 0
    ;(r.lines ?? []).forEach((line, i) => {
      const key = line.productId ?? `${line.sku ?? ''}|${line.name}`
      const p =
        products.get(key) ??
        { key, productId: line.productId ?? null, name: line.name, sku: line.sku || line.code || '', unit: UNITS[line.unit]?.short ?? '', quantity: 0, sum: 0, profit: 0, profitKnown: true }
      p.quantity += sign * (line.quantity ?? 0)
      // сума — зі знижкою позиції на касі
      p.sum += sign * ((line.price ?? 0) * (line.quantity ?? 0) - (Number(line.discount) || 0))
      const cost = line.cost ?? costOf(line.productId)
      if (cost == null) {
        totals.profitKnown = false
        p.profitKnown = false
      } else {
        const profit = sign * (nets[i] * k - cost * (line.quantity ?? 0))
        totals.profit += profit
        p.profit += profit
      }
      products.set(key, p)
    })

    if (r.vatPayer) {
      vatPayer = true
      const taxes = receiptTaxes(r.lines, r.discount ?? 0)
      taxLists.push(sign > 0 ? taxes : taxes.map((t) => ({ ...t, turnover: -t.turnover, sourceSum: -t.sourceSum, sum: -t.sum })))
    }

    receipts.push({
      at: event.at,
      type: event.type,
      number: r.number,
      fiscalNumber: r.fiscalNumber ?? '',
      registrar: registrarName(event.shift.registrarId),
      cashier: r.cashierName ?? event.shift.cashierName ?? '',
      seller: r.sellerName ?? '',
      total: round2(sign * r.total),
      cash: round2(cash),
      card: round2(card),
      discount: round2(r.discount ?? 0),
    })
  }

  for (const key of ['sales', 'returns', 'cash', 'card', 'discount', 'profit']) totals[key] = round2(totals[key])
  totals.net = round2(totals.sales - totals.returns)
  totals.average = totals.salesCount ? round2(totals.sales / totals.salesCount) : 0
  for (const b of buckets) {
    b.sales = round2(b.sales)
    b.returns = round2(b.returns)
    b.net = round2(b.sales - b.returns)
    b.cash = round2(b.cash)
    b.card = round2(b.card)
  }

  // Z-звіти: зміни, закриті в цьому періоді, у тому ж режимі
  const zReports = events
    .filter((e) => e.type === 'close' && modeOk(e.shift.mode) && inRange(e.at))
    .map((e) => {
      const t = shiftTotals(e.shift)
      const sales = round2(e.shift.receipts.filter((r) => r.type !== 'return').reduce((a, r) => a + r.total, 0))
      const returns = round2(e.shift.receipts.filter((r) => r.type === 'return').reduce((a, r) => a + r.total, 0))
      return {
        closedAt: e.at,
        openedAt: e.shift.openedAt,
        number: shiftNumberOf(e.shift),
        registrar: registrarName(e.shift.registrarId),
        cashier: e.shift.cashierName ?? '',
        zFiscalNumber: e.shift.fiscal?.zFiscalNumber ?? '',
        sales,
        returns,
        net: t.total,
        cash: t.cash,
        card: t.card,
        count: t.count,
        returnsCount: t.returns,
        auto: Boolean(e.auto),
      }
    })
    .sort((a, b) => String(a.closedAt).localeCompare(String(b.closedAt)))

  return {
    totals,
    buckets,
    receipts: receipts.sort((a, b) => String(a.at).localeCompare(String(b.at))),
    zReports,
    sellers: [...sellers.values()]
      .map((s) => ({ ...s, net: round2(s.net), sales: round2(s.sales), returns: round2(s.returns), average: s.count ? round2(s.sales / s.count) : 0 }))
      .sort((a, b) => b.net - a.net),
    products: [...products.values()]
      .map((p) => ({ ...p, quantity: Math.round(p.quantity * 1000) / 1000, sum: round2(p.sum), profit: p.profitKnown ? round2(p.profit) : null }))
      .filter((p) => p.quantity !== 0 || p.sum !== 0)
      .sort((a, b) => b.sum - a.sum),
    taxes: vatPayer ? sumTaxes(taxLists) : null,
    registrars: [...byRegistrar.values()].map((r) => ({ ...r, net: round2(r.net) })).sort((a, b) => b.net - a.net),
    discounts: {
      manual: round2(discounts.manual),
      customer: round2(discounts.customer),
      bonus: round2(discounts.bonus),
      sellers: [...bySeller.values()].map((p) => ({ ...p, sum: round2(p.sum) })).sort((a, b) => b.sum - a.sum),
    },
  }
}

/* ---------- ABC, групи, рух товару ---------- */

/**
 * ABC-аналіз товарів за виручкою: A — товари, що дають перші 80% виручки, B — наступні 15%, C — решта (і без виручки).
 * products — report.products (за сумою від більшої). → Map(key → 'A' | 'B' | 'C')
 */
export function abcOf(products) {
  const total = products.reduce((acc, p) => acc + Math.max(0, p.sum), 0)
  const out = new Map()
  let running = 0
  for (const p of [...products].sort((a, b) => b.sum - a.sum)) {
    const before = total > 0 ? running / total : 1
    running += Math.max(0, p.sum)
    out.set(p.key, p.sum <= 0 || total <= 0 ? 'C' : before < 0.8 ? 'A' : before < 0.95 ? 'B' : 'C')
  }
  return out
}

/**
 * Продажі за групами товарів: products — report.products; groupOf(productId) → { id, name } | null (поточна група товару).
 * → [{ id, name, quantity, sum, profit (null — не для всіх відома закупівля), count (товарів), share }] за сумою
 */
export function groupsReport(products, groupOf) {
  const map = new Map()
  let total = 0
  for (const p of products) {
    const g = (p.productId && groupOf(p.productId)) || { id: '', name: 'Без групи' }
    const row = map.get(g.id) ?? { id: g.id, name: g.name, sum: 0, profit: 0, profitKnown: true, count: 0 }
    row.sum += p.sum
    if (p.profit == null) row.profitKnown = false
    else row.profit += p.profit
    row.count += 1
    total += Math.max(0, p.sum)
    map.set(g.id, row)
  }
  return [...map.values()]
    .map((r) => ({ ...r, sum: round2(r.sum), profit: r.profitKnown ? round2(r.profit) : null, share: total > 0 ? Math.max(0, r.sum) / total : 0 }))
    .sort((a, b) => b.sum - a.sum)
}

/**
 * РУХ ТОВАРУ за період (оборотна відомість) у вибраних точках:
 *   на початок → прихід (прибуткові накладні) → продано (чеки мінус повернення) → списано → інше (інвентаризація,
 *   переміщення) → на кінець.
 * Залишок на кінець = залишок ЗАРАЗ мінус рухи після кінця періоду; на початок = на кінець мінус рухи за період.
 * products — товари мережі(мереж) з stock; locationIds — точки; events — storeEvents цих точок (чеки);
 * docs — документи «Облік»; lineDelta(doc, line, locationId) — зміна залишку документом (lib/stock-docs).
 * → [{ key, name, sku, unit, start, received, sold, written, other, end }] — лише товари з рухом або залишком
 */
export function stockMovement({ products, locationIds, events, docs, range, lineDelta }) {
  const from = range.from.getTime()
  const to = range.to.getTime()
  const ids = new Set(locationIds)
  const rows = new Map()
  const rowOf = (productId) => {
    if (!rows.has(productId)) rows.set(productId, { received: 0, sold: 0, written: 0, other: 0, after: 0 })
    return rows.get(productId)
  }
  const add = (productId, at, field, delta) => {
    if (!productId || !delta) return
    const t = new Date(at).getTime()
    if (!Number.isFinite(t) || t < from) {
      // до початку — уже в «на початок», окремо не рахуємо (крім того, що після кінця)
      if (t >= to) rowOf(productId).after += delta
      return
    }
    const row = rowOf(productId)
    if (t >= to) row.after += delta
    else row[field] += delta
  }
  for (const e of events) {
    if (e.type !== 'receipt' && e.type !== 'return') continue
    if (!ids.has(e.shift.storeId)) continue
    const sign = e.type === 'return' ? 1 : -1
    for (const l of e.receipt.lines ?? []) add(l.productId, e.at, 'sold', sign * (Number(l.quantity) || 0))
  }
  for (const doc of docs) {
    const places = doc.type === 'transfer' ? [doc.fromId, doc.toId] : [doc.storeId]
    for (const loc of places) {
      if (!ids.has(loc)) continue
      if (doc.type !== 'transfer' && doc.status !== 'posted') continue
      const at = doc.type === 'transfer' ? (loc === doc.fromId ? doc.sentAt : doc.receivedAt) : doc.postedAt
      const field = doc.type === 'receipt' ? 'received' : doc.type === 'writeoff' ? 'written' : 'other'
      for (const line of doc.lines ?? []) add(line.productId, at, field, lineDelta(doc, line, loc))
    }
  }
  const r3 = (v) => Math.round(v * 1000) / 1000
  const out = []
  for (const p of products) {
    const now = [...ids].reduce((acc, id) => acc + (Number(p.stock?.[id]) || 0), 0)
    const m = rows.get(p.id) ?? { received: 0, sold: 0, written: 0, other: 0, after: 0 }
    const end = r3(now - m.after)
    const start = r3(end - m.received - m.sold - m.written - m.other)
    if (!start && !end && !m.received && !m.sold && !m.written && !m.other) continue
    out.push({
      key: p.id,
      name: p.name,
      sku: p.sku || p.code || '',
      unit: UNITS[p.unit]?.short ?? '',
      start,
      received: r3(m.received),
      // продано — додатним числом (скільки пішло), written — так само
      sold: r3(-m.sold),
      written: r3(-m.written),
      other: r3(m.other),
      end,
    })
  }
  return out.sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name, 'uk'))
}
