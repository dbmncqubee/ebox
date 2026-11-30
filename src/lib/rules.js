/**
 * ПРАВИЛА учасників (ролей немає): кожна функція вмикається й вимикається окремо —
 * для кожної точки (магазину чи складу) свої правила, плюс правила на всю мережу.
 * Власник мережі має все. За замовчуванням вимкнено все, зокрема й доступ до точки.
 *
 * Зберігається: network.memberPermissions[userId] =
 *   { v: 2, network: { [rule]: true }, locations: { [locationId]: { [rule]: true, cashierId? } } }
 * outside — робоче місце (server/workplace.js): продає з пристрою не в мережі магазину — 'allow' дозволено, 'deny' заборонено,
 * немає — зі сповіщенням власнику. until (у точці) — тимчасовий доступ: після цього часу точки в людини немає.
 * Є ключ точки в locations — є доступ (бачить точку); правила всередині — що може там робити.
 * cashierId (лише магазин) — «Продає від імені»: id касира з network.prro.cashiers (ДПС) або
 * 'owner' (КЕП власника, ФОП). Чиїм ключем підписуються чеки цього учасника в цьому магазині.
 * discountLimit (лише магазин, з правилом «Давати знижку») — особистий максимум знижки, % (немає — без обмежень).
 * stockOthersMode 'have' (з тим самим правилом) — лише «є / немає», без кількості (сервер числа не віддає); немає — кількість.
 * stockOthersIds (з правилом «Бачити залишки в інших точках») — у яких саме точках мережі; немає — в усіх
 * (рішення власника 2026-11-20). Свою точку й точки, де в учасника є «Бачити товари й залишки», видно завжди.
 * stockMode 'have' (рішення власника 2026-11-26) — залишок САМОЇ точки лише «є / немає», без кількості: сервер чисел цієї точки
 * не віддає (ні в товарах, ні в касі, ні в таблиці «Уся мережа»). Не діє, якщо людина тут працює з обліком (STOCK_EXACT_RULES):
 * прихід, списання, інвентаризація й переміщення без кількості не зробити.
 */

/** «Продає від імені» власника: чеки підписує КЕП власника (ФОП). */
export const OWNER_CASHIER = 'owner'

/** Групи правил точки. kinds — для яких точок група має сенс. */
export const LOCATION_RULE_GROUPS = [
  {
    key: 'products',
    label: 'Товари',
    kinds: ['stores', 'warehouses'],
    rules: [
      { key: 'productsView', label: 'Бачити товари й залишки' },
      // places — під перемикачем вибір точок мережі (stockOthersIds; нічого не вибрано окремо — усі)
      { key: 'stockOthers', label: 'Бачити залишки в інших точках мережі', places: true },
      { key: 'purchasePrice', label: 'Бачити ціну закупівлі' },
      { key: 'productsAdd', label: 'Додавати товари' },
      { key: 'productsEdit', label: 'Змінювати товари (назва, ціни, коди, фото)' },
      { key: 'productsDelete', label: 'Видаляти товари' },
      { key: 'labelsPrint', label: 'Друкувати етикетки' },
    ],
  },
  {
    key: 'sale',
    label: 'Продаж',
    kinds: ['stores'],
    rules: [
      { key: 'sell', label: 'Продавати (відкривати й закривати свою зміну)' },
      { key: 'cartRemove', label: 'Прибирати товар з кошика й очищати кошик' },
      // limit — під перемикачем поле «Максимум, %» (discountLimit точки; порожньо — без обмежень)
      { key: 'discount', label: 'Давати знижку', limit: true },
      { key: 'refund', label: 'Оформлювати повернення' },
      { key: 'closeOthersShift', label: 'Закривати чужу зміну' },
      // для перевірок: у кошику з’являється галочка «Фіскалізувати чек» (рішення власника 2026-11-28)
      { key: 'noFiscal', label: 'Продавати без фіскалізації (для перевірок)' },
    ],
  },
  {
    key: 'customers',
    label: 'Покупці й бонуси',
    kinds: ['stores'],
    rules: [
      { key: 'customersView', label: 'Шукати покупця за телефоном і бачити його бонуси' },
      { key: 'customersCreate', label: 'Створювати нових покупців' },
      { key: 'customersEdit', label: 'Змінювати й видаляти покупців, задавати їм знижку' },
      { key: 'bonusSpend', label: 'Списувати бонуси' },
    ],
  },
  {
    key: 'stock',
    label: 'Облік',
    kinds: ['stores', 'warehouses'],
    rules: [
      { key: 'stockView', label: 'Бачити документи й «Рух товару»' },
      { key: 'receipt', label: 'Прихід' },
      { key: 'writeoff', label: 'Списання' },
      { key: 'inventory', label: 'Інвентаризація' },
      { key: 'stockPost', label: 'Проводити документи (без цього — лише чернетки)' },
      { key: 'transferSend', label: 'Переміщення: відправляти й схвалювати запити' },
      { key: 'transferReceive', label: 'Переміщення: приймати' },
      { key: 'transferRequest', label: 'Просити товар в інших точок' },
    ],
  },
  {
    key: 'receipts',
    label: 'Чеки',
    kinds: ['stores'],
    rules: [
      { key: 'reportsOwn', label: 'Бачити свої чеки й зміни' },
      { key: 'reportsAll', label: 'Бачити всі чеки й зміни' },
      { key: 'revenue', label: 'Бачити виручку й підсумки змін' },
      { key: 'reprint', label: 'Друкувати копії чеків і Z-звітів' },
    ],
  },
  {
    key: 'reports',
    label: 'Звіти',
    // сторінку «Звіти» приховано (2026-11-19) — правило лишається в даних, у вікні прав не показуємо
    hidden: true,
    kinds: ['stores'],
    rules: [{ key: 'reportsView', label: 'Бачити звіти' }],
  },
  {
    key: 'settings',
    label: 'Налаштування точки',
    kinds: ['stores', 'warehouses'],
    rules: [
      { key: 'editLocation', label: 'Змінювати назву, адресу й пов’язані точки' },
      { key: 'deleteLocation', label: 'Видаляти точку' },
    ],
  },
]

/**
 * «Лише перегляд» (працівник поза робочим часом чи призупинений — lib/networks): з його правил лишаються тільки ці,
 * усі, що змінюють дані (продаж, товари, облік, налаштування, правила мережі), вимикаються.
 */
export const VIEW_RULES = new Set(['productsView', 'stockOthers', 'purchasePrice', 'customersView', 'stockView', 'reportsOwn', 'reportsAll', 'revenue', 'reportsView'])

/** Лише правила перегляду з правил учасника (normalizeRules). */
export function viewOnlyRules(rules) {
  const locations = {}
  for (const [id, r] of Object.entries(rules.locations)) {
    locations[id] = Object.fromEntries(Object.entries(r).filter(([k]) => VIEW_RULES.has(k) || ((k === 'stockOthersIds' || k === 'stockOthersMode') && r.stockOthers) || (k === 'stockMode' && r[k] === 'have')))
  }
  // журнал дій і таблиця «Уся мережа» — лише перегляд, лишаються
  const network = Object.fromEntries(['journal', 'networkStock'].filter((k) => rules.network?.[k]).map((k) => [k, true]))
  return { v: 2, network, locations }
}

/** Правила на всю мережу. */
export const NETWORK_RULES = [
  { key: 'createStores', label: 'Створювати магазини' },
  { key: 'createWarehouses', label: 'Створювати склади' },
  // довірений (grantedRules): дає лише те, що має сам; призначає довірених лише власник
  { key: 'members', label: 'Бачити працівників і давати їм правила, які має сам' },
  { key: 'cash', label: 'Каси й касири ДПС' },
  { key: 'fops', label: 'ФОП мережі: підключати й відключати ФОП працівників, їхні доходи й ліміти' },
  { key: 'currencies', label: 'Валюти' },
  { key: 'bonuses', label: 'Бонусна програма' },
  { key: 'print', label: 'Шаблони етикеток і чеків' },
  { key: 'productGroups', label: 'Групи товарів і знижки' },
  { key: 'suppliers', label: 'Постачальники: картки, борги й оплати' },
  { key: 'finance', label: 'Фінанси: витрати й чистий прибуток' },
  { key: 'networkStock', label: 'Таблиця «Уся мережа»: залишки всіх точок' },
  { key: 'journal', label: 'Бачити журнал дій' },
]

/**
 * Вікно «Що бачить і може»: правила розділами — як пункти меню (lib/menu). start — що вмикає перемикач розділу (решту — «Детально»);
 * short — слова для підпису увімкненого розділу.
 */
export const LOCATION_SECTIONS = [
  { key: 'sale', group: 'Продаж', label: 'Каса', kinds: ['stores'], rules: ['sell', 'cartRemove', 'discount', 'closeOthersShift', 'noFiscal'], start: ['sell', 'cartRemove'] },
  { key: 'receipts', group: 'Продаж', label: 'Чеки', kinds: ['stores'], rules: ['reportsOwn', 'reportsAll', 'revenue', 'reprint', 'refund'], start: ['reportsOwn', 'reprint'] },
  { key: 'customers', group: 'Продаж', label: 'Покупці', kinds: ['stores'], rules: ['customersView', 'customersCreate', 'customersEdit', 'bonusSpend'], start: ['customersView', 'customersCreate'] },
  { key: 'products', group: 'Товар', label: 'Товари', kinds: ['stores', 'warehouses'], rules: ['productsView', 'stockOthers', 'purchasePrice', 'productsAdd', 'productsEdit', 'productsDelete', 'labelsPrint'], start: ['productsView', 'labelsPrint'] },
  { key: 'stock', group: 'Товар', label: 'Облік', kinds: ['stores', 'warehouses'], rules: ['stockView', 'receipt', 'writeoff', 'inventory', 'stockPost', 'transferSend', 'transferReceive', 'transferRequest'], start: ['stockView'] },
  { key: 'place', group: 'Точка', label: 'Налаштування точки', kinds: ['stores', 'warehouses'], rules: ['editLocation', 'deleteLocation'], start: ['editLocation'] },
]
export const NETWORK_SECTIONS = [
  { key: 'networkStock', group: 'Товар', label: 'Залишки всієї мережі', rules: ['networkStock'], start: ['networkStock'] },
  { key: 'suppliers', group: 'Гроші', label: 'Постачальники', rules: ['suppliers'], start: ['suppliers'] },
  { key: 'finance', group: 'Гроші', label: 'Фінанси', rules: ['finance'], start: ['finance'] },
  { key: 'points', group: 'Керування', label: 'Нові точки', rules: ['createStores', 'createWarehouses'], start: ['createStores', 'createWarehouses'] },
  { key: 'people', group: 'Керування', label: 'Працівники', rules: ['members'], start: ['members'] },
  { key: 'fops', group: 'Керування', label: 'ФОП мережі', rules: ['fops'], start: ['fops'] },
  { key: 'journal', group: 'Керування', label: 'Журнал', rules: ['journal'], start: ['journal'] },
  { key: 'settings', group: 'Керування', label: 'Налаштування мережі', rules: ['cash', 'currencies', 'bonuses', 'print', 'productGroups'], start: ['currencies', 'bonuses', 'print', 'productGroups'] },
]
/** Коротко про правило — для підпису розділу. */
export const RULE_SHORT = {
  sell: 'продаж', cartRemove: 'прибирати з кошика', discount: 'знижка', closeOthersShift: 'чужі зміни', noFiscal: 'без фіскалізації',
  reportsOwn: 'свої чеки', reportsAll: 'усі чеки', revenue: 'виручка', reprint: 'копії', refund: 'повернення',
  customersView: 'пошук', customersCreate: 'нові', customersEdit: 'зміни', bonusSpend: 'бонуси',
  productsView: 'перегляд', stockOthers: 'інші точки', purchasePrice: 'ціна закупівлі', productsAdd: 'додавати', productsEdit: 'змінювати', productsDelete: 'видаляти', labelsPrint: 'етикетки',
  stockView: 'перегляд', receipt: 'прихід', writeoff: 'списання', inventory: 'інвентаризація', stockPost: 'проводити', transferSend: 'відправляти', transferReceive: 'приймати', transferRequest: 'просити товар',
  editLocation: 'назва й адреса', deleteLocation: 'видаляти',
  networkStock: 'таблиця «Уся мережа» в «Товарах»', suppliers: 'картки, борги й оплати', finance: 'витрати й прибуток', createStores: 'магазини', createWarehouses: 'склади',
  members: 'давати свої правила іншим', fops: 'підключати ФОП, доходи й ліміти', journal: 'хто що зробив', cash: 'каси', currencies: 'валюти', bonuses: 'бонуси', print: 'друк', productGroups: 'групи й знижки', api: 'ключі й налаштування',
}
const RULE_BY_KEY = new Map([...LOCATION_RULE_GROUPS.flatMap((g) => g.rules), ...NETWORK_RULES].map((r) => [r.key, r]))
/** Правила розділу: [{ key, label, … }]. */
export const sectionRules = (section) => section.rules.map((key) => RULE_BY_KEY.get(key))
/** Розділи точки цього виду. */
export const sectionsFor = (kind) => LOCATION_SECTIONS.filter((s) => s.kinds.includes(kind))

/** Групи правил для точки цього виду. */
export const groupsFor = (kind) => LOCATION_RULE_GROUPS.filter((g) => g.kinds.includes(kind))

/** Усі ключі правил для точки цього виду. */
export const ruleKeysFor = (kind) => groupsFor(kind).flatMap((g) => g.rules.map((r) => r.key))

const NETWORK_KEYS = new Set(NETWORK_RULES.map((r) => r.key))
const ALL_LOCATION_KEYS = new Set(LOCATION_RULE_GROUPS.flatMap((g) => g.rules.map((r) => r.key)))

/** Правила, що відповідають старим рівням доступу (до переходу на правила). */
const LEGACY = {
  view: ['productsView', 'stockView', 'reportsOwn'],
  edit: [...ALL_LOCATION_KEYS].filter((k) => !['sell', 'cartRemove', 'discount', 'refund', 'closeOthersShift', 'noFiscal', 'bonusSpend', 'customersCreate'].includes(k)),
  cashier: ['productsView', 'labelsPrint', 'sell', 'cartRemove', 'refund', 'customersView', 'customersCreate', 'bonusSpend', 'reportsOwn', 'reprint'],
}

/**
 * «Продає від імені»: 'owner' або id касира ДПС. Коли каси вже отримано з ДПС — лише касир зі списку
 * (касира зняли з реєстрації — вибір зникає, програма попросить вибрати знову).
 */
function cleanCashierId(value, network) {
  if (typeof value !== 'string' || !value || value.length > 100) return null
  if (value === OWNER_CASHIER) return value
  const prro = network?.prro?.source === 'dps' ? network.prro : null
  if (prro && !(prro.cashiers ?? []).some((c) => String(c.id) === value)) return null
  return value
}

const onKeys = (keys, allowed) => Object.fromEntries(keys.filter((k) => allowed.has(k)).map((k) => [k, true]))

/**
 * Правила учасника в чистому вигляді. Старий формат ({ stores: { id: 'view' | 'edit' },
 * warehouses, cashier, createStores, createWarehouses }) переводиться в правила.
 * network — щоб лишити тільки існуючі точки (необов’язково).
 */
export function normalizeRules(raw, network) {
  const exists = network ? new Set([...network.stores, ...network.warehouses].map((l) => l.id)) : null
  const keep = (id) => !exists || exists.has(id)
  const isStore = (id) => !network || network.stores.some((s) => s.id === id)
  if (raw?.v === 2) {
    const locations = {}
    for (const [id, rules] of Object.entries(raw.locations ?? {})) {
      if (!keep(id) || !rules || typeof rules !== 'object') continue
      // «Дозволити на сьогодні»: час минув — доступу до точки вже немає
      const until = typeof rules.until === 'string' ? Date.parse(rules.until) : NaN
      if (until <= Date.now()) continue
      locations[id] = onKeys(Object.keys(rules).filter((k) => rules[k] === true), ALL_LOCATION_KEYS)
      if (until > Date.now()) locations[id].until = rules.until
      const cashierId = cleanCashierId(rules.cashierId, network)
      if (cashierId && isStore(id)) locations[id].cashierId = cashierId
      const limit = Number(rules.discountLimit)
      if (locations[id].discount && Number.isFinite(limit) && limit > 0 && limit < 100) locations[id].discountLimit = Math.round(limit * 100) / 100
      // залишок самої точки — лише «є / немає»
      if (rules.stockMode === 'have') locations[id].stockMode = 'have'
      // «Бачити залишки в інших точках»: лише «є / немає» чи кількість
      if (locations[id].stockOthers && rules.stockOthersMode === 'have') locations[id].stockOthersMode = 'have'
      // …лише вибрані точки (ті, що ще є, без самої точки); немає списку — усі
      if (locations[id].stockOthers && Array.isArray(rules.stockOthersIds)) {
        locations[id].stockOthersIds = [...new Set(rules.stockOthersIds.map(String))].filter((x) => x !== id && keep(x)).slice(0, 500)
      }
    }
    return {
      v: 2,
      network: onKeys(Object.keys(raw.network ?? {}).filter((k) => raw.network[k] === true), NETWORK_KEYS),
      locations,
      ...(raw.outside === 'allow' || raw.outside === 'deny' ? { outside: raw.outside } : {}),
    }
  }
  // перехід зі старих рівнів доступу
  const locations = {}
  for (const kind of ['stores', 'warehouses']) {
    for (const [id, level] of Object.entries(raw?.[kind] ?? {})) {
      if (!keep(id) || !LEGACY[level]) continue
      locations[id] = { ...(locations[id] ?? {}), ...onKeys(LEGACY[level], ALL_LOCATION_KEYS) }
    }
  }
  for (const [id, on] of Object.entries(raw?.cashier ?? {})) {
    if (!keep(id) || on !== true) continue
    locations[id] = { ...(locations[id] ?? {}), ...onKeys(LEGACY.cashier, ALL_LOCATION_KEYS) }
  }
  return {
    v: 2,
    network: { ...(raw?.createStores ? { createStores: true } : {}), ...(raw?.createWarehouses ? { createWarehouses: true } : {}) },
    locations,
  }
}

const OUTSIDE_RANK = { deny: 0, notify: 1, allow: 2 }
const earliest = (a, b) => (!a ? b : !b ? a : Date.parse(a) <= Date.parse(b) ? a : b)

/**
 * Довірений (правило мережі «Працівники») дає й забирає лише те, що має сам; решта правил людини лишається, як була.
 * Працівники й «від імені власника» — лише власник; правила іншого довіреного не змінює ніхто, крім власника.
 * before — правила людини зараз, after — що просять зберегти, mine — правила довіреного (усі — normalizeRules).
 */
export function grantedRules({ before, after, mine }) {
  if (before.network.members) return before
  const network = {}
  for (const key of NETWORK_KEYS) {
    const source = key !== 'members' && mine.network[key] ? after.network : before.network
    if (source[key]) network[key] = true
  }
  const locations = {}
  for (const id of new Set([...Object.keys(before.locations), ...Object.keys(after.locations)])) {
    const own = mine.locations[id]
    const was = before.locations[id]
    const want = after.locations[id]
    if (!own) {
      if (was) locations[id] = was
      continue
    }
    const rules = {}
    for (const key of ALL_LOCATION_KEYS) if ((own[key] ? want : was)?.[key]) rules[key] = true
    if (!want && !Object.keys(rules).length) continue
    // «Продає від імені»: власника — лише якщо так продає й сам довірений
    const cashier = own.sell && want ? want.cashierId : was?.cashierId
    const cashierId = cashier === OWNER_CASHIER && own.cashierId !== OWNER_CASHIER && was?.cashierId !== OWNER_CASHIER ? was?.cashierId : cashier
    if (cashierId) rules.cashierId = cashierId
    // знижка — не більша за свою (більшу, що дав власник, лишаємо)
    if (rules.discount) {
      const limits = own.discount && want && !(was?.discount && want.discountLimit === was.discountLimit) ? [want.discountLimit, own.discountLimit] : [was?.discountLimit]
      const limit = limits.filter((x) => x != null)
      if (limit.length) rules.discountLimit = Math.min(...limit)
    }
    if (rules.stockOthers) {
      const list = own.stockOthers && want ? want.stockOthersIds : was?.stockOthersIds
      const free = !own.stockOthers || !Array.isArray(own.stockOthersIds) || (was?.stockOthers && !Array.isArray(was.stockOthersIds))
      const allowed = free ? null : new Set([...own.stockOthersIds, ...(was?.stockOthers ? was.stockOthersIds : [])])
      const ids = allowed ? (Array.isArray(list) ? list.filter((x) => allowed.has(x)) : [...allowed]) : list
      if (Array.isArray(ids)) rules.stockOthersIds = ids
      // сам бачить лише «є / немає» — кількості не дасть (якщо її вже дав власник — лишаємо)
      const asked = own.stockOthers && want ? want.stockOthersMode : was?.stockOthersMode
      const had = was?.stockOthers && was.stockOthersMode !== 'have'
      if (asked === 'have' || (own.stockOthers && own.stockOthersMode === 'have' && !had)) rules.stockOthersMode = 'have'
    }
    // залишок точки: сам бачить лише «є / немає» — кількості не дасть (якщо її вже дав власник — лишаємо)
    const askedMode = want ? want.stockMode : was?.stockMode
    if (askedMode === 'have' || (onlyHaveHere(own) && !(was && was.stockMode !== 'have'))) rules.stockMode = 'have'
    // свій доступ тимчасовий — і дати можна лише до того часу
    const until = was && !was.until ? want?.until : earliest(want ? want.until : was?.until, own.until)
    if (until) rules.until = until
    locations[id] = rules
  }
  const rank = (r) => OUTSIDE_RANK[r?.outside ?? 'notify']
  const outside = rank(after) <= Math.max(rank(mine), rank(before)) ? after.outside : before.outside
  return { v: 2, network, locations, ...(outside ? { outside } : {}) }
}

/** Усі правила точки цього виду (для нової точки, яку створив сам учасник). */
export const allRulesFor = (kind) => Object.fromEntries(ruleKeysFor(kind).map((k) => [k, true]))

/** Розділи точки за правилами учасника (власник бачить усе). */
export const STOCK_RULES = ['stockView', 'receipt', 'writeoff', 'inventory', 'transferSend', 'transferReceive', 'transferRequest']
/** З цими правилами людина працює з обліком точки — їй потрібна точна кількість («є / немає», stockMode, не діє). */
export const STOCK_EXACT_RULES = [...STOCK_RULES, 'stockPost']
/** Залишок своєї точки бачить кожен, хто в ній щось робить із товаром (так само server/access.js). */
export const STOCK_HERE_RULES = ['productsView', 'sell', 'refund', 'productsAdd', 'productsEdit', 'labelsPrint', ...STOCK_EXACT_RULES]
/** Правила точки rules: залишок тут лише «є / немає» (stockMode 'have' і жодного правила обліку). */
export const onlyHaveHere = (rules) => Boolean(rules?.stockMode === 'have' && !STOCK_EXACT_RULES.some((key) => rules[key]))
/** Сторінка «Чеки»: будь-яке з цих правил відкриває її. */
export const RECEIPT_RULES = ['reportsOwn', 'reportsAll', 'revenue', 'reprint', 'refund']

/**
 * Швидкі набори правил точки. Ролей немає: набір лише проставляє галочки (замінює правила точки),
 * далі будь-яке правило можна змінити окремо. kinds — для яких точок набір має сенс.
 */
export const RULE_PRESETS = [
  {
    key: 'seller',
    label: 'Продавець',
    kinds: ['stores'],
    rules: ['productsView', 'labelsPrint', 'sell', 'cartRemove', 'refund', 'customersView', 'customersCreate', 'bonusSpend', 'reportsOwn', 'reprint'],
  },
  {
    key: 'keeper',
    label: 'Комірник',
    kinds: ['stores', 'warehouses'],
    rules: [
      'productsView', 'purchasePrice', 'productsAdd', 'productsEdit', 'labelsPrint',
      'stockView', 'receipt', 'writeoff', 'inventory', 'stockPost', 'transferSend', 'transferReceive', 'transferRequest',
    ],
  },
  {
    key: 'admin',
    label: 'Адміністратор',
    kinds: ['stores', 'warehouses'],
    // усе в точці, крім видалення самої точки
    rules: [...ALL_LOCATION_KEYS].filter((k) => k !== 'deleteLocation'),
  },
  {
    key: 'accountant',
    label: 'Бухгалтер',
    kinds: ['stores', 'warehouses'],
    rules: ['productsView', 'stockOthers', 'purchasePrice', 'stockView', 'reportsOwn', 'reportsAll', 'revenue', 'reprint', 'reportsView'],
  },
]

/*
 * Ролі мережі (рішення власника 2026-11-29: «Керувати ролями» на сторінці «Працівники»). Базові — RULE_PRESETS: назву й галочки
 * можна змінити й «Скинути до стандартних», видалити — ні. Свої — додати, змінити, видалити. Зберігається в network.roles:
 * { [key]: { label?, rules?, custom? } } (базова — лише те, що змінили). Роль, як і раніше, лише проставляє галочки (у запрошенні
 * й у «Що бачить і може»): змінили роль — правила людей лишаються їхні. Читаємо обережно: невідомі правила й порожні назви — геть.
 */
export const ROLE_LABEL_MAX = 40
const KINDS = ['stores', 'warehouses']
const cleanRoleRules = (list) => [...new Set((Array.isArray(list) ? list : []).filter((k) => ALL_LOCATION_KEYS.has(k)))]
const cleanLabel = (value) => (typeof value === 'string' ? value.trim().slice(0, ROLE_LABEL_MAX) : '')
const sameSet = (a, b) => a.length === b.length && a.every((k) => b.includes(k))

/** Ролі мережі: базові (base, changed — відрізняється від стандартної) → свої (custom) за абеткою. */
export function rolesOf(network) {
  const saved = network?.roles && typeof network.roles === 'object' ? network.roles : {}
  const base = RULE_PRESETS.map((preset) => {
    const own = saved[preset.key]
    const label = cleanLabel(own?.label) || preset.label
    const rules = Array.isArray(own?.rules) ? cleanRoleRules(own.rules) : preset.rules
    return { ...preset, rules, label, base: true, changed: label !== preset.label || !sameSet(rules, preset.rules) }
  })
  const custom = Object.entries(saved)
    .filter(([key, role]) => role?.custom && !RULE_PRESETS.some((p) => p.key === key) && cleanLabel(role.label))
    .map(([key, role]) => {
      const rules = cleanRoleRules(role.rules)
      const kinds = KINDS.filter((kind) => ruleKeysFor(kind).some((k) => rules.includes(k)))
      return { key, label: cleanLabel(role.label), rules, kinds: kinds.length ? kinds : KINDS, custom: true }
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'uk'))
  return [...base, ...custom]
}

/** Роль у форматі network.roles: базова як стандартна — нічого (null), інакше лише назва й галочки. */
export function roleToSaved(role) {
  const rules = cleanRoleRules(role.rules)
  const label = cleanLabel(role.label)
  const preset = RULE_PRESETS.find((p) => p.key === role.key)
  if (preset) return label === preset.label && sameSet(rules, preset.rules) ? null : { label: label || preset.label, rules }
  return { label, rules, custom: true }
}

/** Набори (ролі мережі) для точки цього виду; без мережі — стандартні. */
export const presetsFor = (kind, network) => rolesOf(network).filter((p) => p.kinds.includes(kind))

/** Правила набору для точки цього виду: { [rule]: true }. */
export function presetRules(preset, kind) {
  const keys = new Set(ruleKeysFor(kind))
  return Object.fromEntries(preset.rules.filter((k) => keys.has(k)).map((k) => [k, true]))
}

/** Набір (роль мережі), якому точно відповідають правила точки, або null («свої правила»). */
export function matchingPreset(rules, kind, network) {
  const on = ruleKeysFor(kind).filter((k) => rules?.[k])
  if (on.length === 0) return null
  return (
    presetsFor(kind, network).find((preset) => {
      const keys = Object.keys(presetRules(preset, kind))
      return keys.length === on.length && keys.every((k) => rules?.[k])
    }) ?? null
  )
}
