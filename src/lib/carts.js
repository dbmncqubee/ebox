/**
 * Кошик — ПРИВ’ЯЗАНИЙ ДО ПРОФІЛЮ (а не до пристрою): свій у кожного профілю в кожному магазині.
 * Наповнили на ПК — на телефоні той самий кошик оновлюється одразу: кожна нова позиція, зміна
 * кількості, видалення, покупець, очищення і оплата (після оплати кошик порожній усюди).
 *
 * РОБОЧІ СТОЛИ: 3 кошики на профіль у магазині — коли обслуговують кількох покупців разом
 * (поки один шукає гроші — пробиваємо наступного). Вміст столів — профілю (як і кошик), а
 * ВИБРАНИЙ стіл — свій на кожному пристрої (localStorage 'ebox.cartDesk').
 *
 * Mock-сервер: localStorage 'ebox.mock.carts' = { [ключ]: { lines, customer, updatedAt } };
 * ключ столу 1 — userId:storeId (той самий, що був до столів), столів 2 і 3 — userId:storeId#2 / #3.
 * lines — [{ productId, quantity, discount? }], customer — { phone, firstName, lastName } (покупець у кошику);
 * discount — знижка на весь чек { type: 'percent' | 'amount', value } (у позиції — своя, у тому ж вигляді; lib/discounts).
 * orderId — кошик зібрано із замовлення з сайту (lib/orders.js): чек несе orderId, сервер робить замовлення «Проданим».
 * Інші вкладки / вікна бачать зміни одразу (подія storage), як і справжній сервер із підпискою.
 */
import { getCurrentUser } from '@/lib/auth'

const KEY = 'ebox.mock.carts'
const DESK_KEY = 'ebox.cartDesk'
export const DESKS = [1, 2, 3]
const EMPTY_CUSTOMER = { phone: '', firstName: '', lastName: '' }
const EMPTY = Object.freeze({ lines: [], customer: EMPTY_CUSTOMER, discount: null, orderId: null })

const listeners = new Set()
const notify = () => listeners.forEach((listener) => listener())

function readRaw() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

function readAll() {
  try {
    return JSON.parse(readRaw() ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // не вдалося зберегти — кошик лишиться як був
  }
  notify()
}

const baseOf = (storeId) => {
  const userId = getCurrentUser()?.id
  return userId && storeId ? `${userId}:${storeId}` : null
}

/* ---------- вибраний стіл (на цьому пристрої) ---------- */

function readDesks() {
  try {
    return JSON.parse(localStorage.getItem(DESK_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** Вибраний стіл у магазині: 1 | 2 | 3. */
export function getActiveDesk(storeId) {
  const base = baseOf(storeId)
  const desk = base ? Number(readDesks()[base]) : 1
  return DESKS.includes(desk) ? desk : 1
}

/** Перейти на стіл (миттєво; вміст столів не змінюється). */
export function setActiveDesk(storeId, desk) {
  const base = baseOf(storeId)
  if (!base || !DESKS.includes(desk)) return
  try {
    localStorage.setItem(DESK_KEY, JSON.stringify({ ...readDesks(), [base]: desk }))
  } catch {
    // не вдалося зберегти — стіл діє до перезавантаження
  }
  notify()
}

/** Ключ кошика столу (стіл 1 — без суфікса, як кошик до столів). */
const keyOf = (storeId, desk = getActiveDesk(storeId)) => {
  const base = baseOf(storeId)
  if (!base) return null
  return desk === 1 ? base : `${base}#${desk}`
}

export function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY || event.key === DESK_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

// той самий об’єкт, поки дані кошика не змінились (для useSyncExternalStore)
const cache = new Map()

/** Кошик столу (за замовчуванням — вибраного) активного профілю в магазині: { lines, customer }. */
export function getCartSnapshot(storeId, desk) {
  const key = keyOf(storeId, desk)
  if (!key) return EMPTY
  const raw = readRaw()
  const hit = cache.get(key)
  if (hit && hit.raw === raw) return hit.value
  const saved = readAll()[key]
  const value = saved ? { lines: saved.lines ?? [], customer: { ...EMPTY_CUSTOMER, ...saved.customer }, discount: saved.discount ?? null, orderId: saved.orderId ?? null } : EMPTY
  cache.set(key, { raw, value })
  return value
}

function update(storeId, change, desk = getActiveDesk(storeId)) {
  const key = keyOf(storeId, desk)
  if (!key) return
  const all = readAll()
  const current = getCartSnapshot(storeId, desk)
  const next = { ...current, ...change(current), updatedAt: new Date().toISOString() }
  // порожній кошик — без знижки на чек і без замовлення
  if (next.lines.length === 0) {
    next.discount = null
    next.orderId = null
  }
  if (next.lines.length === 0 && !next.customer.phone) delete all[key]
  else all[key] = next
  writeAll(all)
}

/** Позиції кошика вибраного столу: значення або функція (prev) => next — як setState. */
export function setCartLines(storeId, valueOrUpdater) {
  update(storeId, (cart) => ({
    lines: typeof valueOrUpdater === 'function' ? valueOrUpdater(cart.lines) : valueOrUpdater,
  }))
}

/** Покупець у кошику вибраного столу: значення або функція (prev) => next. */
export function setCartCustomer(storeId, valueOrUpdater) {
  update(storeId, (cart) => ({
    customer: typeof valueOrUpdater === 'function' ? valueOrUpdater(cart.customer) : valueOrUpdater,
  }))
}

/** Знижка на весь чек вибраного столу: { type, value } або null (прибрати). */
export function setCartDiscount(storeId, discount) {
  update(storeId, () => ({ discount: discount ?? null }))
}

/** Очистити кошик столу (за замовчуванням — вибраного), покупця й знижку — після оплати або «Очистити». */
export function clearCart(storeId, desk) {
  update(storeId, () => ({ lines: [], customer: EMPTY_CUSTOMER, discount: null, orderId: null }), desk)
}

/**
 * Замовлення з сайту — у кошик магазину: на вибраний стіл, якщо він порожній, інакше на перший порожній; усі зайняті — null.
 * → номер столу (його й вибрано).
 */
export function loadOrderToCart(storeId, { lines, customer, orderId }) {
  const desk = [getActiveDesk(storeId), ...DESKS].find((d) => getCartSnapshot(storeId, d).lines.length === 0)
  if (!desk) return null
  update(storeId, () => ({ lines, customer: { ...EMPTY_CUSTOMER, ...customer }, discount: null, orderId }), desk)
  setActiveDesk(storeId, desk)
  return desk
}

let deskCache = { key: null, value: null }
/**
 * Столи магазину для перемикача: { active, desks: [{ desk, count }] }, count — кількість позицій
 * на столі (0 — порожній; позиції, а не одиниці: «1,25 кг» не робить напис «Стіл 1 · 5,25»). Той самий об’єкт, поки нічого не змінилось.
 */
export function getDesksSnapshot(storeId) {
  const active = getActiveDesk(storeId)
  const cacheKey = `${baseOf(storeId)}|${active}|${readRaw()}`
  if (deskCache.key === cacheKey) return deskCache.value
  const desks = DESKS.map((desk) => ({
    desk,
    count: getCartSnapshot(storeId, desk).lines.length,
  }))
  deskCache = { key: cacheKey, value: { active, desks } }
  return deskCache.value
}
