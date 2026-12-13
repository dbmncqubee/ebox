/**
 * Мок-сервіс змін і чеків (ПРРО).
 *
 * Правила:
 *   - продавати можна лише при відкритій зміні; зміну відкривають на конкретній касі магазину;
 *   - на одній касі одночасно — одна зміна одного касира («Продає від імені»); зміни відкриває й веде
 *     сервер EBox, підписуючи ключем КЕП касира (lib/cash.js, server/cash.js); старі зміни, відкриті
 *     на пристрої, доживають тут до закриття;
 *   - продавати можуть власник мережі та учасники з позначкою «Каса» в цьому магазині;
 *   - каса в тестовому режимі видає тестові (нефіскальні) чеки.
 *
 * Сховище: ebox.mock.shifts — { [registrarId]: зміна }, ebox.mock.shiftsHistory — закриті зміни.
 *
 * ДПС (lib/fiscal, PRRO-DPS.md): каса в ТЕСТОВОМУ режимі реєструє документи у фіскальному сервері
 * (<TESTING>true</TESTING>): відкриття зміни, чеки, повернення, Z-звіт і закриття зміни — з
 * фіскальними номерами ДПС; без зв’язку — після згоди касира в офлайн режимі (номери офлайн сесії,
 * контрольне число), документи передаються, щойно зв’язок повернеться. Бойові каси поки — як
 * раніше, без ДПС, лише якщо FISCAL_PRODUCTION = false (lib/fiscal/receipts.js; увімкнено 2026-11-14).
 */

import { getCurrentUser, getPublicProfile, thisDevice, subscribe as subscribeAuth } from '@/lib/auth'
import { cashApi, isServerShift } from '@/lib/cash'
import { bonusFor, bonusProgramOf } from '@/lib/bonuses'
import { autoPart, groupsOf, lineCap, memberLimitOf } from '@/lib/discounts'
import { flushRecords, syncNow } from '@/lib/sync'
import { changeBonus, customerDiscountOf, customerName, getCustomer } from '@/lib/customers'
import { canSellAt, getNetworksSnapshot, hasRule, subscribe as subscribeNetworks } from '@/lib/networks'
import { applyReturn, applySale, getProductById } from '@/lib/products'
import { vatKey } from '@/lib/vat'
import { vatByCode } from '@/lib/excise'
import { prroOf } from '@/lib/prro'
import { kasaOf } from '@/lib/kasy-core'
import { roundingOf, roundOffOf } from '@/lib/rounding'
import { formatShortName } from '@/lib/user-name'
import {
  askAboutUncertain,
  checkUncertain,
  clearUncertain,
  onOfflineSent,
  register,
  stornoUncertain,
} from '@/lib/fiscal/engine'
import { checkDocument, fiscalContext, serviceCashDocument, serviceDocument, zReportDocument } from '@/lib/fiscal/receipts'
import { fiscalSumOf, modeOf, returnModeOk, returnModeText, saleWithoutDps } from '@/lib/fiscal/docs'
import { FiscalError } from '@/lib/fiscal/transport'
import { DOC } from '@/lib/fiscal/xml'
import { newPublicId } from '@/lib/ereceipt'
import { attemptFor, attemptKey, finishAttempt } from '@/lib/pay-attempts'
import { paymentParts, refundSplitOf } from '@/lib/refund-core'

import { SHIFTS_KEY } from '@/lib/mock-keys'
const HISTORY_KEY = 'ebox.mock.shiftsHistory'

export class ShiftError extends Error {
  constructor(message, { code = 'UNKNOWN' } = {}) {
    super(message)
    this.name = 'ShiftError'
    this.code = code
  }
}

/* ---------- сховище й підписка ---------- */

function readRaw(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function readJson(key, fallback) {
  try {
    return JSON.parse(readRaw(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}

const listeners = new Set()

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    throw new ShiftError('Не вдалося зберегти дані. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
  listeners.forEach((listener) => listener())
}

export function subscribe(listener) {
  listeners.add(listener)
  const unsubscribeAuth = subscribeAuth(listener)
  const unsubscribeNetworks = subscribeNetworks(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === SHIFTS_KEY || event.key === HISTORY_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    unsubscribeAuth()
    unsubscribeNetworks()
    window.removeEventListener('storage', onStorage)
  }
}

let cachedRaw = null
let cachedShifts = {}

/** Відкриті зміни: { [registrarId]: { id, number, registrarId, networkId, storeId, mode, openedAt, openedBy, cashierName, receipts } }. */
export function getShiftsSnapshot() {
  const raw = readRaw(SHIFTS_KEY)
  if (raw !== cachedRaw) {
    cachedShifts = readJson(SHIFTS_KEY, {})
    cachedRaw = raw
  }
  return cachedShifts
}

/* ---------- перевірки ---------- */

function newId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/** Каса магазину (lib/kasy-core.js). */
function findRegistrar(networkId, storeId, registrarId) {
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  const kasa = kasaOf(network, storeId, registrarId)
  if (!kasa) throw new ShiftError('Касу не знайдено в цьому магазині', { code: 'NO_REGISTRAR' })
  return kasa
}

function requireSeller(networkId, storeId) {
  const user = getCurrentUser()
  if (!user) throw new ShiftError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!canSellAt(networkId, storeId)) {
    throw new ShiftError('Ви не працюєте на касі в цьому магазині', { code: 'FORBIDDEN' })
  }
  return user
}

/* ---------- ДПС ---------- */

// офлайн чеки каси дійшли до ДПС — зняти позначку «не надіслано» з її змін (касу знову можна переносити)
onOfflineSent((registrarId) => {
  const history = readJson(HISTORY_KEY, [])
  if (history.some((s) => s.registrarId === registrarId && s.fiscal?.unsent)) {
    writeJson(
      HISTORY_KEY,
      history.map((s) => (s.registrarId === registrarId && s.fiscal?.unsent ? { ...s, fiscal: { ...s.fiscal, unsent: false } } : s))
    )
  }
})

/**
 * Номер зміни для людей і документів: каса в ДПС — номер, який ДПС присвоїла документу «Відкриття
 * зміни» (за специфікацією ДПС це і є номер зміни; офлайн — офлайн фіскальний номер); без ДПС —
 * лічильник EBox по касі.
 */
export function shiftNumberOf(shift) {
  return shift?.fiscal?.openFiscalNumber ?? shift?.number ?? ''
}

/** Змінити відкриту зміну каси (стара зміна на пристрої: службові операції). null — зміни немає. */
function updateOpenShift(registrarId, change) {
  const shifts = readJson(SHIFTS_KEY, {})
  if (!shifts[registrarId]) return null
  shifts[registrarId] = change(shifts[registrarId])
  writeJson(SHIFTS_KEY, shifts)
  return shifts[registrarId]
}

/** Дія з ДПС: помилка ДПС → ShiftError (code «DPS_…», dpsCode — код помилки сервера). */
async function fiscal(action) {
  try {
    return await action()
  } catch (error) {
    if (error instanceof FiscalError) {
      const wrapped = new ShiftError(error.message, { code: `DPS_${error.code}` })
      wrapped.dpsCode = error.dpsCode
      throw wrapped
    }
    throw error
  }
}

/** Дія каси на сервері: помилка → ShiftError (той самий код). */
async function viaServer(action) {
  try {
    return await action()
  } catch (error) {
    throw new ShiftError(error.message, { code: error.code })
  }
}

/** Сервер не прийняв ціну чи знижку (її щойно змінили) — підтягнути свіжі товари й правила, щоб кошик одразу був правильний. */
function refreshOnRefusal(error) {
  // NO_STOCK — останнє вже продав інший касир; TOO_MANY / REFUND_WAY — повернення з іншої каси, якого тут ще не видно
  if (['PRICE', 'PRODUCT', 'DISCOUNT_LIMIT', 'FORBIDDEN', 'BAD_BONUS', 'NO_STOCK', 'TOO_MANY', 'REFUND_WAY'].includes(error?.code)) syncNow()?.catch?.(() => {})
  throw error
}

/**
 * Перед оплатою карткою: чи пройде чек із цими цінами, знижками й бонусами (сервер звіряє з картками товарів). → quote для payReceipt:
 * картку списано — чек пройде, навіть якщо ціну тим часом змінили. Власнику й старій зміні на пристрої не потрібно — null.
 */
export async function quoteSale({ networkId, storeId, registrarId, lines, customerId = null, bonusPay = 0 }) {
  const shift = readJson(SHIFTS_KEY, {})[registrarId]
  if (!isServerShift(shift)) return null
  const network = getNetworksSnapshot().find((n) => n.id === networkId)
  const round = (value) => Math.round(value * 100) / 100
  const customer = customerId ? getCustomer(customerId) : null
  const { sum: manual, buyer, promo } = checkLineDiscounts(network, storeId, lines, customerDiscountOf(customer))
  const spent = round(Number(bonusPay) || 0)
  const total = round(lines.reduce((acc, l) => acc + l.price * l.quantity, 0) - manual - spent)
  const receipt = {
    type: 'sale',
    total,
    payments: { cash: 0, card: total },
    lines,
    discount: round(manual + spent),
    manualDiscount: manual,
    customerDiscount: buyer,
    ...(promo > 0 ? { promoDiscount: promo } : {}),
    ...(customer ? { customer: { id: customer.id }, bonus: { spent } } : {}),
  }
  await flushRecords([...lines.map((l) => ['products', l.productId]), ...(customer ? [['customers', customer.id]] : [])]).catch(() => {})
  const { quote } = await viaServer(() => cashApi('check', { networkId, storeId, registrarId, receipt })).catch(refreshOnRefusal)
  return quote
}

/** Реквізити каси для ДПС (null — каса не фіскалізується); помилка даних → ShiftError. */
const contextOf = (data) => fiscal(async () => fiscalContext(data))

/** Поля документа ДПС для чека / зміни. */
const fiscalFields = (result) => ({
  fiscalNumber: result.fiscalNumber,
  offline: result.offline,
  controlNumber: result.controlNumber ?? null,
  ...(result.mac ? { mac: result.mac } : {}), // офлайн — геш документа для QR (lib/receipt-print checkUrl)
  localNumber: result.localNum,
})

/**
 * Зміна на цьому пристрої? Зміна в ДПС «живе» там, де її відкрили: там нумерація документів і
 * офлайн чеки, тому продавати, повертати й закривати її можна лише там (старі зміни без deviceId — будь-де).
 */
export function isShiftHere(shift) {
  return !shift?.deviceId || shift.deviceId === thisDevice().id
}

function requireShiftHere(shift) {
  if (isShiftHere(shift)) return
  throw new ShiftError(`Зміну відкрито на іншому пристрої (${shift.deviceName || 'інший пристрій'}). Працювати з нею й закрити її можна лише там.`, {
    code: 'OTHER_DEVICE_SHIFT',
  })
}

/* ---------- зміна ---------- */

/**
 * Відкрити зміну на касі магазину. Каса працює ЛИШЕ на сервері EBox (рішення користувача 2026-11-14): у ДПС пише
 * тільки сервер, тож чеки з різних пристроїв ніколи не конфліктують. Пристрій без інтернету не продає. Старі зміни,
 * відкриті на пристрої раніше, доживають по-старому (isServerShift = false) до закриття.
 * Зміна мого касира вже відкрита — сервер приєднує до неї; ні — відкриває (ключ КЕП касира — на сервері).
 */
export async function openShift({ networkId, storeId, registrarId, moveDevice = false }) {
  requireSeller(networkId, storeId)
  findRegistrar(networkId, storeId, registrarId)
  try {
    const { shift } = await cashApi('open', { networkId, storeId, registrarId, move: moveDevice })
    return shift
  } catch (error) {
    throw new ShiftError(error.message, { code: error.code })
  }
}

/**
 * Закрити зміну (Z-звіт): зміна переходить в історію.
 * auto — закрито автоматично (налаштування «Автозакриття зміни» мережі).
 */
export async function closeShift(registrarId, { auto = false } = {}) {
  const user = getCurrentUser()
  const shifts = readJson(SHIFTS_KEY, {})
  const shift = shifts[registrarId]
  if (!shift) return
  if (isServerShift(shift)) {
    try {
      const { shift: closed } = await cashApi('close', { networkId: shift.networkId, storeId: shift.storeId, registrarId, auto })
      return closed ?? undefined
    } catch (error) {
      throw new ShiftError(error.message, { code: error.code })
    }
  }
  // чужу зміну закриває лише той, хто має правило «Закривати чужу зміну» в цьому магазині
  if (shift.openedBy !== user?.id && !hasRule(shift.networkId, shift.storeId, 'closeOthersShift')) {
    throw new ShiftError(`Закрити зміну може лише ${shift.cashierName}`, { code: 'FORBIDDEN' })
  }
  if (shift.fiscal) requireShiftHere(shift)
  // ДПС: Z-звіт і «Закриття зміни» — лише для зміни, відкритої в ДПС
  const ctx = shift.fiscal ? await contextOf(shift) : null
  let fiscalClose = {}
  if (ctx) {
    // чек без відповіді, який ДПС таки зареєструвала, — спершу вирішити (він має потрапити в Z-звіт)
    await settleUncertain(ctx, registrarId, { stopAfterAdopt: false })
    const live = readJson(SHIFTS_KEY, {})[registrarId] ?? shift
    if (!live.fiscal.zRegistered) {
      try {
        const z = await fiscal(() => register(ctx, zReportDocument(ctx, live), { kind: 'z' }))
        fiscalClose = { zRegistered: true, zFiscalNumber: z.fiscalNumber, zOffline: z.offline, zControlNumber: z.controlNumber ?? null }
      } catch (error) {
        if (error.dpsCode !== 8) throw error // 8 — Z-звіт уже зареєстровано (попередня спроба)
        fiscalClose = { zRegistered: true }
      }
      // Z-звіт є — запам’ятати, щоб повторна спроба не надсилала його вдруге
      const saved = readJson(SHIFTS_KEY, {})
      if (saved[registrarId]) writeJson(SHIFTS_KEY, { ...saved, [registrarId]: { ...saved[registrarId], fiscal: { ...saved[registrarId].fiscal, ...fiscalClose } } })
    }
    try {
      const done = await fiscal(() => register(ctx, serviceDocument(ctx, DOC.CLOSE_SHIFT), { financial: false, kind: 'close' }))
      // закрито офлайн — чеки зміни ще не в ДПС: касу не можна переносити, доки цей пристрій їх не надішле
      fiscalClose = { ...fiscalClose, closeFiscalNumber: done.fiscalNumber, closeOffline: done.offline, ...(done.offline ? { unsent: true } : {}) }
    } catch (error) {
      if (error.dpsCode !== 5) throw error // 5 — зміну в ДПС уже закрито
    }
  }
  const current = readJson(SHIFTS_KEY, {})
  const latest = current[registrarId] ?? shift
  delete current[registrarId]
  const closed = {
    ...latest,
    ...(latest.fiscal ? { fiscal: { ...latest.fiscal, ...fiscalClose } } : {}),
    closedAt: new Date().toISOString(),
    autoClosed: auto,
    ...(user ? { closedByName: formatShortName(user), closedById: user.id } : {}),
    ...(user && shift.openedBy !== user.id ? { closedBy: formatShortName(user) } : {}),
  }
  writeJson(HISTORY_KEY, [...readJson(HISTORY_KEY, []), closed])
  writeJson(SHIFTS_KEY, current)
  return closed // для Z-звіту
}

/** Частини оплати чека: { cash, card } (старі чеки — за способом оплати). */
/**
 * Скільки повернути грошима за товар на суму linesSum (за цінами чека): чек оплачено частково
 * бонусами (знижка) — гроші повертаються пропорційно сплаченому.
 */
export function refundAmount(original, linesSum) {
  const round = (value) => Math.round(value * 100) / 100
  // linesSum — сума позицій уже зі знижками на касі; база — сума чека зі знижками на касі, але до бонусів
  const base = round((original.subtotal ?? original.total) - (original.manualDiscount ?? 0))
  return base > 0 ? round((linesSum * original.total) / base) : round(linesSum)
}

/** Знижка на касі, що припадає на qty одиниць позиції sold (₴, пропорційно кількості). */
export function lineDiscountShare(sold, qty) {
  const d = Number(sold?.discount) || 0
  if (!(d > 0) || !(sold.quantity > 0)) return 0
  return Math.round(((d * qty) / sold.quantity) * 100) / 100
}

/**
 * Заокруглення готівки (Положення № 13, розд. II п. 9; монети 1, 2, 5 коп. не в обігу): сума, яку
 * платять ГОТІВКОЮ, — до 10 коп. (1–4 коп. — вниз, 5–9 — вгору). Карткою — до копійки, без заокруглення.
 */
/** Готівка до 10 коп.; on = false (мережа вимкнула заокруглення) — до копійки. */
export function roundCash(value, on = true) {
  if (!on) return Math.round(value * 100) / 100
  return Math.round(Math.round(value * 100) / 10) / 10
}

/** Чи заокруглює мережа готівку до 10 коп. — ні (власник 2026-12-04: суму чека не заокруглюємо, lib/rounding-core). */
export function cashRoundingOn(networkId) {
  return roundingOf(getNetworksSnapshot().find((n) => n.id === networkId)).cash
}

/** Частини оплати чека: { cash, card } (старі чеки — за способом оплати; lib/refund-core — та сама й на сервері). */
export const receiptParts = paymentParts

/**
 * Підсумок зміни: продажі мінус повернення (усього, готівкою, карткою — зі змішаних теж).
 * count — чеки продажу, returns — чеки повернення.
 */
/** Службові операції зміни: { in, out } — внесено й видано готівки. */
export function serviceTotals(shift) {
  const round = (value) => Math.round(value * 100) / 100
  const sum = (type) => round((shift?.service ?? []).filter((s) => s.type === type).reduce((acc, s) => acc + s.amount, 0))
  return { in: sum('in'), out: sum('out') }
}

/** Готівка в касі: продажі мінус повернення готівкою + службове внесення − службова видача. */
export function cashInDrawer(shift) {
  const service = serviceTotals(shift)
  return Math.round((shiftTotals(shift).cash + service.in - service.out) * 100) / 100
}

export function shiftTotals(shift) {
  const round = (value) => Math.round(value * 100) / 100
  const sign = (receipt) => (receipt.type === 'return' ? -1 : 1)
  let total = 0
  let cash = 0
  let card = 0
  for (const receipt of shift.receipts) {
    const parts = receiptParts(receipt)
    total += sign(receipt) * receipt.total
    cash += sign(receipt) * parts.cash
    card += sign(receipt) * parts.card
  }
  return {
    count: shift.receipts.filter((r) => r.type !== 'return').length,
    returns: shift.receipts.filter((r) => r.type === 'return').length,
    total: round(total),
    cash: round(cash),
    card: round(card),
  }
}

/** Усі чеки каси (закриті зміни + відкрита) — для наскрізної нумерації. */
function registrarReceipts(registrarId, mode) {
  return [
    ...readJson(HISTORY_KEY, []).filter((s) => s.registrarId === registrarId),
    ...Object.values(readJson(SHIFTS_KEY, {})).filter((s) => s.registrarId === registrarId),
  ]
    .filter((s) => mode === undefined || modeOf(s.mode) === modeOf(mode)) // кожен режим каси — окремо
    .flatMap((s) => [...s.receipts, ...(s.service ?? [])]) // службові чеки — у тій самій нумерації
}

/** Наступний внутрішній номер чека каси: наскрізний, окремо для тестового й бойового режимів. */
function nextReceiptNumber(registrarId, mode = readJson(SHIFTS_KEY, {})[registrarId]?.mode) {
  return registrarReceipts(registrarId, mode).reduce((max, r) => Math.max(max, Number(r.number) || 0), 0) + 1
}

/* ---------- чек ---------- */

/** «Продавець» чека: вибраний на касі (lib/sellers) або той, хто ввійшов. */
function sellerFields(sellerId) {
  const me = getCurrentUser()
  const person = sellerId && sellerId !== me?.id ? getPublicProfile(sellerId) : me
  return person ? { sellerName: formatShortName(person), sellerId: person.id } : {}
}

/**
 * Провести оплату: чек на відкритій зміні цієї каси (лише свого касира).
 * Способи: 'cash' — готівка (cash — скільки дав покупець, решта рахується);
 *          'card' — картка; 'mixed' — спершу готівка (cash), решта карткою.
 * @param {{ networkId, storeId, registrarId, method: 'cash'|'card'|'mixed', cash?: number,
 *           lines: { productId, name, sku, code, quantity, unit, price }[], customerId?: string }} data
 *   price у гривнях; discount — знижка позиції на касі (₴ на всю кількість; правило «Давати знижку», не більше
 *   дозволеного товару / групі / мережі й особистого максимуму — lib/discounts); customerId — покупець (бонусна програма мережі: бонуси нараховуються на нього);
 *   bonusPay — скільки бонусів списати в оплату (знижка: не більше залишку покупця й суми чека).
 *   Бонуси — не оплата, а списання (знижка); списали на всю суму — method 'bonus' (грошей немає). Бонуси за чек нараховуються лише
 *   на суму, сплачену грошима.
 *   card — дані оплати з банківського термінала (lib/terminal.js): у чек (receipt.card) і на друк; сума — як «Карткою».
 *   part — часткова сплата відкладеного кошика (власник 2026-12-04, PRRO-DPS.md «Часткова сплата»):
 *     { kind: 'prepay' — передоплата (amount), 'next' — ще частина (amount), 'final' — остаточний розрахунок (решта),
 *       paid — уже внесено, savedCartId, prepayReceiptId (для next / final), order — знімок замовлення з чека передоплати
 *       (для next / final: ті самі позиції, ціни й знижки — склад після передоплати не змінюють) }.
 *     Чек: total — гроші цієї частини, partPay { kind, order (уся сума замовлення), paid, … }; товар списується лише остаточним чеком.
 */
export async function payReceipt({ networkId, storeId, registrarId, method, cash = null, lines, customerId = null, bonusPay = 0, card = null, quote = null, sellerId = null, part = null, attempt = null }) {
  const user = requireSeller(networkId, storeId)
  const shifts = readJson(SHIFTS_KEY, {})
  const shift = shifts[registrarId]
  if (!shift || shift.storeId !== storeId) {
    throw new ShiftError('Спершу відкрийте зміну', { code: 'NO_SHIFT' })
  }
  // серверна зміна: чи це мій касир, перевіряє сервер (продають усі, хто від імені касира зміни)
  if (!isServerShift(shift)) {
    if (shift.openedBy !== user.id) {
      throw new ShiftError(`Зміну на цій касі відкрив ${shift.cashierName}`, { code: 'FORBIDDEN' })
    }
    requireShiftHere(shift)
  }
  if (lines.length === 0) throw new ShiftError('Кошик порожній', { code: 'EMPTY' })

  const round = (value) => Math.round(value * 100) / 100
  let subtotal = round(lines.reduce((acc, l) => acc + l.price * l.quantity, 0))
  const network = getNetworksSnapshot().find((n) => n.id === networkId)

  // покупець: його знижка (сама, понад правила магазину) і бонуси в оплату (знижка)
  const customer = customerId ? getCustomer(customerId) : null
  if (customerId && (!customer || customer.networkId !== networkId)) {
    throw new ShiftError('Покупця не знайдено', { code: 'NO_CUSTOMER' })
  }

  if (part && !['prepay', 'next', 'final'].includes(part.kind)) throw new ShiftError('Невідома часткова сплата', { code: 'BAD_PART' })
  if (part && Number(bonusPay) > 0) throw new ShiftError('Бонусами замовлення з передоплатою не оплачують', { code: 'BAD_BONUS' })
  // знижки на касі (позиції): знижка покупця + знижка касира (право, межі товару / групи / мережі, особистий максимум);
  // доплата за замовленням з передоплатою — знижки ті самі, що в чеку передоплати (їх уже перевірили тоді)
  const order = part && part.kind !== 'prepay' ? part.order : null
  if (part && part.kind !== 'prepay' && !order?.lines?.length) throw new ShiftError('Немає складу замовлення з чека передоплати', { code: 'BAD_PART' })
  // марки акцизу — лише в остаточному чеку, коли товар видають (передоплата й чергова сплата — без марок: пляшку ще не продано).
  // Марки, відскановані в кошику, лишаються у відкладеному кошику (lib/saved-carts) і йдуть в остаточний чек
  if (part && part.kind !== 'final') lines = lines.map(({ stamps: _m, stampsAnyway: _a, ...l }) => l)
  if (order) {
    const cart = lines
    lines = order.lines.map(({ stamps: old, stampsAnyway: _a, ...l }, i) => {
      if (part.kind !== 'final') return { ...l }
      // марки — з кошика столу (з відкладеного кошика); старий чек передоплати (до 2026-12-12) ніс марки сам
      const from = cart[i]?.productId === l.productId ? cart[i] : cart.find((x) => x.productId === l.productId)
      const stamps = from?.stamps?.length ? from.stamps : old
      return { ...l, ...(stamps?.length ? { stamps } : {}), ...(from?.stamps?.length && from.stampsAnyway?.length ? { stampsAnyway: from.stampsAnyway } : {}) }
    })
    subtotal = round(lines.reduce((acc, l) => acc + l.price * l.quantity, 0))
  }
  const { sum: manual, buyer: buyerDiscount, promo: promoDiscount } = order
    ? { sum: round(order.manualDiscount ?? 0), buyer: round(order.customerDiscount ?? 0), promo: round(order.promoDiscount ?? 0) }
    : checkLineDiscounts(network, storeId, lines, customerDiscountOf(customer))
  lines = lines.map((l) => {
    const d = round(Number(l.discount) || 0)
    const { discount: _d, ...rest } = l
    return d > 0 ? { ...rest, discount: d } : rest
  })
  const spent = round(Number(bonusPay) || 0)
  if (spent < 0) throw new ShiftError('Неправильна кількість бонусів', { code: 'BAD_BONUS' })
  if (spent > 0 && !customer) throw new ShiftError('Списати бонуси може лише покупець', { code: 'BAD_BONUS' })
  if (spent > 0 && !hasRule(networkId, storeId, 'bonusSpend')) throw new ShiftError('Немає правила «Списувати бонуси»', { code: 'FORBIDDEN' })
  if (spent > (customer?.bonus ?? 0)) throw new ShiftError('У покупця менше бонусів', { code: 'BAD_BONUS' })
  if (spent > round(subtotal - manual)) throw new ShiftError('Бонусів більше, ніж сума чека', { code: 'BAD_BONUS' })
  let total = round(subtotal - manual - spent)
  // часткова сплата: total — гроші цієї частини; уся сума замовлення — partPay.order
  let partPay = null
  if (part) {
    const orderTotal = order ? round(subtotal - manual) : total
    if (order && Math.abs(orderTotal - round(order.total)) > 0.001) throw new ShiftError('Сума замовлення не збігається з чеком передоплати', { code: 'BAD_PART' })
    const paid = round(Number(part.paid) || 0)
    const left = round(orderTotal - paid)
    const amount = part.kind === 'final' ? left : round(Number(part.amount) || 0)
    if (!(left > 0)) throw new ShiftError('Замовлення вже оплачено повністю', { code: 'BAD_PART' })
    if (part.kind !== 'final' && !(amount > 0 && amount < left)) {
      throw new ShiftError(amount >= left ? 'Це вся сума, що лишилась, — це вже не передоплата, а повна оплата' : 'Введіть суму передоплати', { code: 'BAD_PART' })
    }
    total = amount
    partPay = {
      kind: part.kind,
      order: orderTotal,
      paid,
      ...(part.savedCartId ? { savedCartId: String(part.savedCartId) } : {}),
      ...(part.prepayReceiptId ? { prepayReceiptId: String(part.prepayReceiptId) } : {}),
      ...(part.prepayNum ? { prepayNum: String(part.prepayNum) } : {}),
    }
  }

  let payments
  if (total === 0) {
    // списали бонуси (чи знижка) на всю суму — грошей немає
    method = 'bonus'
    payments = { cash: 0, card: 0, received: null, change: 0 }
  } else if (method === 'card') {
    payments = { cash: 0, card: total, received: null, change: 0 }
  } else if (method === 'mixed') {
    if (!(cash > 0 && cash < total)) {
      throw new ShiftError('Готівкою — більше нуля і менше суми чека', { code: 'BAD_CASH' })
    }
    // частина готівкою — кратна 10 коп., решту (до копійки) — карткою: заокруглення немає
    const cashPart = roundCash(cash, roundingOf(network).cash)
    payments = { cash: cashPart, card: round(total - cashPart), received: cashPart, change: 0 }
  } else if (method === 'cash') {
    // до сплати готівкою — заокруглено до 10 коп.; у чеку «Заокруглення» і «До сплати»
    const due = roundCash(total, roundingOf(network).cash)
    const received = cash ?? due
    if (received < due) throw new ShiftError('Недостатньо готівки', { code: 'BAD_CASH' })
    payments = { cash: due, card: 0, received: round(received), change: round(received - due), rounding: round(due - total) }
  } else {
    throw new ShiftError('Невідомий спосіб оплати', { code: 'BAD_METHOD' })
  }

  checkCardInfo(card, payments.card)

  // нараховуємо за бонусною програмою мережі — на суму, сплачену грошима
  const accrued = customer ? bonusFor(bonusProgramOf(network), total) : 0
  // платник ПДВ (ГО з ІПН): ставка кожного товару — у рядок чека (на момент продажу; lib/vat.js)
  const vatPayer = Boolean(prroOf(network)?.units.find((u) => u.storeId === storeId)?.ipn)
  if (vatPayer && partPay) throw new ShiftError('Передоплата для платника ПДВ — поки недоступна', { code: 'BAD_PART' })
  if (vatPayer) {
    // ставку, яку визначає закон за кодом УКТЗЕД (алкоголь і тютюн — 20 %, зерно — 14 %; lib/excise vatByCode fixed), — завжди її,
    // навіть якщо товар не перезберігали після зміни коду (сервер робить так само, server/cash.js lineVat); ліки 7 % — як у картці
    lines = lines.map((line) => {
      const product = getProductById(line.productId)
      const byCode = vatByCode(product?.uktzed ?? line.uktzed)
      return { ...line, vat: byCode?.fixed ? byCode.vat : vatKey(line.vat ?? product?.vat) }
    })
  }

  const server = isServerShift(shift)
  const ctx = !server && shift.fiscal ? await contextOf(shift) : null
  if (ctx) await settleUncertain(ctx, registrarId)
  const number = nextReceiptNumber(registrarId)
  const receipt = {
    // attempt — той самий id, поки чек не пройде (lib/pay-attempts): повтор після обриву — той самий чек, не другий
    id: attempt?.id ?? newId(),
    // електронний чек: секретний id для посилання / QR покупцю (lib/ereceipt)
    publicId: attempt?.publicId ?? newPublicId(),
    type: 'sale',
    number,
    // фіскальний номер видає лише ДПС (каса в ДПС — нижче); без ДПС — не вигадуємо
    fiscalNumber: null,
    mode: shift.mode,
    method,
    total,
    payments,
    lines,
    cashierName: shift.cashierName,
    // продавець — хто вибраний на касі (стіл продавця, lib/sellers); серверна каса перевіряє його й бере ім’я сама
    ...sellerFields(sellerId),
    createdAt: new Date().toISOString(),
    ...(vatPayer ? { vatPayer: true } : {}),
    ...(card ? { card } : {}),
    ...(partPay ? { partPay } : {}),
  }
  // знижка чека = знижки на касі (manualDiscount) + списані бонуси; subtotal — сума без знижок (часткова сплата — завжди: від неї
  // рахують частку повернення, refundAmount)
  if (spent > 0 || manual > 0 || partPay) {
    receipt.subtotal = subtotal
    receipt.discount = round(manual + spent)
    // manualDiscount — усі знижки позицій (акції, покупця й касира); customerDiscount — з них знижка покупця, promoDiscount — акції
    if (manual > 0) receipt.manualDiscount = manual
    if (buyerDiscount > 0) receipt.customerDiscount = buyerDiscount
    if (promoDiscount > 0) receipt.promoDiscount = promoDiscount
  }
  // тестова каса бонусів покупця не міняє (рядки бонусів у чеку є; як і сервер, server/cash.js bonusOf; аудит 2026-12-13)
  const bonusDelta = customer && !testReceipt({ mode: shift.mode }) ? round(accrued - spent) : 0
  if (customer) {
    receipt.customer = { id: customer.id, name: customerName(customer), phone: customer.phone }
    receipt.bonus = { accrued, spent, balance: customer.bonus ?? 0 }
  }
  if (server) {
    // каса на сервері: номер, ДПС (онлайн / офлайн), запис у зміну, залишки й бонуси — там; новий покупець — спершу на сервер
    await flushRecords([...lines.map((l) => ['products', l.productId]), ...(customer ? [['customers', customer.id]] : [])]).catch(() => {})
    // на робочій касі кожен чек — фіскальний (власник 2026-12-12: галочку «Фіскалізувати чек» прибрано, для перевірок — тестовий режим)
    const saved = await viaServer(() => cashApi('receipt', { networkId, storeId, registrarId, receipt, ...(quote ? { quote } : {}) })).catch(refreshOnRefusal)
    return saved.stock ? saved.receipt : finalizeReceipt(registrarId, storeId, saved.receipt, { bonusDelta, writeShift: false })
  }
  if (ctx) {
    // чек — у ДПС (онлайн або офлайн); відмова ДПС — продажу немає
    const draft = { receipt: { ...receipt }, bonusDelta, shiftId: shift.id, storeId }
    const result = await fiscal(() => register(ctx, checkDocument(ctx, receipt), { kind: 'check', draft }))
    Object.assign(receipt, fiscalFields(result), { createdAt: result.at, fiscalSum: fiscalSumOf(receipt) })
  }
  return finalizeReceipt(registrarId, storeId, receipt, { bonusDelta })
}

/**
 * Знижки позицій від каси: не від’ємні, не більші за суму позиції. Спершу — автоматична: акція чи знижка покупця, більша з них
 * (buyerPct, %; без правил і меж — lib/discounts autoPart), понад неї — знижка касира: потрібне правило «Давати знижку» і не
 * більше дозволеного (lineCap мінус автоматична частка). → { sum: усі знижки, buyer: з них знижка покупця, promo: акцій }, ₴.
 */
function checkLineDiscounts(network, storeId, lines, buyerPct = 0) {
  const round = (value) => Math.round(value * 100) / 100
  const groups = groupsOf(network)
  const products = { get: getProductById } // товар за id — з індексу (lib/products), без Map на весь каталог щоразу
  const memberLimit = memberLimitOf(network, storeId)
  const rounding = roundingOf(network)
  let sum = 0
  let buyerSum = 0
  let promoSum = 0
  for (const line of lines) {
    const full = round(Number(line.discount) || 0)
    // заокруглення ціни після знижки (правило мережі, lib/rounding-core roundOffOf) — не знижка касира: перевіряємо, що воно саме таке
    const off = round(Number(line.roundOff) || 0)
    if (off > 0 && Math.abs(roundOffOf({ gross: round(line.price * line.quantity), quantity: line.quantity, discount: round(full - off), rounding }) - off) > 0.005) {
      throw new ShiftError(`«${line.name}»: заокруглення ціни змінилось — оновіть кошик`, { code: 'BAD_DISCOUNT' })
    }
    sum += off
    const d = round(full - off)
    // ціна, введена в кошику вручну: лише з правилом, і жодна знижка на таку позицію не діє (сервер перевіряє так само)
    if (line.priceManual) {
      if (!hasRule(network.id, storeId, 'priceEdit')) throw new ShiftError('Немає правила «Змінювати ціну товару в кошику»', { code: 'FORBIDDEN' })
      if (d > 0) throw new ShiftError(`«${line.name}»: ціну змінено вручну — знижки не діють`, { code: 'DISCOUNT_LIMIT' })
    }
    if (d === 0) continue
    const gross = round(line.price * line.quantity)
    if (!(d > 0) || d > gross) throw new ShiftError(`Неправильна знижка на «${line.name}»`, { code: 'BAD_DISCOUNT' })
    const product = products.get(line.productId) ?? { id: line.productId }
    const part = autoPart({ network, product, gross, quantity: line.quantity, storeId, groups, buyerPct })
    const buyer = Math.min(d, part.auto)
    if (part.promo > 0) promoSum += buyer
    else buyerSum += buyer
    sum += d
    // лише акція чи знижка покупця — без правил і меж
    if (d - buyer < 0.005) continue
    if (!hasRule(network.id, storeId, 'discount')) throw new ShiftError('Немає правила «Давати знижку»', { code: 'FORBIDDEN' })
    // ціна закупівлі — лише гривнева (валютна без курсу тут невідома: не обмежуємо)
    const cost = product.purchaseCurrency && product.purchaseCurrency !== 'UAH' ? null : Number(product.purchasePrice) > 0 ? Number(product.purchasePrice) : null
    const { cap, blocked } = lineCap({ network, product, price: line.price, quantity: line.quantity, cost, memberLimit, groups })
    if (d - buyer > Math.max(0, cap - buyer) + 0.001) {
      throw new ShiftError(blocked ? `«${line.name}»: ${blocked.charAt(0).toLowerCase()}${blocked.slice(1)}` : `Знижка на «${line.name}» більша за дозволену (до ${cap.toFixed(2).replace('.', ',')} ₴)`, { code: 'DISCOUNT_LIMIT' })
    }
  }
  return { sum: round(sum), buyer: round(buyerSum), promo: round(promoSum) }
}

/** Дані термінала мають ту саму суму, що й «Карткою» в чеку (інакше чек не проводимо). */
function checkCardInfo(card, cardSum) {
  if (!card) return
  if (Math.abs((Number(card.amount) || 0) - (cardSum ?? 0)) > 0.001) {
    throw new ShiftError('Сума на терміналі не збігається з оплатою карткою в чеку', { code: 'CARD_MISMATCH' })
  }
}

/** Записати проведений чек (продаж або повернення) у зміну каси: бонуси покупця, залишки товару. */
function finalizeReceipt(registrarId, storeId, receipt, { bonusDelta = 0, writeShift = true } = {}) {
  if (receipt.customer?.id && receipt.bonus) {
    const balance = bonusDelta !== 0 ? changeBonus(receipt.customer.id, bonusDelta) : (getCustomer(receipt.customer.id)?.bonus ?? receipt.bonus.balance ?? 0)
    receipt.bonus = { ...receipt.bonus, balance: balance ?? 0 }
  }
  // серверна зміна — чек уже в ній (записав сервер)
  if (writeShift) {
    const fresh = readJson(SHIFTS_KEY, {})
    fresh[registrarId] = { ...fresh[registrarId], receipts: [...fresh[registrarId].receipts, receipt] }
    writeJson(SHIFTS_KEY, fresh)
  }
  if (!movesStock(receipt) || testReceipt(receipt)) return receipt
  if (receipt.type === 'return') applyReturn(storeId, receipt.lines)
  else applySale(storeId, receipt.lines)
  return receipt
}

/** Чи рухає чек товар: передоплата й чергова сплата (і їхнє повернення) — ні, товар списує остаточний чек. */
export const movesStock = (receipt) => !receipt?.partPay || receipt.partPay.kind === 'final'

/**
 * Чек тестової каси (порожній режим — теж тестовий): залишку не міняє, як і на сервері (server/stock.js testReceipt; власник
 * 2026-12-12: «на тестовом режиме просто реальное списание не происходит»).
 */
export const testReceipt = (receipt) => modeOf(receipt?.mode) === 'test'

/**
 * Чек, від офлайну для якого касир відмовився, а ДПС його все ж зареєструвала (відповідь загубилась).
 * Перевіряємо перед кожною дією каси з ДПС; знайшли — касир вирішує (вікно FiscalOfflineHost):
 *   «Провести» — чек записується в зміну з номером ДПС (товар списується, бонуси), поточна дія
 *     зупиняється (stopAfterAdopt), щоб не продати те саме вдруге;
 *   «Сторнувати» — сторно в ДПС (сума 0), далі поточна дія йде як звичайно.
 */
async function settleUncertain(ctx, registrarId, { stopAfterAdopt = true } = {}) {
  const found = await fiscal(() => checkUncertain(ctx))
  if (!found) return
  const draft = found.draft ?? null
  const shift = readJson(SHIFTS_KEY, {})[registrarId]
  const canAdopt = Boolean(draft?.receipt && shift && shift.id === draft.shiftId)
  const choice = await askAboutUncertain({ fiscalNumber: found.fiscalNumber, receipt: draft?.receipt ?? null, at: found.at, canAdopt })
  if (choice === 'adopt' && canAdopt) {
    const receipt = {
      ...draft.receipt,
      number: nextReceiptNumber(registrarId),
      fiscalNumber: found.fiscalNumber,
      offline: false,
      controlNumber: null,
      localNumber: found.localNum,
    }
    finalizeReceipt(registrarId, draft.storeId, receipt, { bonusDelta: draft.bonusDelta })
    await fiscal(() => clearUncertain(ctx))
    if (stopAfterAdopt) {
      throw new ShiftError(
        `Чек №${receipt.number} на ${Number(receipt.total).toFixed(2).replace('.', ',')} грн проведено (у ДПС № ${found.fiscalNumber}). Перевірте, чи потрібна ця дія ще раз.`,
        { code: 'UNCERTAIN_ADOPTED' }
      )
    }
    return
  }
  if (choice === 'storno') {
    const result = await fiscal(() => stornoUncertain(ctx))
    const current = readJson(SHIFTS_KEY, {})
    if (result && current[registrarId]) {
      const entry = { fiscalNumber: result.fiscalNumber, stornoOf: result.stornoOf, at: result.at, sum: draft?.receipt?.total ?? null }
      const target = current[registrarId]
      writeJson(SHIFTS_KEY, { ...current, [registrarId]: { ...target, fiscal: { ...(target.fiscal ?? {}), stornos: [...(target.fiscal?.stornos ?? []), entry] } } })
    }
    return
  }
  throw new ShiftError('Спершу вирішіть, що зробити з чеком, який ДПС зареєструвала без відповіді', { code: 'UNCERTAIN_PENDING' })
}

/* ---------- службове внесення / видача ---------- */

/**
 * Службове внесення (type 'in') або видача ('out') готівки на відкритій зміні цього касира й пристрою.
 * Видати можна не більше, ніж готівки в касі. Каса в ДПС — службовий чек (0/2, 0/4) онлайн або офлайн.
 * → запис операції в зміні: { id, type, amount, at, cashierName, mode, fiscalNumber, offline, controlNumber, localNumber, number }
 */
export async function serviceCash({ networkId, storeId, registrarId, type, amount, session = null }) {
  const user = requireSeller(networkId, storeId)
  const shift = readJson(SHIFTS_KEY, {})[registrarId]
  if (!shift || shift.storeId !== storeId) throw new ShiftError('Спершу відкрийте зміну', { code: 'NO_SHIFT' })
  if (!isServerShift(shift)) {
    if (shift.openedBy !== user.id) throw new ShiftError(`Зміну на цій касі відкрив ${shift.cashierName}`, { code: 'FORBIDDEN' })
    requireShiftHere(shift)
  }
  if (type !== 'in' && type !== 'out') throw new ShiftError('Невідома операція', { code: 'BAD_TYPE' })
  const sum = Math.round((Number(amount) || 0) * 100) / 100
  if (!(sum > 0)) throw new ShiftError('Введіть суму більше нуля', { code: 'BAD_AMOUNT' })
  // серверна зміна: та сама операція — той самий id, поки вона не пройде (як чек, lib/pay-attempts; власник 2026-12-12: «исправь
  // служебные внесения и выдача»): відповідь загубилась — «ще раз» шле той самий id, і сервер віддає вже проведену, а не другу.
  // session — мітка відкритого вікна (новий раз відкрили — нова операція, навіть на ту саму суму; аудит 2026-12-13)
  const key = isServerShift(shift) ? attemptKey({ service: shift.id, session, registrarId, type, amount: sum }) : null
  const id = key ? attemptFor(key).id : null
  const done = id ? (shift.service ?? []).find((s) => s.id === id) : null
  if (done) {
    // проведена вже дійшла синхронізацією (і готівки в касі вже менше — перевірка нижче відмовила б)
    finishAttempt(key)
    return done
  }
  if (type === 'out' && sum > cashInDrawer(shift)) {
    throw new ShiftError(`У касі лише ${cashInDrawer(shift).toFixed(2).replace('.', ',')} грн готівки`, { code: 'NOT_ENOUGH_CASH' })
  }
  if (key) {
    const saved = await viaServer(() => cashApi('service', { networkId, storeId, registrarId, op: { id, type, amount: sum } }))
    finishAttempt(key)
    return saved.op
  }
  const ctx = shift.fiscal ? await contextOf(shift) : null
  if (ctx) await settleUncertain(ctx, registrarId)
  const op = {
    id: newId(),
    type,
    amount: sum,
    number: nextReceiptNumber(registrarId),
    mode: shift.mode,
    cashierName: shift.cashierName,
    byName: formatShortName(user),
    byId: user.id,
    at: new Date().toISOString(),
    fiscalNumber: null,
  }
  if (ctx) {
    const result = await fiscal(() => register(ctx, serviceCashDocument(ctx, type, sum), { kind: 'service' }))
    Object.assign(op, fiscalFields(result), { at: result.at })
  }
  const updated = updateOpenShift(registrarId, (s) => ({ ...s, service: [...(s.service ?? []), op] }))
  if (!updated) throw new ShiftError('Зміну вже закрито', { code: 'NO_SHIFT' })
  return op
}

/* ---------- повернення ---------- */

/**
 * Усі чеки МЕРЕЖІ (відкриті й закриті зміни всіх її магазинів) разом зі зміною: [{ receipt, shift }].
 * Повернення — з будь-якого магазину мережі (один ФОП на мережу): чек продажу шукаємо по всій мережі,
 * а вже повернене рахуємо з усіх магазинів.
 */
function networkReceipts(networkId) {
  const list = [
    ...Object.values(readJson(SHIFTS_KEY, {})),
    ...readJson(HISTORY_KEY, []),
  ]
    .filter((s) => s.networkId === networkId)
    .flatMap((shift) => shift.receipts.map((receipt) => ({ receipt, shift })))
  const known = new Set(list.map((x) => x.receipt.id))
  for (const shift of foundShifts) {
    if (shift.networkId !== networkId) continue
    for (const receipt of shift.receipts) {
      if (known.has(receipt.id)) continue
      known.add(receipt.id)
      list.push({ receipt, shift })
    }
  }
  return list
}

/*
 * Чеки інших магазинів мережі продавець не бачить (права на сервері, server/access.js). Для повернення сервер знаходить
 * чек за точним номером (server/cash.js findSales); знайдене живе лише в пам’яті, поки відкрита програма.
 */
let foundShifts = []

/** Знайти на сервері чек продажу з іншого магазину мережі: → [зміна лише з цим чеком і поверненнями за ним]. */
export async function findSaleElsewhere(networkId, storeId, query) {
  const { shifts } = await viaServer(() => cashApi('find-sale', { networkId, storeId, query }))
  const ids = new Set(shifts.flatMap((s) => s.receipts.map((r) => r.id)))
  foundShifts = [...foundShifts.filter((s) => !s.receipts.some((r) => ids.has(r.id))), ...shifts]
  return shifts
}

/** Повернення за чеком продажу в усій мережі (нові зверху). */
export function returnsOf(networkId, receiptId) {
  return networkReceipts(networkId)
    .filter(({ receipt }) => receipt.type === 'return' && receipt.refundOf?.receiptId === receiptId)
    .map(({ receipt }) => receipt)
}

/** Скільки вже повернуто за кожною позицією чека (у всій мережі): { [lineIndex]: кількість }. */
export function returnedQuantities(networkId, receiptId) {
  const result = {}
  for (const ret of returnsOf(networkId, receiptId)) {
    for (const line of ret.lines) result[line.lineIndex] = (result[line.lineIndex] ?? 0) + line.quantity
  }
  return result
}

/**
 * Від чого рахувати гроші повернення (як на сервері, server/cash.js checkPartReturn): звичайний чек, передоплата, чергова сплата — від
 * себе; остаточний розрахунок замовлення з передоплатою — від усього замовлення: оплата (готівка й картка), сума й нараховані бонуси
 * всіх його частин разом (без частин, повернених до остаточного). Отже повернути можна не більше внесеного за все замовлення і тими
 * самими способами, якими платили частини.
 */
export function refundBaseOf(networkId, receipt) {
  if (receipt?.partPay?.kind !== 'final') return receipt
  const cartId = receipt.partPay.savedCartId
  const all = cartId ? networkReceipts(networkId).map((x) => x.receipt).filter((r) => r.partPay?.savedCartId === cartId) : []
  const backed = new Set(all.filter((r) => r.type === 'return' && r.refundOf?.receiptId !== receipt.id).map((r) => r.refundOf?.receiptId))
  const parts = [receipt, ...all.filter((r) => r.type === 'sale' && r.id !== receipt.id && r.partPay && !backed.has(r.id))]
  const sum = (f) => Math.round(parts.reduce((acc, r) => acc + (Number(f(r)) || 0), 0) * 100) / 100
  return {
    ...receipt,
    total: sum((r) => r.total),
    payments: { cash: sum((r) => paymentParts(r).cash), card: sum((r) => paymentParts(r).card) },
    ...(receipt.bonus ? { bonus: { ...receipt.bonus, accrued: sum((r) => r.bonus?.accrued) } } : {}),
  }
}

/**
 * Як виплатити повернення: тим самим способом, що й оплата. Змішана — спершу на картку
 * (скільки ще не повернуто з карткової частини), решта — готівкою. → { cash, card }
 */
export function refundSplit(networkId, original, amount) {
  // та сама функція (lib/refund-core) на сервері звіряє чек повернення: інакше продавець міг би видати собі з каси готівкою
  // гроші, сплачені карткою (власник 2026-12-12)
  return refundSplitOf(original, returnsOf(networkId, original.id), amount)
}

/**
 * Провести повернення (видатковий чек) за чеком продажу будь-якого магазину мережі.
 * Правила: відкрита зміна цього касира в ЦЬОМУ магазині; режим каси (тестова / бойова) — як у чеку продажу;
 * не більше, ніж продано мінус уже повернуто (у всій мережі); виплата тим самим способом; товар — на залишок
 * магазину, де повертають. «Продавець» видаткового чека — той, хто продав (sellerName / sellerId чека продажу),
 * навіть якщо повертає інший учасник; хто провів повернення — refundedBy.
 * @param {{ networkId, storeId, registrarId, originalId: string,
 *           lines: { lineIndex: number, quantity: number }[], reason?: string }} data
 *   card — дані повернення з банківського термінала (сума — частина «на картку»).
 */
export async function refundReceipt({ networkId, storeId, registrarId, originalId, lines, reason = '', card = null, attempt = null, checkOnly = false }) {
  const user = requireSeller(networkId, storeId)
  if (!hasRule(networkId, storeId, 'refund')) throw new ShiftError('Немає правила «Оформлювати повернення»', { code: 'FORBIDDEN' })
  const shifts = readJson(SHIFTS_KEY, {})
  const shift = shifts[registrarId]
  if (!shift || shift.storeId !== storeId) throw new ShiftError('Спершу відкрийте зміну', { code: 'NO_SHIFT' })
  const server = isServerShift(shift)
  if (!server) {
    if (shift.openedBy !== user.id) {
      throw new ShiftError(`Зміну на цій касі відкрив ${shift.cashierName}`, { code: 'FORBIDDEN' })
    }
    requireShiftHere(shift)
  }

  const found = networkReceipts(networkId).find(({ receipt }) => receipt.id === originalId)
  if (!found || found.receipt.type === 'return') {
    throw new ShiftError('Чек продажу не знайдено в цій мережі', { code: 'NOT_FOUND' })
  }
  const original = found.receipt
  if (!returnModeOk(original.mode, shift.mode)) throw new ShiftError(returnModeText(original.mode), { code: 'MODE' })
  // передоплату (чергову сплату) повертають лише поки замовлення не доплатили й не видали; після — повертають остаточний чек (усе
  // замовлення: гроші всіх частин), щоб гроші не повернули двічі
  const cartId = original.partPay?.kind !== 'final' ? original.partPay?.savedCartId : null
  if (cartId && networkReceipts(networkId).some(({ receipt }) => receipt.type === 'sale' && receipt.partPay?.kind === 'final' && receipt.partPay.savedCartId === cartId)) {
    throw new ShiftError('Замовлення вже доплачено й видано — передоплату окремо не повертають', { code: 'PART_RETURN' })
  }

  const already = returnedQuantities(networkId, originalId)
  const round = (value) => Math.round(value * 100) / 100
  const chosen = lines.filter((l) => l.quantity > 0)
  if (chosen.length === 0) throw new ShiftError('Оберіть, що повертаєте', { code: 'EMPTY' })
  const returnLines = chosen.map(({ lineIndex, quantity }) => {
    const sold = original.lines[lineIndex]
    if (!sold) throw new ShiftError('Позиції немає в чеку', { code: 'BAD_LINE' })
    const left = Math.round((sold.quantity - (already[lineIndex] ?? 0)) * 1000) / 1000
    if (quantity > left) {
      throw new ShiftError(`«${sold.name}»: можна повернути не більше ${left}`, { code: 'TOO_MANY' })
    }
    const { discount: _d, ...rest } = sold
    const share = lineDiscountShare(sold, quantity)
    return { ...rest, lineIndex, quantity, ...(share > 0 ? { discount: share } : {}) }
  })
  // передоплата повертається лише вся (скасування відкладеного кошика); остаточний чек — як звичайний (будь-які позиції)
  if (original.partPay && original.partPay.kind !== 'final' && (returnLines.length !== original.lines.length || returnLines.some((l) => l.quantity !== original.lines[l.lineIndex].quantity))) {
    throw new ShiftError('Передоплату повертають лише всю — скасуйте відкладений кошик', { code: 'PART_RETURN' })
  }
  const grossSum = round(returnLines.reduce((acc, l) => acc + l.price * l.quantity, 0))
  const manualBack = round(returnLines.reduce((acc, l) => acc + (l.discount ?? 0), 0))
  // сума позицій зі знижками на касі (те, що покупець за них заплатив до бонусів)
  const linesSum = round(grossSum - manualBack)
  // частину чека сплачено бонусами — грошима повертаємо пропорційно сплаченому; остаточний розрахунок — від усього замовлення
  const payer = refundBaseOf(networkId, original)
  const total = refundAmount(payer, linesSum)
  const split = refundSplit(networkId, payer, total)

  // продаж без ДПС (галочку знято, каса була без ДПС) — повернення теж без ДПС, у Z-звіт не входить
  const viaDps = shift.fiscal && !saleWithoutDps(original)
  const ctx = !server && viaDps ? await contextOf(shift) : null
  if (viaDps && !original.fiscalNumber) {
    // видатковий чек у ДПС посилається на фіскальний номер чека продажу (ORDERRETNUM)
    throw new ShiftError('Чек продажу не зареєстровано в ДПС (немає фіскального номера) — повернення через ДПС неможливе', {
      code: 'NO_FISCAL_ORIGINAL',
    })
  }
  checkCardInfo(card, split.card)
  if (ctx && !checkOnly) await settleUncertain(ctx, registrarId)
  const receipt = {
    id: attempt?.id ?? newId(),
    publicId: attempt?.publicId ?? newPublicId(),
    type: 'return',
    ...(card ? { card } : {}),
    number: checkOnly ? null : nextReceiptNumber(registrarId),
    // ставки ПДВ — як у чеку продажу (рядки скопійовано з нього)
    ...(original.vatPayer ? { vatPayer: true } : {}),
    // фіскальний номер видає лише ДПС (каса в ДПС — нижче); без ДПС — не вигадуємо
    fiscalNumber: null,
    mode: shift.mode,
    method: split.card > 0 && split.cash > 0 ? 'mixed' : split.card > 0 ? 'card' : 'cash',
    total,
    // готівку видаємо заокругленою до 10 коп. (як і приймаємо)
    payments: {
      cash: roundCash(split.cash, cashRoundingOn(networkId)),
      card: split.card,
      received: null,
      change: 0,
      rounding: round(roundCash(split.cash, cashRoundingOn(networkId)) - split.cash),
    },
    lines: returnLines,
    // посилання на чек продажу — обов’язкове для видаткового чека (фіскальний номер)
    refundOf: { receiptId: original.id, number: original.number, fiscalNumber: original.fiscalNumber ?? null, storeId: found.shift.storeId },
    reason: String(reason ?? '').trim().slice(0, 300),
    // повернення передоплати — та сама часткова сплата (PARTPAYTYPE і сума замовлення, як у чеку, що повертають)
    ...(original.partPay ? { partPay: { ...original.partPay } } : {}),
    cashierName: shift.cashierName,
    // «Продавець» — той, хто продав; хто повертає — refundedBy
    ...(original.sellerName ? { sellerName: original.sellerName } : getCurrentUser() ? { sellerName: formatShortName(getCurrentUser()) } : {}),
    ...(original.sellerId ? { sellerId: original.sellerId } : {}),
    refundedBy: formatShortName(user),
    refundedById: user.id,
    createdAt: new Date().toISOString(),
  }
  // бонуси: нараховані за повернений товар — списуємо, сплачені ним — повертаємо покупцю (частки)
  let bonusDelta = 0
  if (original.customer?.id) {
    const subtotal = round((original.subtotal ?? original.total) - (original.manualDiscount ?? 0))
    const share = subtotal > 0 ? linesSum / subtotal : 0
    const withdrawn = round((payer.bonus?.accrued ?? 0) * share)
    const restored = round((original.bonus?.spent ?? 0) * share)
    // тестова каса бонусів не міняє (повернення тестового чека — теж)
    bonusDelta = testReceipt({ mode: shift.mode }) ? 0 : round(restored - withdrawn)
    receipt.customer = original.customer
    receipt.bonus = { withdrawn, restored, balance: getCustomer(original.customer.id)?.bonus ?? 0 }
  }
  // знижки (на касі й бонусами): сума позицій без знижок → знижка → до повернення
  if (round(grossSum - total) > 0) {
    receipt.subtotal = grossSum
    receipt.discount = round(grossSum - total)
    if (manualBack > 0) receipt.manualDiscount = manualBack
  }
  if (checkOnly) {
    // перевірка ПЕРЕД терміналом (повернення на картку; аудит 2026-12-13): серверна каса — ті самі перевірки сервера під тими самими
    // замками (кількість, спосіб виплати, режим), що й сам чек; каса на пристрої — досить перевірок вище. Нічого не проводимо.
    // → { ok, done? } (done — це повернення вже проведено: відповідь загубилась; на термінал удруге не йдемо)
    if (server) return viaServer(() => cashApi('check', { networkId, storeId, registrarId, receipt })).catch(refreshOnRefusal)
    return { ok: true }
  }
  if (server) {
    const saved = await viaServer(() => cashApi('receipt', { networkId, storeId, registrarId, receipt }))
    return saved.stock ? saved.receipt : finalizeReceipt(registrarId, storeId, saved.receipt, { bonusDelta, writeShift: false })
  }
  if (shift.fiscal && !viaDps) receipt.nofiscal = true
  if (ctx) {
    // видатковий чек — у ДПС (онлайн або офлайн); відмова ДПС — повернення немає (і бонуси не змінюються)
    const draft = { receipt: { ...receipt }, bonusDelta, shiftId: shift.id, storeId }
    const result = await fiscal(() => register(ctx, checkDocument(ctx, receipt), { kind: 'check', draft }))
    Object.assign(receipt, fiscalFields(result), { createdAt: result.at, fiscalSum: fiscalSumOf(receipt) })
  }
  return finalizeReceipt(registrarId, storeId, receipt, { bonusDelta })
}

let cachedHistoryRaw = null
let cachedHistory = []

/** Закриті зміни (з чеками): той самий масив, поки дані не змінились. */
export function getShiftHistorySnapshot() {
  const raw = readRaw(HISTORY_KEY)
  if (raw !== cachedHistoryRaw) {
    cachedHistory = readJson(HISTORY_KEY, [])
    cachedHistoryRaw = raw
  }
  return cachedHistory
}

/**
 * Події магазину для звітів (нові зверху):
 *   { type: 'open',    at, shift }                — відкриття зміни (чека немає);
 *   { type: 'receipt', at, shift, receipt }       — продаж (чек);
 *   { type: 'return',  at, shift, receipt }       — повернення (видатковий чек);
 *   { type: 'close',   at, shift, totals, auto }  — закриття зміни (Z-звіт).
 */
export function storeEvents(storeId, openShifts, closedShifts) {
  const events = []
  const all = [...Object.values(openShifts), ...closedShifts].filter((s) => s.storeId === storeId)
  for (const shift of all) {
    events.push({ id: `${shift.id}-open`, type: 'open', at: shift.openedAt, shift })
    for (const receipt of shift.receipts) {
      events.push({
        id: receipt.id,
        type: receipt.type === 'return' ? 'return' : 'receipt',
        at: receipt.createdAt,
        shift,
        receipt,
      })
    }
    if (shift.closedAt) {
      events.push({
        id: `${shift.id}-close`,
        type: 'close',
        at: shift.closedAt,
        shift,
        totals: shiftTotals(shift),
        auto: Boolean(shift.autoClosed),
      })
    }
  }
  return events.sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

/** Події всієї мережі (як storeEvents, але всіх її магазинів) — для повернення з будь-якого магазину. */
export function networkEvents(networkId, openShifts, closedShifts) {
  const stores = new Set([...Object.values(openShifts), ...closedShifts].filter((s) => s.networkId === networkId).map((s) => s.storeId))
  return [...stores].flatMap((storeId) => storeEvents(storeId, openShifts, closedShifts)).sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

/**
 * Повернення за чеками продажу з подій магазину (storeEvents):
 * Map(id чека продажу → { receipts: чеки повернення, quantities: { [lineIndex]: кількість }, total }).
 */
export function returnsByReceipt(events) {
  const index = new Map()
  for (const event of events) {
    if (event.type !== 'return' || !event.receipt.refundOf) continue
    const key = event.receipt.refundOf.receiptId
    const entry = index.get(key) ?? { receipts: [], quantities: {}, total: 0 }
    entry.receipts.push(event.receipt)
    entry.total = Math.round((entry.total + event.receipt.total) * 100) / 100
    for (const line of event.receipt.lines) {
      entry.quantities[line.lineIndex] = (entry.quantities[line.lineIndex] ?? 0) + line.quantity
    }
    index.set(key, entry)
  }
  return index
}

/** Скільки ще можна повернути за позицією чека. */
export function leftToReturn(receipt, quantities, lineIndex) {
  const sold = receipt.lines[lineIndex]?.quantity ?? 0
  return Math.max(0, Math.round((sold - (quantities?.[lineIndex] ?? 0)) * 1000) / 1000)
}

/** 'full' — повернено все, 'partial' — частину, null — нічого. */
export function returnState(receipt, quantities) {
  if (!quantities || Object.keys(quantities).length === 0) return null
  return receipt.lines.every((_, i) => leftToReturn(receipt, quantities, i) === 0) ? 'full' : 'partial'
}
