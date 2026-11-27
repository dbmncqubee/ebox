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

/**
 * Адреси доставки покупця (профіль на сайті; рішення власника 2026-11-26): customer.addresses = [{ id, method, city, point, street,
 * house, apartment, recipient, recipientPhone, note, cityRef, pointRef }], customer.defaultAddressId. point — відділення чи поштомат («№ 5»); street/house/apartment — для
 * кур’єра. Замовлення з addressId бере адресу звідси.
 */
export const DELIVERY_METHODS = {
  novaposhta: 'Нова пошта',
  ukrposhta: 'Укрпошта',
  courier: 'Кур’єр',
  pickup: 'Самовивіз',
}
export const MAX_ADDRESSES = 10
const cut = (v, n) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)

/** Адреса з того, що прислав сайт: { address } або { error } (чого бракує). */
export function normalizeAddress(raw, id) {
  const method = DELIVERY_METHODS[raw?.method] ? raw.method : null
  if (!method) return { error: 'method: novaposhta | ukrposhta | courier | pickup' }
  const a = {
    id,
    method,
    city: cut(raw.city, 80),
    point: cut(raw.point, 120),
    street: cut(raw.street, 120),
    house: cut(raw.house, 20),
    apartment: cut(raw.apartment, 20),
    recipient: cut(raw.recipient, 80),
    // телефон отримувача (для накладної, коли отримує інша людина); порожньо — телефон покупця. Як customer.phone: «0671234567»
    recipientPhone: orderPhone(raw.recipientPhone),
    note: cut(raw.note, 200),
    // довідник Нової пошти (/api/v1/novaposhta/…): ref міста й відділення — для накладної
    cityRef: /^[0-9a-f-]{36}$/i.test(String(raw.cityRef ?? '')) ? raw.cityRef : '',
    pointRef: /^[0-9a-f-]{36}$/i.test(String(raw.pointRef ?? '')) ? raw.pointRef : '',
  }
  if (method !== 'pickup' && !a.city) return { error: 'Вкажіть місто (city)' }
  if ((method === 'novaposhta' || method === 'ukrposhta') && !a.point) return { error: 'Вкажіть відділення чи поштомат (point)' }
  if (method === 'courier' && !(a.street && a.house)) return { error: 'Вкажіть вулицю й будинок (street, house)' }
  if (cut(raw.recipientPhone, 30) && !a.recipientPhone) return { error: 'Неправильний телефон отримувача (recipientPhone)' }
  for (const k of Object.keys(a)) if (a[k] === '') delete a[k]
  return { address: a }
}

/** «Нова пошта, Київ, відділення № 5» — для замовлення й програми. */
export function addressText(a) {
  if (!a) return ''
  const where = a.method === 'courier' ? [a.street, a.house && `буд. ${a.house}`, a.apartment && `кв. ${a.apartment}`] : [a.point]
  const phone = a.recipientPhone ? `+38 ${a.recipientPhone.replace(/^(\d{3})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3 $4')}` : ''
  const who = [a.recipient, phone].filter(Boolean).join(' ')
  return [DELIVERY_METHODS[a.method] ?? a.method, a.city, ...where, who && `отримувач: ${who}`, a.note].filter(Boolean).join(', ')
}

/**
 * Посилка замовлення (рішення власника 2026-11-27): вагу, габарити й опис вказують, коли приймають замовлення — НЕОБОВʼЯЗКОВО
 * (не знаєте — ТТН однаково створюється, а вагу й розміри вкажуть на пошті). order.parcel = { weight (кг), length, width, height (см),
 * description } — лише задане. → посилка або null.
 */
export function normalizeParcel(raw) {
  if (!raw || typeof raw !== 'object') return null
  const n = (v, max) => {
    const x = Number(String(v ?? '').replace(',', '.'))
    return Number.isFinite(x) && x > 0 && x <= max ? Math.round(x * 1000) / 1000 : null
  }
  const p = {
    weight: n(raw.weight, 1000),
    length: n(raw.length, 300),
    width: n(raw.width, 300),
    height: n(raw.height, 300),
    description: String(raw.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) || null,
  }
  // розміри — лише всі три разом
  if (!(p.length && p.width && p.height)) p.length = p.width = p.height = null
  for (const k of Object.keys(p)) if (p[k] == null) delete p[k]
  return Object.keys(p).length ? p : null
}

/** Бонуси, які тримають відкриті замовлення (bonusSpend — покупець хоче списати їх на сайті; списує чек на касі). */
export const bonusReservedOf = (orders) => r2((orders ?? []).filter(isOpenOrder).reduce((s, o) => s + (Number(o.bonusSpend) > 0 ? Number(o.bonusSpend) : 0), 0))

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
