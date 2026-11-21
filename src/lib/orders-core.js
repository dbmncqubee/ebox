/**
 * Замовлення з інтернет-магазину (етап 3 API, 2026-11-21): чисті функції без залежностей — для сервера (server/shop-orders.js)
 * і програми (lib/orders.js, сторінка «Замовлення»).
 *
 * Запис колекції `orders` (область net:<мережа>, синхронізується як усе):
 *   { id, networkId, number (у мережі по черзі), source: 'site', keyId, externalId?,
 *     status: 'new' | 'accepted' | 'done' | 'cancelled',
 *     customer: { phone (10 цифр, «0671234567»), name }, comment, delivery, useBonus,
 *     lines: [{ productId, name, sku, code, unit, qty, price, currency }], total (₴, як бачив покупець),
 *     storeId (магазин, що виконує: «Автоматично» — де найбільше товару), receipt?: { id, publicId, number, total, storeId },
 *     history: [{ at, status, by? (ім’я) }], createdAt, updatedAt }
 * Відкрите замовлення (нове чи прийняте) РЕЗЕРВУЄ товар: сайт бачить залишок мінус резерв. Продали на касі (звичайний чек:
 * залишок, бонуси, фіскалізація) чи скасували — резерв знято.
 */
export const ORDER_STATUSES = {
  new: 'Нове',
  accepted: 'Прийняте',
  done: 'Продане',
  cancelled: 'Скасоване',
}

/** Оплата, яку обрав покупець на сайті. */
export const ORDER_PAYMENTS = { cod: 'При отриманні', card: 'Карткою онлайн', prepaid: 'Передоплата на рахунок' }

export const isOpenOrder = (order) => order?.status === 'new' || order?.status === 'accepted'

/** Скільки кожного товару тримають відкриті замовлення: Map(productId → кількість). */
export function reservedOf(orders) {
  const out = new Map()
  for (const o of orders ?? []) {
    if (!isOpenOrder(o)) continue
    for (const l of o.lines ?? []) {
      const q = Number(l?.qty)
      if (l?.productId && q > 0) out.set(l.productId, Math.round(((out.get(l.productId) ?? 0) + q) * 1000) / 1000)
    }
  }
  return out
}

/** Сума позицій (₴; позиції без ціни не рахуються). */
export const orderTotal = (lines) => Math.round((lines ?? []).reduce((s, l) => s + (Number(l.price) > 0 ? Number(l.price) * Number(l.qty) : 0), 0) * 100) / 100

/**
 * Магазин для замовлення: заданий у налаштуваннях (network.shop.orderStore) або «Автоматично» — той, де можна зібрати
 * найбільше позицій (сума min(залишок, кількість)); порівну — перший у списку. stockAt(productId, storeId) → залишок.
 */
export function pickOrderStore(network, lines, stockAt, preferred = network?.shop?.orderStore) {
  const stores = network?.stores ?? []
  if (preferred && preferred !== 'auto' && stores.some((s) => s.id === preferred)) return preferred
  let best = stores[0]?.id ?? null
  let bestScore = -1
  for (const s of stores) {
    const score = (lines ?? []).reduce((sum, l) => sum + Math.min(Math.max(0, Number(stockAt(l.productId, s.id)) || 0), Number(l.qty) || 0), 0)
    if (score > bestScore) {
      best = s.id
      bestScore = score
    }
  }
  return best
}

/** «0671234567» з будь-якого запису номера (+380…, 380…, 067…); не номер — ''. */
export function orderPhone(text) {
  let d = String(text ?? '').replace(/\D/g, '')
  if (d.length > 10 && d.startsWith('38')) d = d.slice(2)
  return /^0\d{9}$/.test(d) ? d : ''
}
