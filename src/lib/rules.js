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
 * stockMode (до 2026-12-10: залишок САМОЇ точки лише «є / немає») прибрано (власник 2026-12-10: «отсток в этом магазине вообще
 * удали функцию в этом магазине всегда да полное количество») — у своїй точці людина бачить кількість завжди; старе поле
 * нормалізація відкидає.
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
      { key: 'productsEdit', label: 'Змінювати товари (назва, коди, фото, опис)' },
      { key: 'priceChange', label: 'Змінювати ціни продажу й робити переоцінку' },
      { key: 'productsDelete', label: 'Видаляти товари' },
      { key: 'labelsPrint', label: 'Друкувати етикетки' },
      { key: 'excelExport', label: 'Вивантажувати в Excel (товари, покупці)' },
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
      // у рядку кошика — поле ціни ліворуч від кількості; на позицію з ручною ціною не діє жодна знижка (рішення власника 2026-12-03)
      { key: 'priceEdit', label: 'Змінювати ціну товару в кошику (знижки на такий товар не діють)' },
      { key: 'refund', label: 'Оформлювати повернення' },
      { key: 'refundAll', label: 'Повертати чужі чеки (не лише свої)' },
      { key: 'closeOthersShift', label: 'Закривати чужу зміну' },
      { key: 'cashInOut', label: 'Службове внесення й видача готівки' },
      { key: 'xReport', label: 'Бачити X-звіт (підсумки зміни)' },
      { key: 'deferCarts', label: 'Відкладати чеки' },
      // «Продавати без фіскалізації» прибрано (власник 2026-12-12: для перевірок — тестовий режим каси); старе noFiscal у
      // збережених правилах normalizeRules відкидає саме — такого ключа більше немає
    ],
  },
  {
    key: 'customers',
    label: 'Покупці й бонуси',
    kinds: ['stores'],
    rules: [
      { key: 'customersView', label: 'Шукати покупця за телефоном і бачити його бонуси' },
      { key: 'customersCreate', label: 'Створювати нових покупців' },
      { key: 'customersEdit', label: 'Змінювати покупців, задавати їм знижку й умови боргу' },
      { key: 'customersDelete', label: 'Видаляти покупців' },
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
      { key: 'invoice', label: 'Відвантаження (продаж оптом, у борг)' },
      { key: 'supplierReturn', label: 'Повернення постачальнику' },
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
export const VIEW_RULES = new Set(['productsView', 'stockOthers', 'purchasePrice', 'customersView', 'stockView', 'reportsOwn', 'reportsAll', 'revenue'])

/** Лише правила перегляду з правил учасника (normalizeRules). */
export function viewOnlyRules(rules) {
  const locations = {}
  for (const [id, r] of Object.entries(rules.locations)) {
    locations[id] = Object.fromEntries(Object.entries(r).filter(([k]) => VIEW_RULES.has(k) || ((k === 'stockOthersIds' || k === 'stockOthersMode') && r.stockOthers)))
  }
  // журнал дій і таблиця «Уся мережа» — лише перегляд, лишаються
  const network = Object.fromEntries(['journal', 'networkStock'].filter((k) => rules.network?.[k]).map((k) => [k, true]))
  return { v: 2, r: RULES_REV, network, locations }
}

/** Правила на всю мережу. */
export const NETWORK_RULES = [
  { key: 'createStores', label: 'Створювати магазини' },
  { key: 'createWarehouses', label: 'Створювати склади' },
  // довірений (grantedRules): дає лише те, що має сам; призначає довірених лише власник
  { key: 'members', label: 'Бачити працівників і давати їм правила, які має сам' },
  // графік інших (не свій і не власника): змінювати й відповідати на запити вихідних і підміни (власник 2026-12-20)
  { key: 'schedule', label: 'Графік працівників: змінювати й відповідати на запити вихідних' },
  { key: 'cash', label: 'Каси й касири ДПС' },
  { key: 'currencies', label: 'Валюти' },
  { key: 'bonuses', label: 'Бонусна програма' },
  { key: 'print', label: 'Шаблони етикеток' },
  { key: 'productGroups', label: 'Групи товарів і знижки' },
  { key: 'suppliers', label: 'Постачальники: картки, борги й оплати' },
  // єдине, що відкриває працівнику «Уся мережа» в «Товарах» (власник 2026-12-16: «получить доступ ко всей сети можно только через правило»)
  { key: 'networkStock', label: 'Доступ до всієї мережі: де який товар є' },
  { key: 'journal', label: 'Бачити журнал дій' },
]

/**
 * Вікно «Що бачить і може»: правила розділами — як пункти меню (lib/menu). start — що вмикає перемикач розділу (решту — «Детально»);
 * short — слова для підпису увімкненого розділу.
 */
export const LOCATION_SECTIONS = [
  { key: 'sale', group: 'Продаж', label: 'Каса', kinds: ['stores'], rules: ['sell', 'cartRemove', 'discount', 'priceEdit', 'cashInOut', 'xReport', 'deferCarts', 'closeOthersShift'], start: ['sell', 'cartRemove', 'cashInOut', 'xReport', 'deferCarts'] },
  { key: 'receipts', group: 'Продаж', label: 'Чеки', kinds: ['stores'], rules: ['reportsOwn', 'reportsAll', 'revenue', 'reprint', 'refund', 'refundAll'], start: ['reportsOwn', 'reprint'] },
  { key: 'customers', group: 'Продаж', label: 'Покупці', kinds: ['stores'], rules: ['customersView', 'customersCreate', 'customersEdit', 'customersDelete', 'bonusSpend'], start: ['customersView', 'customersCreate'] },
  { key: 'products', group: 'Товар', label: 'Товари', kinds: ['stores', 'warehouses'], rules: ['productsView', 'stockOthers', 'purchasePrice', 'productsAdd', 'productsEdit', 'priceChange', 'productsDelete', 'labelsPrint', 'excelExport'], start: ['productsView', 'labelsPrint'] },
  { key: 'stock', group: 'Товар', label: 'Облік', kinds: ['stores', 'warehouses'], rules: ['stockView', 'receipt', 'supplierReturn', 'writeoff', 'invoice', 'inventory', 'stockPost', 'transferSend', 'transferReceive', 'transferRequest'], start: ['stockView'] },
  { key: 'place', group: 'Точка', label: 'Налаштування точки', kinds: ['stores', 'warehouses'], rules: ['editLocation', 'deleteLocation'], start: ['editLocation'] },
]
export const NETWORK_SECTIONS = [
  { key: 'networkStock', group: 'Товар', label: 'Доступ до всієї мережі', rules: ['networkStock'], start: ['networkStock'] },
  { key: 'suppliers', group: 'Гроші', label: 'Постачальники', rules: ['suppliers'], start: ['suppliers'] },
  { key: 'points', group: 'Керування', label: 'Нові точки', rules: ['createStores', 'createWarehouses'], start: ['createStores', 'createWarehouses'] },
  { key: 'people', group: 'Керування', label: 'Працівники', rules: ['members'], start: ['members'] },
  { key: 'schedule', group: 'Керування', label: 'Графік', rules: ['schedule'], start: ['schedule'] },
  { key: 'journal', group: 'Керування', label: 'Журнал', rules: ['journal'], start: ['journal'] },
  { key: 'settings', group: 'Керування', label: 'Налаштування мережі', rules: ['cash', 'currencies', 'bonuses', 'print', 'productGroups'], start: ['currencies', 'bonuses', 'print', 'productGroups'] },
]
/** Коротко про правило — для підпису розділу. */
export const RULE_SHORT = {
  sell: 'продаж', cartRemove: 'прибирати з кошика', discount: 'знижка', priceEdit: 'ціна вручну', closeOthersShift: 'чужі зміни', cashInOut: 'внесення й видача', xReport: 'X-звіт', deferCarts: 'відкладені чеки',
  reportsOwn: 'свої чеки', reportsAll: 'усі чеки', revenue: 'виручка', reprint: 'копії', refund: 'повернення', refundAll: 'чужі повернення',
  customersView: 'пошук', customersCreate: 'нові', customersEdit: 'зміни', customersDelete: 'видаляти', bonusSpend: 'бонуси',
  productsView: 'перегляд', stockOthers: 'інші точки', purchasePrice: 'ціна закупівлі', productsAdd: 'додавати', productsEdit: 'змінювати', priceChange: 'ціни', productsDelete: 'видаляти', labelsPrint: 'етикетки', excelExport: 'Excel',
  stockView: 'перегляд', receipt: 'прихід', supplierReturn: 'повернення постачальнику', writeoff: 'списання', invoice: 'відвантаження', inventory: 'інвентаризація', stockPost: 'проводити', transferSend: 'відправляти', transferReceive: 'приймати', transferRequest: 'просити товар',
  editLocation: 'назва й адреса', deleteLocation: 'видаляти',
  networkStock: 'товари й залишки всіх точок', suppliers: 'картки, борги й оплати', createStores: 'магазини', createWarehouses: 'склади',
  members: 'давати свої правила іншим', schedule: 'графік і вихідні інших', journal: 'хто що зробив', cash: 'каси', currencies: 'валюти', bonuses: 'бонуси', print: 'друк', productGroups: 'групи й знижки',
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
const KIND_KEYS = { stores: new Set(ruleKeysFor('stores')), warehouses: new Set(ruleKeysFor('warehouses')) }

/** Правила, що відповідають старим рівням доступу (до переходу на правила). */
const LEGACY = {
  view: ['productsView', 'stockView', 'reportsOwn'],
  edit: [...ALL_LOCATION_KEYS].filter((k) => !['sell', 'cartRemove', 'discount', 'priceEdit', 'refund', 'closeOthersShift', 'bonusSpend', 'customersCreate'].includes(k)),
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

/**
 * Окремі правила з 2026-12-20 (власник: «чтобы … почти каждое [действие можно включать и отключать]»): раніше їх давало ширше правило.
 * Записи до того (немає r: RULES_REV) — з тим самим правилом, щоб у людей нічого не зникло; далі — окремо.
 */
export const RULES_REV = 4
/** [ревізія, { старе правило: нові, що воно давало }] — запис ревізії r отримує всі поділи, новіші за r. */
const SPLITS = [
  [3, { sell: ['cashInOut', 'xReport', 'deferCarts'], refund: ['refundAll'], productsEdit: ['priceChange', 'excelExport'], reportsAll: ['excelExport'], customersEdit: ['customersDelete'], receipt: ['supplierReturn'] }],
  // ціну закупівлі сервер віддавав усім, хто робить прихід, списання, інвентаризацію чи переміщення — тепер лише за правилом
  // «Бачити ціну закупівлі» (власник 2026-12-20, «закрити, що видно зайве»); у тих, хто вже працює, вона лишається
  [4, { receipt: ['purchasePrice'], writeoff: ['purchasePrice'], inventory: ['purchasePrice'], transferSend: ['purchasePrice'] }],
]
const splitsAfter = (rev) => SPLITS.filter(([r]) => r > (Number(rev) || 0)).map(([, split]) => split)
/** Правила старого запису → з новими окремими (те, що людина могла й так). */
function upgradeRules(rules, rev) {
  if (!rules || typeof rules !== 'object') return rules
  const out = { ...rules }
  // «своє» поверх ролі — так само: увімкнене своє правило дає й нові окремі
  const own = out.own && typeof out.own === 'object' ? { ...out.own } : null
  for (const split of splitsAfter(rev))
    for (const [key, list] of Object.entries(split)) {
      if (out[key] === true) for (const x of list) out[x] = true
      if (own?.[key] === true) for (const x of list) own[x] = true
    }
  if (own) out.own = own
  return out
}
const upgradeList = (list, rev) => splitsAfter(rev).reduce((acc, split) => [...new Set(acc.flatMap((k) => [k, ...(split[k] ?? [])]))], list)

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
  // правила точки — лише ті, що мають сенс для її виду (магазин / склад): «Каса», «Чеки», «Покупці» на складі не діють і
  // в діалозі правил складу їх не видно й не вимкнути (старий рівень «edit» складу давав і їх — 2026-12-04)
  const keysAt = (id) => (!network ? ALL_LOCATION_KEYS : network.warehouses.some((w) => w.id === id) ? KIND_KEYS.warehouses : KIND_KEYS.stores)
  if (raw?.v === 2) {
    const locations = {}
    // РОЛЬ У ТОЧЦІ (власник 2026-12-20: «вариант Б … роль не обязательная»): role — ключ ролі мережі, own — що в людини не як у ролі
    // ({ правило: true | false }). Є роль — правила = роль ± own (змінили роль — змінилось у всіх, крім own); role: null — без ролі,
    // лише свої правила (перемикачі); role немає зовсім (записи до 2026-12-20) — роль та, з якою правила збігаються точно, або без ролі.
    // Самі правила (true) зберігаються теж — на випадок, коли роль видалили: тоді лишаються як були.
    const legacy = raw.r !== RULES_REV
    const withRole = (id, given) => {
      const rules = legacy ? upgradeRules(given, raw.r) : given
      const allowed = keysAt(id)
      const flags = onKeys(Object.keys(rules).filter((k) => rules[k] === true), allowed)
      const kind = network ? (network.warehouses.some((w) => w.id === id) ? 'warehouses' : 'stores') : null
      if (!kind) return flags
      const role = rules.role === undefined ? matchingPreset(flags, kind, network) : typeof rules.role === 'string' ? (presetsFor(kind, network).find((r) => r.key === rules.role) ?? null) : null
      if (!role) return rules.role === null ? { ...flags, role: null } : flags
      const base = presetRules(role, kind)
      const own = {}
      const asked = rules.role === undefined ? null : rules.own && typeof rules.own === 'object' ? rules.own : {}
      for (const key of allowed) {
        const want = asked && typeof asked[key] === 'boolean' ? asked[key] : asked ? Boolean(base[key]) : Boolean(flags[key])
        if (want !== Boolean(base[key])) own[key] = want
      }
      const out = { ...base }
      for (const [key, on] of Object.entries(own)) if (on) out[key] = true; else delete out[key]
      return { ...out, role: role.key, ...(Object.keys(own).length ? { own } : {}) }
    }
    const clean = (id, rules) => {
      const out = withRole(id, rules)
      const cashierId = cleanCashierId(rules.cashierId, network)
      if (cashierId && isStore(id)) out.cashierId = cashierId
      const limit = Number(rules.discountLimit)
      if (out.discount && Number.isFinite(limit) && limit > 0 && limit < 100) out.discountLimit = Math.round(limit * 100) / 100
      if (out.stockOthers && rules.stockOthersMode === 'have') out.stockOthersMode = 'have'
      if (out.stockOthers && Array.isArray(rules.stockOthersIds)) {
        out.stockOthersIds = [...new Set(rules.stockOthersIds.map(String))].filter((x) => x !== id && keep(x)).slice(0, 500)
      }
      return out
    }
    for (const [id, rules] of Object.entries(raw.locations ?? {})) {
      if (!keep(id) || !rules || typeof rules !== 'object') continue
      // «Дозволити на сьогодні» (until): час минув — лишаються правила, що були в точці до цього (keep), а немає — доступу немає
      const until = typeof rules.until === 'string' ? Date.parse(rules.until) : NaN
      const before = rules.keep && typeof rules.keep === 'object' ? rules.keep : null
      if (until <= Date.now()) {
        if (before) locations[id] = clean(id, before)
        continue
      }
      if (until > Date.now()) {
        locations[id] = clean(id, rules)
        locations[id].until = rules.until
        if (before) locations[id].keep = clean(id, before)
        continue
      }
      locations[id] = clean(id, rules)
    }
    return {
      v: 2,
      r: RULES_REV,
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
      locations[id] = { ...(locations[id] ?? {}), ...onKeys(upgradeList(LEGACY[level]), network ? KIND_KEYS[kind] : ALL_LOCATION_KEYS) }
    }
  }
  for (const [id, on] of Object.entries(raw?.cashier ?? {})) {
    if (!keep(id) || on !== true) continue
    locations[id] = { ...(locations[id] ?? {}), ...onKeys(upgradeList(LEGACY.cashier), ALL_LOCATION_KEYS) }
  }
  return {
    v: 2,
    r: RULES_REV,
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
    // свій доступ тимчасовий — і дати можна лише до того часу
    const until = was && !was.until ? want?.until : earliest(want ? want.until : was?.until, own.until)
    if (until) rules.until = until
    // роль: вийшло саме те, що просили, — роль і «своє» з запиту; як було — як було; інакше без ролі (лише перемикачі)
    const sameFlags = (x) => x && [...ALL_LOCATION_KEYS].every((k) => Boolean(rules[k]) === Boolean(x[k]))
    const from = want && 'role' in want && sameFlags(want) ? want : was && 'role' in was && sameFlags(was) ? was : null
    if (from) {
      rules.role = from.role
      if (from.own) rules.own = from.own
    } else if (want && 'role' in want) rules.role = null
    locations[id] = rules
  }
  const rank = (r) => OUTSIDE_RANK[r?.outside ?? 'notify']
  const outside = rank(after) <= Math.max(rank(mine), rank(before)) ? after.outside : before.outside
  return { v: 2, r: RULES_REV, network, locations, ...(outside ? { outside } : {}) }
}

/** Усі правила точки цього виду (для нової точки, яку створив сам учасник). */
export const allRulesFor = (kind) => Object.fromEntries(ruleKeysFor(kind).map((k) => [k, true]))

/** Розділи точки за правилами учасника (власник бачить усе). */
export const STOCK_RULES = ['stockView', 'receipt', 'supplierReturn', 'writeoff', 'invoice', 'inventory', 'transferSend', 'transferReceive', 'transferRequest']
/** З цими правилами людина працює з обліком точки. */
export const STOCK_EXACT_RULES = [...STOCK_RULES, 'stockPost']
/** Залишок своєї точки лише «є / немає» — більше не буває (stockMode прибрано 2026-12-10): у своїй точці завжди кількість. */
export const onlyHaveHere = () => false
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
    rules: ['productsView', 'labelsPrint', 'sell', 'cartRemove', 'cashInOut', 'xReport', 'deferCarts', 'refund', 'refundAll', 'customersView', 'customersCreate', 'bonusSpend', 'reportsOwn', 'reprint'],
  },
  {
    key: 'keeper',
    label: 'Комірник',
    kinds: ['stores', 'warehouses'],
    rules: [
      'productsView', 'purchasePrice', 'productsAdd', 'productsEdit', 'priceChange', 'labelsPrint', 'excelExport',
      'stockView', 'receipt', 'supplierReturn', 'writeoff', 'invoice', 'inventory', 'stockPost', 'transferSend', 'transferReceive', 'transferRequest',
    ],
  },
  {
    key: 'admin',
    label: 'Адміністратор',
    kinds: ['stores', 'warehouses'],
    // усе в точці, крім видалення самої точки й ручної ціни в кошику (її власник вмикає окремо)
    rules: [...ALL_LOCATION_KEYS].filter((k) => k !== 'deleteLocation' && k !== 'priceEdit'),
  },
  {
    key: 'accountant',
    label: 'Бухгалтер',
    kinds: ['stores', 'warehouses'],
    rules: ['productsView', 'stockOthers', 'purchasePrice', 'excelExport', 'stockView', 'reportsOwn', 'reportsAll', 'revenue', 'reprint'],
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
    const rules = Array.isArray(own?.rules) ? cleanRoleRules(own.r === RULES_REV ? own.rules : upgradeList(own.rules, own.r)) : preset.rules
    return { ...preset, rules, label, base: true, changed: label !== preset.label || !sameSet(rules, preset.rules) }
  })
  const custom = Object.entries(saved)
    .filter(([key, role]) => role?.custom && !RULE_PRESETS.some((p) => p.key === key) && cleanLabel(role.label))
    .map(([key, role]) => {
      const rules = cleanRoleRules(role.r === RULES_REV ? role.rules : upgradeList(cleanRoleRules(role.rules), role.r))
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
  if (preset) return label === preset.label && sameSet(rules, preset.rules) ? null : { label: label || preset.label, rules, r: RULES_REV }
  return { label, rules, custom: true, r: RULES_REV }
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
  const match = (on) =>
    on.length === 0
      ? null
      : (presetsFor(kind, network).find((preset) => {
          const keys = Object.keys(presetRules(preset, kind))
          return keys.length === on.length && keys.every((k) => rules?.[k])
        }) ?? null)
  const on = ruleKeysFor(kind).filter((k) => rules?.[k])
  // «бачить залишки складу свого магазину» (workplaceRules: stockOthers лише у вибраних точках) — це місце роботи, а не роль
  return match(on) ?? (rules?.stockOthers && Array.isArray(rules.stockOthersIds) ? match(on.filter((k) => k !== 'stockOthers')) : null)
}

/*
 * МІСЦЕ РОБОТИ (рішення власника 2026-12-03: «на етапі створення працівника вибирати не лише роль, а й місце … щоб бачив одразу те,
 * що пов’язане з цим магазином, а не всю мережу»). Місце — магазин разом зі своїми складами (зв’язки network.links, вкладка
 * «Склади» магазину) або окремий склад. Роль діє в магазині; на складі — та її частина, що стосується складу:
 *   роль працює з обліком (є хоч одне правило «Обліку») — людина ПРАЦЮЄ на складі: склад стає її точкою з правилами ролі;
 *   роль без обліку (продавець) — людина лише БАЧИТЬ ЗАЛИШКИ складу свого магазину: у магазині вмикається «Бачити залишки в інших
 *   точках» саме цього складу (stockOthersIds), окремою точкою склад не стає (документів і налаштувань складу не видно).
 * Нових понять у правилах немає — лише ті самі locations і stockOthersIds, тож сервер (server/access.js) нічого іншого не перевіряє.
 */

/** Склади магазину / магазини складу за зв’язками мережі: [id]. */
export function linkedPlaceIds(network, id) {
  const exists = new Set([...(network?.stores ?? []), ...(network?.warehouses ?? [])].map((l) => l.id))
  return (network?.links ?? [])
    .filter((l) => (l.storeId === id || l.warehouseId === id) && exists.has(l.storeId) && exists.has(l.warehouseId))
    .map((l) => (l.storeId === id ? l.warehouseId : l.storeId))
}

const kindIn = (network, id) => ((network?.stores ?? []).some((s) => s.id === id) ? 'stores' : (network?.warehouses ?? []).some((w) => w.id === id) ? 'warehouses' : null)
/** Роль на складі працює з обліком (документи) — тоді склад стає точкою людини; інакше — лише залишки. */
const worksAtWarehouse = (role) => Boolean(role) && STOCK_EXACT_RULES.some((key) => role.rules.includes(key))

/**
 * Правила людини за місцем роботи й роллю → { [точка]: правила } (locations).
 * placeIds — вибрані магазини й склади; role — роль мережі (rolesOf) або null («Без доступу»: точки є, правил немає).
 */
export function workplaceRules(network, placeIds, role) {
  const ids = [...new Set(placeIds)].filter((id) => kindIn(network, id))
  const stores = ids.filter((id) => kindIn(network, id) === 'stores')
  const locations = {}
  for (const id of stores) locations[id] = role ? presetRules(role, 'stores') : {}
  for (const id of ids.filter((x) => !stores.includes(x))) {
    const mine = linkedPlaceIds(network, id).filter((storeId) => stores.includes(storeId))
    if (!role || worksAtWarehouse(role) || mine.length === 0) {
      locations[id] = role ? presetRules(role, 'warehouses') : {}
      continue
    }
    // склад свого магазину без обліку: лише залишки — з магазину
    for (const storeId of mine) {
      if (!Object.keys(locations[storeId]).length) continue
      locations[storeId] = { ...locations[storeId], stockOthers: true, stockOthersIds: [...(locations[storeId].stockOthersIds ?? []), id] }
    }
  }
  return locations
}

/**
 * Місце роботи з правил людини (normalizeRules): { works: [id точок, де працює], sees: [id складів, де лише бачить залишки] }.
 * sees — склади її магазинів, названі в «Бачити залишки в інших точках» (точками людини вони не є).
 */
export function workplaceOf(network, rules) {
  const works = Object.keys(rules?.locations ?? {}).filter((id) => kindIn(network, id))
  const sees = new Set()
  for (const id of works) {
    const r = rules.locations[id]
    if (kindIn(network, id) !== 'stores' || !r.stockOthers || !Array.isArray(r.stockOthersIds)) continue
    const linked = new Set(linkedPlaceIds(network, id))
    for (const other of r.stockOthersIds) if (linked.has(other) && !works.includes(other)) sees.add(other)
  }
  return { works, sees: [...sees] }
}

/** Що людина робить у точці, коротко: розділи меню, де є хоч одне правило («Каса, Чеки, Товари»); нічого — ''. */
export function placeSummary(rules, kind) {
  return sectionsFor(kind)
    .filter((section) => section.rules.some((key) => rules?.[key]))
    .map((section) => (section.key === 'place' ? 'Налаштування' : section.label))
    .join(', ')
}
