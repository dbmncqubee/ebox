/**
 * «Фінанси»: витрати бізнесу й чистий прибуток (рішення власника 2026-11-24).
 *
 *   ebox.mock.expenses — [{ id, networkId, storeId ('' — уся мережа), category, amount (₴), date 'YYYY-MM-DD',
 *                           monthly, until ('' або 'YYYY-MM-DD'), note, authorName, createdAt }]
 *   monthly — щомісячна (оренда): рахується кожного місяця того самого числа від date до until (немає — безстроково);
 *   окремих записів на кожен місяць немає — тож на кількох пристроях нічого не задвоїться.
 *   Область на сервері — fin:<мережа>: витрати доходять лише до власника й учасників із правилом мережі «Фінанси».
 *
 * Чистий прибуток = виручка (чеки − повернення) − собівартість проданого − списаний товар (за ціною закупівлі) − витрати.
 * Оплата постачальнику — НЕ витрата: товар уже врахований собівартістю, коли його продали.
 */
import { getCurrentUser } from '@/lib/auth'
import { createCollection, DataError } from '@/lib/collection'
import { canNetwork, getNetworksSnapshot } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'
import { newId, round2 } from '@/lib/utils'

export const expensesStore = createCollection('ebox.mock.expenses')

/** Категорії, з яких починають; своя — просто введіть назву. */
export const EXPENSE_CATEGORIES = ['Оренда', 'Зарплата', 'Комунальні', 'Реклама', 'Доставка', 'Податки', 'Комісія банку', 'Інше']

export const canFinance = (network) => canNetwork(network, 'finance')

function requireFinance(networkId) {
  const user = getCurrentUser()
  if (!user) throw new DataError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canFinance(getNetworksSnapshot().find((n) => n.id === networkId))) throw new DataError('Немає правила «Фінанси»', { code: 'FORBIDDEN' })
  return user
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function cleanExpense(fields) {
  const category = String(fields.category ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
  if (!category) throw new DataError('Виберіть або введіть категорію', { code: 'NO_CATEGORY', field: 'category' })
  const amount = round2(Number(String(fields.amount ?? '').trim().replace(/\s/g, '').replace(',', '.')))
  if (!Number.isFinite(amount) || amount <= 0) throw new DataError('Введіть суму', { code: 'BAD_AMOUNT', field: 'amount' })
  if (!DATE.test(fields.date ?? '')) throw new DataError('Виберіть дату', { code: 'BAD_DATE', field: 'date' })
  const monthly = Boolean(fields.monthly)
  const until = monthly && DATE.test(fields.until ?? '') ? fields.until : ''
  if (until && until < fields.date) throw new DataError('Останній день — не раніше за дату', { code: 'BAD_UNTIL', field: 'until' })
  // виплата зарплати (сторінка «Зарплата»): кому й за який місяць — щоб «Виплачено» рахувалось саме цій людині
  const payroll = fields.payroll && typeof fields.payroll.userId === 'string' && /^\d{4}-\d{2}$/.test(fields.payroll.month ?? '') ? { userId: fields.payroll.userId, month: fields.payroll.month, ...(['tax', 'esv'].includes(fields.payroll.kind) ? { kind: fields.payroll.kind } : {}) } : undefined
  return { category, amount, date: fields.date, monthly, until, storeId: String(fields.storeId ?? ''), note: String(fields.note ?? '').trim().slice(0, 200), ...(payroll ? { payroll } : {}) }
}

export function addExpense(networkId, fields) {
  const user = requireFinance(networkId)
  return expensesStore.add({ id: newId(), networkId, ...cleanExpense(fields), authorName: formatShortName(user), createdAt: new Date().toISOString() })
}

export function updateExpense(id, fields) {
  const current = expensesStore.get(id)
  if (!current) throw new DataError('Витрату не знайдено', { code: 'NOT_FOUND' })
  requireFinance(current.networkId)
  return expensesStore.replace({ ...current, ...cleanExpense(fields) })
}

export function deleteExpense(id) {
  const current = expensesStore.get(id)
  if (!current) return
  requireFinance(current.networkId)
  expensesStore.remove(id)
}

/* ---------- розрахунок ---------- */

const dayOf = (text) => {
  const [y, m, d] = text.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/**
 * Коли витрата припадає на період: [Date]. Щомісячна — те саме число (31 → останній день коротшого місяця); майбутніх
 * місяців не рахуємо (рік показував би мінус за оренду, яку ще не платили), поточний — повністю.
 */
export function occurrencesOf(expense, range, now = new Date()) {
  if (!DATE.test(expense.date ?? '')) return []
  const start = dayOf(expense.date)
  if (!expense.monthly) return start >= range.from && start < range.to ? [start] : []
  const end = expense.until ? dayOf(expense.until) : null
  const limit = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const out = []
  const y = range.from.getFullYear()
  for (let m = range.from.getMonth(); new Date(y, m, 1) < range.to; m += 1) {
    const last = new Date(y, m + 1, 0).getDate()
    const day = new Date(y, m, Math.min(start.getDate(), last))
    if (day < range.from || day >= range.to || day < start || day >= limit || (end && day > end)) continue
    out.push(day)
  }
  return out
}

/** Витрати періоду рядками (щомісячна — рядком на кожен місяць), нові першими: [{ ...expense, key, at: Date }]. */
export function expensesIn(expenses, range) {
  return expenses
    .flatMap((e) => occurrencesOf(e, range).map((at) => ({ ...e, key: `${e.id}:${at.getFullYear()}-${at.getMonth()}`, at })))
    .sort((a, b) => b.at - a.at || String(b.createdAt).localeCompare(String(a.createdAt)))
}

/**
 * Фінанси за період.
 * events — storeEvents вибраних магазинів; fiscalOnly — лише бойові чеки (інакше лише тестові); docs — документи «Облік» цих точок;
 * expenses — уже відібрані за точкою; costOf(productId) — ціна закупівлі зараз (₴) або null;
 * toUah(amount, currency) → ₴ або null.
 * → { sales, returns, revenue, cost, unknown (виручка без відомої закупівлі), gross, writeoffs, expenses, net, margin, byCategory: [{ name, sum }] }
 */
export function financeReport({ events, range, fiscalOnly, docs, expenses, costOf = () => null, toUah = (v) => v }) {
  const from = range.from.getTime()
  const to = range.to.getTime()
  const inRange = (iso) => {
    const t = new Date(iso).getTime()
    return t >= from && t < to
  }
  let sales = 0
  let returns = 0
  let cost = 0
  let unknown = 0
  for (const event of events) {
    if (event.type !== 'receipt' && event.type !== 'return') continue
    const r = event.receipt
    if ((r.mode === 'production' || r.mode === 'off') !== fiscalOnly || !inRange(event.at)) continue
    const sign = event.type === 'return' ? -1 : 1
    if (sign > 0) sales += r.total
    else returns += r.total
    const nets = (r.lines ?? []).map((l) => (l.price ?? 0) * (l.quantity ?? 0) - (Number(l.discount) || 0))
    const sum = nets.reduce((a, b) => a + b, 0)
    const k = sum > 0 ? r.total / sum : 0
    ;(r.lines ?? []).forEach((l, i) => {
      const c = l.cost ?? costOf(l.productId)
      if (c == null) unknown += sign * nets[i] * k
      else cost += sign * c * (l.quantity ?? 0)
    })
  }
  let writeoffs = 0
  for (const doc of docs) {
    if (doc.type !== 'writeoff' || doc.status !== 'posted' || !inRange(doc.postedAt)) continue
    for (const l of doc.lines ?? []) {
      const value = l.price == null ? null : toUah(l.price * l.quantity, l.currency || 'UAH')
      if (value != null) writeoffs += value
    }
  }
  const byCategory = new Map()
  let spent = 0
  for (const e of expensesIn(expenses, range)) {
    spent += e.amount
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount)
  }
  const revenue = round2(sales - returns)
  // виручку без відомої закупівлі в прибуток не беремо — інакше він був би завищений
  const gross = round2(revenue - cost - unknown)
  const net = round2(gross - writeoffs - spent)
  return {
    sales: round2(sales),
    returns: round2(returns),
    revenue,
    cost: round2(cost),
    unknown: round2(unknown),
    gross,
    writeoffs: round2(writeoffs),
    expenses: round2(spent),
    net,
    margin: revenue > 0 ? net / revenue : null,
    byCategory: [...byCategory].map(([name, sum]) => ({ name, sum: round2(sum) })).sort((a, b) => b.sum - a.sum),
  }
}
