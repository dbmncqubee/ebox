/**
 * ЗАХИСТ НА СЕРВЕРІ (рішення власника 2026-11-25): правила учасника (src/lib/rules.js) діють не лише в інтерфейсі —
 * сервер віддає пристрою тільки те, що людині дозволено бачити, і приймає тільки те, що дозволено змінювати.
 * Чисті функції без бази: викликає server/sync.js (pull / push).
 *
 * Власник мережі має все. Учасник:
 *   БАЧИТЬ   мережу — без архіву й чужих правил; товари — без ціни закупівлі, якщо вона йому не потрібна;
 *            залишки — лише своїх точок і тих, що дозволено правилом «Бачити залишки в інших точках» (де stockMode 'have' —
 *            лише «є / немає»); документи, зміни й
 *            чеки — лише своїх точок; покупців і постачальників — лише з правилами, де вони потрібні.
 *   ЗМІНЮЄ   лише свої поля: пристрій надсилає запис ЦІЛКОМ (можливо, вже застарілий), тому дозволені поля беремо з нього,
 *            решту лишаємо, як на сервері. Не дозволено нічого — FORBIDDEN: дія з черги пристрою зникає, запис там
 *            повертається до того, що на сервері.
 * Запис із прихованими полями має partial: true — сервер ніколи не зберігає цю позначку, а з такого запису не стирає
 * приховане навіть власнику (на спільному пристрої запис міг прийти для іншого профілю).
 */
import { createHash } from 'node:crypto'

import { ApiError } from './auth.js'
import { allRulesFor, grantedRules, normalizeRules, onlyHaveHere, STOCK_RULES } from '../src/lib/rules.js'
import { storeSellerIds } from '../src/lib/sellers.js'
import { kasyProblem } from '../src/lib/kasy-core.js'

/** Товари бачать ті, кому вони для чогось потрібні (сама назва точки в списку товарів не відкриває). */
const PRODUCT_RULES = ['productsView', 'stockOthers', 'purchasePrice', 'productsAdd', 'productsEdit', 'productsDelete', 'labelsPrint', 'sell', 'refund', 'closeOthersShift', 'reportsOwn', 'reportsAll', 'revenue', 'reprint', ...STOCK_RULES, 'stockPost']
const PRODUCT_NET_RULES = ['networkStock', 'suppliers', 'productGroups', 'currencies', 'print', 'bonuses']
/** Залишок своєї точки — усім, хто в ній щось робить із товаром (без нього продаж і документи рахували б від нуля). */
const STOCK_AT_RULES = ['productsView', 'sell', 'refund', 'productsAdd', 'productsEdit', 'labelsPrint', 'stockPost', ...STOCK_RULES]
/**
 * Ціну закупівлі — лише за правилом «Бачити ціну закупівлі» (власник 2026-12-20; раніше — й усім, хто робить прихід, списання, опис
 * чи переміщення: їм ціни в документі ставить сервер, server/sync.js fillPrices). Хто вже працював, правило отримав (src/lib/rules.js SPLITS).
 */
const PURCHASE_RULES = ['purchasePrice']
/** Зміни й чеки точки. */
const SHIFT_RULES = ['sell', 'refund', 'closeOthersShift', 'reportsOwn', 'reportsAll', 'revenue', 'reprint', 'stockView', 'customersView', 'deleteLocation']
/** Закриті зміни — усі цілком; з «Продавати», «Бачити свої чеки» — лише ті, де людина працювала. */
const SHIFT_ALL_RULES = ['refund', 'refundAll', 'closeOthersShift', 'reportsAll', 'revenue', 'reprint']
/** Відкрита зміна точки цілком — хто в ній продає, повертає чи бачить чеки. */
const SHIFT_OPEN_RULES = [...SHIFT_ALL_RULES, 'sell']
/**
 * «Рух товару» (stockView), покупки покупця (customersView), видалення точки — зміни лише «без грошей» (lightShift): чеки з товарами й
 * кількістю, без виручки, оплат, внесень і продавця (власник 2026-12-20: «закрити, що видно зайве»).
 */
const SHIFT_LIGHT_RULES = ['stockView', 'customersView', 'deleteLocation']
// invoice — відвантаження: покупця обирають у документі; повернення — без списку покупців (бонуси рахує сервер, server/cash.js bonusOf)
const CUSTOMER_RULES = ['customersView', 'customersCreate', 'customersEdit', 'customersDelete', 'bonusSpend', 'invoice']

export const forbidden = (message = 'Немає прав на цю дію') => new ApiError(403, message, { code: 'FORBIDDEN' })

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** Запис без службових позначок (partial — приховано частину; deletedPlaces — які точки видалили): на сервері їх не зберігаємо. */
export const withoutPartial = (data) => {
  if (!data || typeof data !== 'object' || (!('partial' in data) && !('deletedPlaces' in data))) return data
  const { partial: _partial, deletedPlaces: _deleted, ...rest } = data
  return rest
}

/* ---------- що дозволено людині в мережі ---------- */

/**
 * Доступ людини до мережі: { owner, has(точка, правило), any(правило), net(правило), stockAt, haveAt (лише «є / немає»), docsAt, shiftsAt,
 * shiftsAllAt (Set точок), openShifts, products, purchase, customers, suppliers, stamp }.
 * stamp — відбиток того, ЩО ВИДНО: змінився (власник змінив правила, додав точку) — пристрій отримує мережу заново.
 */
export function accessOf(network, userId) {
  if (network.ownerId === userId) return { owner: true, userId, network, stamp: 'owner', has: () => true, any: () => true, net: () => true }
  const member = (network.memberIds ?? []).includes(userId)
  const full = { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] }
  const rules = member ? normalizeRules(network.memberPermissions?.[userId], full) : { network: {}, locations: {} }
  const places = Object.entries(rules.locations)
  const has = (locationId, rule) => Boolean(rules.locations[locationId]?.[rule])
  const any = (...list) => places.some(([, r]) => list.some((rule) => r[rule]))
  const net = (rule) => Boolean(rules.network[rule])
  const at = (list) => new Set(places.filter(([, r]) => list.some((rule) => r[rule])).map(([id]) => id))

  const stockAt = at(STOCK_AT_RULES)
  const everywhere = [...full.stores, ...full.warehouses].map((l) => l.id)
  const haveAt = new Set()
  for (const [, r] of places) {
    if (!r.stockOthers) continue
    for (const id of Array.isArray(r.stockOthersIds) ? r.stockOthersIds : everywhere) (r.stockOthersMode === 'have' ? haveAt : stockAt).add(id)
  }
  // таблиця «Уся мережа» — кількість у кожній точці
  if (net('networkStock')) for (const id of everywhere) stockAt.add(id)
  // «Залишок у цій точці: лише є чи немає» (stockMode) прибрано 2026-12-10 — onlyHaveHere тепер завжди false; лишаємо як запобіжник
  for (const [id, r] of places) if (onlyHaveHere(r) && stockAt.delete(id)) haveAt.add(id)
  for (const id of stockAt) haveAt.delete(id)
  const access = {
    owner: false,
    userId,
    network,
    rules,
    has,
    any,
    net,
    stockAt,
    haveAt,
    docsAt: at(STOCK_RULES),
    shiftsAt: at(SHIFT_RULES),
    shiftsAllAt: at(SHIFT_ALL_RULES),
    shiftsOpenAt: at(SHIFT_OPEN_RULES),
    shiftsLightAt: at(SHIFT_LIGHT_RULES),
    customersLightAt: at(['customersView']),
    openShifts: net('cash'),
    products: any(...PRODUCT_RULES) || PRODUCT_NET_RULES.some(net),
    // «Не нижче ціни закупівлі» з правом на знижку: межа знижки й так каже ціну закупівлі — без неї межу не порахувати
    purchase: any(...PURCHASE_RULES) || net('suppliers') || (any('discount') && Boolean(network.discountPolicy?.notBelowCost)),
    customers: any(...CUSTOMER_RULES),
    // картки постачальників — хто вибирає постачальника в документі; «Облік» бачить назву з самого документа (doc.supplier)
    suppliers: any('receipt', 'supplierReturn') || net('suppliers'),
  }
  const seen = [
    ...['stockAt', 'docsAt', 'shiftsAt', 'shiftsAllAt', 'shiftsOpenAt', 'shiftsLightAt', 'customersLightAt'].map((key) => [...access[key]].sort()),
    ...['openShifts', 'products', 'purchase', 'customers', 'suppliers'].map((key) => Boolean(access[key])),
    ['suppliers', 'members', 'schedule'].map(net),
    ...(haveAt.size ? [[...haveAt].sort()] : []),
  ]
  access.stamp = createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 16)
  return access
}

/* ---------- читання ---------- */

/** Точки документа, з яких його видно: переміщення — обидві сторони (чернетку — лише той, хто її складає). */
function docPlaces(doc) {
  if (doc.type !== 'transfer') return [doc.storeId]
  if (doc.status === 'draft') return [doc.fromId]
  if (doc.status === 'request-draft') return [doc.toId]
  return [doc.fromId, doc.toId]
}

function seesDoc(access, doc) {
  if (docPlaces(doc).some((id) => access.docsAt.has(id))) return true
  return (doc.type === 'receipt' || doc.type === 'order') && access.net('suppliers')
}

// workers — хто продавав і повертав у зміні з чеками окремими записами (server/receipts.js); у старих — самі чеки
const workedIn = (shift, userId) =>
  shift.openedBy === userId ||
  shift.closedById === userId ||
  (shift.workers ?? []).includes(userId) ||
  (shift.receipts ?? []).some((r) => r.sellerId === userId || r.refundedById === userId) ||
  (shift.service ?? []).some((s) => s.byId === userId)

/**
 * Що людині видно в зміні: 'full' — уся зміна з чеками; 'returns' — лише повернення за чеками її магазинів (чужий магазин: щоб удруге
 * не повернули те саме); null — нічого. Те саме правило — для зміни й для кожного її чека окремим записом (server/sync.js).
 */
export function shiftSight(access, shift, closed) {
  if (access.owner) return 'full'
  if (!closed && access.openShifts) return 'full'
  const store = shift.storeId
  if (access.shiftsAt.has(store)) {
    if ((closed ? access.shiftsAllAt : access.shiftsOpenAt).has(store) || workedIn(shift, access.userId)) return 'full'
    if (access.shiftsLightAt.has(store)) return 'light'
  }
  return access.shiftsAt.size ? 'returns' : null
}

/**
 * Чек «без грошей» (sight 'light'): що й скільки продали чи повернули — для «Руху товару»; з правилом «Покупці» в цьому магазині —
 * ще покупець, сума й бонуси (покупки покупця). Без оплат, знижок, продавця й собівартості.
 */
export function lightReceipt(access, receipt) {
  const { id, shiftId, registrarId, storeId, networkId, type, number, createdAt, mode, refundOf } = receipt
  const lines = (receipt.lines ?? []).map(({ productId, name, unit, quantity }) => ({ productId, name, unit, quantity }))
  const buyer = receipt.customer && access.customersLightAt?.has(receipt.storeId ?? storeId)
  return {
    ...Object.fromEntries(Object.entries({ id, shiftId, registrarId, storeId, networkId, type, number, createdAt, mode }).filter(([, v]) => v !== undefined)),
    ...(refundOf ? { refundOf: { receiptId: refundOf.receiptId, storeId: refundOf.storeId, number: refundOf.number } } : {}),
    ...(receipt.partPay ? { partPay: { kind: receipt.partPay.kind } } : {}),
    lines,
    ...(buyer ? { customer: receipt.customer, total: receipt.total, ...(receipt.bonus ? { bonus: receipt.bonus } : {}) } : {}),
    light: true,
  }
}

/** Зміна «без грошей»: шапка без внесень і підсумків, чеки — lightReceipt. */
export const lightShift = (access, shift) => ({
  ...partialShift(shift, (shift.receipts ?? []).map((r) => lightReceipt(access, { ...r, storeId: r.storeId ?? shift.storeId }))),
  light: true,
})

/** Чек-повернення, який видно людині в чужій зміні (sight 'returns'). */
export const seesForeignReturn = (access, receipt) => receipt?.type === 'return' && access.shiftsAt.has(receipt.refundOf?.storeId)

/** Шапка зміни лише з видимими поверненнями (чужий магазин). */
export function partialShift(shift, returns) {
  const { id, number, registrarId, networkId, storeId, mode, openedAt, closedAt, cashierName, runtime } = shift
  return { id, number, registrarId, networkId, storeId, mode, openedAt, ...(closedAt ? { closedAt } : {}), cashierName, runtime, receipts: returns, service: [], partial: true }
}

/** Чек окремим записом очима людини: без собівартості, якщо ціну закупівлі їй не видно. */
export function viewReceipt(access, receipt) {
  if (access.owner || access.purchase || !(receipt.lines ?? []).some((l) => 'cost' in l)) return receipt
  return { ...receiptWithoutCost(receipt), noCost: true }
}

/** Зміна без собівартості в рядках чеків (ціну закупівлі людині не видно); noCost — позначка для спільного пристрою. */
export function hideCost(shift) {
  if (!(shift?.receipts ?? []).some((r) => (r.lines ?? []).some((l) => 'cost' in l))) return shift
  return { ...shift, receipts: shift.receipts.map(receiptWithoutCost), noCost: true }
}
export const receiptWithoutCost = (receipt) => ({ ...receipt, lines: (receipt.lines ?? []).map(({ cost: _c, ...l }) => l) })

function viewShift(access, shift, closed) {
  const seen = shiftFor(access, shift, closed)
  return seen && !access.purchase ? hideCost(seen) : seen
}

function shiftFor(access, shift, closed) {
  const sight = shiftSight(access, shift, closed)
  if (sight === 'full') return shift
  if (sight === 'light') return lightShift(access, shift)
  if (!sight) return null
  // чужий магазин: лише повернення за чеками СВОЇХ магазинів (щоб удруге не повернули те саме)
  const returns = (shift.receipts ?? []).filter((r) => seesForeignReturn(access, r))
  return returns.length ? partialShift(shift, returns) : null
}

/** Точки кожного працівника (є хоч одне правило) — як server/members.js placesOf. */
function workPlacesAll(network) {
  const full = { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] }
  return Object.fromEntries(
    (network.memberIds ?? []).map((id) => {
      const rules = normalizeRules(network.memberPermissions?.[id], full)
      return [id, Object.entries(rules.locations ?? {}).filter(([, r]) => Object.entries(r ?? {}).some(([k, v]) => k !== 'role' && k !== 'own' && v)).map(([place]) => place)]
    })
  )
}

const pausedOnly = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([, v]) => v?.paused).map(([id]) => [id, { paused: true }]))

function viewNetwork(access, network) {
  // архів і чужі правила — лише власнику; з правилом «Учасники» — і правила інших; зарплата (payroll, payrollExtras — від
  // прибраної сторінки «Зарплата») — нікому, крім власника
  const { archive: _a, payroll: _p, payrollExtras: _pe, fops: _f, memberPermissions, staffAccess, ...rest } = network
  const own = (map) => (map?.[access.userId] ? { [access.userId]: map[access.userId] } : {})
  // продавці на касі (src/lib/sellers.js): хто ще може продавати в магазинах, де продає ця людина — без чужих правил
  const sellers = Object.fromEntries((network.stores ?? []).filter((s) => access.has(s.id, 'sell')).map((s) => [s.id, storeSellerIds(network, s.id)]))
  return {
    ...rest,
    memberPermissions: access.net('members') ? (memberPermissions ?? {}) : own(memberPermissions),
    // з правилом «Учасники» — ще й хто призупинений (меню «Призупинити / Відновити»; аудит 2026-12-04); графіки й дозволи — лише свої
    // з правилом «Графік» — графіки всіх (змінює чужі, server mergeNetwork); з «Учасники» — хто призупинений
    staffAccess: access.net('schedule') ? (staffAccess ?? {}) : access.net('members') ? { ...pausedOnly(staffAccess), ...own(staffAccess) } : own(staffAccess),
    sellers,
    // правило «Графік» без «Учасники»: чужих правил не видно — лише де хто працює (графік рахує години за точками; src/lib/networks.js workPlacesOf)
    ...(access.net('schedule') && !access.net('members') ? { workPlaces: workPlacesAll(network) } : {}),
    // РНОКПП касирів ДПС — лише тим, хто налаштовує каси чи людей (вибір касира); решті — ім’я й id касира (аудит 2026-12-08)
    ...(rest.prro && !access.net('cash') && !access.net('members')
      ? { prro: { ...rest.prro, cashiers: (rest.prro.cashiers ?? []).map(({ taxId: _t, ...c }) => c) } }
      : {}),
    partial: true,
  }
}

/** Запис таким, яким його видно людині; null — не видно. */
export function viewRecord(access, collection, data) {
  if (!data || access.owner) return data
  switch (collection) {
    case 'networks':
      return viewNetwork(access, data)
    case 'products': {
      if (!access.products) return null
      // унікальних номерів більше немає (рішення власника 2026-12-01): старі екземпляри (з покупцями) працівникам не віддаємо
      const { instances: _i, instancesRemoved: _r, serial: _s, ...seen } = data
      if (access.purchase || !('purchasePrice' in seen)) return seen
      const { purchasePrice: _p, ...rest } = seen
      return { ...rest, partial: true }
    }
    case 'stockDocs':
      if (!seesDoc(access, data)) return null
      // скільки було в точці (before; переміщення — у тій, що відправляла), — лише тому, хто бачить її залишки (аудит 2026-12-04:
      // раніше лише для переміщень — прихід чи списання показували залишок точки й тому, хто там залишків не бачить)
      const beforeAt = data.type === 'transfer' ? data.fromId : data.storeId
      const hideBefore = !access.stockAt.has(String(beforeAt)) && (data.lines ?? []).some((l) => 'before' in l)
      // видаткова накладна: ціна рядка — ціна ПРОДАЖУ покупцю (не закупівлі), її бачать усі, хто бачить документ
      const seesPrice = access.purchase || data.type === 'sale'
      if (seesPrice && !hideBefore) return data
      const line = ({ before, ...l }) => ({ ...l, ...(before !== undefined && !hideBefore ? { before } : {}), ...(seesPrice ? {} : { price: null }) })
      return { ...data, lines: (data.lines ?? []).map(line), partial: true }
    case 'shifts':
      return viewShift(access, data, false)
    case 'shiftsHistory':
      return viewShift(access, data, true)
    case 'receipts':
      // чек окремим записом видно лише разом зі зміною (server/sync.js viewRows: shiftSight); без неї — нікому, крім власника
      return null
    case 'customers':
      return access.customers ? data : null
    // оплати покупців за накладними — тим, хто бачить покупців
    case 'customerMoney':
      return access.customers ? data : null
    case 'suppliers':
      return access.suppliers ? data : null
    case 'savedCarts':
      // відкладені кошики — тим, хто продає в цьому магазині
      return access.has(data.storeId, 'sell') ? data : null
    default:
      return data // кошики (свої) і гроші (sup:) — уже відібрані областю
  }
}

export const seesStock = (access, locationId) => access.owner || access.stockAt.has(locationId)
/** Лише «є / немає»: кількості цій людині не віддаємо. */
export const seesHave = (access, locationId) => !access.owner && access.haveAt.has(locationId)

/* ---------- запис ---------- */

/** Ціни продажу товару (правило «Змінювати ціни продажу»). */
const SALE_PRICE_FIELDS = ['salePrice', 'saleCurrency', 'wholesalePrice']
const keepFields = (next, old, keys) => {
  for (const key of keys) {
    if (key in old) next[key] = old[key]
    else delete next[key]
  }
}

function mergeProduct(access, old, data) {
  const { any, has, net } = access
  if (!old) {
    if (!any('productsAdd')) throw forbidden('Немає правила «Додавати товари»')
    return data
  }
  const next = { ...old }
  let allowed = false
  const prices = any('priceChange')
  if (any('productsEdit')) {
    allowed = true
    // мінімальний залишок — лише у своїх точках
    const minStock = { ...(old.minStock ?? {}) }
    for (const id of new Set([...Object.keys(old.minStock ?? {}), ...Object.keys(data.minStock ?? {})])) {
      if (!has(id, 'productsEdit')) continue
      if (data.minStock?.[id] === undefined) delete minStock[id]
      else minStock[id] = data.minStock[id]
    }
    for (const key of Object.keys(next)) if (!(key in data)) delete next[key]
    Object.assign(next, data, { id: old.id, networkId: old.networkId })
    if (old.createdAt !== undefined) next.createdAt = old.createdAt
    if (old.minStock || data.minStock) next.minStock = minStock
    // ціни закупівлі не бачить — і не змінює (у записі з пристрою її немає)
    if (!access.purchase || data.partial) {
      if ('purchasePrice' in old) next.purchasePrice = old.purchasePrice
      else delete next.purchasePrice
      if ('purchaseCurrency' in old) next.purchaseCurrency = old.purchaseCurrency
    }
    // ціни продажу — окреме правило (власник 2026-12-20): без нього лишаються, як були
    if (!prices) keepFields(next, old, SALE_PRICE_FIELDS)
  } else if (prices) {
    // лише ціни (переоцінка, ціна в картці): решта товару — як була
    allowed = true
    for (const key of SALE_PRICE_FIELDS) if (key in data) next[key] = data[key]
  }
  if (!any('productsEdit') && access.purchase && !data.partial && places(access).some((id) => has(id, 'receipt') && has(id, 'stockPost'))) {
    // проведений прихід оновлює ціну закупівлі
    allowed = true
    if (data.purchasePrice !== undefined) next.purchasePrice = data.purchasePrice
  }
  if (net('productGroups')) {
    allowed = true
    if (data.groupId !== undefined) next.groupId = data.groupId
  }
  if (!allowed) throw forbidden('Немає правила «Змінювати товари»')
  return next
}

const places = (access) => Object.keys(access.rules?.locations ?? {})

/** Яке правило і де потрібне, щоб ПЕРЕВЕСТИ документ у цей стан (і змінювати чернетку). */
function docStepRule(doc) {
  if (doc.type === 'transfer') {
    switch (doc.status) {
      case 'draft':
      case 'sent':
      case 'rejected':
      case 'cancelled': // скасувати «в дорозі» — відправник (власник 2026-12-12)
        return [[doc.fromId, 'transferSend']]
      case 'request-draft':
      case 'requested':
        return [[doc.toId, 'transferRequest']]
      case 'received':
        return [[doc.toId, 'transferReceive']]
      default:
        return null
    }
  }
  if (doc.type === 'order') return [[doc.storeId, 'receipt']]
  // переоцінка — нові ціни продажу (самі ціни сервер приймає окремо, у записах товарів, з правилом «Змінювати ціни продажу»)
  if (doc.type === 'reprice') return [[doc.storeId, 'priceChange']]
  if (doc.type === 'supplierReturn') return [[doc.storeId, 'supplierReturn'], ...(doc.status === 'posted' ? [[doc.storeId, 'stockPost']] : [])]
  if (doc.type === 'sale') return [[doc.storeId, 'invoice'], ...(doc.status === 'posted' ? [[doc.storeId, 'stockPost']] : [])]
  if (!['receipt', 'writeoff', 'inventory'].includes(doc.type)) return null
  return [[doc.storeId, doc.type], ...(doc.status === 'posted' ? [[doc.storeId, 'stockPost']] : [])]
}

/** Хто змінює документ, НЕ міняючи стану: відправник править запит, отримувач — «скільки прийшло», замовлення доповнює прихід. */
function docEditRule(doc) {
  if (doc.type === 'transfer' && doc.status === 'requested') return [[doc.fromId, 'transferSend']]
  if (doc.type === 'transfer' && doc.status === 'sent') return [[doc.toId, 'transferReceive']]
  if (doc.type === 'order' && doc.status === 'ordered') return [[doc.storeId, 'receipt']]
  if (['draft', 'request-draft'].includes(doc.status)) return docStepRule(doc)
  return null // проведений, прийнятий, відхилений, закритий — не змінюється
}

// стан → з яких станів у нього переходять (новий запис одразу в цьому стані — теж: офлайн кілька кроків приходять одним)
const DOC_FROM = {
  sent: ['draft', 'requested', 'request-draft'],
  received: ['sent', 'draft', 'requested', 'request-draft'],
  rejected: ['requested'],
  requested: ['request-draft'],
  posted: ['draft'],
  ordered: ['draft'],
  done: ['ordered', 'draft'],
  // замовлення — з «замовлено» чи чернетки; переміщення — лише з «в дорозі» (sealStockDoc)
  cancelled: ['ordered', 'draft', 'sent'],
}

/** Стани, у яких документ уже рухнув залишки чи закритий: рядки й кількості не міняються ні в кого (і у власника). */
const SEALED = new Set(['posted', 'received', 'rejected', 'done', 'cancelled'])
/** Рядки для порівняння: товар і кількості (порядок ключів jsonb не важить; ціни й «було» — не про рух). */
const linesKey = (lines) =>
  JSON.stringify((Array.isArray(lines) ? lines : []).map((l) => [String(l?.productId ?? ''), Number(l?.quantity) || 0, l?.received == null ? null : Number(l.received) || 0, l?.expected == null ? null : Number(l.expected) || 0]))

/**
 * Межі документа для ВСІХ, і для власника (власник 2026-12-12: застаріла чернетка з другого пристрою переписувала рядки вже
 * проведеного документа без руху залишку): тип не міняється; надіслане й проведене зберігає свої точки й номер; стан — лише
 * дозволеним кроком (DOC_FROM); проведений / прийнятий / відхилений / закритий / скасований — рядки як були; надіслане
 * переміщення — кількості як надіслали (отримувач каже лише «прийнято»), скасоване — рядки як надіслали (повертається саме це).
 */
function sealStockDoc(access, old, data) {
  if (!old) return data
  const no = (message = 'Документ уже проведено — його не змінюють. Помилку виправляє новий документ') => forbidden(message)
  if (old.type !== data.type) throw no('Тип документа не змінюється')
  const settled = old.type !== 'transfer' || !['draft', 'request-draft'].includes(old.status)
  const next = { ...data, id: old.id, networkId: old.networkId }
  if (settled) for (const key of ['storeId', 'fromId', 'toId', 'fromName', 'toName']) if (key in old) next[key] = old[key]
  if (old.number) Object.assign(next, { number: old.number, seq: old.seq })
  if (old.status !== next.status) {
    if (!(DOC_FROM[next.status] ?? []).includes(old.status)) throw no(SEALED.has(old.status) ? undefined : 'Документ уже змінено — оновіть сторінку')
    // скасувати можна лише переміщення «в дорозі» (замовлення — своїм шляхом); прийняти скасоване — ні (DOC_FROM.received)
    if (next.status === 'cancelled' && (old.status === 'sent') !== (old.type === 'transfer')) throw no('Документ уже змінено — оновіть сторінку')
  }
  if (SEALED.has(old.status) && linesKey(old.lines) !== linesKey(next.lines)) throw no()
  if (old.type === 'transfer' && old.status === 'sent') next.lines = next.status === 'cancelled' ? old.lines : receivedLines(access, old, next)
  return next
}

/** «Початковий залишок» нового товару — проведений прихід лише з правилом «Додавати товари» (без «Прихід» і «Проводити»). */
export const isOpening = (access, data) =>
  !access.owner && data.type === 'receipt' && data.status === 'posted' && data.supplier === 'Початковий залишок' && !(access.has(data.storeId, 'receipt') && access.has(data.storeId, 'stockPost'))

/** Надіслане переміщення: товар і кількість — як надіслали; отримувач каже лише, скільки прийшло (не більше — без правила на прихід). */
function receivedLines(access, old, data) {
  const free = access.has(old.toId, 'receipt') && access.has(old.toId, 'stockPost')
  const answer = new Map((data.lines ?? []).map((l) => [l?.productId, l?.received]))
  return (old.lines ?? []).map((l) => {
    const value = Number(answer.get(l.productId))
    if (answer.get(l.productId) == null || !Number.isFinite(value)) return l
    const got = Math.max(0, Math.round(value * 1000) / 1000)
    return { ...l, received: free ? got : Math.min(got, Number(l.quantity) || 0) }
  })
}

function mergeStockDoc(access, old, data) {
  const allowed = (list) => Boolean(list) && list.every(([id, rule]) => id && access.has(id, rule))
  const no = () => forbidden('Немає прав на цей документ')
  if (!old) {
    // початковий залишок нового товару — проведений прихід із правом «Додавати товари»
    const opening = data.type === 'receipt' && data.status === 'posted' && data.supplier === 'Початковий залишок' && access.has(data.storeId, 'productsAdd') // і товар — новий (server/sync.js)
    if (!opening && !allowed(docStepRule(data))) throw no()
    if (data.type === 'transfer' && data.status === 'received' && !access.has(data.fromId, 'transferSend')) throw no()
    return data
  }
  // тип, точки й номер надісланого / проведеного, рядки — уже як на сервері (sealStockDoc, guardPut): чуже переміщення не «прийняти»,
  // підставивши свою точку, — і права перевіряємо за ними
  if (old.status === data.status) {
    if (!allowed(docEditRule(old))) {
      if (sameJson(withoutPartial(old), withoutPartial(data))) return old
      throw no()
    }
    // хто тепер «звідки» / «куди» чернетки — теж має бути його точка
    if (!allowed(docEditRule({ ...data, status: old.status }))) throw no()
  } else {
    if (!(DOC_FROM[data.status] ?? []).includes(old.status)) throw no()
    // чернетку далі веде лише той, чия вона
    if (['draft', 'request-draft'].includes(old.status) && !allowed(docEditRule(old))) throw no()
    if (!allowed(docStepRule(data))) throw no()
    // прийняти можна лише надіслане (або свою ж чернетку, надіслану офлайн)
    if (data.type === 'transfer' && data.status === 'received' && old.status !== 'sent' && !access.has(data.fromId, 'transferSend')) throw no()
  }
  return data
}

function mergeCustomer(access, old, data) {
  const { any } = access
  // бонуси змінює лише сервер — за чеками (server/cash.js)
  if (!old) {
    if (!any('customersCreate', 'customersEdit')) throw forbidden('Немає правила «Створювати нових покупців»')
    // знижку покупцю задає лише той, хто змінює покупців; він же переносить бонуси з іншої програми — лише при створенні
    // (opening.bonus, імпорт «Покупці» → Excel, рішення власника 2026-11-30; у журналі — важливе)
    const opening = Number(data.opening?.bonus)
    const carried = any('customersEdit') && Number.isFinite(opening) && opening > 0 ? Math.min(1_000_000, Math.round(opening * 100) / 100) : 0
    const { opening: _o, ...rest } = data
    const next = { ...rest, bonus: carried, ...(carried ? { opening: { bonus: carried, at: String(data.opening?.at ?? new Date().toISOString()).slice(0, 40) } } : {}) }
    // знижку й умови продажу оптом (борг, ліміт) задає лише той, хто змінює покупців
    if (!any('customersEdit')) {
      delete next.discount
      delete next.wholesale
    }
    return next
  }
  if (!any('customersEdit')) {
    // стара програма після чека надсилає лише нові бонуси — їх уже порахував сервер; продавець може лише прив’язати
    // пошту покупця, коли надсилає йому е-чек (рішення власника 2026-12-02)
    if (any('sell', 'refund')) {
      const email = String(data?.email ?? '').trim().toLowerCase()
      return email && email !== old.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 120 ? { ...old, email } : old
    }
    throw forbidden('Немає правила «Змінювати й видаляти покупців»')
  }
  // перенесені бонуси — лише як були при створенні
  const { opening: _o, ...rest } = data
  return { ...rest, id: old.id, networkId: old.networkId, bonus: old.bonus ?? 0, ...(old.opening ? { opening: old.opening } : {}) }
}

function mergeSupplier(access, old, data) {
  if (access.net('suppliers')) return old ? { ...data, networkId: old.networkId } : data
  // картку з вікна приходу створює й той, хто оформлює прихід
  if (!old && access.any('receipt')) return data
  throw forbidden('Немає правила «Постачальники»')
}

/** Поля графіка людини в staffAccess, які змінює правило «Графік» (src/lib/networks.js setMemberDates, setMemberPlan, setMemberAway). */
const SCHEDULE_KEYS = ['dates', 'plans', 'away']

// поля мережі за правилами мережі
const NETWORK_FIELDS = {
  currencies: ['currencies', 'rounding'],
  bonuses: ['bonusProgram'],
  print: ['labelTemplates', 'mainLabelTemplate'],
  // акції (автоматична знижка на період, lib/discounts-core promos) — те саме правило «Групи товарів і знижки»
  productGroups: ['productGroups', 'discountPolicy', 'promos'],
  // devices — прив’язані комп’ютери магазинів (server/workplace.js); cashRegisters — каси магазинів (src/lib/kasy-core.js)
  cash: ['prro', 'cashSettings', 'devices', 'cashRegisters'],
  // ролі (шаблони галочок) — ЛИШЕ власник (аудит 2026-12-04): довірений міг би дописати в «Касира» зайві правила, і власник,
  // запрошуючи «Касира», дав би їх, не бачачи. Тому «roles» тут немає — змінює лише власник (шлях власника вище)
}

const byId = (list) => new Map((list ?? []).map((x) => [x.id, x]))

const PRRO_MODES = new Set(['off', 'test', 'production'])

/**
 * Каси ДПС (network.prro) від працівника з правилом «Каси» (аудит 2026-12-08): каси, касирів, РНОКПП і назву організації
 * дає лише сервер (server/fops.js, з кабінету ДПС) — від працівника беремо тільки те, що він справді змінює в налаштуваннях:
 * до якого магазину прив’язана ГО (storeId, src/lib/prro.js bindUnit) і режим каси (mode, setRegistrarsMode).
 */
function cashPrro(old, sent) {
  const prro = old.prro
  if (!prro || !sent || typeof sent !== 'object' || !Array.isArray(prro.units)) return prro
  const stores = new Set([...(old.stores ?? []), ...(old.warehouses ?? [])].map((x) => x.id))
  const sentUnits = byId(Array.isArray(sent.units) ? sent.units.filter((u) => u && typeof u === 'object') : [])
  return {
    ...prro,
    units: prro.units.map((unit) => {
      const next = sentUnits.get(unit.id)
      if (!next) return unit
      const storeId = next.storeId === null || stores.has(next.storeId) ? next.storeId : unit.storeId
      const sentRegs = byId(Array.isArray(next.registrars) ? next.registrars.filter((r) => r && typeof r === 'object') : [])
      const registrars = (unit.registrars ?? []).map((r) => {
        const mode = sentRegs.get(r.id)?.mode
        return PRRO_MODES.has(mode) ? { ...r, mode } : r
      })
      return { ...unit, storeId, registrars }
    }),
  }
}

/**
 * Каси магазинів від працівника з правилом «Каси»: «продає від імені організації» (cashierId 'owner' — ключем КЕП власника)
 * призначає лише власник (аудит 2026-12-08; як у src/lib/rules.js grantedRules) — нове чи змінене на 'owner' лишається як було.
 */
function cashRegistersOf(oldList, list) {
  if (!Array.isArray(list)) return list
  const was = byId(oldList)
  return list.map((r) => {
    if (r?.cashierId !== 'owner') return r
    const before = was.get(r.id)
    return before?.cashierId === 'owner' ? r : { ...r, cashierId: before?.cashierId ?? null }
  })
}

function mergeNetwork(access, old, data) {
  const { has, net, userId } = access
  const next = { ...old, stores: [...(old.stores ?? [])], warehouses: [...(old.warehouses ?? [])] }
  let allowed = false

  for (const [rule, fields] of Object.entries(NETWORK_FIELDS)) {
    if (!net(rule)) continue
    allowed = true
    for (const key of fields) if (data[key] !== undefined) next[key] = data[key]
  }
  if (net('cash')) {
    next.prro = cashPrro(old, data.prro)
    next.cashRegisters = cashRegistersOf(old.cashRegisters, next.cashRegisters)
  }

  // правила інших (своїх не змінює ніхто, крім власника). Додати й прибрати людей — лише сервер (server/members.js:
  // посилання, «Звільнити», «Вийти»). Довірений дає лише те, що має сам (src/lib/rules.js grantedRules)
  if (net('members')) {
    allowed = true
    const mine = old.memberPermissions?.[userId]
    const full = { ...old, stores: old.stores ?? [], warehouses: old.warehouses ?? [] }
    const rulesOf = (raw) => normalizeRules(raw, full)
    next.memberIds = old.memberIds ?? []
    const map = {}
    for (const id of next.memberIds) {
      const was = old.memberPermissions?.[id]
      const asked = data.memberPermissions?.[id]
      const value = id === userId ? mine : asked === undefined || sameJson(asked, was) ? was : grantedRules({ before: rulesOf(was), after: rulesOf(asked), mine: access.rules })
      if (value !== undefined) map[id] = value
    }
    next.memberPermissions = map
  }

  // графік інших (правило «Графік», власник 2026-12-20): зміни-шаблони й у людей — дати, постійний графік, «Тимчасово не працює».
  // Свій графік і графік власника — ні (свій — через запит); призупинення, «Дозволити сьогодні» й решта staffAccess — як на сервері
  if (net('schedule')) {
    allowed = true
    if (data.shifts !== undefined) next.shifts = data.shifts
    const was = old.staffAccess ?? {}
    const asked = data.staffAccess ?? {}
    const staff = { ...was }
    // лише люди, яких пристрій надіслав (застарілий пристрій без чужих графіків нічого не стирає); порожній запис {} — графік прибрано
    for (const [id, sent] of Object.entries(asked)) {
      if (id === userId || !sent || typeof sent !== 'object' || !(old.memberIds ?? []).includes(id)) continue
      const row = { ...(was[id] ?? {}) }
      for (const key of SCHEDULE_KEYS) {
        if (sent[key] !== undefined) row[key] = sent[key]
        else delete row[key]
      }
      if (Object.keys(row).length) staff[id] = row
      else delete staff[id]
    }
    next.staffAccess = staff
  }

  // точки: нові (правила «Створювати…»), назва й адреса, видалення чи архів
  const oldPlaces = new Set([...next.stores, ...next.warehouses].map((l) => l.id))
  const total = oldPlaces.size
  const archived = new Set((old.archive ?? []).map((e) => e.item?.id))
  const added = new Set()
  const removed = new Set()
  for (const kind of ['stores', 'warehouses']) {
    const incoming = byId(data[kind])
    if (net(kind === 'stores' ? 'createStores' : 'createWarehouses')) {
      allowed = true
      for (const [id, item] of incoming) {
        if (oldPlaces.has(id) || archived.has(id)) continue
        // ліцензії додає лише власник після перевірки в ДПС (server/licenses.js) — у новому магазині від учасника їх не приймаємо
        const { hours: _h, licenses: _l, ...place } = item
        next[kind].push(place)
        added.add(id)
        next.memberPermissions = {
          ...(next.memberPermissions ?? {}),
          [userId]: withPlace(next.memberPermissions?.[userId], old, id, allRulesFor(kind)),
        }
      }
    }
    for (const item of old[kind] ?? []) {
      const fresh = incoming.get(item.id)
      if (has(item.id, 'editLocation')) {
        allowed = true
        if (fresh) {
          next[kind] = next[kind].map((x) => (x.id === item.id ? { ...x, name: fresh.name, address: fresh.address } : x))
          // магазин без мережі: «назва мережі» йде за назвою точки
          if (old.named === false && total === 1 && fresh.name) next.name = fresh.name
        }
      }
      if (has(item.id, 'deleteLocation')) {
        allowed = true
        // точку прибрали навмисно: «В архів» (запис архіву) чи «Видалити» (deletedPlaces); інакше — просто застарілий запис без неї
        if (!fresh && ((data.archive ?? []).some((e) => e.item?.id === item.id) || (data.deletedPlaces ?? []).includes(item.id))) removed.add(item.id)
      }
    }
  }
  if (added.size && old.named === false && data.named === true) {
    next.named = true
    if (data.name) next.name = data.name
  }
  if (removed.size) {
    for (const kind of ['stores', 'warehouses']) next[kind] = next[kind].filter((l) => !removed.has(l.id))
    const entries = (data.archive ?? []).filter((e) => removed.has(e.item?.id))
    if (entries.length) next.archive = [...(old.archive ?? []), ...entries]
    next.memberPermissions = Object.fromEntries(
      Object.entries(next.memberPermissions ?? {}).map(([id, raw]) => {
        if (!raw?.locations) return [id, raw]
        return [id, { ...raw, locations: Object.fromEntries(Object.entries(raw.locations).filter(([loc]) => !removed.has(loc))) }]
      })
    )
    if (next.prro?.units) next.prro = { ...next.prro, units: next.prro.units.map((u) => (removed.has(u.storeId) ? { ...u, storeId: null } : u)) }
    if (next.cashRegisters) next.cashRegisters = next.cashRegisters.filter((k) => !removed.has(k?.storeId))
  }

  // зв’язки «склад постачає магазин»: змінює той, хто налаштовує хоч одну з двох точок
  const exists = new Set([...next.stores, ...next.warehouses].map((l) => l.id))
  const mineLink = (l) => [l.storeId, l.warehouseId].some((id) => has(id, 'editLocation') || added.has(id))
  const alive = (l) => exists.has(l.storeId) && exists.has(l.warehouseId)
  const links = Array.isArray(data.links) ? data.links : (old.links ?? [])
  next.links = [...(old.links ?? []).filter((l) => !mineLink(l)), ...links.filter(mineLink)].filter(alive)
  if (!old.links && !next.links.length) delete next.links

  if (!allowed) throw forbidden('Немає прав змінювати налаштування мережі')
  return next
}

/** Каси магазинів змінили — касир і ПРРО кожен лише на одній касі (src/lib/kasy-core.js). */
function checkKasy(old, next) {
  if (!Array.isArray(next?.cashRegisters) || JSON.stringify(next.cashRegisters) === JSON.stringify(old?.cashRegisters ?? null)) return next
  if (next.cashRegisters.length > 500) throw new ApiError(400, 'Забагато кас')
  const problem = kasyProblem(next)
  if (problem) throw new ApiError(409, problem, { code: 'KASA_TAKEN' })
  return next
}

/** Правила учасника + усі правила точки, яку він створив. */
function withPlace(raw, network, id, rules) {
  const clean = normalizeRules(raw, { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] })
  const own = raw?.v === 2 ? raw : clean
  return { ...own, locations: { ...(own.locations ?? {}), [id]: rules } }
}

/** staffAccess із пристрою, але paused — як на сервері. */
function keepPaused(old = {}, next = {}) {
  const out = {}
  for (const id of new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])) {
    const { paused: _p, ...rest } = next?.[id] ?? {}
    const row = old?.[id]?.paused ? { ...rest, paused: true } : rest
    if (Object.keys(row).length) out[id] = row
  }
  return out
}

/** Права людей прибирає лише сервер (разом з людиною): пристрій, що ще не бачив щойно прийнятого працівника, його прав не стирає. */
function keepMembers(old, data) {
  const next = { ...(data.memberPermissions ?? {}) }
  for (const id of old.memberIds ?? []) if (!(id in next) && old.memberPermissions?.[id]) next[id] = old.memberPermissions[id]
  return next
}

/** Приховане, якого в записі з пристрою немає (partial), лишаємо, як на сервері. */
function restoreHidden(collection, old, data) {
  if (!data.partial || !old) return data
  if (collection === 'products') return { ...data, purchasePrice: Number(data.purchasePrice) > 0 ? data.purchasePrice : old.purchasePrice }
  if (collection === 'networks') {
    const next = {
      ...data,
      memberPermissions: { ...(old.memberPermissions ?? {}), ...(data.memberPermissions ?? {}) },
      staffAccess: { ...(old.staffAccess ?? {}), ...(data.staffAccess ?? {}) },
    }
    for (const key of ['archive', 'payroll', 'payrollExtras']) if (!(key in data) && key in old) next[key] = old[key]
    return next
  }
  if (collection === 'stockDocs') return { ...data, lines: restoreBefore(old.lines, restorePrices(old.lines, data.lines)) }
  return old // зміна з чужого магазину (лише повернення) — змінювати нічого
}

/** Рядки документа без ціни закупівлі — ціна з попереднього запису. */
function restorePrices(oldLines, lines) {
  const prices = byLine(oldLines)
  return (lines ?? []).map((l) => (l.price == null && prices.has(l.productId) ? { ...l, price: prices.get(l.productId).price, currency: prices.get(l.productId).currency ?? l.currency } : l))
}
/** Рядки без прихованого before — з попереднього запису (порядок полів той самий: незмінений документ лишається незміненим). */
function restoreBefore(oldLines, lines) {
  const known = new Map((oldLines ?? []).filter((l) => 'before' in l).map((l) => [l.productId, l]))
  return (lines ?? []).map((l) => {
    const was = known.get(l.productId)
    if (!was || 'before' in l) return l
    const next = { ...l, before: was.before }
    return Object.fromEntries([...Object.keys(was).filter((k) => k in next), ...Object.keys(next).filter((k) => !(k in was))].map((k) => [k, next[k]]))
  })
}
const byLine = (lines) => new Map((lines ?? []).filter((l) => l.price != null).map((l) => [l.productId, l]))

/**
 * Поля, що потрапляють у HTML друку на інших пристроях (аудит 2026-12-06): код валюти — лише A–Z / 0–9. Інше — геть
 * (запис приймаємо, чужий код — ні). Шаблону чека більше немає (2026-12-10) — старий network.receiptLayout ніде не читається.
 */
const CURRENCY_RE = /^[A-Z0-9]{2,10}$/
const badCurrency = (code) => code != null && code !== '' && !CURRENCY_RE.test(String(code))
function cleanPrintable(collection, data) {
  if (!data || typeof data !== 'object') return data
  if (collection === 'products') {
    for (const key of ['purchaseCurrency', 'saleCurrency']) if (badCurrency(data[key])) data = { ...data, [key]: 'UAH' }
  }
  if (collection === 'stockDocs') {
    if (Array.isArray(data.lines) && data.lines.some((l) => badCurrency(l?.currency))) data = { ...data, lines: data.lines.map((l) => (badCurrency(l?.currency) ? { ...l, currency: 'UAH' } : l)) }
    if (data.payment && badCurrency(data.payment.currency)) data = { ...data, payment: { ...data.payment, currency: 'UAH' } }
  }
  return data
}

/**
 * Запис від людини → те, що можна зберегти (дозволені поля), або помилка FORBIDDEN.
 * old — запис на сервері (null — нового ще немає або його видалено).
 */
export function guardPut(access, collection, old, data) {
  data = cleanPrintable(collection, data)
  // зміни й чеки каси веде сам сервер (server/cash.js): з пристроїв їх не приймаємо ні від кого
  if (collection === 'receipts' || ((collection === 'shifts' || collection === 'shiftsHistory') && (old?.runtime === 'server' || data.runtime === 'server'))) {
    throw forbidden('Зміни й чеки каси змінює лише сервер')
  }
  // бонуси покупця рахує лише сервер (server/cash.js) — і застарілий запис власника їх не стирає
  if (collection === 'customers' && old && access.owner) data = { ...data, bonus: old.bonus ?? 0 }
  // мережа й від власника: людей додає й прибирає лише сервер (server/members.js)
  // sellers — лише вигляд для працівника (viewNetwork), не зберігається
  if (access.owner && collection === 'networks' && old) data = { ...data, memberIds: old.memberIds ?? [], fops: undefined, sellers: undefined }
  // «Призупинити» / «Відновити» — лише сервер (server/members.js setMemberStatus, відповідь на запит): застарілий запис мережі з
  // пристрою власника не знімає й не ставить паузу (аудит 2026-12-04)
  if (access.owner && collection === 'networks' && old) data = { ...data, staffAccess: keepPaused(old.staffAccess, data.staffAccess), memberPermissions: keepMembers(old, data) }
  if (access.owner && collection === 'networks' && !old) data = { ...data, fops: undefined, sellers: undefined }
  if (collection === 'stockDocs') {
    data = sealStockDoc(access, old, data)
    checkLivePlaces(access.network, old, data)
  }
  // запис не переходить в іншу мережу — і від власника (аудит безпеки 2026-12-09): access тут — права в НОВІЙ мережі, тож
  // учасник мережі А, що має свою мережу Б, «переносив» товар чи покупця з А в Б як власник — з цінами закупівлі й повз правила А
  if (old && old.networkId !== undefined && data.networkId !== old.networkId) throw forbidden()
  if (access.owner) return collection === 'networks' ? checkKasy(old, withoutPartial(restoreHidden(collection, old, data))) : withoutPartial(restoreHidden(collection, old, data))
  switch (collection) {
    case 'networks':
      return checkKasy(old, withoutPartial(mergeNetwork(access, old, data)))
    case 'products':
      return withoutPartial(mergeProduct(access, old, data))
    case 'stockDocs': {
      const prices = access.purchase || data.type === 'sale' ? data.lines : restorePrices(old?.lines, data.lines)
      const restored = { ...data, lines: restoreBefore(old?.lines, prices) }
      return withoutPartial(mergeStockDoc(access, old, restored))
    }
    case 'customers':
      return withoutPartial(mergeCustomer(access, old, data))
    case 'customerMoney':
      // оплату покупця записує той, хто змінює покупців чи оформлює видаткові накладні; записану не змінюють (лише власник)
      if (old || !(access.any('customersEdit') || access.any('invoice'))) throw forbidden('Немає правила «Відвантаження»')
      return data
    case 'suppliers':
      return withoutPartial(mergeSupplier(access, old, data))
    case 'shifts':
    case 'shiftsHistory':
      // старі зміни, відкриті на пристрої (до каси на сервері): нових пристрій не створює — ні відкритих, ні закритих (аудит 2026-12-06:
      // працівник дописував «продаж» у закриті зміни й повертав за ним гроші через касу сервера)
      if (!old || data.partial || !access.has(data.storeId, 'sell') || (old && old.storeId !== data.storeId)) throw forbidden('Немає прав на касу цього магазину')
      return data
    case 'savedCarts':
      return withoutPartial(guardSavedCart(access, old, data))
    default:
      return data // кошики (свої) і гроші — за областю
  }
}

/**
 * Відкладений кошик (власник 2026-12-03): створює й змінює той, хто продає в його магазині; магазин не міняється; оплату (paid — чек,
 * яким взяли гроші) після запису не змінює й не прибирає ніхто, крім власника.
 */
function guardSavedCart(access, old, data) {
  if (!data?.storeId || !access.has(data.storeId, 'sell')) throw forbidden('Немає правила «Продавати» в цьому магазині')
  if (!old && !access.has(data.storeId, 'deferCarts')) throw forbidden('Немає правила «Відкладати чеки»')
  if (old && old.storeId !== data.storeId) throw forbidden()
  // порівнюємо поля, а не JSON-рядок: база (jsonb) міняє порядок ключів
  const paidKey = (p) => (p ? [p.receiptId, Number(p.amount), p.at, p.number ?? null, p.fiscalNumber ?? null].join('|') : '')
  if (old?.paid && paidKey(old.paid) !== paidKey(data.paid)) throw forbidden('Оплату відкладеного кошика не змінюють')
  // передоплата (order, payments) — те саме (аудит 2026-12-04): внесене лише додається, замовлення не міняють
  const payKey = (p) => [p.receiptId, Number(p.amount), p.at, p.kind ?? null].join('|')
  const was = (old?.payments ?? []).map(payKey)
  const now = (Array.isArray(data.payments) ? data.payments : []).map(payKey)
  if (was.some((k, i) => now[i] !== k)) throw forbidden('Внесене за відкладений кошик не змінюють')
  if (old?.order && JSON.stringify(orderKey(old.order)) !== JSON.stringify(orderKey(data.order))) throw forbidden('Замовлення з передоплатою не змінюють')
  return data
}

/** Замовлення з передоплатою — поля, що не міняються (порядок ключів jsonb не важить). */
const orderKey = (o) => (o ? [o.prepayReceiptId ?? null, Number(o.total), o.customerId ?? null] : null)

/**
 * Документ рухає залишки (прихід, списання проведено; переміщення відправлено чи прийнято) — лише в точках, що є в мережі: не в
 * архівній чи видаленій (аудит 2026-12-04; товар пішов би «в нікуди»). Чернетки й давні документи — як були.
 */
function checkLivePlaces(network, old, data) {
  if (!network || !data || old?.status === data.status) return
  const live = new Set([...(network.stores ?? []), ...(network.warehouses ?? [])].map((l) => String(l.id)))
  const moving = data.type === 'transfer' ? ['sent', 'received', 'cancelled'].includes(data.status) : data.status === 'posted'
  if (!moving) return
  const ids = data.type === 'transfer' ? (data.status === 'sent' ? [data.fromId, data.toId] : data.status === 'cancelled' ? [data.fromId] : [data.toId]) : [data.storeId]
  if (ids.some((id) => id != null && !live.has(String(id)))) throw forbidden('Цієї точки вже немає в мережі (архів чи видалено)')
}

/** Видалити запис може ця людина? Ні — FORBIDDEN. (Мережу — лише власник: server/sync.js.) */
export function guardDelete(access, collection, old) {
  if (collection === 'receipts' || (collection === 'shifts' || collection === 'shiftsHistory') && old?.runtime === 'server') throw forbidden('Зміни й чеки каси змінює лише сервер')
  // товар уже списали з відправника — видалення загубило б його; і власнику: лише «Прийняти» чи «Скасувати переміщення»
  if (collection === 'stockDocs' && old?.type === 'transfer' && old.status === 'sent') throw forbidden(`Спершу прийміть або скасуйте переміщення № ${old.number ?? '—'}`)
  if (access.owner) return
  const { any, has, net } = access
  const ok = {
    products: () => any('productsDelete'),
    customers: () => any('customersDelete'),
    customerMoney: () => false,
    suppliers: () => net('suppliers'),
    shifts: () => has(old.storeId, 'sell'),
    shiftsHistory: () => false,
    // оплачений відкладений кошик не видаляють (гроші вже взяли — лише повернення чека)
    // і з передоплатою — гроші внесено (лише повернення чеків і «Скасувати»)
    savedCarts: () => has(old.storeId, 'sell') && !old.paid && !(old.payments ?? []).length,
    stockDocs: () => {
      // чернетку — хто її складає; надісланий запит скасовує той, хто просив
      const list = old.type === 'transfer' && old.status === 'requested' ? [[old.toId, 'transferRequest']] : ['draft', 'request-draft'].includes(old.status) ? docStepRule(old) : null
      return Boolean(list) && list.every(([id, rule]) => has(id, rule))
    },
  }[collection]
  if (ok && !ok()) throw forbidden()
}
