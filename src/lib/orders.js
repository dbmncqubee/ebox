/**
 * Замовлення з інтернет-магазину (етап 3 API): приходять із сайту на сервер (POST /api/v1/orders) і синхронізуються
 * на пристрої як колекція `orders` (ebox.mock.orders). Будова запису й резерв — lib/orders-core.js.
 *
 * Що робить магазин (правило точки «Обробляти замовлення з сайту», власник — завжди):
 *   «Прийняти» → «Продати на касі» (позиції й покупець — у кошик вільного столу; звичайний чек: залишок, бонуси,
 *   фіскалізація; після оплати замовлення «Продане» з номером чека) або «Скасувати» (резерв знято).
 */
import { getCurrentUser } from '@/lib/auth'
import { loadOrderToCart } from '@/lib/carts'
import { can, getNetworksSnapshot } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'

export { ORDER_PAYMENTS, ORDER_STATUSES, isOpenOrder, orderTotal, reservedOf } from '@/lib/orders-core'

const KEY = 'ebox.mock.orders'

export class OrderError extends Error {
  constructor(message, code = 'UNKNOWN') {
    super(message)
    this.name = 'OrderError'
    this.code = code
  }
}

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
    throw new OrderError('Не вдалося зберегти дані. Перевірте налаштування браузера.', 'STORAGE_UNAVAILABLE')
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

/** Усі замовлення (той самий масив, поки дані не змінились). */
export function getOrdersSnapshot() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cached = readAll()
    cachedRaw = raw
  }
  return cached
}

/* ---------- права ---------- */

/** Бачить замовлення мережі: власник або «Обробляти замовлення з сайту» хоча б в одному магазині. */
export function canSeeOrders(network) {
  return Boolean(network?.access?.isOwner || network?.stores?.some((s) => can(network, s.id, 'orders')))
}

/** Може обробляти це замовлення: власник або правило в магазині замовлення (без магазину — у будь-якому). */
export function canHandleOrder(network, order) {
  if (network?.access?.isOwner) return true
  if (order?.storeId) return can(network, order.storeId, 'orders')
  return canSeeOrders(network)
}

/* ---------- дії ---------- */

function change(orderId, patch, status) {
  const user = getCurrentUser()
  if (!user) throw new OrderError('Увійдіть в акаунт', 'UNAUTHORIZED')
  const all = readAll()
  const order = all.find((o) => o.id === orderId)
  if (!order) throw new OrderError('Замовлення не знайдено', 'NOT_FOUND')
  const network = getNetworksSnapshot().find((n) => n.id === order.networkId)
  if (!canHandleOrder(network, order)) throw new OrderError('Немає правила «Обробляти замовлення з сайту»', 'FORBIDDEN')
  const at = new Date().toISOString()
  const next = {
    ...order,
    ...patch,
    ...(status ? { status, history: [...(order.history ?? []), { at, status, by: formatShortName(user) }] } : {}),
    updatedAt: at,
  }
  writeAll(all.map((o) => (o.id === orderId ? next : o)))
  return next
}

/** Прийняти замовлення (магазин, що збирає, — storeId). */
export const acceptOrder = (orderId, storeId) => change(orderId, storeId ? { storeId } : {}, 'accepted')

/** Передати замовлення іншому магазину. */
export const setOrderStore = (orderId, storeId) => change(orderId, { storeId })

/** Скасувати (резерв товару знято). */
export const cancelOrder = (orderId, reason = '') => change(orderId, { cancelReason: String(reason).trim().slice(0, 300) }, 'cancelled')

/** Після оплати на касі: замовлення продане, з чеком. */
export function markOrderSold(orderId, receipt, storeId) {
  const order = readAll().find((o) => o.id === orderId)
  if (!order || order.status === 'done' || order.status === 'cancelled') return null
  return change(
    orderId,
    { storeId: storeId ?? order.storeId, receipt: { id: receipt?.id ?? null, publicId: receipt?.publicId ?? null, number: receipt?.number ?? null, total: receipt?.total ?? null, storeId } },
    'done'
  )
}

/**
 * Позиції й покупець замовлення — у кошик магазину (вільний стіл). products — товари мережі (позиції видалених товарів
 * пропускаються). → { desk, skipped } або помилка, якщо всі столи зайняті.
 */
export function sendOrderToTill(order, storeId, products) {
  const known = new Set((products ?? []).map((p) => p.id))
  const lines = (order.lines ?? []).filter((l) => known.has(l.productId)).map((l) => ({ productId: l.productId, quantity: Number(l.qty) }))
  if (!lines.length) throw new OrderError('Товарів із замовлення вже немає в базі', 'NO_PRODUCTS')
  if (order.status === 'new') acceptOrder(order.id, storeId)
  else if (order.storeId !== storeId) setOrderStore(order.id, storeId)
  const [firstName, ...rest] = String(order.customer?.name ?? '').trim().split(/\s+/)
  const desk = loadOrderToCart(storeId, {
    lines,
    customer: { phone: order.customer?.phone ?? '', firstName: firstName ?? '', lastName: rest.join(' ') },
    orderId: order.id,
  })
  if (!desk) throw new OrderError('Усі три столи каси зайняті — звільніть один і спробуйте ще раз', 'DESKS_BUSY')
  return { desk, skipped: (order.lines ?? []).length - lines.length }
}
