/**
 * Покупці мережі (мок-сервіс): знаходимо за номером телефону в кошику, новий — створюється під
 * час оплати. Бонуси (lib/bonuses.js) накопичуються на покупці: 1 бонус = 1 ₴.
 *
 * Сховище: ebox.mock.customers — [{ id, networkId, phone, firstName, lastName, bonus, createdAt, note?, adjust? }].
 * discount — ЗНИЖКА ПОКУПЦЯ, % (0,01–100; немає — без знижки): на касі діє сама на всі позиції, щойно введено його
 * номер, і може бути більшою за обмеження знижок магазину (lib/discounts customerPart). Бонуси вручну не змінюються
 * (рішення власника 2026-11-18) — лише продажі й повернення.
 * phone — 10 цифр українського номера без «+38»: «0671234567».
 */
import { getCurrentUser } from '@/lib/auth'
import { can, getNetworksSnapshot, hasRule } from '@/lib/networks'
import { parsedOf, rememberParsed } from '@/lib/json-cache'
import { newId } from '@/lib/utils'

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

function parseAll(raw) {
  const hinted = parsedOf(KEY, raw)
  if (Array.isArray(hinted)) return hinted
  try {
    const list = JSON.parse(raw ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/**
 * Усі покупці для зміни — поточний знімок (без розбору щоразу). Зміни — лише новими об’єктами й новим масивом,
 * знімок на місці не змінюємо.
 */
const readAll = () => getCustomersSnapshot()

const listeners = new Set()

function writeAll(list) {
  try {
    const raw = JSON.stringify(list)
    // записане — і є новий знімок; sync бере масив розібраним (lib/json-cache)
    rememberParsed(KEY, raw, list)
    localStorage.setItem(KEY, raw)
    cachedRaw = raw
    cached = list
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
    cached = parseAll(raw)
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
export const phoneLabel = (digits) => (digits ? `+38 ${formatPhone(digits)}` : '')

// партнер (ФОП, компанія) може бути без імені контактної особи — тоді його назва
export const customerName = (c) => [c?.firstName, c?.lastName].filter(Boolean).join(' ') || String(c?.legalName ?? '').trim()

/* ---------- дії ---------- */

export function findCustomer(customers, networkId, digits) {
  if (!isFullPhone(digits)) return null
  return customers.find((c) => c.networkId === networkId && c.phone === digits) ?? null
}

/** Новий покупець мережі (телефон унікальний у мережі). storeId — точка, де створюють (потрібне правило «Створювати нових покупців»). */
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
    id: newId(),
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

export function getCustomer(customerId) {
  return readAll().find((c) => c.id === customerId) ?? null
}

/* ---------- сторінка «Покупці» ---------- */

/** Чи бачить людина покупців мережі: власник або «Шукати покупця» хоча б в одному магазині. */
export function canSeeCustomers(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'customersView')))
}

/** Чи може людина змінювати й видаляти покупців мережі та вручну змінювати бонуси (власник / правило в будь-якому магазині). */
export function canEditCustomers(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'customersEdit')))
}

/** Видаляти покупців — окреме правило «Видаляти покупців» (власник 2026-12-20; сервер — server/access.js guardDelete). */
export function canDeleteCustomers(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'customersDelete')))
}

/** Вивантажувати покупців у Excel — правило «Вивантажувати в Excel» хоч в одному магазині. */
export function canExportCustomers(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'excelExport')))
}

/** Чи можна додати покупця (правило «Створювати нових покупців» чи «Змінювати…» хоч в одному магазині — як на сервері). */
export function canCreateCustomers(network) {
  return canEditCustomers(network) || Boolean(network?.stores?.some((s) => can(network, s.id, 'customersCreate')))
}

function requireEdit(networkId) {
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  if (!getCurrentUser()) throw new CustomerError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canEditCustomers(network)) throw new CustomerError('Немає правила «Змінювати й видаляти покупців»', { code: 'FORBIDDEN' })
}

/** Пошта покупця: порожньо — '', інакше «name@example.com» (до 120 знаків) або помилка. */
export const isEmail = (text) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(text ?? '').trim()) && String(text).trim().length <= 120
function cleanEmail(text) {
  const email = String(text ?? '').trim().toLowerCase()
  if (!email) return ''
  if (!isEmail(email)) throw new CustomerError('Неправильний формат пошти, наприклад: name@example.com', { code: 'BAD_EMAIL', field: 'email' })
  return email
}

/** Умови продажу оптом (lib/customer-debts wholesaleOf): ціни, знижка, борг, ліміт, відстрочка, стоп при прострочці. */
function cleanWholesale(w) {
  if (!w || typeof w !== 'object') return undefined
  const num = (v) => (String(v ?? '').trim() === '' ? 0 : Number(String(v).replace(/\s/g, '').replace(',', '.')))
  const discount = num(w.discount)
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw new CustomerError('Знижка — від 0 до 100%', { code: 'BAD_DISCOUNT', field: 'wholesaleDiscount' })
  const limit = num(w.limit)
  if (!Number.isFinite(limit) || limit < 0 || limit > 100_000_000) throw new CustomerError('Ліміт — сума від 0', { code: 'BAD_LIMIT', field: 'limit' })
  // відстрочку не вказали — 14 днів
  const days = String(w.days ?? '').trim() === '' ? 14 : num(w.days)
  if (!Number.isInteger(days) || days < 0 || days > 365) throw new CustomerError('Відстрочка — від 0 до 365 днів', { code: 'BAD_DAYS', field: 'days' })
  return {
    prices: ['wholesale', 'discount', 'retail'].includes(w.prices) ? w.prices : 'wholesale',
    discount: Math.round(discount * 100) / 100,
    credit: Boolean(w.credit),
    limit: Math.round(limit * 100) / 100,
    days,
    stop: Boolean(w.stop),
  }
}

function cleanFields(all, current, { kind, phone, firstName, lastName, note, discount, email, taxId, legalName, address, wholesale }) {
  // тип (власник 2026-12-18): покупець з каси чи партнер — ФОП / компанія з договором
  const partner = (kind ?? current?.kind) === 'partner'
  const digits = phoneDigits(phone)
  // у контрагента-підприємця телефон необов’язковий, як у постачальника (одна картка «Контрагент», власник 2026-12-19)
  if ((!partner || digits) && !isFullPhone(digits)) throw new CustomerError('Введіть номер телефону повністю', { code: 'BAD_PHONE', field: 'phone' })
  const first = String(firstName ?? '').trim().slice(0, 60)
  const legal = String(legalName ?? current?.legalName ?? '').trim().slice(0, 200)
  if (partner && !legal) throw new CustomerError('Введіть назву партнера', { code: 'NO_NAME', field: 'legalName' })
  if (!partner && !first) throw new CustomerError('Введіть ім’я покупця', { code: 'NO_NAME', field: 'firstName' })
  if (digits && all.some((c) => c.id !== current?.id && c.networkId === current.networkId && c.phone === digits)) {
    throw new CustomerError('Покупець із таким номером уже є', { code: 'EXISTS', field: 'phone' })
  }
  const pct = String(discount ?? '').trim() === '' ? 0 : Number(String(discount).replace(',', '.'))
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new CustomerError('Знижка — від 0 до 100%', { code: 'BAD_DISCOUNT', field: 'discount' })
  // покупець-підприємець (видаткові накладні): РНОКПП (10 цифр) чи ЄДРПОУ (8), повна назва й адреса для документів
  const tax = String(taxId ?? current?.taxId ?? '').trim()
  if (tax && !/^(\d{8}|\d{10})$/.test(tax)) throw new CustomerError('ЄДРПОУ — 8 цифр, РНОКПП — 10', { code: 'BAD_TAX', field: 'taxId' })
  const terms = cleanWholesale(wholesale ?? current?.wholesale)
  // у партнера одна знижка — з його цін («Знижка %»); вона ж і на касі
  const oneDiscount = partner ? (terms?.prices === 'discount' ? terms.discount : 0) : Math.round(pct * 100) / 100
  return {
    kind: partner ? 'partner' : 'buyer',
    phone: digits,
    firstName: first,
    lastName: String(lastName ?? '').trim().slice(0, 60),
    email: cleanEmail(email),
    note: String(note ?? '').trim().slice(0, 300),
    discount: oneDiscount,
    taxId: tax,
    legalName: legal,
    address: String(address ?? current?.address ?? '').trim().slice(0, 200),
    ...(terms ? { wholesale: terms } : {}),
  }
}

/**
 * Прив’язати пошту до покупця — коли касир надсилає е-чек на пошту покупцю з номером (рішення власника 2026-12-02).
 * Без правила «Змінювати покупців»: продавець змінює лише пошту (server/access.js mergeCustomer). → true — змінено.
 */
export function attachCustomerEmail(customerId, email) {
  const clean = String(email ?? '').trim().toLowerCase()
  if (!getCurrentUser() || !isEmail(clean)) return false
  const all = readAll()
  const current = all.find((c) => c.id === customerId)
  if (!current || current.email === clean) return false
  writeAll(all.map((c) => (c.id === customerId ? { ...c, email: clean } : c)))
  return true
}

/** Новий покупець зі сторінки «Покупці» (правило «Створювати нових покупців» або «Змінювати…»; знижку — лише з «Змінювати…»). */
export function addCustomer(networkId, fields) {
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  if (!getCurrentUser()) throw new CustomerError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canCreateCustomers(network)) throw new CustomerError('Немає правила «Створювати нових покупців»', { code: 'FORBIDDEN' })
  if (!canEditCustomers(network)) fields = { ...fields, discount: '', wholesale: undefined }
  const all = readAll()
  const clean = cleanFields(all, { networkId }, fields)
  const customer = { id: newId(), networkId, ...clean, bonus: 0, createdAt: new Date().toISOString() }
  writeAll([...all, customer])
  return customer
}

/** Змінити ім’я, телефон, знижку, примітку. */
export function updateCustomer(customerId, fields) {
  const all = readAll()
  const current = all.find((c) => c.id === customerId)
  if (!current) throw new CustomerError('Покупця не знайдено', { code: 'NOT_FOUND' })
  requireEdit(current.networkId)
  const updated = { ...current, ...cleanFields(all, current, fields) }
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
 * Імпорт із Excel: rows — [{ phone, firstName, lastName, discount?, bonus?, note? }]. Новий — за телефоном, існуючий — оновлюються
 * ім’я, знижка й примітка. Бонуси з файлу — лише новим (перенесений залишок з іншої програми, рішення власника 2026-11-30):
 * opening { bonus, at } — сервер приймає його лише при створенні й від того, хто змінює покупців (server/access.js), і пише в журнал.
 * Тим, хто вже є, бонуси не змінюються (bonusSkipped).
 * → { added, updated, bonus, bonusSkipped, errors: [{ row, message }] }
 */
export function importCustomers(networkId, rows) {
  requireEdit(networkId)
  let all = readAll()
  const errors = []
  let added = 0
  let updated = 0
  let bonus = 0
  let bonusSkipped = 0
  rows.forEach((row, i) => {
    try {
      const existing = all.find((c) => c.networkId === networkId && c.phone === phoneDigits(row.phone))
      if (existing) {
        const next = { ...existing, ...cleanFields(all, existing, { ...existing, ...row, note: row.note ?? existing.note, discount: row.discount ?? existing.discount, email: row.email ?? existing.email }) }
        all = all.map((c) => (c.id === existing.id ? next : c))
        updated++
        if (Number(row.bonus) > 0) bonusSkipped++
      } else {
        const clean = cleanFields(all, { networkId }, row)
        const opening = openingBonus(row.bonus)
        const createdAt = new Date().toISOString()
        all = [...all, { id: newId(), networkId, ...clean, bonus: opening, ...(opening ? { opening: { bonus: opening, at: createdAt } } : {}), createdAt }]
        added++
        bonus += opening
      }
    } catch (err) {
      errors.push({ row: row.row ?? i + 2, message: err.message })
    }
  })
  if (added || updated) writeAll(all)
  return { added, updated, bonus: Math.round(bonus * 100) / 100, bonusSkipped, errors }
}

/** Перенесені бонуси з файлу: число > 0, до 1 000 000, дві цифри після коми; інше — 0. */
function openingBonus(raw) {
  const n = Number(String(raw ?? '').replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(1_000_000, Math.round(n * 100) / 100)
}

/** Знижка покупця, % (0 — немає). */
export const customerDiscountOf = (customer) => {
  const v = Number(customer?.discount)
  return Number.isFinite(v) && v > 0 ? Math.min(100, v) : 0
}
