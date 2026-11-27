/**
 * Замовлення з сайту в програмі (рішення власника 2026-11-26): сторінка «Замовлення» (pages/orders-page.jsx). Запис — lib/orders-core.js.
 * Створює замовлення лише сайт (server/shop-api.js), «Продане» — лише чек на касі (server/cash.js: чек несе orderId).
 * Тут — прийняти, повернути в нові, скасувати, змінити магазин, покласти в кошик каси.
 */
import { useSyncExternalStore } from 'react'

import { getCurrentUser } from '@/lib/auth'
import { loadOrderToCart } from '@/lib/carts'
import { createCollection, DataError } from '@/lib/collection'
import { canMoveOrder, normalizeParcel, ORDER_STATUSES } from '@/lib/orders-core'
import { can, getNetworksSnapshot } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'

export const ordersStore = createCollection('ebox.mock.orders')

/** Усі замовлення на пристрої (сервер уже відібрав, що видно людині). */
export const useOrders = () => useSyncExternalStore(ordersStore.subscribe, ordersStore.all)

/** Обробляти замовлення цього магазину: власник або правило «Бачити й обробляти замовлення з сайту». */
export const canOrdersAt = (network, storeId) => can(network, storeId, 'orders')

/** Сторінка «Замовлення»: увімкнено прийом замовлень (або вже є замовлення) і людина обробляє їх хоч в одному магазині. */
export function canSeeOrders(network, orders = ordersStore.all()) {
  if (!network) return false
  const handles = (network.stores ?? []).some((s) => canOrdersAt(network, s.id))
  return handles && (Boolean(network.api?.orders) || orders.some((o) => o.networkId === network.id))
}

/** Нових замовлень мережі (лічильник у лівій панелі). */
export const newOrdersCount = (orders, networkId) => orders.filter((o) => o.networkId === networkId && o.status === 'new').length

function change(orderId, patch, entry) {
  const user = getCurrentUser()
  if (!user) throw new DataError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  const order = ordersStore.get(orderId)
  if (!order) throw new DataError('Замовлення не знайдено', { code: 'NOT_FOUND' })
  const network = getNetworksSnapshot().find((n) => n.id === order.networkId)
  if (!canOrdersAt(network, order.storeId)) throw new DataError('Немає правила «Замовлення з сайту»', { code: 'FORBIDDEN' })
  if (patch.status && patch.status !== order.status && !canMoveOrder(order.status, patch.status)) {
    throw new DataError(`Замовлення «${ORDER_STATUSES[order.status]}» так змінити не можна`, { code: 'BAD_STATUS' })
  }
  if (patch.storeId && patch.storeId !== order.storeId && !canOrdersAt(network, patch.storeId)) {
    throw new DataError('Немає правила «Замовлення з сайту» в цьому магазині', { code: 'FORBIDDEN' })
  }
  const at = new Date().toISOString()
  const next = { ...order, ...patch, history: [...(order.history ?? []), { at, by: formatShortName(user), ...entry }], updatedAt: at }
  if (next.status !== 'cancelled') delete next.cancelReason
  return ordersStore.replace(next)
}

/** Прийняти; parcel — посилка для ТТН (вага, габарити, опис; необовʼязково). */
export const acceptOrder = (orderId, parcel) => change(orderId, { status: 'accepted', ...(parcel !== undefined ? { parcel: normalizeParcel(parcel) ?? undefined } : {}) }, { status: 'accepted' })
export const reopenOrder = (orderId) => change(orderId, { status: 'new' }, { status: 'new' })
export const cancelOrder = (orderId, reason = '') => change(orderId, { status: 'cancelled', cancelReason: String(reason).trim().slice(0, 300) }, { status: 'cancelled' })
export const setOrderStore = (orderId, storeId) => change(orderId, { storeId }, { storeId })

/**
 * «Продати на касі»: позиції й покупець — у вільний стіл кошика магазину замовлення; нове замовлення — одразу «Прийняте».
 * → номер столу або null (усі столи зайняті).
 */
export function sendOrderToCart(orderId) {
  const order = ordersStore.get(orderId)
  if (!order) throw new DataError('Замовлення не знайдено', { code: 'NOT_FOUND' })
  const [firstName = '', ...rest] = String(order.customer?.name ?? '').trim().split(/\s+/)
  const desk = loadOrderToCart(order.storeId, {
    orderId: order.id,
    lines: (order.lines ?? []).map((l) => ({ productId: l.productId, quantity: l.qty })),
    customer: { phone: order.customer?.phone ?? '', firstName, lastName: rest.join(' ') },
  })
  if (desk && order.status === 'new') acceptOrder(order.id)
  return desk
}
