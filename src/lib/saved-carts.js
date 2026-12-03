/**
 * ВІДКЛАДЕНІ КОШИКИ (рішення власника 2026-12-03, варіант «К»): замовлення чи бронь — кошик збирають зараз, а забирає інша людина
 * або в інший день. Відкласти можна лише з назвою й номером телефону клієнта (без номера — ні). Оплата: без оплати (заплатять при
 * видачі) або повністю (звичайний чек зараз — товар продано, при видачі лише «Видати»). Передоплата (чек ДПС часткової сплати,
 * lib/fiscal/xml partPay) — наступним кроком.
 *
 * Сховище: ebox.mock.savedCarts — [{ id, networkId, storeId, number ('ВК-N'), name, phone (10 цифр), pickup ('YYYY-MM-DD' | null),
 *   customer { phone, firstName, lastName } | null (покупець, введений у кошику), lines [{ productId, quantity, discount?, manualPrice? }] (як у кошику, lib/carts),
 *   discount (знижка на чек | null), total (₴ до сплати на момент запису), count (позицій),
 *   payment 'none' | 'full', paid { receiptId, fiscalNumber?, amount, at } | null,
 *   status 'waiting' | 'issued' | 'cancelled', createdBy, createdAt, updatedAt, issuedAt?, issuedBy?, receiptId? (чек видачі) }].
 * Синхронізується мережею (lib/sync savedCarts): бачать і змінюють ті, хто продає в цьому магазині (server/access.js); оплату після
 * запису не змінює ніхто, крім власника.
 */
import { useSyncExternalStore } from 'react'

import { getCurrentUser } from '@/lib/auth'
import { isFullPhone, phoneDigits } from '@/lib/customers'

const KEY = 'ebox.mock.savedCarts'

export class SavedCartError extends Error {
  constructor(message, { field } = {}) {
    super(message)
    this.name = 'SavedCartError'
    this.field = field
  }
}

/* ---------- сховище й підписка ---------- */

const listeners = new Set()
let cachedRaw = null
let cached = []

function readRaw() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Усі відкладені кошики (той самий масив, поки дані не змінились). */
export function getSavedCartsSnapshot() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    try {
      const list = JSON.parse(raw ?? '[]')
      cached = Array.isArray(list) ? list : []
    } catch {
      cached = []
    }
    cachedRaw = raw
  }
  return cached
}

function writeAll(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    throw new SavedCartError('Не вдалося зберегти дані. Перевірте налаштування браузера.')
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

export const useAllSavedCarts = () => useSyncExternalStore(subscribe, getSavedCartsSnapshot, getSavedCartsSnapshot)

/** Відкладені кошики магазину: спершу ті, що чекають (найближча дата «забрати» — вгорі), далі видані й скасовані (нові — вгорі). */
export function savedCartsOf(list, storeId) {
  const here = list.filter((c) => c.storeId === storeId)
  const waiting = here.filter((c) => c.status === 'waiting').sort((a, b) => (a.pickup ?? '9999').localeCompare(b.pickup ?? '9999') || b.createdAt.localeCompare(a.createdAt))
  const done = here.filter((c) => c.status !== 'waiting').sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { waiting, done }
}

/* ---------- дії ---------- */

const uid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

/** Наступний номер «ВК-N» у магазині (за найбільшим відомим). */
function nextNumber(list, storeId) {
  const max = list.filter((c) => c.storeId === storeId).reduce((m, c) => Math.max(m, Number(String(c.number ?? '').replace(/\D/g, '')) || 0), 0)
  return `ВК-${max + 1}`
}

/** Перевірити назву й телефон: { name, phone } або помилка з полем. */
export function checkSavedCart({ name, phone }) {
  const title = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
  if (!title) throw new SavedCartError('Введіть назву — щоб знайти кошик потім', { field: 'name' })
  const digits = phoneDigits(phone)
  if (!isFullPhone(digits)) throw new SavedCartError('Без номера клієнта відкласти не можна — введіть його повністю', { field: 'phone' })
  return { name: title, phone: digits }
}

/**
 * Відкласти кошик: новий запис (або оновити той, з якого кошик відкрили, — id). cart — { lines, customer, discount } кошика столу.
 * paid — чек, яким щойно взяли всі гроші (оплата «повністю»). → запис.
 */
export function saveCart({ id = null, networkId, storeId, name, phone, pickup = null, cart, total, paid = null }) {
  const user = getCurrentUser()
  if (!user) throw new SavedCartError('Увійдіть в акаунт')
  const checked = checkSavedCart({ name, phone })
  if (!cart?.lines?.length) throw new SavedCartError('Кошик порожній')
  const list = getSavedCartsSnapshot()
  const now = new Date().toISOString()
  const old = id ? list.find((c) => c.id === id) : null
  const record = {
    ...(old ?? { id: uid(), networkId, storeId, number: nextNumber(list, storeId), createdBy: user.id, createdAt: now, status: 'waiting', paid: null }),
    ...checked,
    pickup: /^\d{4}-\d{2}-\d{2}$/.test(pickup ?? '') ? pickup : null,
    // покупець кошика (знижка, бонуси) — лише якщо його ввели в кошику; номер клієнта відкладеного кошика — окремо (phone):
    // інакше на столі незнайомий номер став би «новим покупцем», і без імені не оплатити
    customer: phoneDigits(cart.customer?.phone) ? { phone: phoneDigits(cart.customer.phone), firstName: cart.customer.firstName ?? '', lastName: cart.customer.lastName ?? '' } : null,
    lines: cart.lines.map(({ productId, quantity, discount, manualPrice }) => ({ productId, quantity, ...(discount ? { discount } : {}), ...(manualPrice ? { manualPrice } : {}) })),
    discount: cart.discount ?? null,
    total: Math.round(Number(total ?? 0) * 100) / 100,
    count: cart.lines.length,
    payment: paid || old?.paid ? 'full' : 'none',
    ...(paid ? { paid } : {}),
    status: 'waiting',
    updatedAt: now,
  }
  writeAll(old ? list.map((c) => (c.id === old.id ? record : c)) : [...list, record])
  return record
}

function patch(id, change) {
  const list = getSavedCartsSnapshot()
  const old = list.find((c) => c.id === id)
  if (!old) throw new SavedCartError('Відкладений кошик не знайдено')
  const next = { ...old, ...change, updatedAt: new Date().toISOString() }
  writeAll(list.map((c) => (c.id === id ? next : c)))
  return next
}

/** Видали клієнту: оплачений — просто «Видати»; неоплачений — після чека (receiptId). */
export const issueSavedCart = (id, receiptId = null) =>
  patch(id, { status: 'issued', issuedAt: new Date().toISOString(), issuedBy: getCurrentUser()?.id ?? null, ...(receiptId ? { receiptId } : {}) })

/** Скасувати (лише неоплачений: гроші за оплачений — поверненням чека). */
export function cancelSavedCart(id) {
  const old = getSavedCartsSnapshot().find((c) => c.id === id)
  if (old?.paid) throw new SavedCartError('Кошик оплачено — скасувати можна лише поверненням чека')
  return patch(id, { status: 'cancelled' })
}
