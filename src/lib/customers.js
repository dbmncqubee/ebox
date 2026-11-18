/**
 * Покупці мережі (мок-сервіс): знаходимо за номером телефону в кошику, новий — створюється під
 * час оплати. Бонуси (lib/bonuses.js) накопичуються на покупці: 1 бонус = 1 ₴.
 *
 * Сховище: ebox.mock.customers — [{ id, networkId, phone, firstName, lastName, bonus, createdAt }].
 * phone — 10 цифр українського номера без «+38»: «0671234567».
 */
import { getCurrentUser } from '@/lib/auth'
import { hasRule } from '@/lib/networks'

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
