/**
 * Продаж оптом: ціни у видатковій накладній, борги покупців і їхні оплати (рішення власника 2026-12-18, варіант Б).
 *
 *   ebox.mock.customerMoney — [{ id, networkId, customerId, customerName, kind: 'pay', amount, method, date, note, storeId,
 *     authorName, createdAt }] — оплати покупців за накладними (готівка, картка, рахунок). Область на сервері — net:<мережа>.
 *
 *   Борг покупця = проведені видаткові накладні «У борг» (частково — мінус оплачене одразу) − оплати. Лише гривні.
 *   Прострочка: оплати закривають найстаріші накладні першими; накладна, у якої лишився борг і минув «Оплатити до», — прострочена.
 *
 *   Умови покупця (customer.wholesale): prices 'wholesale' | 'discount' | 'retail', discount (%), credit (можна в борг),
 *   limit (₴; 0 — без межі), days (відстрочка, днів), stop (при прострочці — у борг не можна).
 */
import { getCurrentUser } from '@/lib/auth'
import { createCollection, DataError } from '@/lib/collection'
import { can, getNetworksSnapshot } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'
import { newId, round2 } from '@/lib/utils'

export const customerMoneyStore = createCollection('ebox.mock.customerMoney')

/** Ціни в накладній. */
export const SALE_PRICE_MODES = [
  { value: 'wholesale', label: 'Оптові' },
  { value: 'discount', label: 'Знижка %' },
  { value: 'retail', label: 'Звичайні' },
]

/**
 * Тип у картці (власник 2026-12-18: «переключатель покупатель или типа партнер»): покупець — людина з каси (телефон, ім’я, бонуси,
 * знижка); партнер — ФОП чи компанія з договором (код, назва, адреса, ціни накладної, борг). У партнера ОДНА знижка — та сама
 * і в накладній, і на касі; ціни накладної — лише з його картки, у «Обліку» вибору немає.
 */
export const CUSTOMER_KINDS = [
  { value: 'buyer', label: 'Покупець' },
  { value: 'partner', label: 'Партнер' },
]
export const isPartner = (customer) => customer?.kind === 'partner'

/** «оптові ціни» · «знижка 10%» · «звичайні ціни» — як продаємо партнеру. */
export function pricesText(terms) {
  if (!terms) return ''
  if (terms.prices === 'discount' && terms.discount > 0) return `знижка ${String(terms.discount).replace('.', ',')}%`
  return terms.prices === 'wholesale' ? 'оптові ціни' : 'звичайні ціни'
}

/** Чим платить покупець. */
export const CUSTOMER_PAY_METHODS = [
  { value: 'cash', label: 'Готівка' },
  { value: 'card', label: 'Картка' },
  { value: 'bank', label: 'Рахунок' },
]

const DEFAULT_TERMS = { prices: 'wholesale', discount: 0, credit: false, limit: 0, days: 14, stop: false }

/** Умови продажу оптом цього покупця (з типовими). */
export function wholesaleOf(customer) {
  const w = customer?.wholesale ?? {}
  return {
    prices: SALE_PRICE_MODES.some((m) => m.value === w.prices) ? w.prices : DEFAULT_TERMS.prices,
    discount: Number(w.discount) > 0 ? Math.min(100, Number(w.discount)) : 0,
    credit: Boolean(w.credit),
    limit: Number(w.limit) > 0 ? round2(Number(w.limit)) : 0,
    days: Number.isInteger(Number(w.days)) && Number(w.days) >= 0 ? Number(w.days) : DEFAULT_TERMS.days,
    stop: Boolean(w.stop),
  }
}

/** Ціна товару в накладній за вибраними цінами: оптова (немає — звичайна), звичайна мінус знижка %, звичайна. */
export function salePriceFor(product, mode, discount = 0) {
  const retail = Number(product?.salePrice)
  const base = Number.isFinite(retail) ? retail : null
  if (mode === 'wholesale') {
    const opt = Number(product?.wholesalePrice)
    return Number.isFinite(opt) && opt > 0 ? opt : base
  }
  if (mode === 'discount' && base != null) return round2(base * (1 - (Number(discount) || 0) / 100))
  return base
}

/** Сума накладної. */
export const saleTotal = (doc) => round2((doc?.lines ?? []).reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.price) || 0), 0))

/** Скільки з накладної пішло в борг одразу. */
export function saleDebtPart(doc) {
  const total = saleTotal(doc)
  const mode = doc?.payment?.mode ?? 'paid'
  if (mode === 'debt') return total
  if (mode === 'part') return round2(Math.max(0, total - (Number(doc.payment.amount) || 0)))
  return 0
}

const dayKey = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10))
export const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Дата через n днів (рррр-мм-дд, місцевий час). */
export function addDays(days, from = new Date()) {
  const d = new Date(from)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Борг покупця: { debt, overdue, overdueSince, nextDue, invoices: [{ doc, total, debt, rest, due, overdue }], payments, history }.
 * history — накладні й оплати, нові зверху: [{ kind: 'sale' | 'pay', at, amount (+ борг / − оплата), doc?, pay? }].
 */
export function customerLedger(customerId, docs, money, today = todayKey()) {
  const sales = docs
    .filter((d) => d.type === 'sale' && d.status === 'posted' && d.customerId === customerId)
    .sort((a, b) => String(a.postedAt).localeCompare(String(b.postedAt)))
  const pays = money.filter((m) => m.customerId === customerId && m.kind === 'pay')
  let paid = round2(pays.reduce((s, m) => s + (Number(m.amount) || 0), 0))
  const invoices = sales.map((doc) => {
    const debt = saleDebtPart(doc)
    const cover = Math.min(debt, paid)
    paid = round2(paid - cover)
    const rest = round2(debt - cover)
    const due = doc.dueDate ? dayKey(doc.dueDate) : null
    return { doc, total: saleTotal(doc), debt, rest, due, overdue: rest > 0 && due != null && due < today }
  })
  const debt = round2(invoices.reduce((s, i) => s + i.rest, 0) - paid)
  const late = invoices.filter((i) => i.overdue)
  const open = invoices.filter((i) => i.rest > 0 && !i.overdue && i.due)
  const history = [
    ...sales.map((doc) => ({ kind: 'sale', at: doc.postedAt, amount: saleDebtPart(doc), doc })),
    // оплата за сьогодні чи день запису — за часом запису; заднім числом — кінцем того дня
    ...pays.map((pay) => ({ kind: 'pay', at: !pay.date || pay.date === String(pay.createdAt).slice(0, 10) ? pay.createdAt : `${pay.date}T23:59:59`, amount: -(Number(pay.amount) || 0), pay })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return {
    debt,
    overdue: round2(late.reduce((s, i) => s + i.rest, 0)),
    overdueSince: late.length ? late[0].due : null,
    nextDue: open.length ? open.map((i) => i.due).sort()[0] : null,
    invoices,
    history,
  }
}

/** Борги всіх покупців мережі: Map(customerId → ledger) — лише ті, в кого були накладні чи оплати. */
export function customerLedgers(networkId, docs, money) {
  const ids = new Set()
  for (const d of docs) if (d.type === 'sale' && d.status === 'posted' && d.networkId === networkId && d.customerId) ids.add(d.customerId)
  for (const m of money) if (m.networkId === networkId && m.customerId) ids.add(m.customerId)
  const mine = docs.filter((d) => d.networkId === networkId)
  const myMoney = money.filter((m) => m.networkId === networkId)
  return new Map([...ids].map((id) => [id, customerLedger(id, mine, myMoney)]))
}

/**
 * Чи можна відвантажити ще addDebt у борг: { ok, reason, after, limit }. Немає «Можна в борг» — не можна; прострочено й «Стоп» —
 * не можна; понад ліміт — reason 'limit' (провести може лише власник).
 */
export function creditCheck(customer, ledger, addDebt) {
  const terms = wholesaleOf(customer)
  const after = round2((ledger?.debt ?? 0) + addDebt)
  if (addDebt <= 0) return { ok: true, after, limit: terms.limit }
  if (!terms.credit) return { ok: false, reason: 'no-credit', after, limit: terms.limit }
  if (terms.stop && (ledger?.overdue ?? 0) > 0) return { ok: false, reason: 'overdue', after, limit: terms.limit }
  if (terms.limit > 0 && after > terms.limit) return { ok: false, reason: 'limit', after, limit: terms.limit }
  return { ok: true, after, limit: terms.limit }
}

/* ---------- оплати ---------- */

const networkOf = (networkId) => getNetworksSnapshot().find((n) => n.id === networkId)
const places = (network) => [...(network?.stores ?? []), ...(network?.warehouses ?? [])]

/** Приймати оплати покупців: хто змінює покупців або оформлює видаткові накладні (хоч в одній точці). */
export const canTakeCustomerPay = (network) =>
  Boolean(network) && (Boolean(network.access?.isOwner) || places(network).some((p) => can(network, p.id, 'customersEdit') || can(network, p.id, 'invoice')))

/** «Контрагенти»: покупців-підприємців бачить і змінює той, хто приймає оплату (власник, «Змінювати покупців», «Видаткові накладні»). */
export const canSeePartners = (network) => canTakeCustomerPay(network)

/** Оплата покупця: amount > 0, method — готівка / картка / рахунок, date — рррр-мм-дд. */
export function addCustomerPayment(networkId, customer, { amount, method = 'bank', date, note = '', storeId = '' }) {
  const user = getCurrentUser()
  if (!user) throw new DataError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canTakeCustomerPay(networkOf(networkId))) throw new DataError('Немає правила «Видаткові накладні»', { code: 'FORBIDDEN' })
  const value = round2(Number(amount))
  if (!Number.isFinite(value) || value <= 0) throw new DataError('Введіть суму', { code: 'NO_AMOUNT', field: 'amount' })
  if (value > 100_000_000) throw new DataError('Занадто велика сума', { code: 'BIG', field: 'amount' })
  if (!CUSTOMER_PAY_METHODS.some((m) => m.value === method)) throw new DataError('Оберіть, чим платять', { code: 'NO_METHOD', field: 'method' })
  const record = {
    id: newId(),
    networkId,
    customerId: customer.id,
    customerName: customer.firstName ?? '',
    kind: 'pay',
    amount: value,
    method,
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '')) ? date : todayKey(),
    note: String(note ?? '').trim().slice(0, 200),
    storeId: storeId ?? '',
    authorName: formatShortName(user),
    createdAt: new Date().toISOString(),
  }
  customerMoneyStore.write([...customerMoneyStore.all(), record])
  return record
}
