/**
 * Мок-сервис торговых сетей.
 *
 * Модель:
 *   Торговая сеть → 0 или больше магазинов
 *                 → 0 или больше складов
 *                 → владелец (ownerId) + участники (memberIds)
 * Создать сеть можно только по названию, магазины и склады добавляются потом.
 *
 * Участники: владелец отправляет запрошение по уникальному ID пользователя
 * («XYDP-QYRE-SSAW»), приглашённый подтверждает или отклоняет его.
 *
 * Права:
 *   владелец  — всё: название, удаление сети, участники, магазины, склады;
 *   участник  — только то, что разрешил владелец (окно «Права учасника»):
 *               создавать магазины / склады, доступ к выбранным магазинам и складам
 *               (none — не видит, view — видит, edit — видит и настраивает).
 *
 * Страницы обращаются только к функциям из этого файла — потом реализацию
 * можно заменить на настоящий API, не трогая страницы.
 * Данные хранятся в localStorage — только для разработки.
 */

import { getOutOfHours, subscribeOutOfHours } from '@/lib/api'
import {
  getAccountToken,
  getCurrentUser,
  getPublicProfile,
  subscribe as subscribeAuth,
} from '@/lib/auth'
import { BASE_CURRENCY, catalogCurrency, CUSTOM_CODE } from '@/lib/currencies'
import { PRODUCTS_KEY, SAVED_CARTS_KEY, SHIFTS_KEY } from '@/lib/mock-keys'
import { grantedRules, allRulesFor, normalizeRules, onlyHaveHere, rolesOf, viewOnlyRules } from '@/lib/rules'
import { storeSellerIds } from '@/lib/sellers'
import { moveStock } from '@/lib/stock-move'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { addDays, daysOf, endAway, hasDatesAround, plansWithShift, putAway, putDates, putPlan, replaceShifts, sameShift, shiftsOf, staffSchedules, todayIn } from '@/lib/work-hours'
import { newId } from '@/lib/utils'

const NETWORKS_KEY = 'ebox.mock.networks'
/** Документи «Обліку» (lib/stock-docs.js; ключ тут — без циклічного імпорту). */
const STOCK_DOCS_KEY = 'ebox.mock.stockDocs'

export class NetworkError extends Error {
  /**
   * @param {string} message  текст для пользователя
   * @param {{ code?: string, field?: string }} [options] field — поле формы
   */
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'NetworkError'
    this.code = code
    this.field = field
  }
}

/* ---------- хранилище ---------- */

function readRaw(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function readList(key) {
  try {
    const raw = readRaw(key)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function writeList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    throw new NetworkError('Не вдалося зберегти дані. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
  notify()
}

function readMap(key) {
  try {
    return JSON.parse(readRaw(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

const readAll = () => readList(NETWORKS_KEY)

/**
 * Мережі ЛИШЕ ДЛЯ ЧИТАННЯ: розбираємо, лише коли дані змінились. Перевірка прав (hasRule) іде на кожен рядок
 * чека, товар і документ — раніше щоразу розбирала всі мережі заново. Змінювати ці об’єкти НЕ можна
 * (для зміни — readAll(), свіжа копія).
 */
let viewRaw = null
let viewList = []
function readAllView() {
  const raw = readRaw(NETWORKS_KEY)
  if (raw !== viewRaw) {
    viewList = readAll()
    viewRaw = raw
  }
  return viewList
}
const writeAll = (networks) => writeList(NETWORKS_KEY, networks)

function requireUser() {
  const user = getCurrentUser()
  if (!user) throw new NetworkError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  return user
}

const memberIdsOf = (network) => network.memberIds ?? []
const isMember = (network, userId) =>
  network.ownerId === userId || memberIdsOf(network).includes(userId)

/** Сеть, к которой у пользователя есть доступ (владелец или участник). */
function findAccessibleNetwork(all, userId, networkId) {
  const network = all.find((n) => n.id === networkId && isMember(n, userId))
  if (!network) throw new NetworkError('Мережу не знайдено', { code: 'NOT_FOUND' })
  return network
}

/** Только для владельца: название, удаление, участники. */
function findOwnNetwork(all, userId, networkId) {
  const network = findAccessibleNetwork(all, userId, networkId)
  if (network.ownerId !== userId) {
    throw new NetworkError('Це може робити лише власник мережі', { code: 'FORBIDDEN' })
  }
  return network
}

/* ---------- правила учасників (ролей немає — кожна функція окремо, lib/rules.js) ---------- */

/** Правила учасника в чистому вигляді (старі рівні доступу переводяться самі). */
export function normalizePermissions(raw, network) {
  return normalizeRules(raw, network)
}

/**
 * Людина в цій мережі поза робочим часом чи призупинена (server/members.js, lib/api) — тут ЛИШЕ ПЕРЕГЛЯД: лишаються
 * тільки правила перегляду (rules.js: VIEW_RULES). В інших мережах і своєму бізнесі — як звичайно.
 */
export function isReadOnly(networkId, userId = getCurrentUser()?.id) {
  const token = userId ? getAccountToken(userId) : null
  return Boolean(token && networkId && getOutOfHours()[token]?.[networkId])
}

/** Точки мережі, де в людини зараз неробочий час (робочий час по точках, server/members.js): там лише перегляд, в інших — працює. */
export function closedPlaces(networkId, userId = getCurrentUser()?.id) {
  const token = userId ? getAccountToken(userId) : null
  return (token && networkId && getOutOfHours()[token]?.[`closed:${networkId}`]?.ids) || []
}

function permissionsOf(network, userId) {
  const rules = normalizeRules(network.memberPermissions?.[userId], network)
  if (isReadOnly(network.id, userId)) return viewOnlyRules(rules)
  const closed = closedPlaces(network.id, userId)
  if (!closed.length) return rules
  const view = viewOnlyRules(rules).locations
  return { ...rules, locations: Object.fromEntries(Object.entries(rules.locations).map(([id, r]) => [id, closed.includes(id) ? view[id] : r])) }
}

/** Довірений: має правило «Працівники» (його правила й доступ змінює лише власник). */
export const isTrusted = (network, userId) => Boolean(normalizeRules(network.memberPermissions?.[userId], network).network.members)

const FORBIDDEN = () => new NetworkError('Немає прав на цю дію', { code: 'FORBIDDEN' })

/** Чи має користувач правило в точці (власник — завжди). */
function hasRuleIn(network, userId, locationId, rule) {
  if (network.ownerId === userId) return true
  if (!memberIdsOf(network).includes(userId)) return false
  return Boolean(permissionsOf(network, userId).locations[locationId]?.[rule])
}

/** Чи має користувач правило на всю мережу (власник — завжди). */
function hasNetworkRuleIn(network, userId, rule) {
  if (network.ownerId === userId) return true
  if (!memberIdsOf(network).includes(userId)) return false
  return Boolean(permissionsOf(network, userId).network[rule])
}

/** Мережа, у якій користувач має правило мережі rule (власник — завжди). */
function findNetworkWithRule(all, userId, networkId, rule) {
  const network = findAccessibleNetwork(all, userId, networkId)
  if (!hasNetworkRuleIn(network, userId, rule)) throw FORBIDDEN()
  return network
}

/**
 * Сеть так, как её видит пользователь:
 *   владелец — всё + правила всех участников;
 *   участник — лише точки, до яких є доступ, і свої правила (з правом «Учасники» — і чужі).
 * access: { isOwner, network: { [rule]: true }, locations: { [id]: { [rule]: true } } }
 */
function viewFor(network, userId) {
  if (network.ownerId === userId) {
    return {
      ...network,
      memberPermissions: network.memberPermissions ?? {},
      access: { isOwner: true, network: {}, locations: {} },
    }
  }
  const rules = permissionsOf(network, userId)
  const { memberPermissions, ...rest } = network
  const visible = (item) => Boolean(rules.locations[item.id])
  return {
    ...rest,
    // скільки точок у мережі насправді (учасник бачить не всі) — щоб знати, чи це «просто магазин»
    locationCount: network.stores.length + network.warehouses.length,
    // з правилом «Учасники» потрібні правила інших — щоб їх змінювати
    ...(rules.network.members ? { memberPermissions: memberPermissions ?? {} } : {}),
    // продавці на касі (lib/sellers): від сервера — готові; без сервера — з правил мережі, лише для магазинів, де продає сам
    sellers: network.sellers ?? Object.fromEntries(network.stores.filter((s) => rules.locations[s.id]?.sell).map((s) => [s.id, storeSellerIds(network, s.id)])),
    stores: network.stores.filter(visible),
    warehouses: network.warehouses.filter(visible),
    access: { isOwner: false, network: rules.network, locations: rules.locations },
  }
}

/** Для інтерфейсу: чи має користувач правило в точці (за мережею з useNetworks). */
export function can(network, locationId, rule) {
  return Boolean(network?.access?.isOwner || network?.access?.locations?.[locationId]?.[rule])
}

/**
 * Для інтерфейсу: що видно учаснику про залишок точки locationId, коли він працює в точці hereId (lib/rules.js,
 * «Бачити залишки в інших точках мережі»). Власник — усе; своя точка й точки з «Бачити товари й залишки» — так;
 * інші — лише з правилом stockOthers у hereId (stockOthersIds — які саме; немає — усі).
 * hereId не задано (сторінка мережі) — правило будь-якої точки учасника.
 * → 'qty' — кількість, 'have' — лише «є / немає» (stockOthersMode; у самій точці — stockMode), null — нічого.
 */
export function stockSight(network, hereId, locationId) {
  if (network?.access?.isOwner) return 'qty'
  const sight = sightOf(network, hereId, locationId)
  // «Залишок у цій точці: лише є чи немає» — сильніше за все (сервер чисел цієї точки не віддає)
  return sight === 'qty' && onlyHaveHere(network?.access?.locations?.[locationId]) ? 'have' : sight
}

/** Залишок САМОЇ точки (каса, «Товари» точки): 'qty' | 'have' (lib/rules stockMode). */
export const ownStockSight = (network, locationId) => (!network?.access?.isOwner && onlyHaveHere(network?.access?.locations?.[locationId]) ? 'have' : 'qty')

function sightOf(network, hereId, locationId) {
  if (canNetwork(network, 'networkStock')) return 'qty'
  const all = network?.access?.locations ?? {}
  if (all[locationId]?.productsView) return 'qty'
  const modes = (hereId ? [all[hereId]] : Object.values(all))
    .filter((rules) => rules?.stockOthers && (!Array.isArray(rules.stockOthersIds) || rules.stockOthersIds.includes(locationId)))
    .map((rules) => (rules.stockOthersMode === 'have' ? 'have' : 'qty'))
  // кількість видно завдяки іншій своїй точці — сервер віддає її, а «є / немає» для цієї не приходить
  if (modes.includes('have') && hereId && sightOf(network, null, locationId) === 'qty') return 'qty'
  return modes.includes('qty') ? 'qty' : (modes[0] ?? null)
}

/** Для інтерфейсу: чи має хоч одне з правил у точці. */
export const canAny = (network, locationId, rules) => rules.some((rule) => can(network, locationId, rule))

/** Для інтерфейсу: правило на всю мережу. */
export function canNetwork(network, rule) {
  return Boolean(network?.access?.isOwner || network?.access?.network?.[rule])
}

/** Для інтерфейсу: чи можна відкрити налаштування точки (змінювати чи видаляти). */
export function canEditLocationIn(network, kind, locationId) {
  // налаштування магазину відкриває й той, хто має правило мережі «Каси» (вкладка «Каси»)
  return canAny(network, locationId, ['editLocation', 'deleteLocation']) || (kind === 'stores' && canNetwork(network, 'cash'))
}

/** Для інтерфейсу: можно ли создавать магазины ('stores') / склады ('warehouses'). */
export function canCreateIn(network, kind) {
  return canNetwork(network, kind === 'stores' ? 'createStores' : 'createWarehouses')
}

/** Для сервісів (товари, документи, зміни): правило активного профілю в точці. */
export function hasRule(networkId, locationId, rule) {
  const userId = getCurrentUser()?.id
  const network = readAllView().find((n) => n.id === networkId)
  if (!userId || !network || !kindOfLocation(network, locationId)) return false
  return hasRuleIn(network, userId, locationId, rule)
}

/* ---------- точка без мережі ---------- */

/*
 * Модель та сама — усе є «мережею», але мережа з ОДНІЄЇ точки в інтерфейсі — просто магазин чи
 * склад: без слова «мережа», без рівня мережі в лівій панелі, налаштування — «Налаштування магазину».
 * Друга точка — і це вже мережа (один раз пропонуємо назву, за замовчуванням «Мережа {назва}»).
 * Мережа, створена як точка, має named: false — її назва йде за назвою точки й не мусить бути
 * унікальною; назвали (або з’явилась друга точка) — named: true. Старі мережі — named немає (= названі).
 */

/** Скільки точок у мережі (учасник бачить не всі — тоді locationCount із viewFor). */
export function locationTotal(network) {
  if (!network) return 0
  return network.locationCount ?? (network.stores?.length ?? 0) + (network.warehouses?.length ?? 0)
}

/**
 * Мережа «Один магазин» / «Один склад» (так вибрав власник; рішення 2026-11-25 — мережа є завжди, а яка вона, вирішує він):
 * { kind, item } або null — «Кілька точок» (asNetwork: true — навіть якщо точка поки одна).
 */
export function soloOf(network) {
  if (network?.asNetwork || locationTotal(network) !== 1) return null
  if (network.stores.length === 1) return { kind: 'stores', item: network.stores[0] }
  if (network.warehouses.length === 1) return { kind: 'warehouses', item: network.warehouses[0] }
  return null
}

/** Назва для інтерфейсу — завжди назва мережі. */
export function placeName(network) {
  return network?.name ?? ''
}

/** Мережі ще не дали назву: друга точка — запитати назву (за замовчуванням «Мережа {назва}»). */
export function needsNetworkName(network) {
  return network?.named === false && locationTotal(network) <= 1
}

/** Назва мережі за замовчуванням, коли до точки підключають другу. */
export function defaultNetworkName(network) {
  const first = network?.stores?.[0] ?? network?.warehouses?.[0]
  return first ? `Мережа ${first.name}`.slice(0, 100) : 'Моя мережа'
}

/* ---------- точки й зв’язки магазин ↔ склад ---------- */

/**
 * Усі точки мережі (лише id, назва, вид) для учасника мережі — щоб перемістити чи попросити товар
 * у точки, якої він не бачить. Пов’язані з точкою hereId — першими (linked: true).
 */
export function networkLocationsBrief(networkId, hereId) {
  const userId = getCurrentUser()?.id
  const network = readAllView().find((n) => n.id === networkId)
  if (!network || !userId || !isMember(network, userId)) return []
  const linked = new Set(
    (network.links ?? [])
      .filter((l) => l.storeId === hereId || l.warehouseId === hereId)
      .map((l) => (l.storeId === hereId ? l.warehouseId : l.storeId))
  )
  return [
    ...network.stores.map((s) => ({ id: s.id, name: s.name, kind: 'stores' })),
    ...network.warehouses.map((w) => ({ id: w.id, name: w.name, kind: 'warehouses' })),
  ]
    .filter((l) => l.id !== hereId)
    .map((l) => ({ ...l, linked: linked.has(l.id) }))
    .sort((a, b) => Number(b.linked) - Number(a.linked))
}

/** 'stores' | 'warehouses' | null — чим є точка з цим id у мережі. */
export function kindOfLocation(network, locationId) {
  if (network?.stores?.some((s) => s.id === locationId)) return 'stores'
  if (network?.warehouses?.some((w) => w.id === locationId)) return 'warehouses'
  return null
}

/**
 * Зв’язки «склад постачає магазин» (багато до багатьох): network.links — [{ storeId, warehouseId }].
 * Лише між точками, які є в мережі (і які бачить користувач — мережа з useNetworks).
 */
export function linksOf(network) {
  return (network?.links ?? []).filter(
    (l) => network.stores.some((s) => s.id === l.storeId) && network.warehouses.some((w) => w.id === l.warehouseId)
  )
}

/** Пов’язані точки: для магазину — його склади, для складу — його магазини (об’єкти, за порядком у мережі). */
export function linkedLocations(network, kind, locationId) {
  const links = linksOf(network)
  if (kind === 'stores') {
    const ids = new Set(links.filter((l) => l.storeId === locationId).map((l) => l.warehouseId))
    return network.warehouses.filter((w) => ids.has(w.id))
  }
  const ids = new Set(links.filter((l) => l.warehouseId === locationId).map((l) => l.storeId))
  return network.stores.filter((st) => ids.has(st.id))
}

/**
 * Задати пов’язані точки для магазину (склади) чи складу (магазини) — власник або «Редагування»
 * цієї точки. Зв’язки з точками, яких користувач не бачить, не змінюються.
 */
export async function setLinkedLocations(networkId, kind, locationId, linkedIds) {
  const user = requireUser()
  const all = readAll()
  const network = findAccessibleNetwork(all, user.id, networkId)
  if (!hasRuleIn(network, user.id, locationId, 'editLocation')) throw FORBIDDEN()
  if (!network[kind].some((item) => item.id === locationId)) {
    throw new NetworkError(kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено', { code: 'NOT_FOUND' })
  }
  const otherKind = kind === 'stores' ? 'warehouses' : 'stores'
  // які точки іншого виду бачить користувач (власник — усі)
  const visible = new Set(viewFor(network, user.id)[otherKind].map((item) => item.id))
  const wanted = new Set(linkedIds.filter((id) => visible.has(id)))
  const mine = (l) => (kind === 'stores' ? l.storeId === locationId : l.warehouseId === locationId)
  const other = (l) => (kind === 'stores' ? l.warehouseId : l.storeId)
  const kept = (network.links ?? []).filter((l) => !mine(l) || !visible.has(other(l)))
  const added = [...wanted].map((id) =>
    kind === 'stores' ? { storeId: locationId, warehouseId: id } : { storeId: id, warehouseId: locationId }
  )
  const updated = { ...network, links: [...kept, ...added] }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return updated
}

/**
 * Змінити мережу від імені того, хто має правило мережі rule (власник — завжди):
 * каси ДПС ('cash'), бонуси ('bonuses'), шаблони друку ('print')…
 */
export async function updateNetworkWithRule(networkId, rule, updater) {
  const user = requireUser()
  const all = readAll()
  const network = findNetworkWithRule(all, user.id, networkId, rule)
  const updated = updater(network)
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return updated
}

/** Ролі мережі («Працівники» → «Керувати ролями»; власник і правило «Працівники»): roles — network.roles повністю (lib/rules rolesOf). */
/**
 * Ролі мережі. Роль у точці людини зберігається (lib/rules: role + own) — змінили роль, змінилось у всіх. Роль видалили — у людей
 * лишається все, що вони могли, «Без ролі» (власник 2026-12-20).
 */
export const saveNetworkRoles = (networkId, roles) =>
  updateNetworkWithRule(networkId, 'members', (network) => {
    const keys = new Set(rolesOf({ ...network, roles }).map((r) => r.key))
    const gone = (key) => typeof key === 'string' && !keys.has(key)
    const memberPermissions = Object.fromEntries(
      Object.entries(network.memberPermissions ?? {}).map(([id, raw]) => {
        const rules = normalizeRules(raw, network)
        if (!Object.values(rules.locations).some((l) => gone(l.role))) return [id, raw]
        const locations = Object.fromEntries(
          Object.entries(rules.locations).map(([place, l]) => {
            if (!gone(l.role)) return [place, l]
            const { own: _own, ...rest } = l
            return [place, { ...rest, role: null }]
          })
        )
        return [id, { ...rules, locations }]
      })
    )
    return { ...network, roles, memberPermissions }
  })

/**
 * Змінити мережу від імені власника (для сусідніх сервісів, напр. каси ПРРО).
 * updater(network) → оновлена мережа. Повертає оновлену мережу.
 */
export async function updateOwnNetwork(networkId, updater) {
  const user = requireUser()
  const all = readAll()
  const network = findOwnNetwork(all, user.id, networkId)
  const updated = updater(network)
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return updated
}

/** Удалить каталог товаров сети (вместе с сетью). */
function removeProductsOfNetwork(networkId) {
  const products = readList(PRODUCTS_KEY)
  const left = products.filter((p) => p.networkId !== networkId)
  if (left.length !== products.length) writeList(PRODUCTS_KEY, left)
}

/**
 * Удалён магазин / склад: товары сети остаются, убираем только их количество там.
 * (Старые товары одного магазина — со storeId — удаляются вместе с ним.)
 */
function removeStockOf(locationId) {
  const products = readList(PRODUCTS_KEY)
  const next = products
    .filter((p) => p.stock || p.storeId !== locationId)
    .map((p) => {
      if (!p.stock || !(locationId in p.stock)) return p
      const { [locationId]: _removed, ...stock } = p.stock
      return { ...p, stock }
    })
  moveStock(() => writeList(PRODUCTS_KEY, next))
}

/* ---------- подписка (для React) ---------- */

const listeners = new Set()

function notify() {
  listeners.forEach((listener) => listener())
}

/** Подписка на изменения сетей, запрошений и на смену профиля. */
export function subscribe(listener) {
  listeners.add(listener)
  const unsubscribeAuth = subscribeAuth(listener)
  // неробочий час почався / скінчився — змінюються правила (лише перегляд)
  const unsubscribeHours = subscribeOutOfHours(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === NETWORKS_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    unsubscribeAuth()
    unsubscribeHours()
    window.removeEventListener('storage', onStorage)
  }
}

let cachedNetworksKey = null
let cachedNetworks = []

/**
 * Сети активного профиля: свои и те, где он участник (с учётом его прав — см. viewFor).
 * Один и тот же массив, пока данные не изменились.
 */
export function getNetworksSnapshot() {
  const userId = getCurrentUser()?.id ?? null
  // частини порівнюємо окремо: склеювати весь JSON мереж у ключ на кожен виклик — зайве копіювання
  const token = userId ? getAccountToken(userId) : null
  // «лише перегляд» по мережах (lib/api): той самий об’єкт, поки не змінився
  const key = [userId, token ? (getOutOfHours()[token] ?? null) : null, readRaw(NETWORKS_KEY)]
  if (!cachedNetworksKey || key.some((part, i) => part !== cachedNetworksKey[i])) {
    cachedNetworks = userId
      ? readAll()
          .filter((n) => isMember(n, userId) && !isArchivedPlace(n))
          .map((n) => viewFor(n, userId))
      : []
    cachedNetworksKey = key
  }
  return cachedNetworks
}

/** Владелец и участники сети с публичными данными (имя, пошта, фото). */
export function getNetworkPeople(network) {
  return {
    owner: getPublicProfile(network.ownerId),
    members: memberIdsOf(network).map(getPublicProfile).filter(Boolean),
  }
}

/* ---------- сети ---------- */

function cleanLocations(items = []) {
  return items.map((item) => ({
    id: item.id || newId(),
    name: item.name.trim(),
    address: item.address?.trim() ?? '',
  }))
}

function assertUniqueName(all, ownerId, name, exceptId, field = 'name') {
  // точки без мережі (named: false) не рахуються: їхня «назва мережі» — назва точки
  const taken = all.some(
    (n) =>
      n.ownerId === ownerId &&
      n.id !== exceptId &&
      n.named !== false &&
      n.name.toLocaleLowerCase('uk') === name.toLocaleLowerCase('uk')
  )
  if (taken) {
    throw new NetworkError('Мережа з такою назвою вже існує', { code: 'NAME_TAKEN', field })
  }
}

/**
 * «Створити мережу» (рішення власника 2026-11-25): мережа є завжди, а що в ній — вирішує власник.
 * type 'stores' / 'warehouses' — «Один магазин» / «Один склад»: точка створюється одразу (point: { name?, address? }; без назви — як у
 * мережі); 'many' — «Кілька точок»: магазини й склади додаються на сторінці «Магазини й склади».
 * @returns {Promise<object>} мережа
 */
export async function createNetwork(name, { type = 'many', point = {} } = {}) {
  const user = requireUser()
  const all = readAll()
  const trimmed = (name ?? '').trim().slice(0, 100)
  if (!trimmed) throw new NetworkError('Вкажіть назву мережі', { code: 'REQUIRED', field: 'name' })
  assertUniqueName(all, user.id, trimmed)
  const one = type === 'stores' || type === 'warehouses' ? cleanLocations([{ name: point.name?.trim() || trimmed, address: point.address ?? '' }]) : []
  const network = {
    id: newId(),
    ownerId: user.id,
    memberIds: [],
    currencies: [],
    name: trimmed,
    named: true,
    ...(one.length ? {} : { asNetwork: true }),
    stores: type === 'stores' ? one : [],
    warehouses: type === 'warehouses' ? one : [],
    createdAt: new Date().toISOString(),
  }
  writeAll([...all, network])
  return network
}

/** Переименовать сеть (только владелец). Магазины и склады не меняются. */
export async function renameNetwork(id, name) {
  const user = requireUser()
  const all = readAll()
  const current = findOwnNetwork(all, user.id, id)

  const trimmed = name.trim()
  assertUniqueName(all, user.id, trimmed, id)

  const updated = { ...current, name: trimmed, named: true }
  writeAll(all.map((n) => (n.id === id ? updated : n)))
  return updated
}

/**
 * «Винести в нову мережу» з налаштувань точки (лише власник, у мережі кілька точок): точка стає «Один магазин» / «Один склад» у новій
 *   мережі: товари з її залишками копіюються в каталог нової мережі (залишок переходить разом), налаштування мережі (валюти, бонуси,
 *   друк) копіюються; правила учасників і зв’язки з цією точкою зникають; історія змін, чеків і накладних лишається в старій мережі.
 *   Магазин з касами ДПС чи відкритою зміною не виноситься.
 * @returns {Promise<{ network, moved: boolean }>} мережа, де тепер точка
 */
export async function createNetworkFor(networkId, kind, locationId, name) {
  const user = requireUser()
  const all = readAll()
  const current = findOwnNetwork(all, user.id, networkId)
  const location = current[kind]?.find((item) => item.id === locationId)
  if (!location) throw new NetworkError(kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено', { code: 'NOT_FOUND' })
  const trimmed = (name ?? '').trim().slice(0, 100)
  if (!trimmed) throw new NetworkError('Вкажіть назву мережі', { code: 'REQUIRED', field: 'name' })

  if (locationTotal(current) < 2) throw new NetworkError('У мережі лише ця точка', { code: 'NOT_MANY' })

  assertUniqueName(all, user.id, trimmed)
  if (kind === 'stores' && current.prro?.units?.some((u) => u.storeId === locationId)) {
    throw new NetworkError('До магазину підключено каси ДПС. Спершу відключіть їх у вкладці «Каси».', { code: 'HAS_CASH' })
  }
  if (Object.values(readMap(SHIFTS_KEY)).some((s) => s?.networkId === networkId && s?.storeId === locationId)) {
    throw new NetworkError('У магазині відкрита зміна. Спершу закрийте її.', { code: 'SHIFT_OPEN' })
  }
  transitBusy(networkId, locationId)

  // налаштування мережі копіюємо, точки, учасників, каси й зв’язки — ні
  const {
    id: _id, name: _name, named: _named, asNetwork: _as, stores: _s, warehouses: _w, links: _l,
    memberIds: _m, memberPermissions: _mp, prro: _p, createdAt: _c, locationCount: _lc, access: _a, archive: _ar,
    ...settings
  } = current
  const network = {
    ...settings,
    id: newId(),
    ownerId: user.id,
    memberIds: [],
    name: trimmed,
    named: true,
    stores: kind === 'stores' ? [location] : [],
    warehouses: kind === 'warehouses' ? [location] : [],
    createdAt: new Date().toISOString(),
  }
  const memberPermissions = Object.fromEntries(
    Object.entries(current.memberPermissions ?? {}).map(([memberId, raw]) => {
      const rules = normalizeRules(raw, current)
      const { [locationId]: _removed, ...locations } = rules.locations
      return [memberId, { ...rules, locations }]
    })
  )
  const source = {
    ...current,
    [kind]: current[kind].filter((item) => item.id !== locationId),
    memberPermissions,
    links: (current.links ?? []).filter((l) => l.storeId !== locationId && l.warehouseId !== locationId),
  }
  // спершу мережі (сервер має знати нову мережу раніше за її товари), потім товари
  writeAll([...all.map((n) => (n.id === current.id ? source : n)), network])

  const products = readList(PRODUCTS_KEY)
  const copies = []
  const left = []
  for (const p of products) {
    if (p.networkId !== networkId) left.push(p)
    else if ((p.stock && locationId in p.stock) || p.placedAt?.[locationId]) {
      const { [locationId]: qty = 0, ...stock } = p.stock ?? {}
      const { [locationId]: _here, ...placedAt } = p.placedAt ?? {}
      left.push({ ...p, stock, placedAt })
      copies.push({ ...p, id: newId(), networkId: network.id, stock: { [locationId]: qty }, placedAt: { [locationId]: true } })
    } else if (!p.stock && p.storeId === locationId) {
      // старий товар одного магазину — переходить цілком
      copies.push({ ...p, id: newId(), networkId: network.id })
    } else left.push(p)
  }
  // залишки переходять без документа — рухи діють на сервері (lib/stock-move)
  if (copies.length) moveStock(() => writeList(PRODUCTS_KEY, [...left, ...copies]))
  return { network, moved: true }
}

/*
 * Робочий час працівників (лише власник; src/lib/work-hours.js staffSchedules, перевіряє server/members.js). Рішення власника
 * 2026-12-04: загального графіка працівників немає — людина працює за графіком свого магазину чи складу (network.hours / item.hours),
 * а якщо в неї інакше — свій графік у цій точці: network.staffAccess[userId].hoursAt = { [точка]: { days } }.
 * network.staffAccess[userId].allowUntil — «Дозволити працювати сьогодні». Поза графіком (± 30 хв) — лише перегляд.
 */

/** Загальний графік магазинів і складів (лише власник): { days } або null — цілодобово. */
export function setNetworkHours(networkId, hours) {
  return updateOwnNetwork(networkId, (network) => {
    const { hours: _old, ...rest } = network
    return hours ? { ...rest, hours: { days: daysOf(hours) } } : rest
  })
}

/** Графік магазину чи складу (лише власник): { days } — свій, 'any' — цілодобово, null — як у мережі. */
export function setPointHours(networkId, kind, itemId, hours) {
  return updateOwnNetwork(networkId, (network) => ({
    ...network,
    [kind]: network[kind].map((item) => {
      if (item.id !== itemId) return item
      const { hours: _old, ...rest } = item
      return hours === 'any' ? { ...rest, hours: 'any' } : hours ? { ...rest, hours: { days: daysOf(hours) } } : rest
    }),
  }))
}

/**
 * «Продавати товар, якого немає (залишок 0)» — налаштування магазину (власник 2026-12-05): store.sellAtZero: true, типово вимкнено.
 * Увімкнено — каса продає товар із залишком 0 і менше, а залишок не йде в мінус: списується лише те, що є (SYNC.md «Продаж при нулі»,
 * server/stock.js). Наприклад, товар ще не пройшов інвентаризацію.
 */
export const sellsAtZero = (network, storeId) => Boolean(network?.stores?.some((s) => s.id === storeId && s.sellAtZero === true))

/** Увімкнути / вимкнути «Продавати товар, якого немає» в магазині (лише власник; сервер приймає поле лише від власника). */
export function setSellAtZero(networkId, storeId, on) {
  return updateOwnNetwork(networkId, (network) => ({
    ...network,
    stores: network.stores.map((item) => {
      if (item.id !== storeId) return item
      const { sellAtZero: _old, ...rest } = item
      return on ? { ...rest, sellAtZero: true } : rest
    }),
  }))
}

/**
 * «Ділитися назвами товарів» (власник 2026-12-09): вимкнено — назви товарів мережі не підказуються іншим мережам за штрихкодом
 * (server/barcode-names.js). Лише власник; поле зберігається лише коли вимкнено.
 */
export function setShareProductNames(networkId, on) {
  return updateOwnNetwork(networkId, (network) => {
    const { shareProductNames: _old, ...rest } = network
    return on ? rest : { ...rest, shareProductNames: false }
  })
}

/** Запис доступу працівника: змінити поля (undefined — прибрати поле; порожній запис — прибрати). */
function patchStaffAccess(network, userId, patch) {
  const { [userId]: entry = {}, ...others } = network.staffAccess ?? {}
  const next = { ...entry, ...patch }
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  // порожній запис {} лишається: так сервер бачить, що графік людини прибрано (правило «Графік», server/access.js mergeNetwork)
  return { ...network, staffAccess: { ...others, [userId]: next } }
}

/**
 * Графік людини на багато дат одним записом (вікно «Змінити графік»: «Через день», «Змінами» 2/2 — робочі й вихідні впереміш):
 * byKey — { '2026-12-18': { shifts } | { off } | null }, null — прибрати дату (як щотижня).
 */
export function setMemberDates(networkId, userId, byKey) {
  const oldest = addDays(todayIn('Europe/Kyiv'), -62)
  return updateNetworkWithRule(networkId, 'schedule', (network) => {
    const { dates, away } = putDates(network.staffAccess?.[userId], byKey ?? {}, oldest)
    return patchStaffAccess(network, userId, { dates, away })
  })
}

/**
 * Постійний графік людини (вікно «Графік роботи»): plan — { from, to | null, tpl, days } (lib/work-hours.js «ПОСТІЙНИЙ ГРАФІК»).
 * Окремі зміни й вихідні на дати цього плану прибираються — інакше старий графік «на дати» ховав би новий; відпустка й
 * лікарняний лишаються.
 */
export function setMemberPlan(networkId, userId, plan) {
  const oldest = addDays(todayIn('Europe/Kyiv'), -62)
  return updateNetworkWithRule(networkId, 'schedule', (network) => {
    const access = network.staffAccess?.[userId]
    const inside = (key) => key >= plan.from && (plan.to == null || key <= plan.to)
    const dates = Object.fromEntries(Object.entries(access?.dates ?? {}).filter(([key, day]) => key >= oldest && (!inside(key) || day?.off === 'vacation' || day?.off === 'sick')))
    return patchStaffAccess(network, userId, { plans: putPlan(access?.plans, plan, oldest), dates: Object.keys(dates).length ? dates : undefined })
  })
}

/** День, з якого діє змінена зміна: завтра — сьогоднішня вже йде. */
const fromTomorrow = () => addDays(todayIn('Europe/Kyiv'), 1)

/**
 * Зберегти шаблон зміни { id?, at, name, from, to } (без id — нова). Нові години — з завтра в графіках усіх, хто працює в цю зміну.
 * Повертає збережену зміну.
 */
export async function saveShift(networkId, shift) {
  const saved = { id: shift.id ?? newId(), at: shift.at, name: shift.name.trim(), from: shift.from, to: shift.to }
  await updateNetworkWithRule(networkId, 'schedule', (network) => {
    const list = shiftsOf(network)
    const taken = list.find((s) => s.id !== saved.id && sameShift(s, saved))
    if (taken) throw Object.assign(new Error(`Такі години вже має зміна «${taken.name}»`), { code: 'SHIFT_TAKEN' })
    const old = list.find((s) => s.id === saved.id)
    const next = { ...network, shifts: [...list.filter((s) => s.id !== saved.id), saved] }
    if (!old || sameShift(old, saved)) return next
    const key = fromTomorrow()
    const retime = (shifts) => shifts.map((s) => (sameShift(s, old) ? { ...s, from: saved.from, to: saved.to } : s))
    return { ...next, staffAccess: Object.fromEntries(Object.entries(network.staffAccess ?? {}).map(([id, access]) => [id, replaceShifts(access, key, retime)])) }
  })
  return saved
}

/** Прибрати шаблон: графіки людей лишаються, як є. */
export const removeShift = (networkId, id) => updateNetworkWithRule(networkId, 'schedule', (network) => ({ ...network, shifts: shiftsOf(network).filter((s) => s.id !== id) }))

/** Поставити людей у зміну з завтра: робочі дні лишаються ті самі, години — цієї зміни. */
export const assignShift = (networkId, shift, userIds) =>
  updateNetworkWithRule(networkId, 'schedule', (network) => userIds.reduce((next, id) => patchStaffAccess(next, id, { plans: plansWithShift(next, id, workPlacesOf(next, id), shift, fromTomorrow()) }), network))

/** «Тимчасово не працює» з from по to (null — без дати повернення): графік лишається й діє знову після періоду. */
export function setMemberAway(networkId, userId, period) {
  const oldest = addDays(todayIn('Europe/Kyiv'), -62)
  return updateNetworkWithRule(networkId, 'schedule', (network) => patchStaffAccess(network, userId, { away: putAway(network.staffAccess?.[userId]?.away, period, oldest) }))
}

/** «Знову працює» з дня key — за своїм графіком. */
export function endMemberAway(networkId, userId, key) {
  return updateNetworkWithRule(networkId, 'schedule', (network) => {
    const away = endAway(network.staffAccess?.[userId]?.away, key)
    return patchStaffAccess(network, userId, { away: away.length ? away : undefined })
  })
}

/** Точки людини, як їх показати в графіку: де вона працює, а без точок — усі точки мережі. */
export function schedulePlacesOf(network, userId) {
  const mine = workPlacesOf(network, userId)
  const all = [...(network?.stores ?? []), ...(network?.warehouses ?? [])]
  return mine.length ? all.filter((p) => mine.includes(p.id)) : all
}

/** Точки, де людина працює (є хоч одне правило) — як рахує сервер (server/members.js schedulesOf). */
export function workPlacesOf(network, userId) {
  // з правилом «Графік» без «Учасники» чужих правил не видно — сервер дає лише точки (server/access.js viewNetwork workPlaces)
  if (!network.memberPermissions?.[userId] && Array.isArray(network.workPlaces?.[userId])) return network.workPlaces[userId]
  const rules = normalizeRules(network.memberPermissions?.[userId], { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] })
  return Object.entries(rules.locations ?? {})
    .filter(([, r]) => r && Object.entries(r).some(([k, v]) => k !== 'role' && k !== 'own' && v))
    .map(([id]) => id)
}

/** Чи діє на людину графік узагалі (хоч одна її точка не цілодобова — робочий час по точках) — тоді є сенс «Дозволити працювати сьогодні». */
export function memberHasHours(network, userId) {
  const today = todayIn('Europe/Kyiv')
  return hasDatesAround(network, userId, today) || staffSchedules(network, userId, workPlacesOf(network, userId)).some(Boolean)
}

/** «Дозволити зараз»: працівник може працювати поза робочим часом до until (ISO) або null — скасувати. */
export function allowStaffNow(networkId, userId, until) {
  return updateOwnNetwork(networkId, (network) => patchStaffAccess(network, userId, { allowUntil: until || undefined }))
}

/** Удалить сеть вместе с магазинами, складами и запрошениями (только владелец). */
export async function deleteNetwork(id) {
  const user = requireUser()
  const all = readAll()
  const network = findOwnNetwork(all, user.id, id)
  removeProductsOfNetwork(network.id)
  writeAll(all.filter((n) => n.id !== id))
}

/* ---------- магазины и склады: владелец — всё, участник — по своим правам ---------- */

const LOCATION_TAKEN = {
  stores: 'Магазин з такою назвою вже є',
  warehouses: 'Склад з такою назвою вже є',
}

/**
 * Добавить магазин или склад в сеть (окна «Новий магазин» / «Новий склад»).
 * Участник — только с правом createStores / createWarehouses; созданное им
 * сразу становится доступным ему для настройки (edit).
 * Друга точка в «просто магазині» (named: false) робить його мережею: назва — options.networkName
 * або «Мережа {назва першої точки}». options.linkTo — одразу зв’язати з точкою іншого виду
 * (склад постачає магазин).
 * @param {'stores' | 'warehouses'} kind
 * @param {{ networkName?: string, linkTo?: string }} [options]
 * @returns {Promise<{ id: string, name: string, address: string }>} созданный магазин/склад
 */
export async function addLocation(networkId, kind, data, options = {}) {
  const user = requireUser()
  const all = readAll()
  const current = findAccessibleNetwork(all, user.id, networkId)
  const isOwner = current.ownerId === user.id
  if (!hasNetworkRuleIn(current, user.id, kind === 'stores' ? 'createStores' : 'createWarehouses')) throw FORBIDDEN()

  const [location] = cleanLocations([data])
  const key = location.name.toLocaleLowerCase('uk')
  if (current[kind].some((item) => item.name.toLocaleLowerCase('uk') === key)) {
    throw new NetworkError(LOCATION_TAKEN[kind], { code: 'NAME_TAKEN', field: 'name' })
  }

  const updated = { ...current, [kind]: [...current[kind], location] }
  // друга точка — тепер це мережа: даємо назву (один раз)
  if (current.named === false && locationTotal(current) >= 1) {
    const name = (options.networkName?.trim() || defaultNetworkName(current)).slice(0, 100)
    assertUniqueName(all, current.ownerId, name, current.id, 'networkName')
    updated.name = name
    updated.named = true
  }
  // друга точка — тепер «Кілька точок» (і лишається, доки власник не змінить «Вид»)
  if (isOwner && locationTotal(current) >= 1) updated.asNetwork = true
  // зв’язок «склад постачає магазин» з точкою іншого виду
  const otherKind = kind === 'stores' ? 'warehouses' : 'stores'
  if (options.linkTo && current[otherKind].some((item) => item.id === options.linkTo)) {
    if (!hasRuleIn(current, user.id, options.linkTo, 'editLocation')) throw FORBIDDEN()
    const link =
      kind === 'stores' ? { storeId: location.id, warehouseId: options.linkTo } : { storeId: options.linkTo, warehouseId: location.id }
    updated.links = [...(current.links ?? []), link]
  }
  // учасник, що створив точку, отримує в ній усі правила
  if (!isOwner) {
    const mine = permissionsOf(current, user.id)
    updated.memberPermissions = {
      ...(current.memberPermissions ?? {}),
      [user.id]: { ...mine, locations: { ...mine.locations, [location.id]: allRulesFor(kind) } },
    }
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return location
}

/** Изменить магазин или склад: название и адрес (владелец или участник с доступом edit). */
export async function updateLocation(networkId, kind, locationId, data) {
  const user = requireUser()
  const all = readAll()
  const network = findAccessibleNetwork(all, user.id, networkId)
  if (!hasRuleIn(network, user.id, locationId, 'editLocation')) throw FORBIDDEN()
  if (!network[kind].some((item) => item.id === locationId)) {
    throw new NetworkError(kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено', {
      code: 'NOT_FOUND',
    })
  }

  const [cleaned] = cleanLocations([{ ...data, id: locationId }])
  const key = cleaned.name.toLocaleLowerCase('uk')
  const taken = network[kind].some(
    (item) => item.id !== locationId && item.name.toLocaleLowerCase('uk') === key
  )
  if (taken) throw new NetworkError(LOCATION_TAKEN[kind], { code: 'NAME_TAKEN', field: 'name' })

  const updated = {
    ...network,
    // назва й адреса — нові, решта полів точки (графік, «Продавати товар, якого немає») лишається
    [kind]: network[kind].map((item) => (item.id === locationId ? { ...item, ...cleaned } : item)),
  }
  // магазин без мережі: «назва мережі» йде за назвою точки
  if (network.named === false && locationTotal(network) === 1) updated.name = cleaned.name
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return cleaned
}

/* ---------- архів точок ---------- */

/*
 * «В архів» замість видалення: точка зникає з мережі (зі списків, продажу, обліку, лівої панелі), але
 * її залишки, чеки, зміни й документи лишаються — дані прив’язані до id точки. У мережі —
 * archive: [{ kind, item, links, unitIds, archivedAt }]; «Відновити» повертає точку з її зв’язками й
 * господарськими одиницями ДПС (якщо їх ще не віддали іншому магазину). Магазин без мережі в архіві —
 * мережа без точок (named: false), її не видно ніде, крім «Архіву».
 */

/** Магазин / склад без мережі, який цілком в архіві: мережу ніде не показуємо. */
function isArchivedPlace(network) {
  return network.named === false && network.stores.length + network.warehouses.length === 0 && (network.archive?.length ?? 0) > 0
}

let cachedArchiveKey = null
let cachedArchive = []

/**
 * Архів активного профілю (лише власник мереж): [{ network: { id, name, place }, kind, item, archivedAt }],
 * новіші — першими. place — точка була без мережі.
 */
export function getArchiveSnapshot() {
  const userId = getCurrentUser()?.id ?? null
  const key = `${userId}|${readRaw(NETWORKS_KEY)}`
  if (key !== cachedArchiveKey) {
    cachedArchive = userId
      ? readAll()
          .filter((n) => n.ownerId === userId)
          .flatMap((n) =>
            (n.archive ?? []).map((entry) => ({
              network: { id: n.id, name: n.name, place: n.named === false },
              kind: entry.kind,
              item: entry.item,
              archivedAt: entry.archivedAt,
            }))
          )
          .sort((a, b) => String(b.archivedAt).localeCompare(String(a.archivedAt)))
      : []
    cachedArchiveKey = key
  }
  return cachedArchive
}

/**
 * Магазин не прибрати (в архів, видалити), поки в ньому відкрита зміна чи чекають відкладені кошики, за які вже взяли гроші
 * (оплачені чи з передоплатою): їх треба видати чи повернути гроші (аудит 2026-12-04). Сервер перевіряє те саме (server/access.js).
 */
function storeBusy(networkId, storeId) {
  if (Object.values(readMap(SHIFTS_KEY)).some((s) => s?.networkId === networkId && s?.storeId === storeId)) {
    throw new NetworkError('У магазині відкрита зміна. Спершу закрийте її.', { code: 'SHIFT_OPEN' })
  }
  let carts = []
  try {
    carts = JSON.parse(readRaw(SAVED_CARTS_KEY) ?? '[]')
  } catch {
    carts = []
  }
  const paid = (Array.isArray(carts) ? carts : []).filter(
    (c) => c?.networkId === networkId && c?.storeId === storeId && c.status === 'waiting' && (c.paid || (c.payments ?? []).length)
  )
  if (paid.length) {
    throw new NetworkError(`У магазині чекають оплачені відкладені кошики (${paid.map((c) => c.number).join(', ')}). Спершу видайте їх чи поверніть гроші.`, { code: 'SAVED_CARTS_PAID' })
  }
}

/**
 * Магазин чи склад не прибрати (в архів, видалити, винести), поки до нього чи з нього йде переміщення «в дорозі» (власник 2026-12-12:
 * товар зависав назавжди) — спершу прийняти або скасувати. Сервер перевіряє те саме (server/sync.js checkRemovedStores).
 */
function transitBusy(networkId, locationId) {
  let docs = []
  try {
    docs = JSON.parse(readRaw(STOCK_DOCS_KEY) ?? '[]')
  } catch {
    docs = []
  }
  const moving = (Array.isArray(docs) ? docs : []).filter(
    (d) => d?.networkId === networkId && d.type === 'transfer' && d.status === 'sent' && (d.fromId === locationId || d.toId === locationId)
  )
  if (moving.length) {
    throw new NetworkError(`Спершу прийміть або скасуйте переміщення № ${moving.map((d) => d.number).filter(Boolean).join(', ') || '—'}`, { code: 'TRANSFER_ON_THE_WAY' })
  }
}

/**
 * «В архів» (правило «Видаляти» в точці): точка зникає з мережі, дані лишаються. Магазин з відкритою
 * зміною — не можна (спершу закрити зміну). Правила учасників у точці зникають (як при видаленні).
 */
export async function archiveLocation(networkId, kind, locationId) {
  const user = requireUser()
  const all = readAll()
  const network = findAccessibleNetwork(all, user.id, networkId)
  if (!hasRuleIn(network, user.id, locationId, 'deleteLocation')) throw FORBIDDEN()
  const item = network[kind]?.find((l) => l.id === locationId)
  if (!item) throw new NetworkError(kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено', { code: 'NOT_FOUND' })
  if (kind === 'stores') storeBusy(networkId, locationId)
  transitBusy(networkId, locationId)

  const isLink = (l) => l.storeId === locationId || l.warehouseId === locationId
  const units = kind === 'stores' ? (network.prro?.units ?? []).filter((u) => u.storeId === locationId) : []
  const memberPermissions = Object.fromEntries(
    Object.entries(network.memberPermissions ?? {}).map(([memberId, raw]) => {
      const rules = normalizeRules(raw, network)
      const { [locationId]: _removed, ...locations } = rules.locations
      return [memberId, { ...rules, locations }]
    })
  )
  const updated = {
    ...network,
    // лишилась одна точка — вид («Кілька точок») сам не змінюється
    ...(network.ownerId === user.id && locationTotal(network) > 1 ? { asNetwork: true } : {}),
    [kind]: network[kind].filter((l) => l.id !== locationId),
    memberPermissions,
    links: (network.links ?? []).filter((l) => !isLink(l)),
    archive: [
      ...(network.archive ?? []),
      {
        kind,
        item,
        links: (network.links ?? []).filter(isLink),
        unitIds: units.map((u) => u.id),
        archivedAt: new Date().toISOString(),
      },
    ],
  }
  if (units.length > 0) {
    updated.prro = {
      ...network.prro,
      units: network.prro.units.map((u) => (u.storeId === locationId ? { ...u, storeId: null } : u)),
    }
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
}

/** «Відновити» з архіву (власник): точка повертається з зв’язками (до точок, що ще є) і своїми касами ДПС. */
export async function restoreLocation(networkId, locationId) {
  const user = requireUser()
  const all = readAll()
  const network = findOwnNetwork(all, user.id, networkId)
  const entry = (network.archive ?? []).find((e) => e.item.id === locationId)
  if (!entry) throw new NetworkError('Точку не знайдено в архіві', { code: 'NOT_FOUND' })
  const { kind, item } = entry
  const exists = (id, k) => network[k].some((l) => l.id === id)
  const links = (entry.links ?? []).filter((l) =>
    kind === 'stores' ? exists(l.warehouseId, 'warehouses') : exists(l.storeId, 'stores')
  )
  const updated = {
    ...network,
    [kind]: [...network[kind], item],
    links: [...(network.links ?? []), ...links],
    archive: network.archive.filter((e) => e !== entry),
  }
  if (network.named === false) updated.name = item.name
  if (kind === 'stores' && network.prro && entry.unitIds?.length) {
    updated.prro = {
      ...network.prro,
      units: network.prro.units.map((u) => (entry.unitIds.includes(u.id) && !u.storeId ? { ...u, storeId: locationId } : u)),
    }
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
}

/** «Видалити назавжди» з архіву (власник): залишки точки зникають; магазин без мережі — разом із мережею. */
export async function deleteArchivedLocation(networkId, locationId) {
  const user = requireUser()
  const all = readAll()
  const network = findOwnNetwork(all, user.id, networkId)
  const archive = (network.archive ?? []).filter((e) => e.item.id !== locationId)
  if (archive.length === (network.archive ?? []).length) {
    throw new NetworkError('Точку не знайдено в архіві', { code: 'NOT_FOUND' })
  }
  removeStockOf(locationId)
  const updated = { ...network, archive }
  if (network.named === false && network.stores.length + network.warehouses.length === 0 && archive.length === 0) {
    removeProductsOfNetwork(networkId)
    writeAll(all.filter((n) => n.id !== networkId))
    return
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
}

/** Удалить магазин или склад из сети (владелец или участник с доступом edit). Чистит права. */
export async function deleteLocation(networkId, kind, locationId) {
  const user = requireUser()
  const all = readAll()
  const network = findAccessibleNetwork(all, user.id, networkId)
  if (!hasRuleIn(network, user.id, locationId, 'deleteLocation')) throw FORBIDDEN()
  if (kind === 'stores') storeBusy(networkId, locationId)
  transitBusy(networkId, locationId)

  // правила учасників у цій точці зникають разом із нею
  const memberPermissions = Object.fromEntries(
    Object.entries(network.memberPermissions ?? {}).map(([memberId, raw]) => {
      const rules = normalizeRules(raw, network)
      const { [locationId]: _removed, ...locations } = rules.locations
      return [memberId, { ...rules, locations }]
    })
  )
  const updated = {
    ...network,
    // лишилась одна точка — вид («Кілька точок») сам не змінюється
    ...(network.ownerId === user.id && locationTotal(network) > 1 ? { asNetwork: true } : {}),
    [kind]: network[kind].filter((item) => item.id !== locationId),
    memberPermissions,
    // зв’язки з цією точкою зникають разом із нею
    links: (network.links ?? []).filter((l) => l.storeId !== locationId && l.warehouseId !== locationId),
    // серверу: точку видалили навмисно (server/access.js; там не зберігається)
    deletedPlaces: [locationId],
  }
  // господарська одиниця ДПС магазину лишається, але вже без прив’язки
  if (kind === 'stores' && network.prro) {
    updated.prro = {
      ...network.prro,
      units: network.prro.units.map((u) => (u.storeId === locationId ? { ...u, storeId: null } : u)),
    }
  }
  removeStockOf(locationId)
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
}

/**
 * Правила учасника (власник або учасник із правилом мережі «Учасники»; свої правила не змінює ніхто,
 * крім власника). Лишаються тільки існуючі точки й відомі правила.
 */
export async function updateMemberPermissions(networkId, userId, permissions) {
  const user = requireUser()
  const all = readAll()
  const network = findNetworkWithRule(all, user.id, networkId, 'members')
  if (!memberIdsOf(network).includes(userId)) {
    throw new NetworkError('Користувач не є учасником мережі', { code: 'NOT_MEMBER' })
  }
  if (userId === user.id && network.ownerId !== user.id) {
    throw new NetworkError('Свої правила змінює лише власник мережі', { code: 'FORBIDDEN' })
  }
  const asked = normalizeRules(permissions, network)
  // довірений дає лише те, що має сам (так само вирішує сервер)
  const clean = network.ownerId === user.id ? asked : grantedRules({ before: normalizeRules(network.memberPermissions?.[userId], network), after: asked, mine: permissionsOf(network, user.id) })
  const updated = {
    ...network,
    memberPermissions: { ...(network.memberPermissions ?? {}), [userId]: clean },
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return clean
}

/* ---------- валюти мережі (лише власник) ---------- */

/** Валюти мережі (для інших сервісів, наприклад, перевірки валюти ціни товару). */
export function getNetworkCurrencies(networkId) {
  return readAllView().find((n) => n.id === networkId)?.currencies ?? []
}

/**
 * Валюта з форми → запис мережі. Помилки — до полів форми: code, customName, manualRate.
 * @param {{ code: string, name?: string, rateMode: 'official'|'manual', manualRate?: number }} data
 */
function cleanCurrency(data, existing) {
  const code = String(data.code ?? '').trim().toUpperCase()
  const fieldError = (message, field) => new NetworkError(message, { code: 'INVALID', field })
  if (code === BASE_CURRENCY) throw fieldError('Гривня — основна валюта, її не треба додавати', 'code')

  const fromCatalog = catalogCurrency(code)
  const kind = existing?.kind ?? (fromCatalog ? fromCatalog.kind : 'custom')
  if (kind === 'custom' && !existing && !CUSTOM_CODE.test(code)) {
    throw fieldError('Код — від 2 до 10 латинських літер або цифр', 'customCode')
  }

  const rateMode = kind === 'custom' ? 'manual' : data.rateMode === 'manual' ? 'manual' : 'official'
  const manualRate = Number(data.manualRate)
  const hasManual = Number.isFinite(manualRate) && manualRate > 0
  if (rateMode === 'manual' && !hasManual) throw fieldError('Введіть курс більше нуля', 'manualRate')

  const currency = {
    code,
    kind,
    rateMode,
    // ручний курс зберігається й тоді, коли обрано офіційний — щоб не вводити знову
    manualRate: hasManual ? manualRate : (existing?.manualRate ?? null),
  }
  if (kind === 'custom') {
    const name = String(data.name ?? '').trim()
    if (!name) throw fieldError('Введіть назву валюти', 'customName')
    currency.name = name.slice(0, 50)
    // власна валюта: у якій вкладці показувати — «Валюти» чи «Криптовалюти»
    currency.crypto = existing ? Boolean(existing.crypto) : Boolean(data.crypto)
  }
  return currency
}

/** Додати валюту в мережу. */
export async function addCurrency(networkId, data) {
  const user = requireUser()
  const all = readAll()
  const network = findNetworkWithRule(all, user.id, networkId, 'currencies')
  const currencies = network.currencies ?? []

  const currency = cleanCurrency(data)
  if (currencies.some((c) => c.code === currency.code)) {
    throw new NetworkError(`Валюта ${currency.code} уже є в мережі`, {
      code: 'CURRENCY_TAKEN',
      field: currency.kind === 'custom' ? 'customCode' : 'code',
    })
  }
  if (currency.kind === 'custom' && catalogCurrency(currency.code)) {
    throw new NetworkError(`${currency.code} є в списку валют — оберіть її там`, {
      code: 'IN_CATALOG',
      field: 'customCode',
    })
  }

  const updated = { ...network, currencies: [...currencies, currency] }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return currency
}

/** Змінити курс (і назву власної валюти). Код і вид валюти не змінюються. */
export async function updateCurrency(networkId, code, data) {
  const user = requireUser()
  const all = readAll()
  const network = findNetworkWithRule(all, user.id, networkId, 'currencies')
  const currencies = network.currencies ?? []
  const existing = currencies.find((c) => c.code === code)
  if (!existing) throw new NetworkError('Валюту не знайдено', { code: 'NOT_FOUND' })

  const currency = cleanCurrency({ ...data, code }, existing)
  const updated = {
    ...network,
    currencies: currencies.map((c) => (c.code === code ? currency : c)),
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
  return currency
}


/** Видалити валюту. Не можна, поки в ній вказано ціни товарів. */
export async function deleteCurrency(networkId, code) {
  const user = requireUser()
  const all = readAll()
  const network = findNetworkWithRule(all, user.id, networkId, 'currencies')

  const used = readList(PRODUCTS_KEY).filter(
    (p) => p.networkId === networkId && (p.purchaseCurrency === code || p.saleCurrency === code)
  ).length
  if (used > 0) {
    throw new NetworkError(
      `У валюті ${code} вказано ціни: ${plural(used, PRODUCT_FORMS)}. Спершу змініть їм валюту.`,
      { code: 'CURRENCY_IN_USE' }
    )
  }

  const updated = {
    ...network,
    currencies: (network.currencies ?? []).filter((c) => c.code !== code),
  }
  writeAll(all.map((n) => (n.id === networkId ? updated : n)))
}

/* ---------- участники ---------- */

// Прибрати людину з мережі — лише сервер: lib/members setMemberStatus(…, 'fired') (server/members.js). Запис мережі з пристрою
// список людей (memberIds) не змінює — сервер бере його зі свого запису (server/access.js guardPut).

/**
 * Чи може активний профіль продавати в магазині (сторінка «Каса», зміни, чеки):
 * власник мережі або учасник із позначкою «Каса» в цьому магазині.
 */
export function canSellAt(networkId, storeId) {
  const userId = getCurrentUser()?.id
  const network = readAllView().find((n) => n.id === networkId)
  if (!userId || !network || !network.stores.some((s) => s.id === storeId)) return false
  return hasRuleIn(network, userId, storeId, 'sell')
}

/** Для інтерфейсу: чи може продавати в магазині (за мережею з useNetworks). */
export function canSellIn(network, storeId) {
  return can(network, storeId, 'sell')
}
