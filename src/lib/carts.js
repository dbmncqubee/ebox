/**
 * Кошик — ПРИВ’ЯЗАНИЙ ДО ПРОФІЛЮ (а не до пристрою): свій у кожного профілю в кожному магазині.
 * Наповнили на ПК — на телефоні той самий кошик оновлюється одразу: кожна нова позиція, зміна
 * кількості, видалення, покупець, очищення і оплата (після оплати кошик порожній усюди).
 *
 * РОБОЧІ СТОЛИ (рішення власника 2026-12-01): спершу один; додати скільки завгодно, закрити будь-який, але один лишається
 * завжди — коли обслуговують кількох покупців разом (поки один шукає гроші — пробиваємо наступного). Вміст столів — профілю
 * (як і кошик); ВИБРАНИЙ стіл і список столів — на цьому пристрої (localStorage 'ebox.cartDesk', 'ebox.cartDeskList'),
 * а стіл, на якому щось лежить (наповнили на іншому пристрої), видно завжди. Номер на екрані — за порядком («Стіл 2»).
 *
 * ПРОДАВЕЦЬ СТОЛУ (рішення власника 2026-12-01, lib/sellers): кожен стіл — чийсь (на цьому пристрої, 'ebox.cartDeskSeller');
 * продавець зараз — хазяїн вибраного столу; новий стіл — йому ж. Вибрали іншого продавця — він стає продавцем ЦЬОГО столу:
 * стіл і кошик ті самі (власник 2026-12-03: «міняємо продавця на вибраному столі з товаром — він міняється прямо тут, а не
 * переносить нас на інший стіл»). Закрили касу — на стіл того, хто ввійшов (resetSeller). Стіл без хазяїна — того, хто ввійшов.
 *
 * Mock-сервер: localStorage 'ebox.mock.carts' = { [ключ]: { lines, customer, updatedAt } };
 * ключ столу 1 — userId:storeId (той самий, що був до столів), інших — userId:storeId#N (N — id столу, не номер на екрані).
 * lines — [{ productId, quantity, discount?, manualPrice?, stamps? }] (stamps — відскановані марки акцизу, по одній на одиницю; manualPrice — ціна, введена в кошику вручну, ₴: правило «Змінювати ціну
 * товару в кошику»; на таку позицію не діє жодна знижка), customer — { phone, firstName, lastName } (покупець у кошику);
 * discount — знижка на весь чек { type: 'percent' | 'amount', value } (у позиції — своя, у тому ж вигляді; lib/discounts).
 * nonce — мітка ЦЬОГО кошика (аудит 2026-12-13): з’являється з першим товаром, зникає, коли кошик порожніє (оплатили, очистили).
 * Вона в ключі спроби оплати (lib/pay-attempts): повтор того самого кошика — той самий чек, а новий кошик з тим самим вмістом — новий.
 * Інші вкладки / вікна бачать зміни одразу (подія storage), як і справжній сервер із підпискою.
 */
import { getCurrentUser } from '@/lib/auth'
import { newId } from '@/lib/utils'

const KEY = 'ebox.mock.carts'
const DESK_KEY = 'ebox.cartDesk'
const DESK_LIST_KEY = 'ebox.cartDeskList'
const DESK_SELLER_KEY = 'ebox.cartDeskSeller'
const EMPTY_CUSTOMER = { phone: '', firstName: '', lastName: '' }
const EMPTY = Object.freeze({ lines: [], customer: EMPTY_CUSTOMER, discount: null, saved: null })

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

/** У якомусь кошику цього профілю (будь-який магазин, будь-який стіл) лежить товар — інтерфейс не оновлюємо (lib/desktop-update.js). */
export function hasFilledCart() {
  const userId = getCurrentUser()?.id
  if (!userId) return false
  return Object.entries(readAll()).some(([key, cart]) => key.startsWith(`${userId}:`) && cart?.lines?.length > 0)
}

/* ---------- вибраний стіл (на цьому пристрої) ---------- */

function readDesks() {
  try {
    return JSON.parse(localStorage.getItem(DESK_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function readDeskLists() {
  try {
    return JSON.parse(localStorage.getItem(DESK_LIST_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function writeDeskList(base, ids) {
  try {
    localStorage.setItem(DESK_LIST_KEY, JSON.stringify({ ...readDeskLists(), [base]: ids }))
  } catch {
    // не вдалося зберегти — столи діють до перезавантаження
  }
}

function readDeskSellers() {
  try {
    return JSON.parse(localStorage.getItem(DESK_SELLER_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function writeDeskSeller(base, desk, sellerId) {
  const all = readDeskSellers()
  const mine = { ...(all[base] ?? {}) }
  if (sellerId) mine[desk] = sellerId
  else delete mine[desk]
  try {
    localStorage.setItem(DESK_SELLER_KEY, JSON.stringify({ ...all, [base]: mine }))
  } catch {
    // не вдалося зберегти — стіл лишиться того, хто ввійшов
  }
}

/** Продавець столу (id людини): вибраний на цьому пристрої, інакше — той, хто ввійшов. */
export function deskSellerOf(storeId, desk) {
  const base = baseOf(storeId)
  return (base && readDeskSellers()[base]?.[desk]) || getCurrentUser()?.id || null
}

/** Столи магазину (id за зростанням, щонайменше один): збережені на пристрої + ті, де щось лежить. */
export function deskIdsOf(storeId) {
  const base = baseOf(storeId)
  if (!base) return [1]
  const saved = readDeskLists()[base]
  const ids = new Set(Array.isArray(saved) && saved.length ? saved.filter((n) => Number.isInteger(n) && n > 0) : [1])
  for (const [key, cart] of Object.entries(readAll())) {
    if (!cart?.lines?.length) continue
    if (key === base) ids.add(1)
    else if (key.startsWith(`${base}#`)) {
      const n = Number(key.slice(base.length + 1))
      if (Number.isInteger(n) && n > 0) ids.add(n)
    }
  }
  if (!ids.size) ids.add(1)
  return [...ids].sort((a, b) => a - b)
}

/** Вибраний стіл у магазині (id). */
export function getActiveDesk(storeId) {
  const base = baseOf(storeId)
  const ids = deskIdsOf(storeId)
  const desk = base ? Number(readDesks()[base]) : ids[0]
  return ids.includes(desk) ? desk : ids[0]
}

/** Перейти на стіл (миттєво; вміст столів не змінюється). */
export function setActiveDesk(storeId, desk) {
  const base = baseOf(storeId)
  if (!base || !deskIdsOf(storeId).includes(desk)) return
  try {
    localStorage.setItem(DESK_KEY, JSON.stringify({ ...readDesks(), [base]: desk }))
  } catch {
    // не вдалося зберегти — стіл діє до перезавантаження
  }
  notify()
}

/** Новий стіл (у кінці) — продавця sellerId (за замовчуванням — того, хто продає зараз) — і одразу на нього. → id столу. */
export function addDesk(storeId, sellerId = deskSellerOf(storeId, getActiveDesk(storeId))) {
  const base = baseOf(storeId)
  if (!base) return null
  const ids = deskIdsOf(storeId)
  const id = Math.max(...ids) + 1
  writeDeskList(base, [...ids, id])
  writeDeskSeller(base, id, sellerId === getCurrentUser()?.id ? null : sellerId)
  setActiveDesk(storeId, id)
  return id
}

/**
 * Продає sellerId (без пароля) — на ВИБРАНОМУ столі: стіл, кошик, покупець і знижка лишаються ті самі, міняється лише продавець
 * (чек стола піде від його імені). Інші столи не чіпаємо.
 */
export function chooseSeller(storeId, sellerId) {
  const base = baseOf(storeId)
  if (!base || !sellerId) return
  const active = getActiveDesk(storeId)
  if (deskSellerOf(storeId, active) === sellerId) return
  writeDeskSeller(base, active, sellerId === getCurrentUser()?.id ? null : sellerId)
  notify()
}

/**
 * Закрили касу — продає знову той, хто ввійшов: його стіл стає вибраним; столу немає — порожній вибраний стіл стає його,
 * інакше — новий стіл (чужий кошик лишається на своєму столі зі своїм продавцем).
 */
export function resetSeller(storeId) {
  const base = baseOf(storeId)
  const sellerId = getCurrentUser()?.id
  if (!base || !sellerId) return
  const active = getActiveDesk(storeId)
  if (deskSellerOf(storeId, active) === sellerId) return
  const his = deskIdsOf(storeId).find((d) => deskSellerOf(storeId, d) === sellerId)
  if (his != null) return setActiveDesk(storeId, his)
  if (getCartSnapshot(storeId, active).lines.length === 0) {
    writeDeskSeller(base, active, sellerId === getCurrentUser()?.id ? null : sellerId)
    notify()
    return
  }
  addDesk(storeId, sellerId)
}

/** Закрити стіл: його кошик — геть; останній стіл не закривається. Закрили вибраний — на сусідній. */
export function removeDesk(storeId, desk) {
  const base = baseOf(storeId)
  const ids = deskIdsOf(storeId)
  if (!base || ids.length <= 1 || !ids.includes(desk)) return
  const wasActive = getActiveDesk(storeId) === desk
  const left = ids.filter((id) => id !== desk)
  const all = readAll()
  delete all[desk === 1 ? base : `${base}#${desk}`]
  writeDeskList(base, left)
  writeDeskSeller(base, desk, null)
  if (wasActive) {
    const next = left[Math.max(0, ids.indexOf(desk) - 1)]
    try {
      localStorage.setItem(DESK_KEY, JSON.stringify({ ...readDesks(), [base]: next }))
    } catch {
      // не вдалося зберегти
    }
  }
  writeAll(all)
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
    if (event.key === null || event.key === KEY || event.key === DESK_KEY || event.key === DESK_LIST_KEY || event.key === DESK_SELLER_KEY) listener()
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
  // nonce: кошик зі старої версії (без мітки) — мітка з часу його останньої зміни (стала, поки кошик не змінять)
  const nonce = saved?.lines?.length ? (saved.nonce ?? `u:${saved.updatedAt ?? ''}`) : null
  const value = saved ? { lines: saved.lines ?? [], customer: { ...EMPTY_CUSTOMER, ...saved.customer }, discount: saved.discount ?? null, saved: saved.saved ?? null, nonce } : EMPTY
  cache.set(key, { raw, value })
  return value
}

function update(storeId, change, desk = getActiveDesk(storeId)) {
  const key = keyOf(storeId, desk)
  if (!key) return
  const all = readAll()
  const current = getCartSnapshot(storeId, desk)
  const next = { ...current, ...change(current), updatedAt: new Date().toISOString() }
  // порожній кошик — без знижки на чек і без зв’язку з відкладеним кошиком
  if (next.lines.length === 0) {
    next.discount = null
    next.saved = null
    // кошик спорожнів (оплатили, очистили, прибрали все) — наступний товар починає новий кошик: нова мітка, новий чек
    next.nonce = null
  } else if (!next.nonce) next.nonce = newId()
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
  update(storeId, () => ({ lines: [], customer: EMPTY_CUSTOMER, discount: null, saved: null }), desk)
}

/**
 * Відкладений кошик (lib/saved-carts) — на стіл: вибраний, якщо він порожній, інакше новий (продавця, що продає зараз).
 * saved — { id, number, name }: кошик столу пов’язаний із відкладеним (оплатили — він «виданий»; «Відкласти» — оновлює його).
 */
export function openSavedOnDesk(storeId, { lines, customer, discount, saved }) {
  const now = getCartSnapshot(storeId)
  // цей самий відкладений кошик уже на вибраному столі — лишаємо як є (там могли вже щось змінити)
  // (лише позначка next — «Внести ще…» чи «Доплатити» для кошика з передоплатою — як вибрали зараз)
  if (saved?.id && now.saved?.id === saved.id) {
    if (Boolean(now.saved.next) !== Boolean(saved.next)) update(storeId, (c) => ({ saved: { ...c.saved, next: saved.next ? true : undefined } }))
    return true
  }
  if (now.lines.length > 0 && addDesk(storeId) == null) return false
  update(storeId, () => ({ lines: lines ?? [], customer: { ...EMPTY_CUSTOMER, ...customer }, discount: discount ?? null, saved: saved ?? null }))
  return true
}

/**
 * Повернути кошик, чек якого не провели (lib/receipt-jobs): як був — товар, покупець, знижка, відкладений кошик і та сама мітка, тож
 * схвалена банком картка лишається за ним. Вибраний стіл зайнятий — на новий. → false — не вийшло.
 */
export function restoreCart(storeId, { lines, customer, discount, saved, nonce }) {
  if (getCartSnapshot(storeId).lines.length > 0 && addDesk(storeId) == null) return false
  update(storeId, () => ({ lines, customer: { ...EMPTY_CUSTOMER, ...customer }, discount: discount ?? null, saved: saved ?? null, nonce }))
  return getCartSnapshot(storeId).nonce === nonce
}

let deskCache = { key: null, value: null }
/**
 * Столи магазину для перемикача: { active, seller, desks: [{ desk, number, count, seller }] }; seller — продавець столу (вибраного — хто продає зараз); number — номер на екрані (за порядком), count — кількість позицій
 * на столі (0 — порожній; позиції, а не одиниці: «1,25 кг» не робить напис «Стіл 1 · 5,25»). Той самий об’єкт, поки нічого не змінилось.
 */
export function getDesksSnapshot(storeId) {
  const active = getActiveDesk(storeId)
  let lists = ''
  try {
    lists = `${localStorage.getItem(DESK_LIST_KEY) ?? ''}|${localStorage.getItem(DESK_SELLER_KEY) ?? ''}`
  } catch {
    // без списку — лише стіл 1 і ті, де щось лежить
  }
  const cacheKey = `${baseOf(storeId)}|${active}|${readRaw()}|${lists}`
  if (deskCache.key === cacheKey) return deskCache.value
  const desks = deskIdsOf(storeId).map((desk, index) => ({
    desk,
    number: index + 1,
    count: getCartSnapshot(storeId, desk).lines.length,
    seller: deskSellerOf(storeId, desk),
  }))
  deskCache = { key: cacheKey, value: { active, seller: deskSellerOf(storeId, active), desks } }
  return deskCache.value
}
