/**
 * КАСИ МАГАЗИНУ (рішення власника 2026-12-02; і для сервера, і для програми — без браузерних залежностей).
 *
 * Каса — своя в EBox, у кожного магазину: новий магазин одразу має «Каса 1», ще — «Додати касу». У каси:
 *   cashierId — касир ДПС, від чийого імені продають УСІ наші касири на цій касі ('owner' — сама організація, її ключем;
 *     id касира ДПС; null — не вибрано: продавати можна, але чеки не фіскальні). Один касир — лише на одній касі мережі;
 *   prroId — ПРРО з кабінету податкової (каса ГО магазину), без нього чек у податкову теж не йде. Один ПРРО — одна каса;
 *   terminal — банківський термінал: { deviceId, deviceName, terminalId, name, connection, host?, port } — під’єднаний до
 *     комп’ютера deviceId (lib/device-terminals.js), прив’язують у налаштуваннях магазину на тому комп’ютері;
 *   lastTerminal — той самий запис термінала, який відв’язали («Без термінала»): з телефона його можна вибрати знову
 *     (власник 2026-12-10: «на телефоне когда выбираю без терминала кнопка пропадает»).
 * Зміна — у каси (на сервері, server/cash.js): відкрита на всіх пристроях, де працює ця каса.
 *
 * Зберігається в мережі: network.cashRegisters = [{ id, storeId, name, cashierId, prroId, terminal?, lastTerminal? }].
 * Магазин, у якого записаного списку ще немає, має список «за замовчуванням» (kasyOf): відкриті каси ДПС його ГО (id і ПРРО —
 * ті самі, тож відкриті зміни й номери чеків тривають), а без них — «Каса 1» з id «local:<магазин>» (колишня «Каса без ПРРО»).
 * Касири для них — ті, кого раніше вибирали працівникам у правах («Продає від імені»), далі сама організація.
 */
import { orgOfItem, orgOfStore } from './fop-core.js'
import { normalizeRules, OWNER_CASHIER } from './rules.js'

export const LOCAL_KASA = 'local:'
export const isLocalKasa = (id) => String(id ?? '').startsWith(LOCAL_KASA)

const prroData = (network) => (network?.prro?.source === 'dps' ? network.prro : null)
const unitOf = (network, storeId) => prroData(network)?.units.find((u) => u.storeId === storeId) ?? null

/** Відкриті ПРРО (каси ДПС) ГО магазину. */
export function prroChoices(network, storeId) {
  const unit = unitOf(network, storeId)
  // taxObjectId — ГО, до якої ПРРО належить за «Запитом стану ПРРО» (server/fops.js probeAccess): інша — не в цьому магазині
  return (unit?.registrars ?? []).filter((r) => !r.closed && (!r.taxObjectId || r.taxObjectId === unit.id))
}

/**
 * Що відповіла ДПС про ПРРО ГО магазину для касира: { total, checked, allowed, error } — перевірено ПРРО, з них доступні,
 * error — повідомлення ДПС, коли перевірити не вдалося (server/fops.js probeAccess).
 */
export function prroAccessOf(network, storeId, cashierId) {
  const all = prroChoices(network, storeId)
  const known = cashierId ? all.filter((r) => typeof r.access?.[cashierId] === 'boolean') : []
  const failed = cashierId ? all.find((r) => typeof r.access?.[cashierId] !== 'boolean' && r.accessErrors?.[cashierId]) : null
  return { total: all.length, checked: known.length, allowed: known.filter((r) => r.access[cashierId]).length, error: failed?.accessErrors[cashierId] ?? null }
}

/**
 * Касир може працювати на цьому ПРРО (власник 2026-12-05: у виборі ПРРО — лише ті, до яких прив’язано ключ касира).
 * access — з «Оновити з ДПС» (server/fops.js probeAccess); false лише тоді, коли ДПС відповіла «немає доступу».
 */
export const prroAllows = (registrar, cashierId) => !cashierId || registrar?.access?.[cashierId] !== false

/** Касири ДПС організації магазину (без «самої організації»). */
export function dpsCashiersOf(network, storeId) {
  const prro = prroData(network)
  const org = orgOfStore(network, storeId)
  if (!prro || !org) return []
  return (prro.cashiers ?? []).filter((c) => orgOfItem(prro, c) === org)
}

/** Касир, що існує в цьому магазині (інакше null): 'owner' — коли в магазину є організація. */
function validCashier(network, storeId, cashierId) {
  if (!cashierId) return null
  if (cashierId === OWNER_CASHIER) return orgOfStore(network, storeId) ? OWNER_CASHIER : null
  return dpsCashiersOf(network, storeId).some((c) => String(c.id) === String(cashierId)) ? String(cashierId) : null
}

/** Касири, яких працівникам вибирали в правах у цьому магазині (старий «Продає від імені»), — по разу, у порядку людей. */
function memberCashiers(network, storeId) {
  const out = []
  for (const id of network.memberIds ?? []) {
    const chosen = normalizeRules(network.memberPermissions?.[id], network).locations[storeId]?.cashierId
    if (chosen && !out.includes(chosen)) out.push(chosen)
  }
  return out
}

/** Список кас магазину за замовчуванням (ще нічого не записано); used — ключі касирів, уже зайнятих на інших касах. */
function defaultKasy(network, storeId, used) {
  const regs = prroChoices(network, storeId)
  if (!regs.length) return [{ id: LOCAL_KASA + storeId, storeId, name: 'Каса 1', cashierId: null, prroId: null }]
  const cashiers = [...memberCashiers(network, storeId), OWNER_CASHIER].map((c) => validCashier(network, storeId, c)).filter(Boolean)
  const free = [...new Set(cashiers)].filter((c) => !used.has(cashierKey(network, storeId, c))).slice(0, regs.length)
  // касир — лише на ПРРО, де зареєстровано його ключ (prroAllows; не перевірено — теж можна)
  const pair = new Map()
  for (const c of free) {
    const reg = regs.find((r) => !pair.has(r.id) && prroAllows(r, c))
    if (!reg) continue
    pair.set(reg.id, c)
    used.add(cashierKey(network, storeId, c))
  }
  return regs.map((r, i) => ({
    id: r.id,
    storeId,
    name: r.name || `Каса ${i + 1}`,
    cashierId: pair.get(r.id) ?? null,
    prroId: r.id,
    ...(r.terminal?.deviceId ? { terminal: r.terminal } : {}),
  }))
}

/**
 * Каси магазину: [{ id, storeId, name, cashierId, prroId, terminal }] — записані або за замовчуванням. Касир чи ПРРО, яких
 * уже немає (зняли з реєстрації, закрили в ДПС), — як не вибрані.
 */
export function kasyOf(network, storeId) {
  return kasyByStore(network).get(storeId) ?? []
}

// мережа → Map(магазин → каси); один розрахунок на той самий об’єкт мережі
const computed = new WeakMap()
function kasyByStore(network) {
  if (!network || typeof network !== 'object') return new Map()
  const hit = computed.get(network)
  if (hit) return hit
  const out = new Map()
  const stores = network.stores ?? []
  const saved = (storeId) => (network.cashRegisters ?? []).filter((k) => k?.storeId === storeId)
  // спершу записані списки (їхні касири зайняті), далі — за замовчуванням, магазин за магазином
  const used = new Set()
  for (const s of stores) {
    const list = saved(s.id)
    if (!list.length) continue
    const clean = list.map((k) => clean1(network, s.id, k))
    for (const k of clean) if (k.cashierId) used.add(cashierKey(network, s.id, k.cashierId))
    out.set(s.id, clean)
  }
  for (const s of stores) if (!out.has(s.id)) out.set(s.id, defaultKasy(network, s.id, used).map((k) => clean1(network, s.id, k)))
  computed.set(network, out)
  return out
}

/**
 * Назва каси — назва її ПРРО з ДПС (як у кабінеті податкової; та сама — на чеку), власник 2026-12-06: своїх назв і
 * «Перейменувати» немає. Каса без ПРРО — «Каса N» (нефіскальна, лише щоб відрізнити).
 */
const prroTitle = (r) => String(r?.name ?? '').trim() || `ФН ${r.fiscalNumber}`

function clean1(network, storeId, k) {
  const prro = k.prroId ? prroChoices(network, storeId).find((r) => r.id === k.prroId) : null
  return {
    id: String(k.id),
    storeId,
    name: prro ? prroTitle(prro) : k.name || 'Каса',
    cashierId: validCashier(network, storeId, k.cashierId),
    prroId: prro ? prro.id : null,
    terminal: k.terminal?.deviceId ? k.terminal : null,
    lastTerminal: k.lastTerminal?.deviceId ? k.lastTerminal : null,
  }
}

/** Каса магазину за id або null. */
export const kasaOf = (network, storeId, id) => kasyOf(network, storeId).find((k) => k.id === id) ?? null

/** Каси всіх магазинів мережі. */
export const allKasy = (network) => (network?.stores ?? []).flatMap((s) => kasyOf(network, s.id))

/** ПРРО каси (каса ДПС) або null. */
export const kasaPrro = (network, kasa) => (kasa?.prroId ? prroChoices(network, kasa.storeId).find((r) => r.id === kasa.prroId) ?? null : null)

/** Ключ «того самого касира» в мережі: організація магазину для 'owner', id касира ДПС для решти. */
export function cashierKey(network, storeId, cashierId) {
  if (!cashierId) return null
  return cashierId === OWNER_CASHIER ? `owner:${orgOfStore(network, storeId) ?? ''}` : `dps:${cashierId}`
}

/** Каса мережі, де вже стоїть цей касир (крім exceptId), або null. */
export function kasaWithCashier(network, storeId, cashierId, exceptId = null) {
  const key = cashierKey(network, storeId, cashierId)
  if (!key) return null
  return allKasy(network).find((k) => k.id !== exceptId && cashierKey(network, k.storeId, k.cashierId) === key) ?? null
}

/** Каса мережі з цим ПРРО (крім exceptId) або null. */
export const kasaWithPrro = (network, prroId, exceptId = null) => (prroId ? allKasy(network).find((k) => k.id !== exceptId && k.prroId === prroId) ?? null : null)

/**
 * Режим каси для чеків: 'off' | 'test' | 'production'. Без ПРРО чи касира — 'off' (чеки не фіскальні); інакше — режим ПРРО
 * (перемикач «Вимкнена · Тестова · Робоча»).
 */
export function kasaMode(network, kasa) {
  const prro = kasaPrro(network, kasa)
  if (!prro || !kasa.cashierId) return 'off'
  return ['off', 'test', 'production'].includes(prro.mode) ? prro.mode : 'test'
}

/**
 * Перевірити список кас мережі перед записом (і сервер, і програма): касир і ПРРО — кожен лише на одній касі.
 * → текст помилки або null.
 */
export function kasyProblem(network) {
  const cashiers = new Map()
  const prros = new Map()
  for (const k of allKasy(network)) {
    const key = cashierKey(network, k.storeId, k.cashierId)
    if (key && cashiers.has(key)) return `Касир уже працює на касі «${cashiers.get(key).name}» — один касир лише на одній касі`
    if (key) cashiers.set(key, k)
    if (k.prroId && prros.has(k.prroId)) return `Цей ПРРО вже на касі «${prros.get(k.prroId).name}» — один ПРРО лише на одній касі`
    if (k.prroId) prros.set(k.prroId, k)
  }
  return null
}

/**
 * Каса без ДПС — ні зміни, ні продажу (власник 2026-12-12: «если касса не подключена с дпс сделай просто что открытие смены и
 * продажа не возможна! но можно подключить и в тестовом режиме пробывать»). Причина ('no-prro' | 'prro-off' | 'no-cashier' |
 * 'no-key') — з сервера (server/cash.js noDpsWhy); тут — текст для каси й для помилки сервера.
 */
export function noDpsParts(why, cashierName = null) {
  if (why === 'no-prro') return { title: 'Каса не підключена до ДПС', hint: 'Підключіть ПРРО в налаштуваннях каси — спробувати можна й у тестовому режимі.' }
  if (why === 'prro-off') return { title: 'ПРРО каси вимкнено', hint: 'Увімкніть робочий або тестовий режим у налаштуваннях каси.' }
  if (why === 'no-cashier') return { title: 'У каси не вибрано касира ДПС', hint: 'Виберіть касира в налаштуваннях каси.' }
  if (why === 'no-key') return { title: `Немає ключа КЕП касира${cashierName ? ` ${cashierName}` : ''}`, hint: 'Завантажте ключ у налаштуваннях.' }
  return null
}

/** Те саме одним реченням (помилка сервера, підказка в кошику). */
export function noDpsText(why, cashierName = null) {
  const parts = noDpsParts(why, cashierName)
  return parts ? `${parts.title} — продавати не можна. ${parts.hint}` : null
}
