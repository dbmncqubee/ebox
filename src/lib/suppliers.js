/**
 * Постачальники мережі, борги їм і оплати (рішення власника 2026-11-24).
 *
 *   ebox.mock.suppliers     — [{ id, networkId, name, phone, contact, taxId, note, createdAt }] — картки. Бачать усі учасники
 *                             (вибір у приході й замовленні); змінюють — правило мережі «Постачальники».
 *   ebox.mock.supplierMoney — [{ id, networkId, supplierId, supplierName, kind, amount, currency, date, method, note, storeId, authorName, createdAt }]
 *       storeId — за яку точку платили ('' — за всю мережу, не за точкою); kind 'pay'  — оплата постачальнику (зменшує борг);
 *       kind 'debt' — борг без приходу (напр. був до EBox; збільшує).
 *     Область на сервері — sup:<мережа>: гроші доходять лише до пристроїв власника й учасників із правилом «Постачальники».
 *
 * Прихід (lib/stock-docs): supplierId + payment { mode: 'paid' | 'debt' | 'part', amount, currency }.
 *   Борг = проведені приходи «У борг» (частково — мінус оплачене одразу) + «Додати борг» − оплати; за кожною валютою окремо.
 *   За точкою (рішення власника 2026-11-24): її приходи, її замовлення й оплати з її storeId; оплата без точки зменшує борг
 *   лише всієї мережі (у точці про неї — примітка loose).
 *   Приходи без payment (до 2026-11-24) вважаємо оплаченими — боргу не роблять, але в історії покупок є.
 *   Старий прихід (лише текст постачальника) належить картці з такою самою назвою.
 */
import { getCurrentUser } from '@/lib/auth'
import { createCollection, DataError } from '@/lib/collection'
import { isFullPhone, phoneDigits } from '@/lib/customers'
import { can, canNetwork, getNetworksSnapshot } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'
import { newId, round2, round3 } from '@/lib/utils'

export const suppliersStore = createCollection('ebox.mock.suppliers')
export const supplierMoneyStore = createCollection('ebox.mock.supplierMoney')

export const PAY_METHODS = [
  { value: 'cash', label: 'Готівка' },
  { value: 'card', label: 'Картка' },
  { value: 'bank', label: 'Рахунок' },
]
/** Оплата приходу. */
export const PAYMENT_MODES = [
  { value: 'paid', label: 'Оплачено' },
  { value: 'part', label: 'Частково' },
  { value: 'debt', label: 'У борг' },
]

export const nameKey = (name) => String(name ?? '').trim().toLocaleLowerCase('uk').replace(/\s+/g, ' ')

const networkOf = (networkId) => getNetworksSnapshot().find((n) => n.id === networkId)
const places = (network) => [...(network?.stores ?? []), ...(network?.warehouses ?? [])]

/** Сторінка «Постачальники»: борги, оплати, зміна карток. */
export const canSuppliers = (network) => canNetwork(network, 'suppliers')
/** Створити картку постачальника може й той, хто оформлює прихід (хоч в одній точці). */
export const canAddSupplier = (network) => canSuppliers(network) || places(network).some((x) => can(network, x.id, 'receipt'))

function requireRule(networkId, check) {
  const user = getCurrentUser()
  if (!user) throw new DataError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!check(networkOf(networkId))) throw new DataError('Немає правила «Постачальники»', { code: 'FORBIDDEN' })
  return user
}

/* ---------- картки ---------- */

function cleanSupplier(networkId, fields, currentId) {
  const name = String(fields.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 100)
  if (!name) throw new DataError('Введіть назву постачальника', { code: 'NO_NAME', field: 'name' })
  if (suppliersStore.all().some((s) => s.networkId === networkId && s.id !== currentId && nameKey(s.name) === nameKey(name))) {
    throw new DataError('Постачальник із такою назвою вже є', { code: 'EXISTS', field: 'name' })
  }
  const taxId = String(fields.taxId ?? '').trim()
  if (taxId && !/^(\d{8}|\d{10})$/.test(taxId)) throw new DataError('ЄДРПОУ — 8 цифр, РНОКПП — 10', { code: 'BAD_TAX', field: 'taxId' })
  // телефон — як у покупців: 10 цифр без «+38»; необов’язково
  const phone = phoneDigits(fields.phone)
  if (phone && !isFullPhone(phone)) throw new DataError('Введіть номер телефону повністю', { code: 'BAD_PHONE', field: 'phone' })
  return {
    name,
    phone,
    contact: String(fields.contact ?? '').trim().slice(0, 100),
    taxId,
    note: String(fields.note ?? '').trim().slice(0, 300),
  }
}

export function createSupplier(networkId, fields) {
  requireRule(networkId, canAddSupplier)
  const clean = cleanSupplier(networkId, fields)
  return suppliersStore.add({ id: newId(), networkId, ...clean, createdAt: new Date().toISOString() })
}

export function updateSupplier(id, fields) {
  const current = suppliersStore.get(id)
  if (!current) throw new DataError('Постачальника не знайдено', { code: 'NOT_FOUND' })
  requireRule(current.networkId, canSuppliers)
  return suppliersStore.replace({ ...current, ...cleanSupplier(current.networkId, fields, id) })
}

/** Видалити картку разом з її оплатами; приходи лишаються (з назвою постачальника). */
export function deleteSupplier(id) {
  const current = suppliersStore.get(id)
  if (!current) return
  requireRule(current.networkId, canSuppliers)
  suppliersStore.remove(id)
  const money = supplierMoneyStore.all()
  if (money.some((m) => m.supplierId === id)) supplierMoneyStore.write(money.filter((m) => m.supplierId !== id))
}

/** Картка за назвою (без урахування регістру) або null. */
export const findSupplier = (suppliers, networkId, name) =>
  (nameKey(name) && suppliers.find((s) => s.networkId === networkId && nameKey(s.name) === nameKey(name))) || null

/** Назви постачальників зі старих приходів, для яких ще немає картки. */
export function namesWithoutCard(suppliers, docs, networkId) {
  const known = new Set(suppliers.filter((s) => s.networkId === networkId).map((s) => nameKey(s.name)))
  const out = new Map()
  for (const d of docs) {
    if (d.networkId !== networkId || d.type !== 'receipt' || d.status !== 'posted' || d.supplierId || d.supplier === 'Початковий залишок') continue
    const key = nameKey(d.supplier)
    if (key && !known.has(key) && !out.has(key)) out.set(key, d.supplier.trim())
  }
  return [...out.values()]
}

/* ---------- оплати й борги ---------- */

function cleanMoney({ amount, currency, date, method, note, storeId }) {
  const value = round2(Number(String(amount ?? '').trim().replace(/\s/g, '').replace(',', '.')))
  if (!Number.isFinite(value) || value <= 0) throw new DataError('Введіть суму', { code: 'BAD_AMOUNT', field: 'amount' })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new DataError('Виберіть дату', { code: 'BAD_DATE', field: 'date' })
  return {
    amount: value,
    currency: currency || 'UAH',
    date,
    method: PAY_METHODS.some((m) => m.value === method) ? method : 'cash',
    note: String(note ?? '').trim().slice(0, 200),
    storeId: String(storeId ?? ''),
  }
}

/** Записати оплату ('pay') або борг без приходу ('debt'). */
export function addSupplierMoney(supplierId, kind, fields) {
  const supplier = suppliersStore.get(supplierId)
  if (!supplier) throw new DataError('Постачальника не знайдено', { code: 'NOT_FOUND' })
  const user = requireRule(supplier.networkId, canSuppliers)
  const clean = cleanMoney(fields)
  return supplierMoneyStore.add({
    id: newId(),
    networkId: supplier.networkId,
    supplierId,
    supplierName: supplier.name,
    kind: kind === 'debt' ? 'debt' : 'pay',
    ...clean,
    authorName: formatShortName(user),
    createdAt: new Date().toISOString(),
  })
}

export function deleteSupplierMoney(id) {
  const current = supplierMoneyStore.get(id)
  if (!current) return
  requireRule(current.networkId, canSuppliers)
  supplierMoneyStore.remove(id)
}

/** Сума документа за валютами: Map(код → сума). */
export function docSums(doc) {
  const sums = new Map()
  for (const l of doc.lines ?? []) {
    if (l.price == null || !(l.quantity > 0)) continue
    const code = l.currency || 'UAH'
    sums.set(code, round2((sums.get(code) ?? 0) + l.price * l.quantity))
  }
  return sums
}

/** Скільки проведений прихід додає до боргу: Map(код → сума). */
export function docDebt(doc) {
  const mode = doc.payment?.mode ?? 'paid'
  if (mode === 'paid') return new Map()
  const sums = docSums(doc)
  if (mode === 'part') {
    const code = doc.payment.currency || 'UAH'
    sums.set(code, round2(Math.max(0, (sums.get(code) ?? 0) - (Number(doc.payment.amount) || 0))))
  }
  for (const [code, v] of sums) if (v === 0) sums.delete(code)
  return sums
}

const addTo = (map, code, value) => {
  const next = round2((map.get(code) ?? 0) + value)
  if (next === 0) map.delete(code)
  else map.set(code, next)
}

/**
 * Рахунки всіх постачальників мережі (storeId — лише однієї точки): Map(supplierId → { debt: Map(код → сума; мінус —
 * переплата), bought: Map, expected: Map (замовлено й ще не прийшло, сума), orders, receipts, last, entries,
 * byPlace: Map(storeId → борг: Map; '' — без точки), loose: Map (оплати без точки — лише коли storeId) }).
 * entries (нові першими): { id, at, type: 'receipt' | 'order' | 'pay' | 'debt', sums: Map, debt: Map | null, doc? | money? }.
 */
export function supplierLedgers(networkId, suppliers, docs, money, storeId = null) {
  const own = suppliers.filter((s) => s.networkId === networkId)
  const byName = new Map(own.map((s) => [nameKey(s.name), s.id]))
  const out = new Map(own.map((s) => [s.id, { debt: new Map(), bought: new Map(), expected: new Map(), orders: 0, receipts: 0, last: null, entries: [], byPlace: new Map(), loose: new Map() }]))
  const atPlace = (ledger, place, code, value) => {
    if (!ledger.byPlace.has(place)) ledger.byPlace.set(place, new Map())
    addTo(ledger.byPlace.get(place), code, value)
  }
  for (const doc of docs) {
    const order = doc.type === 'order' && ['ordered', 'done', 'cancelled'].includes(doc.status)
    if (doc.networkId !== networkId || (!order && (doc.type !== 'receipt' || doc.status !== 'posted'))) continue
    if (storeId && doc.storeId !== storeId) continue
    const ledger = out.get(doc.supplierId || byName.get(nameKey(doc.supplier)))
    if (!ledger) continue
    const sums = docSums(doc)
    if (order) {
      if (doc.status === 'ordered') {
        ledger.orders += 1
        for (const l of doc.lines) {
          const rest = round3(Math.max(0, (l.quantity || 0) - (l.received || 0)))
          if (l.price != null && rest > 0) addTo(ledger.expected, l.currency || 'UAH', l.price * rest)
        }
      }
      ledger.entries.push({ id: doc.id, at: doc.orderedAt ?? doc.updatedAt, type: 'order', sums, debt: null, doc })
      continue
    }
    const debt = docDebt(doc)
    for (const [code, v] of sums) addTo(ledger.bought, code, v)
    for (const [code, v] of debt) {
      addTo(ledger.debt, code, v)
      atPlace(ledger, doc.storeId, code, v)
    }
    ledger.receipts += 1
    if (!ledger.last || doc.postedAt > ledger.last) ledger.last = doc.postedAt
    ledger.entries.push({ id: doc.id, at: doc.postedAt, type: 'receipt', sums, debt, doc })
  }
  for (const m of money) {
    const ledger = m.networkId === networkId ? out.get(m.supplierId) : null
    if (!ledger) continue
    const delta = m.kind === 'pay' ? -m.amount : m.amount
    if (storeId && (m.storeId || '') !== storeId) {
      if (!m.storeId) addTo(ledger.loose, m.currency || 'UAH', delta)
      continue
    }
    addTo(ledger.debt, m.currency || 'UAH', delta)
    atPlace(ledger, m.storeId || '', m.currency || 'UAH', delta)
    // дата — вибрана людиною, час — коли записали (порядок записів одного дня)
    ledger.entries.push({ id: m.id, at: `${m.date}T${String(m.createdAt ?? '').slice(11) || '00:00:00.000Z'}`, type: m.kind, sums: new Map([[m.currency || 'UAH', m.amount]]), debt: null, money: m })
  }
  for (const ledger of out.values()) ledger.entries.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return out
}

/**
 * Що беремо в постачальника: [{ productId, name, sku, unit, price, currency, at, times }] — останні ціна й дата приходу,
 * скільки разів брали; свіжі першими.
 */
export function supplierProducts(networkId, supplier, docs, storeId = null) {
  const out = new Map()
  for (const doc of docs) {
    if (doc.networkId !== networkId || doc.type !== 'receipt' || doc.status !== 'posted' || (storeId && doc.storeId !== storeId)) continue
    if (doc.supplierId ? doc.supplierId !== supplier.id : nameKey(doc.supplier) !== nameKey(supplier.name)) continue
    for (const l of doc.lines ?? []) {
      const cur = out.get(l.productId)
      const times = (cur?.times ?? 0) + 1
      if (!cur || doc.postedAt > cur.at) out.set(l.productId, { productId: l.productId, name: l.name, sku: l.sku ?? '', unit: l.unit, price: l.price, currency: l.currency || 'UAH', at: doc.postedAt, times })
      else cur.times = times
    }
  }
  return [...out.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

/**
 * Закупівлі за період: { bought, paid } — Map(код → сума): на скільки прийняли товару й скільки за нього заплатили
 * (одразу в приходах + оплати постачальникам за період).
 */
export function supplierTurnover(networkId, docs, money, range, storeId = null) {
  const bought = new Map()
  const paid = new Map()
  const from = range.from.getTime()
  const to = range.to.getTime()
  for (const doc of docs) {
    if (doc.networkId !== networkId || doc.type !== 'receipt' || doc.status !== 'posted' || doc.supplier === 'Початковий залишок' || (storeId && doc.storeId !== storeId)) continue
    const t = new Date(doc.postedAt).getTime()
    if (t < from || t >= to) continue
    const debt = docDebt(doc)
    for (const [code, v] of docSums(doc)) {
      addTo(bought, code, v)
      addTo(paid, code, v - (debt.get(code) ?? 0))
    }
  }
  for (const m of money) {
    if (m.networkId !== networkId || m.kind !== 'pay' || (storeId && (m.storeId || '') !== storeId)) continue
    const [y, mo, d] = m.date.split('-').map(Number)
    const t = new Date(y, mo - 1, d).getTime()
    if (t >= from && t < to) addTo(paid, m.currency || 'UAH', m.amount)
  }
  return { bought, paid }
}

/** Оплата останнього приходу від цього постачальника — щоб не вибирати щоразу («Частково» — як «У борг»). */
export function lastPaymentMode(docs, networkId, supplierId) {
  let last = null
  for (const d of docs) {
    if (d.networkId !== networkId || d.supplierId !== supplierId || d.type !== 'receipt' || d.status !== 'posted' || !d.payment) continue
    if (!last || d.postedAt > last.postedAt) last = d
  }
  return last && last.payment.mode !== 'paid' ? 'debt' : 'paid'
}

/**
 * У кого востаннє брали товар: Map(productId → supplierId) — з проведених приходів мережі (нічого заповнювати не треба:
 * провели прихід від постачальника — його товари наступного разу самі потраплять у замовлення йому).
 */
export function suppliersOfProducts(networkId, suppliers, docs) {
  const own = suppliers.filter((s) => s.networkId === networkId)
  const byName = new Map(own.map((s) => [nameKey(s.name), s.id]))
  const ids = new Set(own.map((s) => s.id))
  const out = new Map()
  const at = new Map()
  for (const doc of docs) {
    if (doc.networkId !== networkId || doc.type !== 'receipt' || doc.status !== 'posted') continue
    const id = ids.has(doc.supplierId) ? doc.supplierId : byName.get(nameKey(doc.supplier))
    if (!id) continue
    for (const l of doc.lines ?? []) {
      if (at.has(l.productId) && at.get(l.productId) >= doc.postedAt) continue
      at.set(l.productId, doc.postedAt)
      out.set(l.productId, id)
    }
  }
  return out
}
