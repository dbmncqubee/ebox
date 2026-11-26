/**
 * Замовлення з сайту (рішення власника 2026-11-26): сайт надсилає замовлення через API (server/shop-api.js POST /api/v1/orders),
 * у програмі — сторінка «Замовлення» (pages/orders-page.jsx). Чисті функції без залежностей — для сервера й програми.
 *
 * Запис колекції `orders` (область net:<мережа>, синхронізується як усе):
 *   { id, networkId, number (у мережі по черзі), source: 'site', keyId, keyName, externalId?,
 *     status: 'new' | 'accepted' | 'done' | 'cancelled',
 *     customer: { name, phone («0671234567») }, comment, delivery, payment ('cod' | 'card' | 'prepaid' | null),
 *     lines: [{ productId, name, sku, barcode, unit, qty, price }] — ціни в ₴ з EBox на момент замовлення, total (₴),
 *     storeId — магазин, що виконує (резерв — там), receipt?: { id, number, total, storeId, at },
 *     cancelReason?, history: [{ at, status?, storeId?, by }], createdAt, updatedAt }
 * Відкрите замовлення (нове чи прийняте) РЕЗЕРВУЄ товар у своєму магазині: сайт бачить залишок мінус резерв. Продали на касі
 * (звичайний чек: залишок, бонуси, ДПС; чек несе orderId — сервер сам робить замовлення «Проданим») чи скасували — резерв знято.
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

const r3 = (v) => Math.round(v * 1000) / 1000
const r2 = (v) => Math.round(v * 100) / 100

/** Резерв відкритих замовлень: Map(«товар|магазин» → кількість). */
export function reservedOf(orders) {
  const out = new Map()
  for (const o of orders ?? []) {
    if (!isOpenOrder(o) || !o.storeId) continue
    for (const l of o.lines ?? []) {
      const q = Number(l?.qty)
      if (!l?.productId || !(q > 0)) continue
      const key = `${l.productId}|${o.storeId}`
      out.set(key, r3((out.get(key) ?? 0) + q))
    }
  }
  return out
}

/** Сума позицій, ₴ (позиції без ціни не рахуються). */
export const orderTotal = (lines) => r2((lines ?? []).reduce((s, l) => s + (Number(l.price) > 0 ? Number(l.price) * Number(l.qty) : 0), 0))

/**
 * Магазин для замовлення: вибраний у «Сайт і API» (api.orderStore) або «Автоматично» — той, де можна зібрати найбільше
 * (сума min(вільний залишок, кількість)); порівну — перший у списку. free(productId, storeId) → вільний залишок.
 */
export function pickOrderStore(network, lines, free, preferred = 'auto') {
  const stores = network?.stores ?? []
  if (preferred && preferred !== 'auto' && stores.some((s) => s.id === preferred)) return preferred
  let best = stores[0]?.id ?? null
  let bestScore = -1
  for (const s of stores) {
    const score = (lines ?? []).reduce((sum, l) => sum + Math.min(Math.max(0, Number(free(l.productId, s.id)) || 0), Number(l.qty) || 0), 0)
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

/** Хто може змінити статус: з якого в який (продане — лише чеком на касі). */
export const ORDER_MOVES = {
  new: ['accepted', 'cancelled'],
  accepted: ['new', 'cancelled'],
  done: [],
  cancelled: ['new'],
}
export const canMoveOrder = (from, to) => (ORDER_MOVES[from] ?? []).includes(to)
