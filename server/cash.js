/**
 * КАСА НА СЕРВЕРІ: сервер EBox — єдиний «пристрій» ПРРО для ДПС, телефони й ПК —
 * термінали. Зміна = каса магазину (src/lib/kasy-core.js; касир — у налаштуваннях каси); живе на сервері, видна й доступна всім пристроям
 * усім, хто продає на цій касі в магазині; переносу немає.
 *
 * Термінал рахує чек (ціни, оплата, бонуси — src/lib/shifts.js), сервер:
 *   перевіряє права й арифметику → номер чека (наскрізний для каси) → документ ДПС (підпис КЕП касира,
 *   онлайн або автоматично офлайн, server/fiscal/engine.js) → дописує в зміну (колекції shifts /
 *   shiftsHistory, як і раніше) → усі пристрої отримують зміну через синхронізацію.
 * Залишки (server/stock.js) і бонуси покупця змінює теж сервер — у тій самій транзакції, що й чек: пристрій їм не суддя.
 *
 * API (server/api.js): POST /api/cash/open | check | receipt | find-sale | service | close, GET /api/cash/status.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { accessOf, hideCost, receiptWithoutCost, seesStock, viewRecord } from './access.js'
import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { createFiscalEngine, offlineInfo } from './fiscal/engine.js'
import { materialFromStored, signData } from './fiscal/signer.js'
import { createPgStore } from './fiscal/store.js'
import { createTransport } from './fiscal/transport.js'
import { kepStorageReady, loadKepForSigning } from './kep.js'
import { checkPrices, costOf, lineRoundOff, listPriceOf, makeQuote, makeRefundPermit, productsOf, ratesFor, validQuote } from './pricing.js'
import { linesGross, roundingOf } from '../src/lib/rounding-core.js'
import { currentStock, draftMoves, qtyProblem, receiptMoves, receiptPlaces, returnUnstocked, saleUnstocked } from './stock.js'
import { qtyFits } from '../src/lib/units.js'
import { readRecords, writeServer, writeServerRecords } from './sync.js'
import { requireWorkplace } from './workplace.js'
import { buildHead, checkDocument, fiscalSumOf, isFiscalMode, modeOf, returnModeOk, returnModeText, saleWithoutDps, serviceCashDocument, serviceDocument, zReportDocument } from '../src/lib/fiscal/docs.js'
import { FiscalError } from '../src/lib/fiscal/errors.js'
import { DOC } from '../src/lib/fiscal/xml.js'
import { bonusFor, bonusProgramOf } from '../src/lib/bonus-core.js'
import { autoPart, groupsOf } from '../src/lib/discounts-core.js'
import { normalizeRules, OWNER_CASHIER } from '../src/lib/rules.js'
import { canBeSeller } from '../src/lib/sellers.js'
import { orgOfItem, OWNER_FOP } from '../src/lib/fop-core.js'
import { kasaMode, kasaOf, kasyOf, noDpsText } from '../src/lib/kasy-core.js'
import { formatShortName } from '../src/lib/user-name.js'
import { exciseOf, exciseProblem, normalizeStamp, uktzedDigits, vatByCode } from '../src/lib/excise.js'
import { vatKey } from '../src/lib/vat.js'
import { paymentParts, refundSplitOf } from '../src/lib/refund-core.js'
import { UNITS } from '../src/lib/units.js'
import { underLocks } from './locks.js'
import { apart, findReceipts, lastNumberOf, receiptById, receiptEntry, RECEIPTS, shiftHeaders, shiftReceipts, shiftSummary, withReceipts } from './receipts.js'
import { answered, drop as dropPending, forgottenTills, hold as holdPending, onLocalFor, pendingFor, pendingCartSales, pendingOf, pendingReturnsOf } from './cash-pending.js'

const round2 = (v) => Math.round(Number(v) * 100) / 100
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000
// ім’я людини для чека: «Прізвище І. П.» (запис користувача з бази → профіль)
const personName = (user) => formatShortName(toAccount(user))
const roundCash = (v) => Math.round(Math.round(v * 100) / 10) / 10

/* ---------- рушій ---------- */

let engine = null
function fiscalEngine() {
  if (!engine) {
    engine = createFiscalEngine({
      store: createPgStore(),
      // після перезапуску сервера каси в офлайні ще ніхто не «торкнувся» — ctx з останньої зміни цього ПРРО
      resolveContext: (registrarId) => contextForPrro(registrarId),
      onEvent: (event) => {
        console.log('[cash]', event.type, event.registrarId, event.reason ?? event.error ?? '')
      },
    })
    // фоново: каси в офлайні — передати документи, щойно ДПС відповідає
    setInterval(() => engine.tick().catch(() => {}), 60_000).unref()
    // і чеки, які ДПС прийняла, а запис чи відповідь загубились: дописати самим, не чекаючи наступної дії каси
    setInterval(() => settleForgotten().catch((error) => console.error('[cash] чернетки', error.message)), 60_000).unref()
  }
  return engine
}

/* ---------- черга дій каси (зміна — один запис, пишемо по одному) ---------- */

const queues = new Map()
function inQueue(registrarId, action) {
  const previous = queues.get(registrarId) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(action)
  queues.set(registrarId, next)
  return next
}

/*
 * Замки між касами (власник 2026-12-12: «если 2 кассира продают 1 и тот товар у которого оставалось 1 сделай чтоли очередь …
 * сделай по уму»): черга inQueue — лише своєї каси, а двоє касирів на двох касах одного магазину йдуть паралельно. Перевірка
 * («залишок є», «ще не повернуто», «бонусів досить») і запис чека — під одним замком, і він тримається й через ДПС: інакше обидва
 * пройдуть перевірку, поки перший чек ще в податковій. Другий чекає першого й бачить уже новий залишок — і отримує відмову,
 * а не мінус. Ключі: stock:<мережа>:<магазин> (продаж, коли «Продавати товар, якого немає» вимкнено), sale:<мережа>:<чек продажу>
 * (повернення), customer:<мережа>:<покупець> (списання бонусів), cart:<мережа>:<відкладений кошик>.
 * Замки — у пам’яті сервера, як і inQueue (нумерація чеків теж розрахована на одну копію сервера). Транзакційний замок Postgres
 * (pg_advisory_xact_lock / FOR UPDATE) тут не підходить: між перевіркою й записом — виклик ДПС (секунди), а запис відкриває свою
 * транзакцію (server/sync.js writeServer, під pg_advisory_xact_lock(4242)) — тримати другу транзакцію весь цей час означало б
 * тримати з’єднання й блокувати записи всієї бази (а з PGlite — ще й глухий кут). Самі замки — server/locks.js (underLocks):
 * ключ stock:… бере й документ обліку, що забирає товар (server/sync.js push).
 */

/* ---------- мережа, права, касир ---------- */


const isPerson = (network, userId) => network.ownerId === userId || (network.memberIds ?? []).includes(userId)
const rulesOf = (network, userId) => normalizeRules(network.memberPermissions?.[userId], network)

function hasRule(network, userId, storeId, rule) {
  if (network.ownerId === userId) return true
  if (!isPerson(network, userId)) return false
  return Boolean(rulesOf(network, userId).locations[storeId]?.[rule])
}

const prroOf = (network) => (network?.prro?.source === 'dps' ? network.prro : null)

/** «Каса 1» магазину без кас ДПС (колишня «Каса без ПРРО»): id «local:<магазин>» (src/lib/kasy-core.js). */
export const LOCAL_REGISTRAR = 'local:'
const isLocalRegistrar = (registrarId) => String(registrarId ?? '').startsWith(LOCAL_REGISTRAR)

/** Каса магазину (src/lib/kasy-core.js): своя в EBox; зміна — у неї (id зміни = id каси). */
function storeKasa(network, storeId, kasaId) {
  const kasa = kasaOf(network, storeId, kasaId)
  if (!kasa) throw new ApiError(404, 'Касу не знайдено в цьому магазині', { code: 'NO_REGISTRAR' })
  return kasa
}

/** ПРРО (каса ДПС) для документів податкової: { prro, unit, registrar }. */
function storePrro(network, storeId, prroId) {
  const prro = prroOf(network)
  const unit = prro?.units.find((u) => u.storeId === storeId)
  const registrar = unit?.registrars.find((r) => r.id === prroId)
  if (!unit || !registrar) throw new ApiError(404, 'ПРРО каси не знайдено в цьому магазині', { code: 'NO_REGISTRAR' })
  if (registrar.closed) throw new ApiError(409, 'ПРРО каси закрито в ДПС', { code: 'REGISTRAR_CLOSED' })
  return { prro, unit, registrar }
}

/**
 * Ключі КЕП людей мережі на сервері (організації, server/kep.js): { 'userId|taxId': { userId, taxId, owner, issuer } }.
 * Ключ підпису (signerId) — той самий рядок 'userId|taxId' (server/kep.js loadKepForSigning).
 */
async function keyDirectory(network) {
  const people = [network.ownerId, ...(network.memberIds ?? [])]
  const { rows } = await pool.query('SELECT user_id, tax_id, info FROM kep_orgs WHERE user_id = ANY($1) ORDER BY created_at, tax_id', [people])
  return Object.fromEntries(rows.map((r) => [`${r.user_id}|${r.tax_id}`, { ...(r.info ?? {}), userId: r.user_id, taxId: r.tax_id }]))
}

/** Організація магазину (код) або null: ГО без коду (старі дані) — перша організація власника. */
function storeOrg(network, storeId) {
  const prro = prroOf(network)
  const unit = prro?.units.find((u) => u.storeId === storeId)
  const org = unit ? orgOfItem(prro, unit) : null
  return org === OWNER_FOP ? null : org
}

/** Ключ власника для «сам ФОП» (cashierId 'owner'): організації магазину, а для старих даних — його перша. */
function ownerSigner(network, directory, taxId) {
  const ref = taxId ? `${network.ownerId}|${taxId}` : Object.keys(directory).find((k) => directory[k].userId === network.ownerId)
  return ref && directory[ref] ? ref : null
}

/** Ключ касира ДПС (за його РНОКПП): власника чи людини мережі. */
const cashierSigner = (directory, cashier) => Object.keys(directory).find((k) => cashier?.taxId && String(directory[k].taxId) === String(cashier.taxId)) ?? null

/** «ПЕТРЕНКО ІВАН ОЛЕКСАНДРОВИЧ» → «Петренко І. О.» */
function shortKepName(full) {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return null
  const cap = (w) => w.charAt(0).toLocaleUpperCase('uk') + w.slice(1).toLocaleLowerCase('uk')
  return [cap(parts[0]), parts.slice(1).map((p) => `${p.charAt(0).toLocaleUpperCase('uk')}.`).join(' ')].filter(Boolean).join(' ')
}

/**
 * Касир каси (рішення власника 2026-12-02: «Продає від імені» — у каси, а не в правах працівника): від його імені продають
 * усі на цій касі. Ключі КЕП — у власника (організації): 'owner' — ключ організації магазину; касир ДПС — ключ людини
 * з його РНОКПП. Без касира, без ПРРО чи без ключа на сервері — чеки не фіскальні (fiscal: false): касир у чеку — сама людина.
 * → { cashierId, signerId (чий ключ КЕП підписує: 'userId|код') | null, name, fiscal, keyMissing? }
 */
async function kasaCashier(network, kasa, user, directory = null) {
  const plain = { cashierId: 'local', signerId: null, name: user ? personName(user) : null, fiscal: false }
  if (!kasa?.prroId) return plain
  const keys = directory ?? (await keyDirectory(network))
  const own = ownCashier(network, kasa, user, keys)
  if (own && kepStorageReady) return own
  if (!kasa.cashierId) return plain
  let signerId = null
  let name = null
  if (kasa.cashierId === OWNER_CASHIER) signerId = ownerSigner(network, keys, storeOrg(network, kasa.storeId))
  else {
    const cashier = (prroOf(network)?.cashiers ?? []).find((c) => String(c.id) === kasa.cashierId)
    name = cashier?.name ?? null
    signerId = cashier ? cashierSigner(keys, cashier) : null
  }
  const info = signerId ? keys[signerId] : null
  if (!info || !kepStorageReady) return { ...plain, keyMissing: true, cashierName: name ?? shortKepName(info?.owner) ?? null }
  return { cashierId: kasa.cashierId, signerId, name: shortKepName(info.owner) ?? name, fiscal: true }
}

/**
 * Свій ключ касира (власник 2026-12-10: «ключ загружает он сам а владелец уже выбирает он будет работать на кассире Касы или
 * от своего личным … для всех касс магазин у которых будет доступ у кассира»): людина в network.ownKeySigners (вибирає лише
 * власник), її власний ключ КЕП (завантажила сама, server/kep.js) з РНОКПП касира ДПС, і ДПС не сказала, що на ПРРО каси
 * цього касира є — зміна й чеки від її імені. Інакше — касир каси, як завжди. → касир, як у kasaCashier, або null.
 */
function ownCashier(network, kasa, user, keys) {
  if (!user || !kasa?.prroId || user.id === network.ownerId) return null
  if (!(network.ownKeySigners ?? []).includes(user.id) || !(network.memberIds ?? []).includes(user.id)) return null
  const prro = prroOf(network)
  const registrar = prro?.units.flatMap((u) => u.registrars ?? []).find((r) => r.id === kasa.prroId)
  if (!registrar || registrar.closed) return null
  for (const ref of Object.keys(keys).filter((k) => keys[k].userId === user.id)) {
    const cashier = (prro.cashiers ?? []).find((c) => c.taxId && String(c.taxId) === String(keys[ref].taxId))
    // лише коли ДПС підтвердила, що касир на цьому ПРРО є (server/fops.js probeAccess / probeMemberKey): інакше зміна
    // не відкрилась би зовсім — краще касир каси
    if (!cashier || registrar.access?.[String(cashier.id)] !== true) continue
    return { cashierId: String(cashier.id), signerId: ref, name: shortKepName(keys[ref].owner) ?? cashier.name ?? personName(user), fiscal: true, own: true }
  }
  return null
}

/** Режим зміни для касира cashier (свій ключ людини — як касир каси). */
const modeFor = (network, kasa, cashier) => (cashier.fiscal ? modeOf(kasaMode(network, { ...kasa, cashierId: cashier.cashierId })) : 'off')

/** Чому каса не працює з ДПС → 'no-prro' | 'no-key' | 'no-cashier' | 'prro-off' | null (працює; текст — src/lib/kasy-core noDpsText). */
function noDpsWhy(network, kasa, cashier) {
  if (!kasa?.prroId) return 'no-prro'
  if (cashier.keyMissing) return 'no-key'
  if (!cashier.fiscal) return 'no-cashier'
  return isFiscalMode(modeFor(network, kasa, cashier)) ? null : 'prro-off'
}

/** Людина може продавати на касі магазину: правило «Продавати». → { kasa, cashier } */
async function requireSeller(network, user, storeId, kasaId) {
  if (!isPerson(network, user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
  if (!hasRule(network, user.id, storeId, 'sell')) throw new ApiError(403, 'Ви не продаєте в цьому магазині', { code: 'FORBIDDEN' })
  const kasa = storeKasa(network, storeId, kasaId)
  return { kasa, cashier: await kasaCashier(network, kasa, user) }
}

/**
 * Продавець чека продажу: той, хто ввійшов (sellerId немає чи це він), або вибраний на касі без пароля — хто може продавати
 * в цьому магазині (власник чи правило «Продавати»). Лише «хто продав»: права й касир зміни — того, хто ввійшов.
 */
async function sellerOf(network, user, storeId, sellerId) {
  if (!sellerId || sellerId === user.id) return user
  const id = String(sellerId)
  if (!canBeSeller(network, storeId, id)) throw new ApiError(403, 'Цей продавець не продає в цьому магазині — виберіть іншого', { code: 'BAD_SELLER' })
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id])
  if (!rows[0]) throw new ApiError(403, 'Продавця не знайдено — виберіть іншого', { code: 'BAD_SELLER' })
  return rows[0]
}

/* ---------- реквізити й підпис ---------- */

// перевірки з тестовою ДПС (scripts/server-cash-selftest.mjs): документи без підпису — ЛИШЕ коли ДПС на localhost
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_FS_BASE ?? '')

const serverDeviceId = (registrarId) => createHash('sha256').update(`ebox-server:${registrarId}`).digest('hex')

/**
 * ctx ПРРО без дії людини — фонова передача офлайн документів після перезапуску сервера (server/fiscal/engine.js tick):
 * остання зміна цього ПРРО на сервері (відкрита або вже закрита) → мережа, магазин, режим і касир (ключ КЕП — лише під час підпису).
 */
async function contextForPrro(registrarId) {
  const { rows } = await pool.query(
    `SELECT data FROM records
      WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted AND data->>'runtime' = 'server'
        AND (data->>'prroId' = $1 OR (data->>'prroId' IS NULL AND data->>'registrarId' = $1))
      ORDER BY updated_at DESC LIMIT 1`,
    [registrarId]
  )
  const shift = rows[0]?.data
  if (!shift?.fiscal || !shift.networkId) return null
  const network = await loadNetwork(shift.networkId).catch(() => null)
  if (!network) return null
  return contextFor(network, shift.storeId, registrarId, shift.mode, await cashierForShift(network, shift))
}

/** Документи ДПС від імені ПРРО prroId (стан і номери в ДПС — у ПРРО, а не в каси EBox). */
function contextFor(network, storeId, registrarId, mode, cashier) {
  if (!isFiscalMode(mode) || !registrarId) return null
  const { prro, unit, registrar } = storePrro(network, storeId, registrarId)
  let head
  try {
    head = buildHead(prro, unit, registrar, mode, cashier.name)
  } catch (error) {
    throw new ApiError(409, error.message, { code: 'BAD_DATA' })
  }
  const sign = async (bytes, { timestamp }) => {
    if (UNSIGNED_FOR_TEST) return bytes
    const kep = await loadKepForSigning(cashier.signerId)
    if (!kep) throw new FiscalError('Ключ КЕП касира не знайдено на сервері', { code: 'NO_KEY' })
    return signData(materialFromStored(kep.material), bytes, { timestamp, issuer: kep.info?.issuer })
  }
  return { registrarId, fiscal: head.registrarFiscal, head, transport: createTransport({ sign }) }
}

/** Помилка ДПС → зрозуміла відповідь терміналу. */
async function fiscal(action) {
  try {
    return await action()
  } catch (error) {
    if (error instanceof FiscalError) {
      // «що сталося. що робити» замість сирого тексту ДПС (server/fiscal/errors.js); код і dpsCode — як були
      const { dpsMessage } = await import('./fiscal/errors.js')
      const wrapped = new ApiError(error.code === 'REJECTED' ? 422 : 503, dpsMessage(error), { code: `DPS_${error.code}` })
      wrapped.dpsCode = error.dpsCode
      wrapped.dpsText = error.message
      throw wrapped
    }
    throw error
  }
}

// mac — геш офлайн документа для QR чека (Положення № 13, рядок 29)
const fiscalFields = (r) => ({ fiscalNumber: r.fiscalNumber, offline: r.offline, controlNumber: r.controlNumber ?? null, ...(r.mac ? { mac: r.mac } : {}), localNumber: r.localNum })

/* ---------- документ «відправляється» (server/cash-pending.js): ДПС прийняла, а запис у базу впав ---------- */

const openFiscal = (result) => ({ openFiscalNumber: result.fiscalNumber, offline: result.offline, openLocalNumber: result.localNum })
const PENDING_UNKNOWN = 'ДПС не відповідає — не можемо перевірити, чи дійшов попередній документ каси. Спробуйте ще раз за хвилину.'

/**
 * Чи в ДПС документ чернетки p → { state: 'done', result } (дописати з цією відповіддю) | { state: 'gone' } (у ДПС немає —
 * чернетку прибрано, можна надсилати знову) | { state: 'unknown' } (ДПС не відповідає).
 */
async function settleFiscal(ctx, p) {
  if (p.result) return { state: 'done', result: p.result }
  // до ДПС не дійшло (номера ще не було)
  if (p.localNum == null) {
    await dropPending(p.kind, p.id)
    return { state: 'gone' }
  }
  if (!ctx) return { state: 'unknown' }
  const info = await fiscal(() => fiscalEngine().documentByLocal(ctx, p.localNum, { offline: Boolean(p.offline) }))
  if (info.status === 'unknown') return { state: 'unknown' }
  if (info.status === 'no') {
    await dropPending(p.kind, p.id)
    return { state: 'gone' }
  }
  const at = p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString()
  const result = p.offline && p.planned ? p.planned : { fiscalNumber: info.fiscalNumber ?? null, offline: false, localNum: p.localNum, at }
  await answered(p.kind, p.id, result)
  return { state: 'done', result }
}

/** Дописати документ чернетки з відповіддю ДПС: чек — у зміну (окремим записом), службову операцію — у зміну. → як addReceipt | null. */
async function finishPending(network, p, result) {
  const shift = await openShiftOf(p.registrarId, network.id)
  if (p.kind === 'open') {
    // зміну вже записано (впало прибирання чернетки) — лише прибрати
    if (shift) await dropPending('open', p.id)
    return null
  }
  // зміна документа — лише відкрита та сама (закриття дописує чернетки до Z-звіту, settlePending … strict)
  if (!shift || shift.id !== p.body.shiftId) return null
  if (p.kind === 'service') {
    const op = { ...p.body.op, ...fiscalFields(result), at: result.at ?? p.body.op.at }
    if ((shift.service ?? []).some((x) => x.id === op.id)) {
      await dropPending('service', p.id)
      return null
    }
    const updated = { ...shift, service: [...(shift.service ?? []), op] }
    const records = await saveShift(updated, p.body.userId)
    await dropPending('service', p.id)
    return { op, shift: updated, records }
  }
  // unstocked — Map (returnedOf): у чернетці лежить парами, бо JSON із Map робить порожній об’єкт, і повернення не дописувалось
  const { storeId, userId, delta, unstocked } = p.body
  const receipt = { ...p.body.receipt, ...fiscalFields(result), createdAt: result.at ?? p.body.receipt.createdAt, fiscalSum: fiscalSumOf(p.body.receipt) }
  if (await receiptById(network.id, receipt.id)) {
    await dropPending('receipt', p.id)
    return null
  }
  const original = receipt.type === 'return' ? await findSale(network.id, receipt.refundOf?.receiptId) : null
  return writeReceipt(network, userId, storeId, shift, receipt, { delta, original, unstocked: new Map(Array.isArray(unstocked) ? unstocked : []), pendingId: p.id })
}

/**
 * Чернетки каси (не цього запиту) — до наступної дії каси: у ДПС є — дописати, немає — прибрати. strict (закриття зміни): ДПС не
 * відповідає чи дописати не вдалося — помилка (Z-звіт без цього документа не зійдеться з ДПС); інакше — продаж не блокуємо.
 */
async function settlePending(network, registrarId, ctx, { strict = false, except = null } = {}) {
  for (const p of await pendingFor(registrarId)) {
    if (p.networkId !== network.id || (except && p.kind === except.kind && p.id === except.id)) continue
    try {
      const settled = await settleFiscal(ctx, p)
      if (settled.state === 'unknown') {
        if (strict) throw new ApiError(503, PENDING_UNKNOWN, { code: 'DPS_PENDING' })
        continue
      }
      if (settled.state === 'done') await finishPending(network, p, settled.result)
    } catch (error) {
      if (strict) throw error
      console.error('[cash] чернетка', p.kind, p.id, error.message)
    }
  }
}

/** Чернетки однієї каси — у її черзі (як і кожна дія каси). Зміни вже немає чи ДПС мовчить — лишаються до наступного разу. */
function settleTill(networkId, registrarId) {
  return inQueue(registrarId, async () => {
    const network = await loadNetwork(networkId)
    const shift = await openShiftOf(registrarId, network.id)
    if (!shift?.fiscal) return
    await settlePending(network, registrarId, contextFor(network, shift.storeId, shiftPrro(shift), shift.mode, await cashierForShift(network, shift)))
  })
}

const FORGOTTEN_MS = 45_000
// «ДПС не відповідає» — не питаємо знову з кожним чеком раніше за цей час (перевірки ставлять 0)
const OFFLINE_QUIET_MS = Number(process.env.DPS_OFFLINE_QUIET_MS ?? 60_000)
let settling = null
/** Фонова перевірка щохвилини: чернетки, до яких ніхто не повернувся (пристрій вимкнули, касу не чіпають). */
export function settleForgotten(ageMs = FORGOTTEN_MS) {
  settling ??= (async () => {
    for (const { networkId, registrarId } of await forgottenTills(ageMs)) {
      await settleTill(networkId, registrarId).catch((error) => console.error('[cash] чернетки каси', registrarId, error.message))
    }
  })().finally(() => (settling = null))
  return settling
}

/* ---------- зміни (записи синхронізації) ---------- */

/**
 * Відкрита зміна каси ЦІЄЇ мережі. Запис зміни — за id каси (registrarId), а id кас мережа задає сама (prro-<ФН>, local:<магазин>,
 * свої): зміна іншої мережі з тим самим id — не наша (аудит 2026-12-06: за самим ФН ПРРО з чужого чека можна було «приєднатися»
 * до чужої зміни — побачити всі її чеки — і закрити її або дописати в неї).
 */
async function openShiftOf(registrarId, networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'shifts' AND id = $1 AND NOT deleted", [registrarId])
  const shift = rows[0]?.data ?? null
  return shift && shift.networkId === networkId ? shift : null
}

/** Касою з таким id уже працює ІНША мережа (відкрита зміна чи закриті) — відкрити тут не можна: запис зміни спільний за id. */
async function kasaTakenElsewhere(registrarId, networkId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM records WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted
       AND (id = $1 OR data->>'registrarId' = $1) AND data->>'networkId' IS DISTINCT FROM $2 LIMIT 1`,
    [registrarId, networkId]
  )
  return rows.length > 0
}

/**
 * Наскрізні номери каси (внутрішні EBox): наступна зміна (без ДПС) і наступний чек — ОКРЕМО для кожного режиму (вимкнена,
 * тестова, робоча): чеки одного режиму не зсувають нумерацію іншого. Для людей у фіскальних чеках — номер ДПС.
 */
async function counters(networkId, registrarId, mode) {
  const open = await openShiftOf(registrarId, networkId)
  // відкрита зміна нового виду знає, з якого номера почала (receiptBase): історію каси на кожен чек не перечитуємо
  if (open && apart(open) && Number.isFinite(open.receiptBase) && modeOf(open.mode) === modeOf(mode)) {
    const service = (open.service ?? []).reduce((m, r) => Math.max(m, Number(r.number) || 0), 0)
    return { nextShift: (Number(open.number) || 0) + 1, nextReceipt: Math.max(open.receiptBase, service, await lastNumberOf(open)) + 1 }
  }
  const history = await readRecords('shiftsHistory', { registrarId, networkId })
  const shifts = [...history.map((r) => r.data), ...(open ? [open] : [])].filter((s) => modeOf(s.mode) === modeOf(mode))
  const shiftNo = shifts.reduce((m, s) => Math.max(m, Number(s.number) || 0), 0)
  let receiptNo = 0
  for (const s of shifts) {
    // закрита зміна нового виду — підсумок (summary.lastNumber), відкрита — її чеки окремими записами
    const own = apart(s) ? (s.summary ? Number(s.summary.lastNumber) || 0 : await lastNumberOf(s)) : 0
    receiptNo = [...(s.receipts ?? []), ...(s.service ?? [])].reduce((m, r) => Math.max(m, Number(r.number) || 0), Math.max(receiptNo, own))
  }
  return { nextShift: shiftNo + 1, nextReceipt: receiptNo + 1 }
}

const saveShift = (shift, userId) => writeServerRecords([{ collection: 'shifts', id: shift.registrarId, data: shift }], userId)

/** Відповідь каси очима людини: без собівартості, якщо ціну закупівлі їй не видно. */
function seenBy(network, user, result) {
  const access = accessOf(network, user.id)
  if (access.owner) return result
  // нові залишки — лише точок, де людині видно кількість («є / немає» прийде з наступною синхронізацією)
  const seen = result.stock ? { ...result, stock: result.stock.filter((s) => seesStock(access, s.locationId)) } : result
  if (access.purchase) return seen
  return {
    ...seen,
    ...(result.shift ? { shift: hideCost(result.shift) } : {}),
    ...(result.receipt ? { receipt: receiptWithoutCost(result.receipt) } : {}),
    records: (result.records ?? []).map((r) =>
      !r.data ? r : r.collection === RECEIPTS ? { ...r, data: { ...receiptWithoutCost(r.data), noCost: true } } : r.collection === 'shifts' || r.collection === 'shiftsHistory' ? { ...r, data: hideCost(r.data) } : r
    ),
  }
}

/** Записи відповіді каси очима людини: товари (екземпляри, продані цим чеком) — як у синхронізації (server/access.js viewRecord). */
function recordsFor(network, user, records) {
  const access = accessOf(network, user.id)
  return (records ?? []).map((r) => (r.collection === 'products' && r.data ? { ...r, data: viewRecord(access, 'products', r.data) } : r)).filter((r) => r.collection !== 'products' || r.data)
}

/**
 * Секретний id електронного чека (посилання #/r/<id>, server/ereceipt.js): з пристрою — лише 22 символи base64url (16 випадкових байтів)
 * і ще ніде не вжитий; інакше — новий із сервера (аудит 2026-12-06: id був будь-який від 16 символів, і чужий уже відомий id можна
 * було повторити).
 */
async function safePublicId(asked) {
  if (typeof asked === 'string' && /^[A-Za-z0-9_-]{22}$/.test(asked)) {
    if (!(await findReceipts({ publicId: asked }, { limit: 1, anyRuntime: true })).length) return asked
  }
  return randomBytes(16).toString('base64url')
}

/* ---------- API ---------- */

/** ПРРО зміни (стара зміна — id каси = id ПРРО). */
const shiftPrro = (shift) => shift.prroId ?? (isLocalRegistrar(shift.registrarId) ? null : shift.registrarId)

/**
 * Хто продає в цій зміні: усі, хто продає в магазині, — зміна каси одна на всіх, хто працює на цій касі (рішення власника
 * 2026-12-02). Підписує касир зміни (записаний при відкритті), навіть якщо касира каси вже змінили.
 */
async function requireShiftSeller(network, user, storeId, registrarId) {
  await requireSeller(network, user, storeId, registrarId)
  const shift = await openShiftOf(registrarId, network.id)
  if (!shift || shift.storeId !== storeId) throw new ApiError(409, 'Спершу відкрийте зміну', { code: 'NO_SHIFT' })
  const cashier = shift.fiscal ? await cashierForShift(network, shift) : null
  return { cashier, shift }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Нові чеки й службові операції — лише в живій зміні (аудит 2026-12-13; Закон 265/95, ст. 3: Z-звіт — не пізніше 24 год):
 * Z-звіт уже в ДПС (а закриття зміни ще не пройшло) — чек не увійшов би в жоден Z-звіт; зміна триває 24 год (автозакриття не
 * спрацювало) — далі не продаємо, лише закрити. Повтор уже проведеного чека це не зупиняє (перевіряється після нього).
 */
function refuseFinishedShift(shift) {
  if (shift?.fiscal?.zRegistered) {
    throw new ApiError(409, 'Z-звіт цієї зміни вже в податковій — закрийте зміну й відкрийте нову, тоді продавайте далі.', { code: 'SHIFT_CLOSING' })
  }
  const opened = Date.parse(shift?.openedAt)
  if (Number.isFinite(opened) && Date.now() - opened >= DAY_MS) {
    throw new ApiError(409, 'Зміна триває вже 24 години — за законом її треба закрити (Z-звіт). Закрийте зміну й відкрийте нову.', { code: 'SHIFT_TOO_LONG' })
  }
}

/**
 * POST /api/cash/open { networkId, storeId, registrarId, move? } → { shift, records }
 * Зміна мого касира вже відкрита — приєднатися (нічого в ДПС). move — перенести касу в ДПС на сервер EBox
 * (лише явною дією: каса могла працювати в іншій програмі).
 */
export async function openShift(who, body) {
  const { user } = who
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const registrarId = String(body?.registrarId ?? '')
  await requireWorkplace(who, network, storeId, registrarId)
  const { kasa, cashier } = await requireSeller(network, user, storeId, registrarId)
  // вчорашня зміна ще відкрита, а їй уже пора (сервер не встиг) — спершу закрити її, тоді відкрити нову, а не «приєднатися»
  const stale = await openShiftOf(registrarId, network.id)
  if (stale && shiftDueAt(network, stale) <= Date.now()) await closeShiftNow(network, null, stale.storeId, registrarId, { auto: true, system: true })
  return inQueue(registrarId, async () => {
    // зміна каси вже відкрита (будь-ким, з будь-якого пристрою) — приєднатися
    const current = await openShiftOf(registrarId, network.id)
    if (current) {
      await dropPending('open', registrarId).catch(() => {})
      return seenBy(network, user, { shift: current, joined: true, records: [] })
    }
    if (await kasaTakenElsewhere(registrarId, network.id)) {
      throw new ApiError(409, 'Каса з таким номером уже працює в іншому бізнесі.', { code: 'KASA_TAKEN' })
    }
    // без ДПС (немає ПРРО, касира чи ключа, ПРРО вимкнено) — зміни немає й продажу теж (власник 2026-12-12: «открытие смены и
    // продажа не возможна! но можно подключить и в тестовом режиме пробывать»); раніше відкривалась тихо без ДПС
    const why = noDpsWhy(network, kasa, cashier)
    if (why) throw new ApiError(409, noDpsText(why, cashier.cashierName), { code: 'NO_DPS', why })
    const mode = modeFor(network, kasa, cashier)
    const prroId = cashier.fiscal ? kasa.prroId : null
    // той самий ПРРО на іншій касі вже у зміні (касу щойно перепризначили) — ДПС не відкриє другу зміну
    if (prroId && isFiscalMode(mode)) {
      const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'shifts' AND NOT deleted AND data->>'networkId' = $1", [network.id])
      const busy = rows.map((r) => r.data).find((s) => s && s.registrarId !== registrarId && shiftPrro(s) === prroId && s.fiscal)
      if (busy) throw new ApiError(409, 'Цей ПРРО ще працює в зміні іншої каси — спершу закрийте її', { code: 'PRRO_BUSY' })
    }
    const ctx = contextFor(network, storeId, prroId, mode, cashier)
    const { nextShift, nextReceipt } = await counters(network.id, registrarId, mode)
    const base = {
      id: randomUUID(),
      number: nextShift,
      // registrarId — каса EBox (id зміни); prroId — ПРРО, від якого документи в ДПС (без нього — зміна без ДПС)
      registrarId,
      prroId: ctx ? prroId : null,
      kasaName: kasa.name,
      networkId: network.id,
      storeId,
      mode,
      runtime: 'server',
      openedAt: new Date().toISOString(),
      openedBy: user.id,
      openedByName: personName(user),
      cashierId: cashier.cashierId,
      signerId: cashier.signerId,
      cashierName: cashier.name ?? personName(user),
      // чеки — окремими записами 'receipts' (server/receipts.js); тут — порожньо для коду, що читає shift.receipts
      receiptsApart: true,
      // останній номер чека каси до цієї зміни (цього режиму): нумерація далі — без перечитування історії
      receiptBase: nextReceipt - 1,
      // хто працював у зміні (продавав, повертав) — видимість закритої зміни (server/access.js), не перебираючи чеки
      workers: [user.id],
      receipts: [],
      service: [],
    }
    let fiscalShift = null
    if (ctx) {
      const e = fiscalEngine()
      // відкриття вже «відправлялось» (ДПС відкрила зміну, а запис упав, server/cash-pending.js) — записати ту зміну, а не
      // відкривати другу (ДПС відмовила б «вже відкрита зміна»)
      const held = await pendingOf('open', registrarId)
      if (held && held.networkId === network.id) {
        const settled = await settleFiscal(ctx, held)
        if (settled.state === 'unknown') throw new ApiError(503, PENDING_UNKNOWN, { code: 'DPS_PENDING' })
        if (settled.state === 'done') {
          const shift = { ...held.body.shift, fiscal: openFiscal(settled.result) }
          const records = await saveShift(shift, user.id)
          await dropPending('open', registrarId)
          return { shift, joined: false, records }
        }
      }
      const state = await fiscal(() => e.registrarState(ctx))
      if (state) {
        const registered = await fiscal(() => e.registerDevice(ctx, serverDeviceId(prroId), { forced: Boolean(body?.move) }))
        if (registered && registered !== serverDeviceId(prroId)) {
          throw new ApiError(409, 'У ДПС ця каса записана на інший пристрій (інша програма або EBox на пристрої). Якщо там зміну закрито й усі чеки надіслано — перенесіть касу на сервер EBox.', {
            code: 'DPS_OTHER_DEVICE',
          })
        }
        if (state.ShiftState === 1) {
          throw new ApiError(409, `У ДПС на цій касі вже відкрита зміна${state.Name ? ` (${state.Name})` : ''}. Закрийте її там, де відкривали.`, { code: 'DPS_SHIFT_OPEN' })
        }
      }
      await holdPending({ kind: 'open', id: registrarId, registrarId, networkId: network.id, body: { shift: base } })
      let result
      try {
        result = await fiscal(() => e.register(ctx, serviceDocument(ctx, DOC.OPEN_SHIFT), { financial: false, kind: 'open', onLocal: onLocalFor('open', registrarId) }))
      } catch (error) {
        if (error.code === 'DPS_REJECTED') await dropPending('open', registrarId)
        throw error
      }
      await answered('open', registrarId, result)
      fiscalShift = openFiscal(result)
    }
    const shift = { ...base, ...(fiscalShift ? { fiscal: fiscalShift } : {}) }
    const records = await saveShift(shift, user.id)
    if (ctx) await dropPending('open', registrarId)
    return { shift, joined: false, records }
  })
}

/** Перевірка чека від термінала: позиції, суми, оплата (сервер не довіряє арифметиці пристрою). */
function checkReceipt(r, shift, network, fiscalize = true) {
  if (!r || typeof r !== 'object') throw new ApiError(400, 'Немає чека')
  if (r.type !== 'sale' && r.type !== 'return') throw new ApiError(400, 'Невідомий вид чека')
  if (!Array.isArray(r.lines) || !r.lines.length || r.lines.length > 500) throw new ApiError(400, 'Чек без позицій')
  for (const l of r.lines) {
    if (!(Number(l.quantity) > 0) || !(Number(l.price) >= 0) || typeof l.name !== 'string' || !l.name.trim()) throw new ApiError(400, 'Неправильна позиція чека')
    // знижка позиції на касі — від 0 до суми позиції
    if (l.discount != null && !(Number(l.discount) >= 0 && Number(l.discount) <= round2(l.price * l.quantity) + 0.001)) throw new ApiError(400, 'Неправильна знижка позиції')
  }
  // сума позицій — кожна до копійки, як у ДПС (lib/rounding-core linesGross, аудит 2026-12-13); стара (від неокруглених добутків) —
  // ще приймається: сторінка, відкрита до оновлення, і замовлення з передоплатою, прийнятою раніше
  const linesSum = linesGross(r.lines)
  const legacySum = round2(r.lines.reduce((acc, l) => acc + l.price * l.quantity, 0))
  const sumIs = (value) => [linesSum, legacySum].some((sum) => Math.abs(round2(sum - discount) - round2(value)) <= 0.001)
  const total = round2(r.total)
  const discount = round2(r.discount ?? 0)
  const lineDiscounts = round2(r.lines.reduce((acc, l) => acc + (Number(l.discount) || 0), 0))
  if (!(total >= 0) || discount < 0) throw new ApiError(400, 'Неправильна сума чека')
  if (lineDiscounts > discount + 0.001) throw new ApiError(400, 'Знижки позицій більші за знижку чека')
  // часткова сплата (відкладений кошик з передоплатою): позиції й знижки — усього замовлення (partPay.order), total — гроші цієї частини;
  // повернення такої частини звіряє checkPartReturn (частку бере з чека продажу)
  const part = r.type === 'sale' ? r.partPay : null
  if (part != null) {
    if (typeof part !== 'object' || !['prepay', 'next', 'final'].includes(part.kind)) throw new ApiError(400, 'Невідома часткова сплата')
    if (!sumIs(part.order)) throw new ApiError(400, 'Сума замовлення не збігається з позиціями')
    if (!(total > 0) || total > round2(part.order) + 0.001) throw new ApiError(400, 'Неправильна сума часткової сплати')
    if (Number(r.bonus?.spent) > 0) throw new ApiError(400, 'Бонусами замовлення з передоплатою не оплачують', { code: 'BAD_BONUS' })
    if (r.vatPayer) throw new ApiError(400, 'Передоплата для платника ПДВ — поки недоступна')
  } else if (r.type === 'sale' && !sumIs(total)) throw new ApiError(400, 'Сума чека не збігається з позиціями')
  if (r.type === 'return' && total > Math.max(linesSum, legacySum) + 0.001) throw new ApiError(400, 'Повернення більше за суму позицій')
  // знижка чека = знижки позицій + списані бонуси (інакше «знижка» без правила й без бонусів)
  if (r.type === 'sale') {
    const manual = round2(r.manualDiscount ?? 0)
    const spent = round2(r.bonus?.spent ?? 0)
    if (spent < 0 || (spent > 0 && !r.customer?.id)) throw new ApiError(400, 'Списати бонуси може лише покупець', { code: 'BAD_BONUS' })
    if (Math.abs(manual - lineDiscounts) > 0.011 || Math.abs(round2(manual + spent) - discount) > 0.011) throw new ApiError(400, 'Знижка чека не збігається зі знижками позицій і бонусами')
  }
  const cash = round2(r.payments?.cash ?? 0)
  const card = round2(r.payments?.card ?? 0)
  if (cash < 0 || card < 0) throw new ApiError(400, 'Неправильна оплата')
  // готівка — до 10 коп. (закон; власник 2026-12-12, варіант D; lib/rounding-core: cash — завжди true), картка — до копійки
  if (cash > 0 && roundingOf(network).cash && Math.abs(roundCash(cash) - cash) > 0.001) throw new ApiError(400, 'Готівка — кратна 10 коп.')
  // і саме так, як велить Положення № 13 (аудит 2026-12-13): готівкова частина = (сума − картка), заокруглена до 10 коп. (1–4 коп.
  // вниз, 5–9 — вгору); раніше допуск ± 5 коп. пропускав 10,00 замість 10,10 за 10,05. Без готівки — картка рівно на суму
  const cashDue = cash > 0 ? (roundingOf(network).cash ? roundCash(round2(total - card)) : round2(total - card)) : 0
  if (cash > 0 ? Math.abs(cash - cashDue) > 0.001 || card > total + 0.001 : Math.abs(card - total) > 0.001) throw new ApiError(400, 'Оплата не збігається з сумою чека')
  if (r.type === 'return' && shift.fiscal && fiscalize && !r.refundOf?.fiscalNumber) throw new ApiError(409, 'Чек продажу не зареєстровано в ДПС — повернення через ДПС неможливе', { code: 'NO_FISCAL_ORIGINAL' })
}

/** Чеки одного відкладеного кошика з передоплатою (частини й їхні повернення) — у всіх змінах мережі на сервері. */
async function cartReceipts(networkId, cartId) {
  // окремі записи 'receipts' і старі зміни з чеками всередині (server/receipts.js findReceipts)
  return (await findReceipts({ partPay: { savedCartId: cartId } }, { networkId })).map((x) => x.receipt)
}

/**
 * Часткова сплата відкладеного кошика (draft.partPay): передоплата — лише перша (ще немає інших частин цього кошика); чергова й
 * остаточна — за чеком передоплати: той самий режим каси, ті самі позиції й знижки, внесено — сума частин (без повернених), остаточна
 * — рівно решта. → { partPay (як записати в чек: paid і prepayNum — з сервера), prepay (чек передоплати) | null, kind }.
 */
async function checkPart(network, draft, shift) {
  const part = draft.partPay
  const cartId = typeof part.savedCartId === 'string' ? part.savedCartId : ''
  if (!cartId) throw new ApiError(400, 'Немає відкладеного кошика для часткової сплати')
  const all = await cartReceipts(network.id, cartId)
  const sales = all.filter((r) => r.type === 'sale' && r.id !== draft.id)
  const returned = new Set(all.filter((r) => r.type === 'return').map((r) => r.refundOf?.receiptId))
  const live = sales.filter((r) => !returned.has(r.id))
  const base = { kind: part.kind, order: round2(part.order), savedCartId: cartId }
  if (part.kind === 'prepay') {
    if (live.length) throw new ApiError(409, 'Передоплату за цим кошиком уже прийнято — внесіть ще частину або доплатіть', { code: 'PART_EXISTS' })
    if (!(round2(draft.total) < round2(part.order))) throw new ApiError(400, 'Це вся сума — це вже не передоплата, а повна оплата')
    return { kind: 'prepay', prepay: null, partPay: { ...base, paid: 0 } }
  }
  const prepay = live.find((r) => r.partPay?.kind === 'prepay')
  if (!prepay) throw new ApiError(409, 'Чек передоплати за цим кошиком не знайдено (повернуто?)', { code: 'NO_PREPAY' })
  // остаточний уже був — замовлення закрито, навіть якщо його потім повернули (частково чи все): другого остаточного немає
  if (sales.some((r) => r.partPay?.kind === 'final')) throw new ApiError(409, 'Замовлення вже оплачено повністю', { code: 'PART_DONE' })
  // передоплата без ДПС (стара, до 2026-12-12: галочку «Фіскалізувати чек» прибрано) — доплата тепер лише фіскальна, а чека
  // передоплати в ДПС немає: фіскальний ланцюжок не змішуємо з нефіскальним
  if (prepay.nofiscal) throw new ApiError(409, 'Передоплату за цим замовленням прийнято без ДПС — доплатити фіскальним чеком не можна. Поверніть передоплату й продайте заново.', { code: 'PART_NOFISCAL' })
  if (modeOf(prepay.mode) !== modeOf(shift.mode)) throw new ApiError(409, returnModeText(prepay.mode).replace('повертається', 'доплачується'), { code: 'MODE' })
  // склад і знижки — як у чеку передоплати
  const same = (a, b) => a.length === b.length && a.every((l, i) => String(l.productId ?? '') === String(b[i].productId ?? '') && Math.abs(Number(l.quantity) - Number(b[i].quantity)) < 0.0001 && Math.abs(Number(l.price) - Number(b[i].price)) < 0.001 && Math.abs((Number(l.discount) || 0) - (Number(b[i].discount) || 0)) < 0.011)
  if (!same(draft.lines, prepay.lines ?? []) || Math.abs(round2(part.order) - round2(prepay.partPay.order)) > 0.001) {
    throw new ApiError(409, 'Склад замовлення не той, що в чеку передоплати', { code: 'PART_LINES' })
  }
  const paid = round2(live.reduce((acc, r) => acc + (Number(r.total) || 0), 0))
  const left = round2(prepay.partPay.order - paid)
  const total = round2(draft.total)
  if (part.kind === 'final' && Math.abs(total - left) > 0.001) throw new ApiError(409, `До сплати лишилось ${left.toFixed(2).replace('.', ',')} ₴`, { code: 'PART_LEFT' })
  if (part.kind === 'next' && !(total < left)) throw new ApiError(400, 'Це вся решта — проведіть остаточний розрахунок')
  return {
    kind: part.kind,
    prepay,
    partPay: { ...base, order: round2(prepay.partPay.order), paid, prepayReceiptId: prepay.id, ...(prepay.fiscalNumber ? { prepayNum: String(prepay.fiscalNumber) } : {}) },
  }
}

/**
 * Повернення за чеком часткової сплати → чек, від якого рахувати гроші повернення (checkReturn, bonusOf).
 * Передоплата (чергова сплата): лише вся, з тією самою часткою, і лише поки замовлення не доплачено й не видано — після остаточного
 * розрахунку окремо не повертається (інакше гроші повернули б двічі: вони вже входять у повернення остаточного чека).
 * Остаточний розрахунок (товар видано; PRRO-DPS.md «Повернення — Остаточний розрахунок»): як звичайне повернення — будь-які позиції й
 * кількість, товар — на залишок; гроші — за повернений товар, не більше внесеного за все замовлення (передоплата + чергові + остаточний)
 * мінус уже повернуте, і тими самими способами, якими платили всі частини (lib/refund-core). → «чек» замовлення: остаточний, але з
 * оплатою (payments, total) і нарахованими бонусами всіх частин разом.
 */
async function checkPartReturn(network, draft, original) {
  const cartId = String(original.partPay.savedCartId ?? '')
  draft.partPay = { ...original.partPay }
  if (original.partPay.kind === 'final') {
    const all = cartId ? await cartReceipts(network.id, cartId) : []
    // частини, які не повернули до остаточного (чергову сплату могли повернути — її грошей в оплаті замовлення вже немає)
    const backed = new Set(all.filter((r) => r.type === 'return' && r.refundOf?.receiptId !== original.id).map((r) => r.refundOf?.receiptId))
    const parts = [original, ...all.filter((r) => r.type === 'sale' && r.id !== original.id && r.partPay && !backed.has(r.id))]
    const sum = (f) => round2(parts.reduce((acc, r) => acc + (Number(f(r)) || 0), 0))
    return {
      ...original,
      total: sum((r) => r.total),
      payments: { cash: sum((r) => paymentParts(r).cash), card: sum((r) => paymentParts(r).card) },
      ...(original.bonus ? { bonus: { ...original.bonus, accrued: sum((r) => r.bonus?.accrued) } } : {}),
    }
  }
  if (cartId) {
    const final = await findReceipts({ type: 'sale', partPay: { savedCartId: cartId, kind: 'final' } }, { networkId: network.id, limit: 1 })
    if (final.length) throw new ApiError(409, 'Замовлення вже доплачено й видано — передоплату окремо не повертають', { code: 'PART_RETURN' })
  }
  const whole = (draft.lines ?? []).length === original.lines.length && draft.lines.every((l) => Math.abs(Number(l.quantity) - Number(original.lines[l.lineIndex]?.quantity)) < 0.0001)
  if (!whole || Math.abs(round2(draft.total) - round2(original.total)) > 0.011) throw new ApiError(400, 'Передоплату повертають лише всю', { code: 'PART_RETURN' })
  return original
}

/**
 * Чек продажу мережі за id (відкриті й закриті зміни всіх магазинів) — для повернення з будь-якого магазину мережі. Лише зміни, які
 * вів сам сервер (runtime = server): «продаж», дописаний пристроєм у закриті зміни, не стає підставою для повернення грошей (аудит 2026-12-06).
 */
/**
 * Чек уже проведено (повтор після обриву зв’язку, власник 2026-12-12) → той самий чек, а не другий у ДПС:
 *   за id — у відкритій зміні й у всіх змінах мережі (зміну могли закрити між спробами; пристрій тримає id, поки чек не пройде —
 *   src/lib/pay-attempts.js); за RRN картки — продаж у відкритій зміні (одна оплата банку — один чек).
 * Чек з тим самим id в іншому магазині — помилка (id чужого чека не підставиш).
 */
/** Позиції повернення для порівняння повтору: номер позиції чека продажу → кількість. */
const returnKey = (r) =>
  JSON.stringify(
    (r?.lines ?? [])
      .map((l) => [Number(l?.lineIndex), Math.round((Number(l?.quantity) || 0) * 1000)])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1])
  )

/**
 * Повтор продажу — справді той самий чек? Той самий id (чи RRN) мусить мати ту саму суму, ту саму оплату (готівка / картка) і ту
 * саму картку (RRN). Інакше — текст відмови: пристрій не отримає чужий чек за «успіх» (без чека в ДПС і без списання товару).
 * → '' — той самий.
 */
function saleDiffers(existing, draft) {
  if (existing.type !== 'sale') return 'Чек з таким номером уже є — оновіть сторінку'
  const was = paymentParts(existing)
  const now = paymentParts(draft)
  const rrnWas = String(existing.card?.rrn ?? '').trim()
  const rrnNow = String(draft.card?.rrn ?? '').trim()
  const same =
    Math.abs(round2(existing.total) - round2(draft.total)) <= 0.001 &&
    Math.abs(round2(was.cash) - round2(now.cash)) <= 0.001 &&
    Math.abs(round2(was.card) - round2(now.card)) <= 0.001 &&
    rrnWas === rrnNow
  if (same) return ''
  const how = [was.card > 0 ? `карткою ${uah(was.card)}${rrnWas ? ` (RRN ${rrnWas})` : ''}` : '', was.cash > 0 ? `готівкою ${uah(was.cash)}` : ''].filter(Boolean).join(' і ') || 'без грошей'
  return `Чек за цим кошиком уже проведено раніше (№${existing.number ?? '—'}, ${uah(existing.total)}, ${how}), а зараз сума чи оплата інші. Якщо покупець уже розрахувався — очистіть кошик; якщо це нова покупка — очистіть кошик і додайте товари знову.`
}

async function sameReceipt(networkId, storeId, shift, draft) {
  const id = typeof draft?.id === 'string' && draft.id ? draft.id : null
  const rrn = draft?.type === 'sale' && typeof draft?.card?.rrn === 'string' && draft.card.rrn.trim() ? draft.card.rrn.trim() : null
  const here = (shift.receipts ?? []).find((x) => (id && x.id === id) || (rrn && x.type === 'sale' && x.card?.rrn === rrn))
  if (here) return here
  // зміна нового виду: та сама оплата карткою (RRN) — серед чеків цієї зміни
  if (rrn && apart(shift)) {
    const paid = (await findReceipts({ shiftId: shift.id, type: 'sale', card: { rrn } }, { networkId, limit: 1 }))[0]
    if (paid) return paid.receipt
  }
  if (!id) return null
  const found = await receiptById(networkId, id)
  if (!found) {
    // чеки — окремі записи з id на весь EBox: чек іншої мережі з тим самим id не перезаписуємо (рецензія 2026-12-12)
    const { rows } = await pool.query("SELECT 1 FROM records WHERE collection = 'receipts' AND id = $1 LIMIT 1", [id])
    if (rows.length) throw new ApiError(409, 'Чек з таким номером уже є — оновіть сторінку', { code: 'DUPLICATE' })
    return null
  }
  if (found.storeId !== storeId) throw new ApiError(409, 'Чек з таким номером уже є — оновіть сторінку', { code: 'DUPLICATE' })
  return found.receipt
}

async function findSale(networkId, receiptId) {
  const found = await receiptById(networkId, receiptId)
  return found && found.receipt.type !== 'return' ? found.receipt : null
}

/**
 * Чек повернення посилається на чек продажу (ORDERRETNUM у ДПС — його фіскальний номер): номери — з чека на сервері, не з
 * пристрою (аудит 2026-12-13): інакше в ДПС пішло б повернення за чужим чи вигаданим фіскальним номером.
 */
function refundOfServer(draft, original) {
  if (draft?.type !== 'return' || !original) return
  const given = draft.refundOf && typeof draft.refundOf === 'object' ? draft.refundOf : {}
  draft.refundOf = { ...given, receiptId: String(original.id), number: original.number ?? null, fiscalNumber: original.fiscalNumber ?? null }
}

/**
 * Скільки вже повернуто за кожною позицією чека (у всій мережі): Map(lineIndex → кількість); .unstocked — Map(lineIndex → скільки з
 * цього припало на продане понад залишок, server/stock.js returnUnstocked).
 */
async function returnedOf(networkId, receiptId) {
  // .receipts — самі чеки повернення (скільки вже повернуто на картку — lib/refund-core); позиція — число (старі записи могли мати "0")
  const rows = await findReceipts({ type: 'return', refundOf: { receiptId } }, { networkId })
  const out = new Map()
  out.unstocked = new Map()
  out.receipts = rows.map((r) => r.receipt)
  for (const { receipt } of rows) {
    for (const l of receipt.lines ?? []) {
      const index = Number(l.lineIndex)
      out.set(index, (out.get(index) ?? 0) + (Number(l.quantity) || 0))
      if (Number(l.unstocked) > 0) out.unstocked.set(index, (out.unstocked.get(index) ?? 0) + Number(l.unstocked))
    }
  }
  return out
}

/** Номер позиції чека продажу в рядку повернення: ціле від 0 (число чи рядок цифр) — інакше помилка. */
function lineIndexOf(value) {
  const ok = typeof value === 'number' || (typeof value === 'string' && /^\d{1,4}$/.test(value))
  const index = ok ? Number(value) : NaN
  if (!Number.isInteger(index) || index < 0) throw new ApiError(400, 'Неправильна позиція повернення')
  return index
}

const uah = (v) => `${round2(v).toFixed(2).replace('.', ',')} ₴`
const refundWayText = ({ cash, card }) => (card > 0 && cash > 0 ? `на картку ${uah(card)} і готівкою ${uah(cash)}` : card > 0 ? `на картку ${uah(card)}` : `готівкою ${uah(cash)}`)

/**
 * Повертають не більше, ніж продано мінус уже повернуто — у всіх магазинах мережі (термінал бачить не всі); кілька рядків тієї
 * самої позиції — разом (раніше кожен рядок звірявся окремо: дві «половинки» проходили повз межу). Гроші — тим самим способом,
 * що й оплата (власник 2026-12-12: «исправь что продавец может забрать деньги себе из за возврата»; lib/refund-core — та сама
 * функція, що й на касі): оплатили карткою — лише на картку, готівкою — готівкою, змішано — спершу на картку (скільки ще не
 * повернуто з карткової частини), решта готівкою; допуск — копійки заокруглення.
 * Кликати під замком чека продажу (underLocks sale:…): «уже повернуто» й запис повернення — одне ціле, і дві каси (чи подвійний
 * запит) не повернуть той самий товар двічі.
 */
async function checkReturn(network, draft, original) {
  if (!original) throw new ApiError(404, 'Чек продажу не знайдено в цій мережі', { code: 'NOT_FOUND' })
  const back = await returnedOf(network.id, original.id)
  await refuseReturnInFlight(network, draft, original)
  const asked = new Map() // позиція → скільки повертають цим чеком (усі рядки разом)
  for (const l of draft.lines ?? []) {
    const sold = original.lines?.[l.lineIndex]
    if (!sold) throw new ApiError(400, 'Позиції немає в чеку')
    if (Math.abs(Number(l.price) - Number(sold.price)) > 0.001) throw new ApiError(400, `«${sold.name}»: ціна не та, що в чеку`)
    asked.set(l.lineIndex, round3((asked.get(l.lineIndex) ?? 0) + (Number(l.quantity) || 0)))
  }
  for (const [index, quantity] of asked) {
    const sold = original.lines[index]
    const left = round3((Number(sold.quantity) || 0) - (back.get(index) ?? 0))
    if (quantity > left + 0.0001) throw new ApiError(409, `«${sold.name}»: можна повернути не більше ${String(Math.max(0, left)).replace('.', ',')}`, { code: 'TOO_MANY' })
  }
  // гроші — не більше, ніж за цей товар заплатили (знижки й бонуси — частками)
  const paid = refundable(draft, original)
  if (round2(draft.total) > paid + 0.02 + 0.01 * draft.lines.length) throw new ApiError(400, `Повернути можна не більше ${paid.toFixed(2).replace('.', ',')} ₴`)
  // і тим самим способом: продавець не «поверне» собі з каси готівкою гроші, сплачені карткою
  const way = refundSplitOf(original, back.receipts, round2(draft.total))
  const got = paymentParts(draft)
  if (Math.abs(round2(got.card) - way.card) > 0.02 || Math.abs(round2(got.cash) - way.cash) > 0.07) {
    throw new ApiError(409, `Повернення — тим самим способом, що й оплата: ${refundWayText(way)}. Оновіть сторінку й спробуйте ще раз.`, { code: 'REFUND_WAY' })
  }
  return back
}

/**
 * Повернення за цим самим чеком уже пішло в ДПС (з будь-якої каси), а чи записалось — ще не відомо: друге не проводимо, доки не
 * з’ясуємо — інакше той самий товар і гроші повернули б двічі через іншу касу (аудит 2026-12-13). З’ясовуємо одразу у фоні (чекати
 * чергу тієї каси тут не можна: дві каси чекали б одна одну), тож повтор за кілька секунд уже бачить відповідь.
 */
async function refuseReturnInFlight(network, draft, original) {
  const inFlight = (await pendingReturnsOf(network.id, original.id)).filter((p) => p.id !== String(draft.id ?? ''))
  if (!inFlight.length) return
  for (const registrarId of new Set(inFlight.map((p) => p.registrarId))) settleTill(network.id, registrarId).catch((error) => console.error('[cash] чернетка повернення', registrarId, error.message))
  throw new ApiError(409, 'Повернення за цим чеком уже відправлено в ДПС — перевіряємо, чи воно пройшло. Спробуйте ще раз за хвилину.', { code: 'RETURN_PENDING' })
}

/**
 * Відкладений кошик, за який цей продаж (draft.savedCartId; «оплатити й відкласти» — кошика в базі ще немає). Уже виданий, скасований
 * чи оплачений іншим чеком (з іншого пристрою) — відмова до ДПС. → id | null (звичайний продаж).
 */
async function savedCartOf(network, storeId, draft) {
  const id = typeof draft.savedCartId === 'string' && draft.savedCartId ? draft.savedCartId.slice(0, 64) : null
  if (!id) return null
  const done = () => new ApiError(409, 'Відкладений кошик уже оплачено, видано чи скасовано — оновіть «Відкладені кошики»', { code: 'CART_DONE' })
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'savedCarts' AND id = $1 AND NOT deleted", [id])
  const cart = rows[0]?.data
  if (cart) {
    if (cart.networkId !== network.id || cart.storeId !== storeId) throw new ApiError(409, 'Цей відкладений кошик — з іншого магазину', { code: 'CART_STORE' })
    if (cart.status !== 'waiting' || cart.paid || cart.order) throw done()
  }
  // чек за цим кошиком уже пішов у ДПС, а в базі його ще немає (запис упав) — спершу з’ясувати, чим скінчилось
  const inFlight = (await pendingCartSales(network.id, id)).filter((p) => p.id !== String(draft.id ?? ''))
  if (inFlight.length) {
    for (const registrarId of new Set(inFlight.map((p) => p.registrarId))) settleTill(network.id, registrarId).catch((error) => console.error('[cash] чернетка кошика', registrarId, error.message))
    throw new ApiError(503, 'Чек за цим відкладеним кошиком уже відправлено в ДПС — перевіряємо, чи він пройшов. Спробуйте ще раз за хвилину.', { code: 'DPS_PENDING' })
  }
  const sold = (await findReceipts({ type: 'sale', savedCartId: id }, { networkId: network.id })).map((x) => x.receipt).filter((r) => r.id !== draft.id)
  for (const r of sold) if (!(await findReceipts({ type: 'return', refundOf: { receiptId: r.id } }, { networkId: network.id, limit: 1 })).length) throw done()
  return id
}

/** Частка чека, яку повертають: сума позицій зі знижками → { net, share }. */
function returnShare(draft, original) {
  const net = round2(
    (draft.lines ?? []).reduce((acc, l) => {
      const sold = original.lines[l.lineIndex]
      const quantity = Number(l.quantity) || 0
      const whole = Number(sold.quantity) || 0
      const off = whole > 0 ? (Number(sold.discount) || 0) * (quantity / whole) : 0
      return acc + Number(sold.price) * quantity - off
    }, 0)
  )
  const subtotal = round2((original.subtotal ?? original.total) - (original.manualDiscount ?? 0))
  return { net, share: subtotal > 0 ? Math.min(1, net / subtotal) : 0 }
}
/** Скільки грошей повернути за ці позиції найбільше. */
function refundable(draft, original) {
  const { net, share } = returnShare(draft, original)
  return original.bonus?.spent > 0 ? round2((Number(original.total) || 0) * share) : net
}

/** Покупець мережі з бази або null (ще не дійшов із пристрою чи видалений). */
async function findCustomer(client, networkId, id) {
  if (typeof id !== 'string' || !id) return null
  const { rows } = await client.query("SELECT data FROM records WHERE collection = 'customers' AND id = $1 AND NOT deleted AND data->>'networkId' = $2", [id, networkId])
  return rows[0]?.data ?? null
}

/**
 * Найбільша автоматична знижка на чек, ₴: на кожну позицію — акція чи знижка покупця, більша (без правил касира) —
 * як lib/discounts-core autoPart. products — картки товарів чека з бази.
 */
function autoLimit(network, storeId, customer, lines, products, at) {
  const pct = Math.min(100, Math.max(0, Number(customer?.discount) || 0))
  const groups = groupsOf(network)
  return round2(
    lines.reduce((acc, l) => {
      // ціна вручну — без знижок: ні покупця, ні акції
      if (l.priceManual === true) return acc
      const product = products?.get(String(l.productId ?? '')) ?? { id: l.productId }
      return acc + autoPart({ network, product, gross: round2(l.price * l.quantity), quantity: l.quantity, storeId, at, groups, buyerPct: pct }).auto
    }, 0)
  )
}

/**
 * Покупець і бонуси чека — за даними сервера: продаж — нараховано за програмою мережі, списано не більше, ніж є; повернення — частки
 * від чека продажу. → { customer: { id, name, phone } | null, bonus, delta }.
 * Списати не більше, ніж є, — завжди, і зі згодою перед терміналом теж: чек проводиться під замком покупця (underLocks), customer —
 * свіжий, і двоє касирів не спишуть ті самі бонуси двічі (згода лише обіцяє ціни, а бонуси за цей час міг списати інший чек).
 */
// Тестова каса (mode 'test') бонусів покупця не міняє (аудит 2026-12-13): рядки бонусів у чеку є, а delta — 0 (ні нарахування, ні
// списання; повернення тестового чека — теж).
function bonusOf(network, draft, original, customer, mode = null) {
  const test = modeOf(mode) === 'test'
  if (draft.type === 'return') {
    if (!original?.customer?.id) return { customer: null, bonus: null, delta: 0 }
    const { share } = returnShare(draft, original)
    const withdrawn = round2((Number(original.bonus?.accrued) || 0) * share)
    const restored = round2((Number(original.bonus?.spent) || 0) * share)
    return { customer: original.customer, bonus: { withdrawn, restored }, delta: test ? 0 : round2(restored - withdrawn) }
  }
  if (!draft.customer?.id) return { customer: null, bonus: null, delta: 0 }
  const spent = round2(draft.bonus?.spent ?? 0)
  if (spent > round2(customer?.bonus ?? 0) + 0.001) throw new ApiError(409, 'У покупця менше бонусів', { code: 'BAD_BONUS' })
  const accrued = bonusFor(bonusProgramOf(network), round2(draft.total))
  const who = customer
    ? { id: draft.customer.id, name: [customer.firstName, customer.lastName].filter(Boolean).join(' ') || String(draft.customer.name ?? ''), phone: customer.phone }
    : { id: String(draft.customer.id), name: String(draft.customer.name ?? '').slice(0, 120), phone: String(draft.customer.phone ?? '').slice(0, 20) }
  return { customer: who, bonus: { accrued, spent }, delta: test ? 0 : round2(accrued - spent) }
}

/**
 * POST /api/cash/find-sale { networkId, storeId, query } → { shifts } — чек продажу з ІНШОГО магазину мережі для повернення
 * (правило «Оформлювати повернення» тут): список чеків чужих магазинів продавець не бачить, а чек покупця знаходить за точним
 * номером — фіскальним (ДПС), з QR / посилання електронного чека або звичайним, якщо чек не фіскальний.
 * shifts — як зміни, але лише з цим чеком і поверненнями за ним.
 */
export async function findSales({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  if (!hasRule(network, user.id, storeId, 'refund') || !hasRule(network, user.id, storeId, 'sell')) throw new ApiError(403, 'Немає правила «Оформлювати повернення»', { code: 'FORBIDDEN' })
  const raw = String(body?.query ?? '').trim()
  const query = /\/r\/([\w-]{8,64})/.exec(raw)?.[1] ?? raw.replace(/^№\s*/, '')
  if (!query || query.length > 100) return { shifts: [] }
  const wanted = [{ fiscalNumber: query }, { publicId: query }, ...(/^\d{1,9}$/.test(query) ? [{ number: Number(query) }] : [])]
  const slim = ({ data }, receipts) => ({
    id: data.id, number: data.number, registrarId: data.registrarId, networkId: data.networkId, storeId: data.storeId, mode: data.mode,
    openedAt: data.openedAt, cashierName: data.cashierName, runtime: data.runtime, fiscal: data.fiscal ? { openFiscalNumber: data.fiscal.openFiscalNumber } : undefined,
    // телефон покупця чужого магазину не віддаємо (аудит 2026-12-08): для повернення вистачає імені, бонуси сервер бере з бази
    receipts: receipts.map((r) => {
      const slimmed = receiptWithoutCost(r)
      return slimmed.customer ? { ...slimmed, customer: { id: slimmed.customer.id, name: slimmed.customer.name } } : slimmed
    }),
    service: [], partial: true,
  })
  // чеки обох місць (старі зміни з чеками всередині й окремі записи) → як зміни: [{ data: шапка, receipts }], до 30 змін
  const select = async (needles) => {
    const hits = new Map() // id чека → { receipt, shiftId, storeId }
    for (const like of needles) for (const hit of await findReceipts(like, { networkId: network.id, limit: 60 })) hits.set(hit.receipt.id, hit)
    const headers = await shiftHeaders([...hits.values()])
    const shifts = new Map()
    for (const h of hits.values()) {
      const header = headers.get(h.shiftId)?.shift
      if (!header) continue
      if (!shifts.has(h.shiftId)) shifts.set(h.shiftId, { data: header, receipts: [] })
      shifts.get(h.shiftId).receipts.push(h.receipt)
    }
    return [...shifts.values()].slice(0, 30)
  }
  // звичайний номер нефіскального чека (1, 2, 3…) легко перебрати — за ним шукаємо лише в магазинах, де людина сама оформлює
  // повернення (аудит 2026-12-08); фіскальний номер і посилання е-чека — по всій мережі, як і було
  const ownPlace = (sid) => hasRule(network, user.id, String(sid ?? ''), 'refund')
  const isWanted = (r, sid) =>
    r.type !== 'return' && (r.fiscalNumber ? String(r.fiscalNumber) === query || r.publicId === query : r.publicId === query || (String(r.number) === query && ownPlace(sid)))
  const found = (await select(wanted)).map((row) => slim(row, row.receipts.filter((r) => isWanted(r, row.data.storeId)))).filter((s) => s.receipts.length)
  const ids = found.flatMap((s) => s.receipts.map((r) => r.id)).slice(0, 20)
  if (!ids.length) return { shifts: [] }
  const returns = (await select(ids.map((id) => ({ type: 'return', refundOf: { receiptId: id } }))))
    .map((row) => slim(row, row.receipts.filter((r) => r.type === 'return' && ids.includes(r.refundOf?.receiptId))))
    .filter((s) => s.receipts.length)
  return { shifts: [...found, ...returns] }
}

/**
 * Момент продажу для акцій: офлайн-чек приходить пізніше — беремо його час, якщо він не з майбутнього й не старший за 7 днів
 * (довше офлайн каса не працює); інакше — зараз.
 */
function saleMoment(draft) {
  const t = Date.parse(draft?.createdAt ?? draft?.at ?? '')
  return Number.isFinite(t) && t <= Date.now() + 60_000 && t >= Date.now() - 7 * 86400000 ? new Date(t) : new Date()
}

/** Знижка касира й списання бонусів — лише з правилами магазину (термінал перевіряє теж, але сервер йому не довіряє). */
function checkSaleRules(network, user, storeId, draft, customer, products) {
  if (draft?.type !== 'sale' || network.ownerId === user.id) return
  // знижка покупця й акції — не більші за автоматичну (картка покупця й акції на сервері); решта — знижка касира
  const claimed = (Number(draft.customerDiscount) || 0) + (Number(draft.promoDiscount) || 0)
  const buyer = Math.min(claimed, autoLimit(network, storeId, customer, draft.lines, products, saleMoment(draft)) + 0.001)
  // заокруглення ціни після знижки (правило мережі) — не знижка касира
  const roundOff = round2((draft.lines ?? []).reduce((acc, l) => acc + lineRoundOff(network, l), 0))
  const own = round2((Number(draft.manualDiscount) || 0) - buyer - roundOff)
  if (own > 0.005 && !hasRule(network, user.id, storeId, 'discount')) {
    // касир знижки не вводив — на пристрої застаріла знижка покупця
    const stale = Math.abs((Number(draft.manualDiscount) || 0) - roundOff - claimed) <= 0.005
    throw new ApiError(403, stale ? 'Знижка покупця чи акція змінилась — оновіть кошик' : 'Немає правила «Давати знижку»', { code: 'FORBIDDEN' })
  }
  if (Number(draft.bonus?.spent) > 0 && !hasRule(network, user.id, storeId, 'bonusSpend')) throw new ApiError(403, 'Немає правила «Списувати бонуси»', { code: 'FORBIDDEN' })
}

// унікальних номерів (екземплярів) більше немає (рішення власника 2026-12-01): instanceId / serials з пристрою не приймаємо
// ціна вручну (priceManual): ознака — лише true; listPrice («замість …») — з картки товару на сервері, пристрою віримо, лише коли курсу немає
// unstocked (продано понад залишок) рахує лише сервер (server/stock.js) — з пристрою не приймаємо
/** Марки акцизу рядка, як відскановано: рядки до 64 знаків. */
const lineStamps = (line) => (Array.isArray(line?.stamps) ? line.stamps.map(normalizeStamp).filter((s) => s && s.length <= 64) : [])
/** Скільки марок треба рядку: алкоголь з маркою (за кодом, lib/excise stampsByCode) — по одній на кожну одиницю. */
// у передоплаті / доплаті марок не беремо — лише в остаточному чеку, коли товар видають (partProduct ставить stampsLater)
const stampsNeed = (line, product) => (exciseOf(product)?.stamps && !product?.stampsLater ? Math.ceil(Number(line?.quantity) || 0) : 0)
/** Частина замовлення до видачі товару (передоплата, доплата) — марки потім. */
const stampsLaterOf = (draft) => Boolean(draft?.partPay && draft.partPay.kind !== 'final')

/**
 * Підакцизне в продажу (власник 2026-12-12: «по поводу акцизы так и сделай»; ще до ДПС): алкоголь і тютюн (за кодом чи
 * позначкою в картці) — лише з повним кодом УКТЗЕД (BAD_EXCISE); алкоголь з маркою — марка на кожну одиницю (NO_STAMP), у будь-якому
 * режимі каси; та сама марка двічі в чеку — ні (STAMP_TWICE: касир відсканував ту саму пляшку двічі). Реєстру проданих марок
 * немає (власник 2026-12-12: «это не наши проблемы что владелец покупает не у надежного поставщика»). Позиції не з каталогу —
 * без перевірки. products — картки товарів чека з бази (server/pricing.js productsOf).
 */
function refuseBadExcise(draft, products) {
  const seen = new Set()
  const later = stampsLaterOf(draft)
  for (const line of draft.lines ?? []) {
    const product = partProduct(products.get(String(line?.productId ?? '')), later)
    if (!product) continue
    const problem = exciseProblem(product)
    if (problem) throw new ApiError(400, problem, { code: 'BAD_EXCISE' })
    const stamps = lineStamps(line)
    if (stamps.length < stampsNeed(line, product)) throw new ApiError(400, `«${product.name ?? line.name}»: відскануйте марку акцизу кожної одиниці`, { code: 'NO_STAMP' })
    for (const s of stamps.slice(0, stampsNeed(line, product))) {
      if (seen.has(s)) throw new ApiError(400, `Марка ${s} — двічі в чеку`, { code: 'STAMP_TWICE' })
      seen.add(s)
    }
  }
}

/**
 * Акциз рядка продажу — лише з картки товару (пристрою не віримо): код УКТЗЕД, роздрібний акциз 5 % (excise: 5) і марки акцизу —
 * для алкоголю по одній на одиницю (Закон 265/95 ст. 3 п. 11; перевірив refuseBadExcise).
 */
function exciseFields(line, product) {
  const excise = exciseOf(product)
  if (!excise) return {}
  const need = stampsNeed(line, product)
  return {
    uktzed: uktzedDigits(product.uktzed),
    ...(excise.retail5 ? { excise: 5 } : {}),
    ...(need ? { stamps: lineStamps(line).slice(0, need) } : {}),
  }
}
// stampsAnyway / stampsRepeat («Продати все одно», до 2026-12-12) — від старого пристрою не приймаємо
// ставка ПДВ (vat) — лише в чеку платника ПДВ і лише за даними сервера (lineVat), не з пристрою
const saleLine = ({ cost: claimed, instanceId: _i, serials: _s, unstocked: _u, priceManual, listPrice: claimedList, uktzed: _k, excise: _e, stamps: _m, stampsAnyway: _a, stampsRepeat: _r, vat: claimedVat, ...line }, cost, list = null, product = null, raw = line, vatPayer = false) => ({
  ...line,
  ...(cost != null ? { cost } : Number(claimed) > 0 ? { cost: round2(claimed) } : {}),
  ...(priceManual === true ? { priceManual: true, ...(list != null ? { listPrice: list } : Number(claimedList) > 0 ? { listPrice: round2(claimedList) } : {}) } : {}),
  ...exciseFields(raw, product),
  ...(vatPayer ? { vat: lineVat(claimedVat, product) } : {}),
})

/**
 * Платник ПДВ — господарська одиниця магазину з ІПН (дані ДПС: network.prro.units[].ipn; так само чек рахує й друкує
 * src/lib/prro.js receiptPlace), а не прапорець від пристрою (аудит 2026-12-13).
 */
const vatPayerOf = (network, storeId) => Boolean(prroOf(network)?.units?.find((u) => u.storeId === storeId)?.ipn)
/** Прапорець платника ПДВ у чернетці — лише з сервера: true або немає (як і в чеках, проведених на пристрої). */
function setVatPayer(draft, vatPayer) {
  if (!draft || typeof draft !== 'object') return
  if (vatPayer) draft.vatPayer = true
  else delete draft.vatPayer
}

/**
 * Ставка ПДВ рядка продажу: ставку визначає закон за кодом УКТЗЕД (алкоголь і тютюн — 20 %, зерно й олійне насіння — 14 %;
 * src/lib/excise.js vatByCode fixed) — лише вона, що б не прислав пристрій і що б не лежало в картці; інакше — ставка з картки
 * товару на сервері (ліки 7 % — як вибрали в картці); позиція не з каталогу — як прислав пристрій (не задано — 20 %).
 */
function lineVat(claimed, product) {
  const byCode = product ? vatByCode(product.uktzed) : null
  if (byCode?.fixed) return byCode.vat
  return vatKey(product ? product.vat : claimed)
}

/**
 * Повернення — акциз, код, ставка ПДВ і марки як у чеку продажу. Марки — наступних одиниць після вже повернених (already — скільки
 * цієї позиції повернули раніше; аудит 2026-12-13: друге часткове повернення слало марку пляшки, яку вже повернули першим).
 */
const returnLine = ({ cost: _c, instanceId: _i, serials: _s, unstocked: _u, uktzed: _k, excise: _e, stamps: _m, stampsAnyway: _a, stampsRepeat: _r, vat: _v, ...line }, sold, already = 0) => {
  const from = Math.max(0, Math.round(Number(already) || 0))
  return {
    ...line,
    productId: sold.productId ?? line.productId,
    ...(sold.cost != null ? { cost: sold.cost } : {}),
    ...(sold.vat != null ? { vat: sold.vat } : {}),
    ...(sold.uktzed ? { uktzed: sold.uktzed } : {}),
    ...(sold.excise ? { excise: sold.excise } : {}),
    ...(sold.stamps?.length ? { stamps: sold.stamps.slice(from, from + Math.ceil(Number(line.quantity) || 0)) } : {}),
  }
}
/** Рядки чека повернення: марки кожного — після вже повернених раніше (back — returnedOf) і попередніх рядків цього ж чека. */
function returnLines(draft, original, back) {
  const taken = new Map() // позиція → скільки одиниць уже «забрали» марок
  return draft.lines.map((l) => {
    const index = l.lineIndex
    const already = taken.has(index) ? taken.get(index) : (back?.get(index) ?? 0)
    taken.set(index, round3(already + (Number(l.quantity) || 0)))
    return returnLine(l, original.lines[index], already)
  })
}

/** Продаж не власника: правила «Знижка» й «Списувати бонуси», ціни й межі знижок — за картками товарів; ціна вручну — лише з правилом. */
function checkSale(network, user, storeId, draft, customer, products, rates) {
  checkSaleRules(network, user, storeId, draft, customer, products)
  if (network.ownerId === user.id) return
  const limit = Number(rulesOf(network, user.id).locations[storeId]?.discountLimit)
  checkPrices({ network, products, rates, lines: draft.lines, storeId, at: saleMoment(draft), canPrice: hasRule(network, user.id, storeId, 'priceEdit'), memberLimit: limit > 0 ? Math.min(100, limit) : null, buyerPct: Math.min(100, Math.max(0, Number(customer?.discount) || 0)) })
}

/**
 * POST /api/cash/check { networkId, storeId, registrarId, receipt } → { quote } — перед оплатою карткою: чек пройде за цими цінами,
 * знижками й бонусами (2 год). Не пройде — та сама відмова, що дав би чек, але ще до списання з картки.
 */
export async function checkReceiptDraft(who, body) {
  const { user } = who
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const draft = body?.receipt
  await requireWorkplace(who, network, storeId, String(body?.registrarId ?? ''))
  await requireSeller(network, user, storeId, String(body?.registrarId ?? ''))
  if (draft?.type === 'return') return checkReturnDraft(network, user, storeId, String(body?.registrarId ?? ''), draft)
  if (draft?.type !== 'sale') throw new ApiError(400, 'Перевіряється лише продаж чи повернення')
  setVatPayer(draft, vatPayerOf(network, storeId))
  checkReceipt(draft, {}, network)
  const customer = await findCustomer(pool, network.id, draft.customer?.id)
  const products = await productsOf(network.id, draft.lines)
  refuseBadQty(draft, products, null)
  refuseBadExcise(draft, products)
  checkSale(network, user, storeId, draft, customer, products, await ratesFor(network, products))
  bonusOf(network, draft, null, customer)
  // відкладений кошик уже оплатили чи видали з іншого пристрою — теж до термінала
  await savedCartOf(network, storeId, draft)
  // залишку немає — ще до термінала (остаточно, під замком магазину, перевіряє сам чек)
  await refuseShortStock(network, storeId, draft, products)
  return { quote: makeQuote({ userId: user.id, networkId: network.id, storeId, draft }) }
}

/**
 * POST /api/cash/check з чеком повернення → { ok: true } (аудит 2026-12-13): ПЕРЕД поверненням на картку через термінал — ті самі
 * перевірки, що й сам чек повернення (кількість — TOO_MANY, спосіб виплати — REFUND_WAY, режим каси, передоплата, ДПС), під тими
 * самими замками (черга каси й чек продажу). Інакше термінал повертав гроші, а чек потім відмовляв — гроші повернуто, чека немає.
 * Той самий id уже проведено з тими самими позиціями (відповідь загубилась) — { ok: true, done: true }.
 */
async function checkReturnDraft(network, user, storeId, registrarId, draft) {
  if (!hasRule(network, user.id, storeId, 'refund')) throw new ApiError(403, 'Немає правила «Оформлювати повернення»', { code: 'FORBIDDEN' })
  if (Array.isArray(draft.lines)) draft.lines = draft.lines.map((l) => ({ ...l, lineIndex: lineIndexOf(l?.lineIndex) }))
  const original = await findSale(network.id, draft.refundOf?.receiptId)
  refundOfServer(draft, original)
  setVatPayer(draft, Boolean(original?.vatPayer))
  return inQueue(registrarId, () => underLocks(lockKeys(network, storeId, draft), async () => {
    const { shift } = await requireShiftSeller(network, user, storeId, registrarId)
    const existing = await sameReceipt(network.id, storeId, shift, draft)
    if (existing) {
      if (existing.type === 'return' && returnKey(existing) === returnKey(draft)) return { ok: true, done: true }
      throw new ApiError(409, 'Повернення за цим чеком уже проведено з іншими позиціями — оновіть сторінку й перевірте', { code: 'RETURN_DIFFERS' })
    }
    refuseFinishedShift(shift)
    checkReceipt(draft, shift, network, !saleWithoutDps(original))
    const payer = original?.partPay ? await checkPartReturn(network, draft, original) : original
    refuseBadQty(draft, await productsOf(network.id, draft.lines), original)
    await checkReturn(network, draft, payer)
    if (!returnModeOk(original.mode, shift.mode)) throw new ApiError(409, returnModeText(original.mode), { code: 'MODE' })
    // на картку — дозвіл терміналу (server/terminals.js): саме ця сума, саме за цим чеком повернення (аудит 2026-12-13)
    const card = round2(paymentParts(draft).card)
    const permit = card > 0 && typeof draft.id === 'string' && draft.id ? makeRefundPermit({ userId: user.id, networkId: network.id, storeId, receiptId: String(original.id), returnId: draft.id, card }) : undefined
    return { ok: true, permit }
  }))
}

/**
 * POST /api/cash/receipt { networkId, storeId, registrarId, receipt } → { receipt, shift, records }
 * receipt — від термінала (без номера й фіскальних полів); повтор того самого receipt.id — той самий чек.
 */
export async function addReceipt(who, body) {
  const { user } = who
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const registrarId = String(body?.registrarId ?? '')
  const draft = body?.receipt
  await requireWorkplace(who, network, storeId, registrarId)
  // галочки «Фіскалізувати чек» більше немає (власник 2026-12-12: «фискальный чек галочку удаляй она не нужна у нас для этого
  // тестовый режим есть!»): на робочій касі кожен продаж і передоплата — через ДПС. Старий пристрій, що просить «без ДПС», —
  // відмова (а не тихо фіскальний чек, якого касир не чекав); для перевірок — тестовий режим каси
  if (body?.fiscalize === false) {
    throw new ApiError(409, 'Чеків без фіскалізації більше немає: на робочій касі кожен чек іде в податкову (для перевірок — тестовий режим каси). Оновіть сторінку.', { code: 'FISCAL_ONLY' })
  }
  if (draft?.type === 'return' && !hasRule(network, user.id, storeId, 'refund')) throw new ApiError(403, 'Немає правила «Оформлювати повернення»', { code: 'FORBIDDEN' })
  // позиція повернення — ціле число від 0 ("0" і 0 інакше рахувались би як дві різні позиції)
  if (draft?.type === 'return' && Array.isArray(draft.lines)) draft.lines = draft.lines.map((l) => ({ ...l, lineIndex: lineIndexOf(l?.lineIndex) }))
  // повернення: «Продавець» — той, хто продав (чек продажу може бути з іншого магазину мережі)
  const original = draft?.type === 'return' ? await findSale(network.id, draft.refundOf?.receiptId) : null
  refundOfServer(draft, original)
  // платник ПДВ — за даними ДПС магазину (продаж) чи як у чеку продажу (повернення), а не прапорець від пристрою
  setVatPayer(draft, draft?.type === 'return' ? Boolean(original?.vatPayer) : vatPayerOf(network, storeId))
  // продавець продажу — хто вибраний на касі (стіл продавця, src/lib/sellers.js); права й касир — того, хто ввійшов
  const seller = draft?.type === 'sale' ? await sellerOf(network, user, storeId, draft.sellerId) : user
  // черга каси, а всередині — замки між касами (залишок магазину, чек продажу, покупець): перевірка й запис — одне ціле
  return inQueue(registrarId, () => underLocks(lockKeys(network, storeId, draft), async () => {
    // відповідь на чек загубилась, а зміну тим часом закрили (інший пристрій, північ): чек уже є — віддаємо його, а не «немає зміни»
    // (інакше каса вирішила б, що чека немає, і товар продали б удруге; чек у фоні, src/lib/receipt-jobs.js)
    if (draft?.type === 'sale' && draft.id && !(await openShiftOf(registrarId, network.id))) {
      await requireSeller(network, user, storeId, registrarId)
      const closed = await sameReceipt(network.id, storeId, { receipts: [] }, { type: 'sale', id: draft.id })
      if (closed && !saleDiffers(closed, draft)) return seenBy(network, user, { receipt: closed, records: [], stock: await currentStock(pool, network.id, receiptPlaces(closed, storeId)) })
    }
    const { cashier, shift: opened } = await requireShiftSeller(network, user, storeId, registrarId)
    let shift = opened
    const shiftCtx = shift.fiscal ? contextFor(network, storeId, shiftPrro(shift), shift.mode, cashier) : null
    const existing = await sameReceipt(network.id, storeId, shift, draft)
    // той самий чек уже «відправлявся» (ДПС прийняла, а запис упав): дописати з відповіддю ДПС, а не слати в ДПС другий
    const own = !existing && typeof draft?.id === 'string' && draft.id ? await pendingOf('receipt', draft.id) : null
    if (own && (own.networkId !== network.id || own.registrarId !== registrarId)) throw new ApiError(409, 'Чек з таким номером уже є — оновіть сторінку', { code: 'DUPLICATE' })
    if (own) {
      const settled = await settleFiscal(shiftCtx, own)
      if (settled.state === 'unknown') throw new ApiError(503, PENDING_UNKNOWN, { code: 'DPS_PENDING' })
      if (settled.state === 'done') {
        const done = await afterDps(() => finishPending(network, own, settled.result))
        if (done) return seenBy(network, user, { receipt: done.receipt, shift: done.updated, records: recordsFor(network, user, done.written), stock: done.stock })
      }
    }
    if (existing) {
      // той самий id повернення, але інші позиції (відповідь загубилась, касир змінив вибір) — не видаємо чужий чек за «успіх»
      if (existing.type === 'return' && draft?.type === 'return' && returnKey(existing) !== returnKey(draft)) {
        throw new ApiError(409, 'Повернення за цим чеком уже проведено з іншими позиціями — оновіть сторінку й перевірте', { code: 'RETURN_DIFFERS' })
      }
      // той самий id продажу, але інша сума чи оплата (аудит 2026-12-13): це не повтор того самого чека — старий за «успіх» не віддаємо
      const differs = draft?.type === 'sale' ? saleDiffers(existing, draft) : ''
      if (differs) throw new ApiError(409, differs, { code: 'SALE_DIFFERS' })
      // повтор запиту (відповідь загубилась): залишки й бонуси вже пораховано — віддаємо, що є
      const stock = await currentStock(pool, network.id, receiptPlaces(existing, storeId))
      return seenBy(network, user, { receipt: existing, shift, records: [], stock })
    }
    refuseFinishedShift(shift)
    // інші чернетки каси (ДПС прийняла, запис упав) — дописати до нового чека: номери, залишки й Z-звіт без пропусків
    if (shiftCtx) {
      await settlePending(network, registrarId, shiftCtx)
      shift = (await openShiftOf(registrarId, network.id)) ?? shift
    }
    // стара зміна, відкрита без ДПС (до 2026-12-12), — нових продажів у ній немає: лише закрити (повернення її чеків — можна)
    if (draft?.type === 'sale' && !shift.fiscal) throw new ApiError(409, 'Зміна відкрита без ДПС — закрийте її. Продавати можна лише через ДПС (робочий або тестовий режим).', { code: 'NO_DPS' })
    // продаж без ДПС повертається без ДПС — фіскального номера в нього немає
    checkReceipt(draft, shift, network, draft.type !== 'return' || !saleWithoutDps(original))
    // часткова сплата: що вже внесено й номер чека передоплати — за чеками на сервері (пристрою не віримо)
    const part = draft.type === 'sale' && draft.partPay ? await checkPart(network, draft, shift) : null
    // марки акцизу — лише в остаточному чеку, коли товар видають (передоплата й чергова сплата — без марок: пляшку ще не продано)
    const stampsLater = Boolean(part && part.kind !== 'final')
    if (stampsLater) draft.lines = draft.lines.map(({ stamps: _m, stampsAnyway: _a, ...l }) => l)
    // повернення частини замовлення: гроші — від усього внесеного за замовлення (остаточний чек) або від самої частини
    const payer = draft.type === 'return' && original?.partPay ? await checkPartReturn(network, draft, original) : original
    // продаж за відкладеним кошиком — саме цим чеком (власник 2026-12-16): удруге той самий кошик не продаємо
    const savedCartId = draft.type === 'sale' && !part ? await savedCartOf(network, storeId, draft) : null
    const customer = await findCustomer(pool, network.id, draft.customer?.id)
    // згода, яку дали перед терміналом: картку вже списано — чек проходить за тими цінами
    const agreed = draft.type === 'sale' && validQuote(body?.quote, { userId: user.id, networkId: network.id, storeId, draft })
    const products = await productsOf(network.id, draft.lines)
    refuseBadQty(draft, products, original)
    const rates = await ratesFor(network, products)
    // доплата за замовленням: ціни й знижки — ті, що в чеку передоплати (checkPart звірив), не за картками товарів сьогодні
    if (draft.type === 'sale' && !agreed && !(part && part.kind !== 'prepay')) checkSale(network, user, storeId, draft, customer, products, rates)
    // підакцизне: код УКТЗЕД і марки (ще до ДПС)
    if (draft.type === 'sale') refuseBadExcise(draft, products)
    // залишку не вистачає (два касири, останній товар) — відмова ще до ДПС, під замком магазину; на тестовій касі теж (тест — як
    // справжній продаж), хоч і не списує
    if (draft.type === 'sale') await refuseShortStock(network, storeId, draft, products)
    const returned = draft.type === 'return' ? await checkReturn(network, draft, payer) : null
    // повернення — на касі в тому самому режимі, що й продаж: фіскальний чек не повертають без ДПС і навпаки
    if (draft.type === 'return' && !returnModeOk(original.mode, shift.mode)) throw new ApiError(409, returnModeText(original.mode), { code: 'MODE' })
    // фіскалізувати? Продаж і передоплата — завжди (зміна без ДПС продавати не дає, вище); повернення — як чек продажу: старий
    // продаж без ДПС (каса була без ДПС чи nofiscal до 2026-12-12) повертається без ДПС
    const fiscalize = draft.type === 'return' ? !saleWithoutDps(original) : true
    const money = bonusOf(network, draft, payer, customer, shift.mode)
    const { nextReceipt } = await counters(network.id, registrarId, shift.mode)
    const receipt = {
      ...draft,
      id: typeof draft.id === 'string' && draft.id ? draft.id : randomUUID(),
      publicId: await safePublicId(draft.publicId),
      number: nextReceipt,
      fiscalNumber: null,
      offline: undefined,
      mode: shift.mode,
      // «Касир» — офіційний касир зміни (від чийого імені чек у ДПС); «Продавець» — учасник, що провів чек
      cashierName: shift.cashierName,
      sellerName: personName(seller),
      sellerId: seller.id,
      ...(original?.sellerName ? { sellerName: original.sellerName, sellerId: original.sellerId ?? undefined } : {}),
      ...(draft.type === 'return' ? { refundedBy: personName(user), refundedById: user.id } : {}),
      customer: money.customer ?? undefined,
      bonus: money.bonus ? { ...money.bonus, balance: round2(customer?.bonus ?? 0) } : undefined,
      // товар повернення — той, що в чеку продажу; собівартість — з картки товару (повернення — як у продажу)
      lines: draft.type === 'return' ? returnLines(draft, original, returned) : draft.lines.map((l) => (saleLine(l, costOf(network, products.get(String(l.productId ?? '')), rates), l.priceManual === true ? listPriceOf(network, products.get(String(l.productId ?? '')), rates) : null, partProduct(products.get(String(l.productId ?? '')), stampsLater), l, draft.vatPayer === true))),
      createdAt: new Date().toISOString(),
      // частка замовлення — лише з сервера: продаж — checkPart, повернення — як у чеку продажу
      partPay: part ? part.partPay : draft.type === 'return' && original?.partPay ? { ...original.partPay } : undefined,
      // за яким відкладеним кошиком чек (null — звичайний продаж): інший кошик ним не оплатити (server/sync.js checkCartPayments).
      // Старий пристрій поля не присилає — його й немає
      savedCartId: draft.type === 'sale' && !part && 'savedCartId' in draft ? savedCartId : undefined,
      // повернення старого продажу без ДПС не йшло в ДПС — не входить у Z-звіт
      ...(shift.fiscal && !fiscalize ? { nofiscal: true } : {}),
    }
    const ctx = fiscalize ? shiftCtx : null
    if (ctx) {
      // каса в офлайні: ДПС щойно не відповідала — чек не чекає нової спроби зв’язку (раніше до 20 с на кожен); повертає в онлайн tick
      await fiscalEngine().syncOffline(ctx, { quietMs: OFFLINE_QUIET_MS }).catch(() => {})
      // чернетка ДО ДПС: упаде запис після ДПС — повтор і наступна дія каси дописують чек з неї (server/cash-pending.js)
      const body = { receipt, storeId, userId: user.id, shiftId: shift.id, delta: money.delta, unstocked: returned?.unstocked ? [...returned.unstocked] : null }
      await holdPending({ kind: 'receipt', id: receipt.id, registrarId, networkId: network.id, body })
      let result
      try {
        result = await fiscal(() => fiscalEngine().register(ctx, checkDocument(ctx, receipt), { kind: 'check', onLocal: onLocalFor('receipt', receipt.id) }))
      } catch (error) {
        // ДПС відмовила — документа там немає (інше — обрив: перевіримо за номером під час повтору)
        if (error.code === 'DPS_REJECTED') await dropPending('receipt', receipt.id)
        throw error
      }
      await answered('receipt', receipt.id, result)
      // fiscalSum — рівно CHECKTOTAL/SUM, що пішла в ДПС (QR чека: sm), createdAt — мить документа (ORDERDATE / ORDERTIME)
      Object.assign(receipt, fiscalFields(result), { createdAt: result.at, fiscalSum: fiscalSumOf(receipt) })
    }
    const write = () => writeReceipt(network, user.id, storeId, shift, receipt, { delta: money.delta, original, unstocked: returned?.unstocked, pendingId: ctx ? receipt.id : null })
    const done = await (ctx ? afterDps(write) : write())
    return seenBy(network, user, { receipt: done.receipt, shift: done.updated, records: recordsFor(network, user, done.written), stock: done.stock })
  }))
}

/** Чек уже в ДПС, а запис у базу відмовив: це не «чека немає» — каса повторює той самий чек, а він допишеться з чернетки. */
async function afterDps(write) {
  try {
    return await write()
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw new ApiError(503, `Чек уже в ДПС, але ще не записаний: ${error.message}`, { code: 'DPS_PENDING' })
    throw error
  }
}

/**
 * Запис чека: окремий запис зміни нового виду (чи в шапку старої), залишки, бонуси покупця, марки — однією транзакцією. pendingId —
 * чернетка цього чека (server/cash-pending.js) зникає тією ж транзакцією. → { receipt, updated (зміна), written, stock }.
 */
async function writeReceipt(network, userId, storeId, shift, receipt, { delta = 0, original = null, unstocked = null, pendingId = null } = {}) {
  // зміна нового виду: чек — окремий невеликий запис; шапка зміни змінюється лише тоді, коли в ній уперше працює ця людина
  // (видимість закритої зміни). Стара зміна (відкрита до 2026-12-12) — як раніше, чек усередині, до її закриття
  const people = [receipt.sellerId, receipt.refundedById].filter((id) => id && !(shift.workers ?? []).includes(id))
  const updated = apart(shift) ? (people.length ? { ...shift, workers: [...new Set([...(shift.workers ?? []), ...people])] } : shift) : { ...shift, receipts: [...shift.receipts, receipt] }
  const receiptRow = apart(shift) ? receiptEntry(receipt, shift) : null
  const entries = receiptRow ? [...(updated !== shift ? [{ collection: 'shifts', id: updated.registrarId, data: updated }] : []), receiptRow] : [{ collection: 'shifts', id: updated.registrarId, data: updated }]
  // чек, залишки й бонуси покупця — однією транзакцією
  const { written, stock } = await writeServer(entries, userId, {
    within: async (client) => {
      const entries = []
      if (pendingId) await dropPending('receipt', pendingId, client)
      if (receipt.bonus) {
        const fresh = await findCustomer(client, network.id, receipt.customer.id)
        // тестовий чек бонусів не міняє (і чернетка, дописана після обриву, — теж; bonusOf уже дав 0, тут — ще раз)
        const change = modeOf(receipt.mode) === 'test' ? 0 : delta
        const balance = Math.max(0, round2((Number(fresh?.bonus) || 0) + change))
        receipt.bonus.balance = balance
        if (fresh && change !== 0) entries.push({ collection: 'customers', id: receipt.customer.id, data: { ...fresh, bonus: balance } })
      }
      // «Продавати товар, якого немає» (store.sellAtZero, власник 2026-12-05): понад залишок — без руху (server/stock.js)
      if (receipt.type === 'sale' && sellsAtZero(network, storeId) && receiptMoves(receipt, storeId).length) {
        const have = new Map((await currentStock(client, network.id, receiptPlaces(receipt, storeId))).map((s) => [s.productId, s.qty]))
        receipt.lines = saleUnstocked(receipt.lines, have)
      }
      if (receipt.type === 'return') receipt.lines = returnUnstocked(receipt.lines, original, unstocked)
      // чек тестової каси залишку не міняє (server/stock.js testReceipt)
      // запис чека — з тим, що щойно дописали (бонуси, продане понад залишок)
      if (receiptRow) receiptRow.data = receiptEntry(receipt, shift).data
      return { entries, moves: receiptMoves(receipt, storeId), networkId: network.id }
    },
  })
  return { receipt, updated, written, stock }
}

/** Картка товару для рядка передоплати / чергової сплати: марок акцизу ще не треба (їх сканують в остаточному чеку). */
const partProduct = (product, stampsLater) => (product && stampsLater ? { ...product, stampsLater: true } : (product ?? null))

/** Магазин продає товар, якого немає (залишок 0 і менше): налаштування store.sellAtZero, вмикає лише власник. */
const sellsAtZero = (network, storeId) => (network.stores ?? []).some((s) => s.id === storeId && s.sellAtZero === true)

/** Продаж рухає залишок магазину: товари з каталогу, не передоплата й не чергова сплата (товар списує остаточний чек). */
const movesStock = (draft) => draft?.type === 'sale' && Array.isArray(draft.lines) && draft.lines.some((l) => l?.productId) && (!draft.partPay || draft.partPay.kind === 'final')

/** Замки чека (underLocks): залишок магазину, чек продажу, що повертають, бонуси покупця. */
function lockKeys(network, storeId, draft) {
  const keys = []
  if (movesStock(draft) && !sellsAtZero(network, storeId)) keys.push(`stock:${network.id}:${storeId}`)
  if (draft?.type === 'return' && typeof draft.refundOf?.receiptId === 'string') keys.push(`sale:${network.id}:${draft.refundOf.receiptId}`)
  if (draft?.type === 'sale' && Number(draft.bonus?.spent) > 0 && draft.customer?.id) keys.push(`customer:${network.id}:${String(draft.customer.id)}`)
  // той самий відкладений кошик з двох кас — по черзі: друга побачить, що його вже оплачено
  const cartId = draft?.type === 'sale' ? (draft.savedCartId ?? draft.partPay?.savedCartId) : null
  if (typeof cartId === 'string' && cartId) keys.push(`cart:${network.id}:${cartId}`)
  return keys
}

/**
 * Кількість позицій — за точністю одиниці (src/lib/units; власник 2026-12-12): штуки лише цілі, кг — до 3 знаків. Продаж — за
 * одиницею товару з каталогу (позиція не з каталогу — без перевірки); повернення — за одиницею проданої позиції (старий чек з
 * «1,5 шт» повертається як був). Доплата за замовленням — позиції чека передоплати, їх уже перевірили (чи вони давні).
 */
function refuseBadQty(draft, products, original) {
  if (draft.type === 'sale' && draft.partPay && draft.partPay.kind !== 'prepay') return
  const lines = (draft.lines ?? []).map((l) => {
    if (draft.type !== 'return') return { name: l.name, quantity: l.quantity, unit: products.get(String(l?.productId ?? ''))?.unit || (products.has(String(l?.productId ?? '')) ? 'pcs' : null) }
    const sold = original?.lines?.[l.lineIndex]
    const unit = sold?.productId ? sold.unit || products.get(String(sold.productId))?.unit || null : null
    return { name: sold?.name ?? l.name, quantity: l.quantity, unit: unit && qtyFits(sold.quantity, unit) ? unit : null }
  })
  const problem = qtyProblem(lines)
  if (problem) throw new ApiError(400, problem, { code: 'BAD_QTY' })
}

const qtyText = (qty, unit) => `${String(round3(qty)).replace('.', ',')} ${UNITS[unit]?.short ?? 'шт'}`

/**
 * «Продавати товар, якого немає» вимкнено (store.sellAtZero, типово): продаж — не більше залишку магазину (власник 2026-12-12).
 * Перевіряємо ДО ДПС (інакше чек уже в податковій, а в нас його немає) і під замком магазину (underLocks stock:…): другий касир
 * чекає, поки перший чек запишеться, і бачить уже новий залишок — відмова «“Товар”: залишок лише N», а не мінус. Магазин з
 * увімкненим «Продавати товар, якого немає», повернення, передоплата й позиції не з каталогу — без перевірки.
 * products — картки товарів чека з бази (server/pricing.js productsOf).
 */
async function refuseShortStock(network, storeId, draft, products) {
  if (!movesStock(draft) || sellsAtZero(network, storeId)) return
  const lines = draft.lines.filter((l) => products.has(String(l?.productId ?? ''))).map(({ unstocked: _u, ...l }) => l)
  const moves = draftMoves({ ...draft, lines }, storeId)
  if (!moves.length) return
  const have = new Map((await currentStock(pool, network.id, moves)).map((s) => [String(s.productId), s.qty]))
  for (const m of moves) {
    const left = Math.max(0, round3(have.get(String(m.productId)) ?? 0))
    if (-m.delta > left + 0.0005) {
      const product = products.get(String(m.productId))
      throw new ApiError(409, left > 0 ? `«${product?.name ?? 'Товар'}»: залишок лише ${qtyText(left, product?.unit)}` : `«${product?.name ?? 'Товар'}» — немає в наявності`, { code: 'NO_STOCK' })
    }
  }
}

/**
 * Службова операція вже проведена (за id): у відкритій зміні каси, а ні — у змінах мережі (зміну могли закрити між спробами).
 * З тим самим id в іншому магазині — помилка (id чужої операції не підставиш).
 */
async function sameServiceOp(networkId, storeId, shift, id) {
  const here = (shift.service ?? []).find((x) => x.id === id)
  if (here) return here
  const { rows } = await pool.query(
    `SELECT data FROM records WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted AND data->>'runtime' = 'server'
       AND data->>'networkId' = $1 AND data->'service' @> $2::jsonb LIMIT 1`,
    [String(networkId), JSON.stringify([{ id }])]
  )
  const found = rows[0]?.data
  if (!found) return null
  if (found.storeId !== storeId) throw new ApiError(409, 'Операція з таким номером уже є — оновіть сторінку', { code: 'DUPLICATE' })
  return (found.service ?? []).find((x) => x.id === id) ?? null
}

/** POST /api/cash/service { networkId, storeId, registrarId, op: { id, type, amount } } → { op, shift, records } */
export async function serviceCash(who, body) {
  const { user } = who
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const registrarId = String(body?.registrarId ?? '')
  await requireWorkplace(who, network, storeId, registrarId)
  return inQueue(registrarId, async () => {
    const { cashier, shift: opened } = await requireShiftSeller(network, user, storeId, registrarId)
    let shift = opened
    const draft = body?.op ?? {}
    // повтор тієї самої операції (відповідь загубилась; пристрій тримає id, поки вона не пройде — lib/shifts serviceCash) — та сама
    // операція, а не друга в ДПС і в касі (власник 2026-12-12: «исправь служебные внесения и выдача»)
    const opId = typeof draft.id === 'string' && /^[\w-]{1,64}$/.test(draft.id) ? draft.id : null
    const existing = opId ? await sameServiceOp(network.id, storeId, shift, opId) : null
    if (existing) return seenBy(network, user, { op: existing, shift, records: [] })
    refuseFinishedShift(shift)
    const shiftCtx = shift.fiscal ? contextFor(network, storeId, shiftPrro(shift), shift.mode, cashier) : null
    // та сама операція вже «відправлялась» (ДПС прийняла, запис упав) — дописати, а не слати в ДПС другу
    const own = opId ? await pendingOf('service', opId) : null
    if (own && (own.networkId !== network.id || own.registrarId !== registrarId)) throw new ApiError(409, 'Операція з таким номером уже є — оновіть сторінку', { code: 'DUPLICATE' })
    if (own) {
      const settled = await settleFiscal(shiftCtx, own)
      if (settled.state === 'unknown') throw new ApiError(503, PENDING_UNKNOWN, { code: 'DPS_PENDING' })
      if (settled.state === 'done') {
        const done = await finishPending(network, own, settled.result)
        if (done) return seenBy(network, user, done)
      }
    }
    if (shiftCtx) {
      await settlePending(network, registrarId, shiftCtx)
      shift = (await openShiftOf(registrarId, network.id)) ?? shift
    }
    if (draft.type !== 'in' && draft.type !== 'out') throw new ApiError(400, 'Невідома операція')
    const amount = round2(draft.amount)
    if (!(amount > 0)) throw new ApiError(400, 'Введіть суму більше нуля')
    if (draft.type === 'out') {
      const cash = (await shiftReceipts(shift)).reduce((acc, r) => acc + (r.type === 'return' ? -1 : 1) * (r.payments?.cash ?? (r.method === 'card' ? 0 : r.total)), 0)
      const service = (shift.service ?? []).reduce((acc, s) => acc + (s.type === 'in' ? s.amount : -s.amount), 0)
      const inDrawer = round2(cash + service)
      if (amount > inDrawer) throw new ApiError(409, `У касі лише ${inDrawer.toFixed(2).replace('.', ',')} грн готівки`, { code: 'NOT_ENOUGH_CASH' })
    }
    const { nextReceipt } = await counters(network.id, registrarId, shift.mode)
    const op = {
      id: opId ?? randomUUID(),
      type: draft.type,
      amount,
      number: nextReceipt,
      mode: shift.mode,
      cashierName: shift.cashierName,
      // хто провів службовий чек (касир — від чийого імені, cashierName)
      byName: personName(user),
      byId: user.id,
      at: new Date().toISOString(),
      fiscalNumber: null,
    }
    const ctx = shiftCtx
    if (ctx) {
      await holdPending({ kind: 'service', id: op.id, registrarId, networkId: network.id, body: { op, shiftId: shift.id, userId: user.id } })
      let result
      try {
        result = await fiscal(() => fiscalEngine().register(ctx, serviceCashDocument(ctx, op.type, amount), { kind: 'service', onLocal: onLocalFor('service', op.id) }))
      } catch (error) {
        if (error.code === 'DPS_REJECTED') await dropPending('service', op.id)
        throw error
      }
      await answered('service', op.id, result)
      Object.assign(op, fiscalFields(result), { at: result.at })
    }
    const updated = { ...shift, service: [...(shift.service ?? []), op] }
    const records = await saveShift(updated, user.id)
    if (ctx) await dropPending('service', op.id)
    return seenBy(network, user, { op, shift: updated, records })
  })
}

/**
 * POST /api/cash/close { networkId, storeId, registrarId, auto? } → { shift (закрита, з Z-звітом), records }
 * Закриває той, хто продає від імені касира зміни, або людина з правилом «Закривати чужу зміну».
 */
export async function closeShift({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  return closeShiftNow(network, user, String(body?.storeId ?? ''), String(body?.registrarId ?? ''), { auto: Boolean(body?.auto) })
}

/**
 * Закрити зміну каси (Z-звіт і закриття в ДПС ключем касира зміни). user — хто закриває; system — закриває сам EBox (сервер:
 * автозакриття, звільнення людини чи видалення ключа, власник 2026-12-12) — без перевірки правил, у чеках «EBox (автоматично)».
 */
async function closeShiftNow(network, user, storeId, registrarId, { auto = false, system = false } = {}) {
  return inQueue(registrarId, async () => {
    let shift = await openShiftOf(registrarId, network.id)
    if (!shift || shift.storeId !== storeId) return { shift: null, records: [] } // уже закрито
    if (!system && !isPerson(network, user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
    // зміна каси — спільна для всіх, хто продає в магазині: закриває будь-хто з них (або з правилом «Закривати чужу зміну»)
    const own = system || hasRule(network, user.id, storeId, 'sell')
    if (!own && !hasRule(network, user.id, storeId, 'closeOthersShift')) {
      throw new ApiError(403, 'Немає правила «Закривати чужу зміну»', { code: 'FORBIDDEN' })
    }
    const actorId = user?.id ?? network.ownerId
    // підписує касир зміни (його ключ), хоч би хто натиснув «Закрити»
    let fiscalClose = {}
    const ctx = shift.fiscal ? contextFor(network, storeId, shiftPrro(shift), shift.mode, await cashierForShift(network, shift)) : null
    if (ctx) {
      const e = fiscalEngine()
      await e.syncOffline(ctx).catch(() => {})
      // документи, які ДПС прийняла, а база не записала, — у зміну ДО Z-звіту: інакше Z-звіт менший, ніж у ДПС
      await settlePending(network, registrarId, ctx, { strict: true })
      shift = (await openShiftOf(registrarId, network.id)) ?? shift
      if (!shift.fiscal.zRegistered) {
        try {
          const full = await withReceipts(shift)
          const z = await fiscal(() => e.register(ctx, zReportDocument(ctx, full), { financial: false, kind: 'z' }))
          fiscalClose = { zRegistered: true, zFiscalNumber: z.fiscalNumber, zOffline: z.offline, zControlNumber: z.controlNumber ?? null }
        } catch (error) {
          if (error.dpsCode !== 8) throw error // 8 — Z-звіт уже зареєстровано (попередня спроба)
          fiscalClose = { zRegistered: true }
        }
        await saveShift({ ...shift, fiscal: { ...shift.fiscal, ...fiscalClose } }, actorId)
      }
      try {
        const done = await fiscal(() => e.register(ctx, serviceDocument(ctx, DOC.CLOSE_SHIFT), { financial: false, kind: 'close' }))
        fiscalClose = { ...fiscalClose, closeFiscalNumber: done.fiscalNumber, closeOffline: done.offline }
      } catch (error) {
        if (error.dpsCode !== 5) throw error // 5 — зміну в ДПС уже закрито
      }
    }
    const latest = (await openShiftOf(registrarId, network.id)) ?? shift
    // зміна нового виду: в історію — шапка з підсумками (чеки вже лежать окремими записами й нікуди не переносяться)
    const receipts = apart(latest) ? await shiftReceipts(latest) : null
    const closed = {
      ...latest,
      ...(receipts ? { summary: shiftSummary(receipts) } : {}),
      ...(latest.fiscal ? { fiscal: { ...latest.fiscal, ...fiscalClose } } : {}),
      closedAt: new Date().toISOString(),
      autoClosed: auto,
      // хто закрив — завжди (журнал «Чеки»); closedBy — старе поле «закрив не касир зміни»
      closedByName: system && !user ? 'EBox (автоматично)' : personName(user),
      closedById: actorId,
      ...(!own ? { closedBy: personName(user) } : {}),
    }
    const records = await writeServerRecords(
      [
        { collection: 'shiftsHistory', id: closed.id, data: closed },
        { collection: 'shifts', id: registrarId, data: null },
      ],
      actorId
    )
    // у відповіді — зміна з чеками: пристрій друкує Z-звіт одразу (src/lib/receipt-print.js)
    const answer = receipts ? { ...closed, receipts } : closed
    return user ? seenBy(network, user, { shift: answer, records }) : { shift: answer, records }
  })
}

/* ---------- автозакриття зміни на сервері (власник 2026-12-12: «да делай все») ---------- */

// зміна ПРРО — не довша за 24 год (ДПС не приймає документи далі): закриваємо самі з запасом — через 23 год після відкриття
const MAX_SHIFT_MS = 23 * 60 * 60 * 1000
const KYIV = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

/** Різниця «київський годинник − UTC» у мить at, мс (літній / зимовий час). */
function kyivOffset(at) {
  const p = Object.fromEntries(KYIV.formatToParts(new Date(at)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000
}

/**
 * Коли сервер закриє зміну сам, мс: час автозакриття магазину (налаштування магазину → «Каса», за київським часом — найближчий
 * після відкриття; як src/lib/prro.js autoCloseDeadline) або 23 год після відкриття — що раніше.
 */
export function shiftDueAt(network, shift) {
  const opened = Date.parse(shift.openedAt)
  if (!Number.isFinite(opened)) return Date.now()
  const limit = opened + MAX_SHIFT_MS
  const saved = network?.cashSettings?.autoCloseStores?.[shift.storeId] ?? network?.cashSettings?.autoClose
  if (!saved?.enabled) return limit
  const [hours, minutes] = (/^\d{2}:\d{2}$/.test(saved.time ?? '') ? saved.time : '23:00').split(':').map(Number)
  const offset = kyivOffset(opened)
  const wall = new Date(opened + offset) // київський годинник у полях UTC
  let deadline = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), hours, minutes) - offset
  if (deadline <= opened) deadline += 24 * 60 * 60 * 1000
  return Math.min(limit, deadline)
}

/**
 * Закрити зміни, яким пора (shiftDueAt): Z-звіт і закриття в ДПС ключем касира зміни — на сервері, комп’ютер магазину не
 * потрібен (раніше закривав лише браузер того, хто відкрив, і лише з увімкненим автозакриттям). → скільки закрито.
 */
export async function autoCloseShifts(now = Date.now()) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'shifts' AND NOT deleted AND data->>'runtime' = 'server'")
  const networks = new Map()
  let closed = 0
  for (const { data: shift } of rows) {
    if (!shift?.registrarId || !shift.networkId || shift.closedAt) continue
    if (!networks.has(shift.networkId)) networks.set(shift.networkId, await loadNetwork(shift.networkId).catch(() => null))
    const network = networks.get(shift.networkId)
    if (!network || shiftDueAt(network, shift) > now) continue
    try {
      const done = await closeShiftNow(network, null, shift.storeId, shift.registrarId, { auto: true, system: true })
      if (done.shift) closed++
    } catch (error) {
      console.error(`[автозакриття] каса ${shift.registrarId}: ${error?.message ?? error}`) // спробуємо з наступним колом
    }
  }
  return closed
}

let autoCloseTimer = null
/** Перевіряти раз на 2 хв (і за 20 с після старту сервера). SHIFT_AUTOCLOSE=0 — вимкнено (перевірки). */
export function startShiftAutoClose() {
  if (autoCloseTimer) return
  // офлайн документи кас — у ДПС одразу після старту сервера (кожна викладка — перезапуск), не чекаючи дії на касі
  fiscalEngine() // запускає щохвилинний tick
  setTimeout(() => fiscalEngine().tick().catch(() => {}), 15 * 1000).unref?.()
  if (process.env.SHIFT_AUTOCLOSE === '0') return
  const run = () => autoCloseShifts().catch((error) => console.error('[автозакриття]', error?.message ?? error))
  autoCloseTimer = setInterval(run, 2 * 60 * 1000)
  autoCloseTimer.unref?.()
  setTimeout(run, 20 * 1000).unref?.()
}

/** Відкриті зміни мережі на сервері (записи 'shifts'). */
async function openShiftsOfNetwork(networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'shifts' AND NOT deleted AND data->>'runtime' = 'server' AND data->>'networkId' = $1", [String(networkId)])
  return rows.map((r) => r.data).filter((s) => s && s.registrarId && !s.closedAt)
}

/**
 * Ключ людини (userId; taxId — лише цей ключ) зараз зникне — звільнили, вийшла сама чи ключ видаляють. Відкриті фіскальні
 * зміни, які він підписує, спершу закриваємо (Z-звіт) — потім ключа вже не буде, і зміну не закрити нічим, каса стоїть
 * (власник 2026-12-12: «да делай все»). ДПС не відповіла — помилка: людину не звільнено, ключ не видалено. → скільки закрито.
 */
export async function closeShiftsSignedBy(networkOrId, actor, { userId, taxId = null }) {
  const network = typeof networkOrId === 'object' ? networkOrId : await loadNetwork(networkOrId)
  const shifts = (await openShiftsOfNetwork(network.id)).filter((s) => s.fiscal)
  if (!shifts.length) return 0
  const directory = await keyDirectory(network)
  let closed = 0
  for (const shift of shifts) {
    let signerId = null
    try {
      signerId = (await cashierForShift(network, shift, directory)).signerId
    } catch {
      continue // ключа вже немає — тут нічого не вдієш
    }
    const info = directory[signerId]
    if (!info || info.userId !== userId || (taxId && String(info.taxId) !== String(taxId))) continue
    try {
      await closeShiftNow(network, actor, shift.storeId, shift.registrarId, { system: true })
    } catch (error) {
      throw new ApiError(409, `Не вдалося закрити зміну на касі «${shift.kasaName ?? shift.registrarId}»: ${error?.message || 'помилка ДПС'}. Спробуйте ще раз.`, { code: 'SHIFT_CLOSE' })
    }
    closed++
  }
  return closed
}

/** Касир зміни (для підпису Z і закриття, навіть якщо закриває інша людина). */
async function cashierForShift(network, shift, known = null) {
  const directory = known ?? (await keyDirectory(network))
  let signerId = null
  if (shift.signerId && directory[shift.signerId]) signerId = shift.signerId
  else if (shift.cashierId === OWNER_CASHIER) signerId = ownerSigner(network, directory, storeOrg(network, shift.storeId))
  else signerId = cashierSigner(directory, (prroOf(network)?.cashiers ?? []).find((c) => String(c.id) === shift.cashierId))
  if (!signerId || !directory[signerId]) throw new ApiError(409, `Ключ КЕП касира ${shift.cashierName} не знайдено в EBox`, { code: 'NO_CASHIER_KEY' })
  return { cashierId: shift.cashierId, signerId, name: shift.cashierName, hasKey: true }
}

/**
 * GET /api/cash/status?networkId&storeId → { cashier: { cashierId, hasKey } | null (може продавати), canSell,
 *   registers: [{ registrarId, name, mode, cashier: { cashierId, name, fiscal, keyMissing? }, shift: { id, cashierId, cashierName, mine } | null, offline }] }
 * Зміна каси — спільна для всіх, хто продає в магазині (mine — так, якщо людина продає тут).
 */
export async function status({ user }, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  const storeId = String(url.searchParams.get('storeId') ?? '')
  if (!isPerson(network, user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
  // стан кас магазину — тим, хто має доступ до цього магазину (або до кас мережі)
  if (network.ownerId !== user.id) {
    const rules = rulesOf(network, user.id)
    if (!rules.locations[storeId] && !rules.network.cash) throw new ApiError(403, 'Немає доступу до цього магазину', { code: 'FORBIDDEN' })
  }
  const canSell = hasRule(network, user.id, storeId, 'sell')
  const directory = await keyDirectory(network)
  const store = createPgStore()
  const registers = []
  for (const kasa of kasyOf(network, storeId)) {
    const shift = await openShiftOf(kasa.id, network.id)
    const cashier = await kasaCashier(network, kasa, user, directory)
    const prroId = shift ? shiftPrro(shift) : cashier.fiscal ? kasa.prroId : null
    registers.push({
      registrarId: kasa.id,
      name: kasa.name,
      mode: modeFor(network, kasa, cashier),
      // каса без ДПС — продавати не можна (зміна не відкриється): чому — для каси (src/lib/kasy-core noDpsText)
      noDps: noDpsWhy(network, kasa, cashier),
      cashier: { cashierId: cashier.cashierId, name: cashier.fiscal ? cashier.name : null, fiscal: cashier.fiscal, ...(cashier.keyMissing ? { keyMissing: true, cashierName: cashier.cashierName } : {}) },
      shift: shift ? { id: shift.id, cashierId: shift.cashierId, cashierName: shift.cashierName, mine: canSell } : null,
      offline: prroId ? offlineInfo(await store.loadState(prroId)) : null,
    })
  }
  return { cashier: canSell ? { cashierId: 'kasa', name: personName(user), hasKey: true } : null, canSell, registers }
}
