/**
 * Покупці мережі (мок-сервіс): знаходимо за номером телефону в кошику, новий — створюється під
 * час оплати. Бонуси (lib/bonuses.js) накопичуються на покупці: 1 бонус = 1 ₴.
 *
 * Сховище: ebox.mock.customers — [{ id, networkId, phone, firstName, lastName, bonus, createdAt, note?, adjust? }].
 * adjust — остання РУЧНА зміна бонусів (сторінка «Покупці»): { id, amount, note, at, byName } — з неї сервер
 * пише запис у журнал дій (server/journal.js).
 * phone — 10 цифр українського номера без «+38»: «0671234567».
 */
import { getCurrentUser } from '@/lib/auth'
import { can, getNetworksSnapshot, hasRule } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'

const KEY = 'ebox.mock.customers'

export class CustomerError extends Error {
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'CustomerError'
    this.code = code
    this.field = field
  }
}

/* ---------- сховище й підписка ---------- */

function readRaw() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function readAll() {
  try {
    const list = JSON.parse(readRaw() ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

const listeners = new Set()

function writeAll(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    throw new CustomerError('Не вдалося зберегти дані. Перевірте налаштування браузера.', { code: 'STORAGE_UNAVAILABLE' })
  }
  listeners.forEach((listener) => listener())
}

export function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

let cachedRaw = null
let cached = []

/** Усі покупці (той самий масив, поки дані не змінились). */
export function getCustomersSnapshot() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cached = readAll()
    cachedRaw = raw
  }
  return cached
}

/* ---------- телефон ---------- */

/** Лише цифри номера після «+38» (не більше 10). Вставили «+380671234567» чи «380…» — без «38». */
export function phoneDigits(text) {
  let digits = String(text ?? '').replace(/\D/g, '')
  if (digits.length > 10 && digits.startsWith('38')) digits = digits.slice(2)
  return digits.slice(0, 10)
}

/** «0671234567» → «067 123 45 67» (частково — як вводиться). */
export function formatPhone(digits) {
  const d = phoneDigits(digits)
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean).join(' ')
}

/** Повний номер: 10 цифр, починається з 0 (як 067…, 050…, 093…). */
export const isFullPhone = (digits) => /^0\d{9}$/.test(digits)

/** «+38 067 123 45 67». */
export const phoneLabel = (digits) => `+38 ${formatPhone(digits)}`

export const customerName = (c) => [c?.firstName, c?.lastName].filter(Boolean).join(' ')

/* ---------- дії ---------- */

export function findCustomer(customers, networkId, digits) {
  if (!isFullPhone(digits)) return null
  return customers.find((c) => c.networkId === networkId && c.phone === digits) ?? null
}

/** Новий покупець мережі (телефон унікальний у мережі). */
/** storeId — точка, де створюють (потрібне правило «Створювати нових покупців»). */
export function createCustomer(networkId, { phone, firstName, lastName = '' }, storeId) {
  if (!getCurrentUser()) throw new CustomerError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (storeId && !hasRule(networkId, storeId, 'customersCreate')) {
    throw new CustomerError('Немає правила «Створювати нових покупців»', { code: 'FORBIDDEN' })
  }
  const digits = phoneDigits(phone)
  if (!isFullPhone(digits)) throw new CustomerError('Введіть номер телефону повністю', { code: 'BAD_PHONE', field: 'phone' })
  const first = String(firstName ?? '').trim().slice(0, 60)
  if (!first) throw new CustomerError('Введіть ім’я покупця', { code: 'NO_NAME', field: 'firstName' })
  const all = readAll()
  if (all.some((c) => c.networkId === networkId && c.phone === digits)) {
    throw new CustomerError('Покупець із таким номером уже є', { code: 'EXISTS', field: 'phone' })
  }
  const customer = {
    id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    networkId,
    phone: digits,
    firstName: first,
    lastName: String(lastName ?? '').trim().slice(0, 60),
    bonus: 0,
    createdAt: new Date().toISOString(),
  }
  writeAll([...all, customer])
  return customer
}

/** Змінити бонуси покупця на delta (нараховано +, списано −); не менше нуля. → новий залишок. */
export function changeBonus(customerId, delta) {
  const all = readAll()
  const customer = all.find((c) => c.id === customerId)
  if (!customer) return null
  const balance = Math.max(0, Math.round(((customer.bonus ?? 0) + delta) * 100) / 100)
  writeAll(all.map((c) => (c.id === customerId ? { ...c, bonus: balance } : c)))
  return balance
}

export function getCustomer(customerId) {
  return readAll().find((c) => c.id === customerId) ?? null
}

/* ---------- сторінка «Покупці» ---------- */

/** Чи може людина змінювати й видаляти покупців мережі та вручну змінювати бонуси (власник / правило в будь-якому магазині). */
export function canEditCustomers(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'customersEdit')))
}

const newCustomerId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

function requireEdit(networkId) {
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  if (!getCurrentUser()) throw new CustomerError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canEditCustomers(network)) throw new CustomerError('Немає правила «Змінювати й видаляти покупців»', { code: 'FORBIDDEN' })
}

function cleanFields(all, current, { phone, firstName, lastName, note }) {
  const digits = phoneDigits(phone)
  if (!isFullPhone(digits)) throw new CustomerError('Введіть номер телефону повністю', { code: 'BAD_PHONE', field: 'phone' })
  const first = String(firstName ?? '').trim().slice(0, 60)
  if (!first) throw new CustomerError('Введіть ім’я покупця', { code: 'NO_NAME', field: 'firstName' })
  if (all.some((c) => c.id !== current?.id && c.networkId === current.networkId && c.phone === digits)) {
    throw new CustomerError('Покупець із таким номером уже є', { code: 'EXISTS', field: 'phone' })
  }
  return { phone: digits, firstName: first, lastName: String(lastName ?? '').trim().slice(0, 60), note: String(note ?? '').trim().slice(0, 300) }
}

/** Новий покупець зі сторінки «Покупці» (правило «Змінювати й видаляти покупців»). */
export function addCustomer(networkId, fields) {
  requireEdit(networkId)
  const all = readAll()
  const clean = cleanFields(all, { networkId }, fields)
  const customer = { id: newCustomerId(), networkId, ...clean, bonus: 0, createdAt: new Date().toISOString() }
  writeAll([...all, customer])
  return customer
}

/** Змінити ім’я, телефон, примітку. */
export function updateCustomer(customerId, fields) {
  const all = readAll()
  const current = all.find((c) => c.id === customerId)
  if (!current) throw new CustomerError('Покупця не знайдено', { code: 'NOT_FOUND' })
  requireEdit(current.networkId)
  const updated = { ...current, ...cleanFields(all, current, fields) }
  writeAll(all.map((c) => (c.id === customerId ? updated : c)))
  return updated
}

/** Вручну нарахувати (amount > 0) чи списати (amount < 0) бонуси; note — за що. Не менше нуля. */
export function adjustBonus(customerId, amount, note = '') {
  const all = readAll()
  const current = all.find((c) => c.id === customerId)
  if (!current) throw new CustomerError('Покупця не знайдено', { code: 'NOT_FOUND' })
  requireEdit(current.networkId)
  const value = Math.round(Number(String(amount).replace(',', '.')) * 100) / 100
  if (!Number.isFinite(value) || value === 0) throw new CustomerError('Введіть кількість бонусів', { code: 'BAD_AMOUNT', field: 'amount' })
  const balance = Math.round(((current.bonus ?? 0) + value) * 100) / 100
  if (balance < 0) throw new CustomerError(`Можна списати не більше ${String(current.bonus ?? 0).replace('.', ',')}`, { code: 'BAD_AMOUNT', field: 'amount' })
  const adjust = {
    id: crypto.randomUUID?.() ?? String(Date.now()),
    amount: value,
    note: String(note ?? '').trim().slice(0, 120),
    at: new Date().toISOString(),
    byName: formatShortName(getCurrentUser()),
  }
  const updated = { ...current, bonus: balance, adjust }
  writeAll(all.map((c) => (c.id === customerId ? updated : c)))
  return updated
}

/** Видалити покупця (його чеки лишаються — з ім’ям і телефоном на момент продажу). */
export function deleteCustomer(customerId) {
  const all = readAll()
  const current = all.find((c) => c.id === customerId)
  if (!current) return
  requireEdit(current.networkId)
  writeAll(all.filter((c) => c.id !== customerId))
}

/**
 * Імпорт із Excel: rows — [{ phone, firstName, lastName, bonus?, note? }]. Новий — за телефоном (з бонусами з файлу),
 * існуючий — оновлюються ім’я й примітка (бонуси не чіпаємо: їх змінюють лише продажі й ручна зміна).
 * → { added, updated, errors: [{ row, message }] }
 */
export function importCustomers(networkId, rows) {
  requireEdit(networkId)
  let all = readAll()
  const errors = []
  let added = 0
  let updated = 0
  rows.forEach((row, i) => {
    try {
      const existing = all.find((c) => c.networkId === networkId && c.phone === phoneDigits(row.phone))
      if (existing) {
        const next = { ...existing, ...cleanFields(all, existing, { ...existing, ...row, note: row.note ?? existing.note }) }
        all = all.map((c) => (c.id === existing.id ? next : c))
        updated++
      } else {
        const clean = cleanFields(all, { networkId }, row)
        const bonus = Math.max(0, Math.round((Number(String(row.bonus ?? 0).replace(',', '.')) || 0) * 100) / 100)
        all = [...all, { id: newCustomerId(), networkId, ...clean, bonus, createdAt: new Date().toISOString() }]
        added++
      }
    } catch (err) {
      errors.push({ row: row.row ?? i + 2, message: err.message })
    }
  })
  if (added || updated) writeAll(all)
  return { added, updated, errors }
}
