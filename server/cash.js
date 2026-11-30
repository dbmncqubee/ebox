/**
 * КАСА НА СЕРВЕРІ (NETWORKS-PLAN.md, етап 5): сервер EBox — єдиний «пристрій» ПРРО для ДПС, телефони й ПК —
 * термінали. Зміна = каса + касир («Продає від імені»); живе на сервері, видна й доступна всім пристроям
 * тих, хто продає від імені цього касира в магазині; переносу немає.
 *
 * Термінал рахує чек (ціни, оплата, бонуси — src/lib/shifts.js), сервер:
 *   перевіряє права й арифметику → номер чека (наскрізний для каси) → документ ДПС (підпис КЕП касира,
 *   онлайн або автоматично офлайн, server/fiscal/engine.js) → дописує в зміну (колекції shifts /
 *   shiftsHistory, як і раніше) → усі пристрої отримують зміну через синхронізацію.
 * Залишки (server/stock.js) і бонуси покупця змінює теж сервер — у тій самій транзакції, що й чек: пристрій їм не суддя.
 *
 * API (server/api.js): POST /api/cash/open | check | receipt | find-sale | service | close, GET /api/cash/status.
 */
import { createHash, randomUUID } from 'node:crypto'

import { accessOf, hideCost, receiptWithoutCost, seesStock, viewRecord } from './access.js'
import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { createFiscalEngine, offlineInfo } from './fiscal/engine.js'
import { materialFromStored, signData } from './fiscal/signer.js'
import { createPgStore } from './fiscal/store.js'
import { createTransport } from './fiscal/transport.js'
import { kepStorageReady, loadKepForSigning } from './kep.js'
import { checkPrices, costOf, makeQuote, productsOf, ratesFor, validQuote } from './pricing.js'
import { currentStock, receiptMoves } from './stock.js'
import { readRecords, writeServer, writeServerRecords } from './sync.js'
import { requireWorkplace } from './workplace.js'
import { buildHead, checkDocument, isFiscalMode, modeOf, returnModeText, serviceCashDocument, serviceDocument, zReportDocument } from '../src/lib/fiscal/docs.js'
import { FiscalError } from '../src/lib/fiscal/errors.js'
import { DOC } from '../src/lib/fiscal/xml.js'
import { bonusFor, bonusProgramOf } from '../src/lib/bonus-core.js'
import { autoPart, groupsOf } from '../src/lib/discounts-core.js'
import { normalizeRules, OWNER_CASHIER } from '../src/lib/rules.js'
import { cashiersOfFop, fopOfStore, fopSignerId, OWNER_FOP } from '../src/lib/fop-core.js'
import { formatShortName } from '../src/lib/user-name.js'
import { instanceSerials, instancesOf, instanceText, serialFields } from '../src/lib/serial-core.js'

const round2 = (v) => Math.round(Number(v) * 100) / 100
// ім’я людини для чека: «Прізвище І. П.» (запис користувача з бази → профіль)
const personName = (user) => formatShortName(toAccount(user))
const roundCash = (v) => Math.round(Math.round(v * 100) / 10) / 10

/* ---------- рушій ---------- */

let engine = null
function fiscalEngine() {
  if (!engine) {
    engine = createFiscalEngine({
      store: createPgStore(),
      onEvent: (event) => {
        console.log('[cash]', event.type, event.registrarId, event.reason ?? event.error ?? '')
      },
    })
    // фоново: каси в офлайні — передати документи, щойно ДПС відповідає
    setInterval(() => engine.tick().catch(() => {}), 60_000).unref()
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

/* ---------- мережа, права, касир ---------- */


const isPerson = (network, userId) => network.ownerId === userId || (network.memberIds ?? []).includes(userId)
const rulesOf = (network, userId) => normalizeRules(network.memberPermissions?.[userId], network)

function hasRule(network, userId, storeId, rule) {
  if (network.ownerId === userId) return true
  if (!isPerson(network, userId)) return false
  return Boolean(rulesOf(network, userId).locations[storeId]?.[rule])
}

const prroOf = (network) => (network?.prro?.source === 'dps' ? network.prro : null)

/**
 * «Каса без ПРРО» (рішення власника 2026-11-28): у магазину немає жодної відкритої каси з ДПС — продавати можна й так, без
 * ключа КЕП: чеки нефіскальні (режим «Вимкнена»). Id — «local:<магазин>». Щойно з’явиться каса з ДПС — лише вона.
 */
export const LOCAL_REGISTRAR = 'local:'
const isLocalRegistrar = (registrarId) => String(registrarId ?? '').startsWith(LOCAL_REGISTRAR)
function localRegistrar(network, storeId, registrarId) {
  if (registrarId !== LOCAL_REGISTRAR + storeId) return null
  return { id: registrarId, name: 'Каса без ПРРО', mode: 'off', local: true }
}

function storeRegistrar(network, storeId, registrarId) {
  const local = localRegistrar(network, storeId, registrarId)
  if (local) return { prro: prroOf(network), unit: null, registrar: local }
  const prro = prroOf(network)
  const unit = prro?.units.find((u) => u.storeId === storeId)
  const registrar = unit?.registrars.find((r) => r.id === registrarId)
  if (!unit || !registrar) throw new ApiError(404, 'Касу не знайдено в цьому магазині', { code: 'NO_REGISTRAR' })
  if (registrar.closed) throw new ApiError(409, 'Касу закрито в ДПС', { code: 'REGISTRAR_CLOSED' })
  return { prro, unit, registrar }
}

/** РНОКПП людей мережі з їхніх ключів КЕП на сервері: { [userId]: { taxId, owner, issuer } }. */
async function keyDirectory(network) {
  const people = [network.ownerId, ...(network.memberIds ?? [])]
  const { rows } = await pool.query('SELECT user_id, info FROM kep_keys WHERE user_id = ANY($1)', [people])
  return Object.fromEntries(rows.map((r) => [r.user_id, r.info ?? {}]))
}

/** «ПЕТРЕНКО ІВАН ОЛЕКСАНДРОВИЧ» → «Петренко І. О.» */
function shortKepName(full) {
  const parts = String(full ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return null
  const cap = (w) => w.charAt(0).toLocaleUpperCase('uk') + w.slice(1).toLocaleLowerCase('uk')
  return [cap(parts[0]), parts.slice(1).map((p) => `${p.charAt(0).toLocaleUpperCase('uk')}.`).join(' ')].filter(Boolean).join(' ')
}

/**
 * Касир людини в магазині («Продає від імені», як cashierFor у src/lib/prro.js):
 * власник — 'owner'; учасник — вибраний cashierId, інакше касир ДПС з його РНОКПП.
 * → { cashierId, signerId (чий ключ КЕП підписує), name (з ключа), hasKey }
 */
async function cashierOf(network, userId, storeId) {
  const directory = await keyDirectory(network)
  // ФОП магазину (lib/fop-core): власника чи підключеного (напр. сестри) — касири й «сам ФОП» лише його
  const fopId = fopOfStore(network, storeId) ?? OWNER_FOP
  const cashiers = cashiersOfFop(network, fopId)
  const fopUser = fopSignerId(network, fopId)
  let cashierId = null
  const chosen = network.ownerId === userId ? null : (rulesOf(network, userId).locations[storeId]?.cashierId ?? null)
  const ownTax = directory[userId]?.taxId
  const own = ownTax ? cashiers.find((c) => String(c.taxId) === String(ownTax)) : null
  if (chosen && (chosen === OWNER_CASHIER || cashiers.some((c) => String(c.id) === chosen))) cashierId = chosen
  // власник у своєму ФОП і людина-ФОП у своєму — «сам ФОП»
  else if (fopUser && userId === fopUser) cashierId = OWNER_CASHIER
  else if (own) cashierId = String(own.id)
  if (!cashierId) return null
  let signerId = null
  if (cashierId === OWNER_CASHIER) {
    signerId = fopUser
    if (!signerId) return { cashierId, signerId: null, name: null, hasKey: false }
  } else {
    const cashier = cashiers.find((c) => String(c.id) === cashierId)
    if (!cashier) return null
    signerId = Object.entries(directory).find(([, info]) => cashier.taxId && String(info.taxId) === String(cashier.taxId))?.[0] ?? null
    if (!signerId) return { cashierId, signerId: null, name: cashier.name ?? null, hasKey: false }
  }
  const info = directory[signerId]
  return { cashierId, signerId, name: shortKepName(info?.owner) ?? null, hasKey: Boolean(info && kepStorageReady) }
}

/** Людина може продавати в магазині: правило «Продавати» і касир із ключем на сервері. */
async function requireSeller(network, user, storeId, registrarId = null) {
  if (!isPerson(network, user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
  if (!hasRule(network, user.id, storeId, 'sell')) throw new ApiError(403, 'Ви не продаєте в цьому магазині', { code: 'FORBIDDEN' })
  // каса без ПРРО: касира ДПС і ключа КЕП не треба — одна спільна зміна для всіх, хто продає
  if (isLocalRegistrar(registrarId)) return { cashierId: 'local', signerId: null, name: personName(user), hasKey: false }
  const cashier = await cashierOf(network, user.id, storeId)
  if (!cashier) throw new ApiError(409, 'Не вибрано, від імені якого касира ви продаєте — це налаштовує власник на сторінці «Працівники»', { code: 'NO_CASHIER' })
  if (!cashier.hasKey) {
    throw new ApiError(409, `Ключ КЕП касира${cashier.name ? ` ${cashier.name}` : ''} не завантажено в EBox — касир має завантажити його в налаштуваннях акаунта`, {
      code: 'NO_CASHIER_KEY',
    })
  }
  return cashier
}

/* ---------- реквізити й підпис ---------- */

// перевірки з тестовою ДПС (scripts/server-cash-selftest.mjs): документи без підпису — ЛИШЕ коли ДПС на localhost
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_FS_BASE ?? '')

const serverDeviceId = (registrarId) => createHash('sha256').update(`ebox-server:${registrarId}`).digest('hex')

function contextFor(network, storeId, registrarId, mode, cashier) {
  if (!isFiscalMode(mode)) return null
  const { prro, unit, registrar } = storeRegistrar(network, storeId, registrarId)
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
      const wrapped = new ApiError(error.code === 'REJECTED' ? 422 : 503, error.message, { code: `DPS_${error.code}` })
      wrapped.dpsCode = error.dpsCode
      throw wrapped
    }
    throw error
  }
}

const fiscalFields = (r) => ({ fiscalNumber: r.fiscalNumber, offline: r.offline, controlNumber: r.controlNumber ?? null, localNumber: r.localNum })

/* ---------- зміни (записи синхронізації) ---------- */

async function openShiftOf(registrarId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'shifts' AND id = $1 AND NOT deleted", [registrarId])
  return rows[0]?.data ?? null
}

/**
 * Наскрізні номери каси (внутрішні EBox): наступна зміна (без ДПС) і наступний чек — ОКРЕМО для кожного режиму (вимкнена,
 * тестова, робоча): чеки одного режиму не зсувають нумерацію іншого. Для людей у фіскальних чеках — номер ДПС.
 */
async function counters(registrarId, mode) {
  const history = await readRecords('shiftsHistory', { registrarId })
  const open = await openShiftOf(registrarId)
  const shifts = [...history.map((r) => r.data), ...(open ? [open] : [])].filter((s) => modeOf(s.mode) === modeOf(mode))
  const shiftNo = shifts.reduce((m, s) => Math.max(m, Number(s.number) || 0), 0)
  const receiptNo = shifts.flatMap((s) => [...(s.receipts ?? []), ...(s.service ?? [])]).reduce((m, r) => Math.max(m, Number(r.number) || 0), 0)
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
    records: (result.records ?? []).map((r) => (r.data && (r.collection === 'shifts' || r.collection === 'shiftsHistory') ? { ...r, data: hideCost(r.data) } : r)),
  }
}

/** Записи відповіді каси очима людини: товари (екземпляри, продані цим чеком) — як у синхронізації (server/access.js viewRecord). */
function recordsFor(network, user, records) {
  const access = accessOf(network, user.id)
  return (records ?? []).map((r) => (r.collection === 'products' && r.data ? { ...r, data: viewRecord(access, 'products', r.data) } : r)).filter((r) => r.collection !== 'products' || r.data)
}

/* ---------- унікальні номери (src/lib/serial-core.js) ---------- */

// екземпляри, які саме зараз продає інший чек (між перевіркою й записом — ДПС): той самий не продадуть двічі одночасно
const selling = new Set()

/**
 * Продаж товару з унікальними номерами: кожен рядок — один екземпляр (instanceId), 1 шт., у залишку саме тут, у чеку один раз.
 * → Map(instanceId → { productId, item, fields }). Перевіряємо ДО ДПС: чек, що не пройде, не реєструємо.
 */
function saleInstances(draft, products, storeId) {
  const out = new Map()
  if (draft.type !== 'sale') return out
  for (const l of draft.lines) {
    const product = products.get(String(l.productId ?? ''))
    const fields = serialFields(product)
    const id = String(l.instanceId ?? '')
    if (!fields.length) {
      if (id) throw new ApiError(400, `«${l.name}»: товар без унікальних номерів`)
      continue
    }
    if (!id) throw new ApiError(409, `«${l.name}»: оберіть екземпляр (номер) — товар з унікальними номерами`, { code: 'INSTANCE' })
    if (Number(l.quantity) !== 1) throw new ApiError(400, `«${l.name}»: екземпляр — лише 1 шт.`)
    if (out.has(id)) throw new ApiError(409, `«${l.name}»: той самий екземпляр двічі в чеку`, { code: 'INSTANCE' })
    const item = instancesOf(product).find((x) => x.id === id)
    if (!item) throw new ApiError(409, `«${l.name}»: такого екземпляра вже немає — оновіть кошик`, { code: 'INSTANCE' })
    const text = instanceText(fields, item)
    if (item.status !== 'stock') throw new ApiError(409, `«${l.name}» (${text}) уже продано`, { code: 'INSTANCE' })
    if (item.locationId !== storeId) throw new ApiError(409, `«${l.name}» (${text}) — не в цьому магазині`, { code: 'INSTANCE' })
    out.set(id, { productId: product.id, item, fields })
  }
  return out
}

/**
 * Екземпляри чека в товарах (у транзакції чека): продаж — «продано» (коли, чек, магазин, покупець), повернення — знову «у залишку»
 * в магазині, де повернули. → записи товарів для writeServer.
 */
async function instanceEntries(client, receipt, storeId) {
  const changes = new Map() // товар → Set(екземпляр)
  for (const l of receipt.lines) {
    if (!l.instanceId || !l.productId) continue
    if (!changes.has(l.productId)) changes.set(l.productId, new Set())
    changes.get(l.productId).add(l.instanceId)
  }
  const entries = []
  for (const [productId, ids] of changes) {
    const row = (await client.query("SELECT data FROM records WHERE collection = 'products' AND id = $1 AND NOT deleted", [productId])).rows[0]
    if (!row) continue
    const instances = instancesOf(row.data).map((x) => {
      if (!ids.has(x.id)) return x
      const { soldAt: _a, receiptId: _r, receiptNumber: _n, soldStoreId: _s, customerName: _c, ...rest } = x
      if (receipt.type === 'return') return { ...rest, status: 'stock', locationId: storeId, returnedAt: receipt.createdAt }
      return {
        ...rest,
        status: 'sold',
        soldAt: receipt.createdAt,
        receiptId: receipt.id,
        receiptNumber: receipt.fiscalNumber ?? receipt.number,
        soldStoreId: storeId,
        ...(receipt.customer?.name ? { customerName: receipt.customer.name } : {}),
      }
    })
    entries.push({ collection: 'products', id: productId, data: { ...row.data, instances } })
  }
  return entries
}

/* ---------- API ---------- */

/** Чий ключ КЕП підписує чеки зміни (записано при відкритті; старі зміни — за касиром). */
async function shiftSigner(network, shift) {
  if (shift.signerId) return shift.signerId
  try {
    return (await cashierForShift(network, shift)).signerId
  } catch {
    return null
  }
}

/**
 * Той самий касир: той самий cashierId або той самий ключ КЕП. Власник може бути і «Власник (ключ ФОП)», і касиром
 * зі списку ДПС (його РНОКПП) — підпис однаковий, тож і продавці, прив’язані до будь-якого з них, працюють в одній зміні.
 */
async function sameCashier(network, shift, cashier) {
  if (!shift || !cashier) return false
  if (shift.cashierId === cashier.cashierId) return true
  return Boolean(cashier.signerId) && cashier.signerId === (await shiftSigner(network, shift))
}

/** Хто продає в цій зміні: люди, касир яких — касир зміни (той самий ключ КЕП). */
async function requireShiftSeller(network, user, storeId, registrarId) {
  const cashier = await requireSeller(network, user, storeId, registrarId)
  const shift = await openShiftOf(registrarId)
  if (!shift || shift.storeId !== storeId) throw new ApiError(409, 'Спершу відкрийте зміну', { code: 'NO_SHIFT' })
  if (!(await sameCashier(network, shift, cashier))) {
    throw new ApiError(409, `На цій касі відкрита зміна касира ${shift.cashierName}`, { code: 'OTHER_CASHIER' })
  }
  return { cashier, shift }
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
  const cashier = await requireSeller(network, user, storeId, registrarId)
  const { registrar } = storeRegistrar(network, storeId, registrarId)
  // «Каса без ПРРО» в магазині з касою ДПС — лише тому, хто не може продавати на ній (немає касира чи ключа КЕП)
  if (registrar.local && (prroOf(network)?.units.find((u) => u.storeId === storeId)?.registrars ?? []).some((r) => !r.closed)) {
    const real = await cashierOf(network, user.id, storeId)
    if (real?.hasKey) throw new ApiError(409, 'У магазині є каса з ДПС — продавайте на ній', { code: 'HAS_REGISTRAR' })
  }
  return inQueue(registrarId, async () => {
    const current = await openShiftOf(registrarId)
    if (current) {
      if (await sameCashier(network, current, cashier)) return seenBy(network, user, { shift: current, joined: true, records: [] })
      throw new ApiError(409, `На цій касі відкрита зміна касира ${current.cashierName}`, { code: 'BUSY' })
    }
    // вимкнена каса — зміна без ДПС (ctx немає): чеки нефіскальні
    const mode = modeOf(registrar.mode)
    const ctx = contextFor(network, storeId, registrarId, mode, cashier)
    let fiscalShift = null
    if (ctx) {
      const e = fiscalEngine()
      const state = await fiscal(() => e.registrarState(ctx))
      if (state) {
        const registered = await fiscal(() => e.registerDevice(ctx, serverDeviceId(registrarId), { forced: Boolean(body?.move) }))
        if (registered && registered !== serverDeviceId(registrarId)) {
          throw new ApiError(409, 'У ДПС ця каса записана на інший пристрій (інша програма або EBox на пристрої). Якщо там зміну закрито й усі чеки надіслано — перенесіть касу на сервер EBox.', {
            code: 'DPS_OTHER_DEVICE',
          })
        }
        if (state.ShiftState === 1) {
          throw new ApiError(409, `У ДПС на цій касі вже відкрита зміна${state.Name ? ` (${state.Name})` : ''}. Закрийте її там, де відкривали.`, { code: 'DPS_SHIFT_OPEN' })
        }
      }
      const result = await fiscal(() => e.register(ctx, serviceDocument(ctx, DOC.OPEN_SHIFT), { financial: false, kind: 'open' }))
      fiscalShift = { openFiscalNumber: result.fiscalNumber, offline: result.offline, openLocalNumber: result.localNum }
    }
    const { nextShift } = await counters(registrarId, mode)
    const shift = {
      id: randomUUID(),
      number: nextShift,
      registrarId,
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
      receipts: [],
      service: [],
      ...(fiscalShift ? { fiscal: fiscalShift } : {}),
    }
    const records = await saveShift(shift, user.id)
    return { shift, joined: false, records }
  })
}

/** Перевірка чека від термінала: позиції, суми, оплата (сервер не довіряє арифметиці пристрою). */
function checkReceipt(r, shift, network) {
  if (!r || typeof r !== 'object') throw new ApiError(400, 'Немає чека')
  if (r.type !== 'sale' && r.type !== 'return') throw new ApiError(400, 'Невідомий вид чека')
  if (!Array.isArray(r.lines) || !r.lines.length || r.lines.length > 500) throw new ApiError(400, 'Чек без позицій')
  for (const l of r.lines) {
    if (!(Number(l.quantity) > 0) || !(Number(l.price) >= 0) || typeof l.name !== 'string' || !l.name.trim()) throw new ApiError(400, 'Неправильна позиція чека')
    // знижка позиції на касі — від 0 до суми позиції
    if (l.discount != null && !(Number(l.discount) >= 0 && Number(l.discount) <= round2(l.price * l.quantity) + 0.001)) throw new ApiError(400, 'Неправильна знижка позиції')
  }
  const linesSum = round2(r.lines.reduce((acc, l) => acc + l.price * l.quantity, 0))
  const total = round2(r.total)
  const discount = round2(r.discount ?? 0)
  const lineDiscounts = round2(r.lines.reduce((acc, l) => acc + (Number(l.discount) || 0), 0))
  if (!(total >= 0) || discount < 0) throw new ApiError(400, 'Неправильна сума чека')
  if (lineDiscounts > discount + 0.001) throw new ApiError(400, 'Знижки позицій більші за знижку чека')
  if (r.type === 'sale' && Math.abs(round2(linesSum - discount) - total) > 0.001) throw new ApiError(400, 'Сума чека не збігається з позиціями')
  if (r.type === 'return' && total > linesSum + 0.001) throw new ApiError(400, 'Повернення більше за суму позицій')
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
  // готівка заокруглюється до 10 коп. (± 5 коп.), картка — до копійки
  if (Math.abs(cash + card - total) > (cash > 0 ? 0.05 : 0.001)) throw new ApiError(400, 'Оплата не збігається з сумою чека')
  // мережа може вимкнути заокруглення готівки (network.rounding.cash === false) — тоді готівка до копійки
  if (cash > 0 && network?.rounding?.cash !== false && Math.abs(roundCash(cash) - cash) > 0.001) throw new ApiError(400, 'Готівка — кратна 10 коп.')
  if (r.type === 'return' && shift.fiscal && !r.refundOf?.fiscalNumber) throw new ApiError(409, 'Чек продажу не зареєстровано в ДПС — повернення через ДПС неможливе', { code: 'NO_FISCAL_ORIGINAL' })
}

/** Чек продажу мережі за id (відкриті й закриті зміни всіх магазинів) — для повернення з будь-якого магазину мережі. */
async function findSale(networkId, receiptId) {
  if (typeof receiptId !== 'string' || !receiptId) return null
  const { rows } = await pool.query(
    `SELECT data FROM records WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted
       AND data->>'networkId' = $1 AND data->'receipts' @> $2::jsonb LIMIT 1`,
    [String(networkId), JSON.stringify([{ id: receiptId }])]
  )
  return rows[0]?.data?.receipts?.find((r) => r.id === receiptId && r.type !== 'return') ?? null
}

/** Скільки вже повернуто за кожною позицією чека (у всій мережі): Map(lineIndex → кількість). */
async function returnedOf(networkId, receiptId) {
  const { rows } = await pool.query(
    `SELECT r AS receipt FROM records, jsonb_array_elements(data->'receipts') r
     WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted AND data->>'networkId' = $1
       AND data->'receipts' @> $2::jsonb AND r->'refundOf'->>'receiptId' = $3`,
    [String(networkId), JSON.stringify([{ refundOf: { receiptId } }]), receiptId]
  )
  const out = new Map()
  for (const { receipt } of rows) {
    for (const l of receipt.lines ?? []) out.set(l.lineIndex, (out.get(l.lineIndex) ?? 0) + (Number(l.quantity) || 0))
  }
  return out
}

/** Повертають не більше, ніж продано мінус уже повернуто — у всіх магазинах мережі (термінал бачить не всі). */
async function checkReturn(network, draft, original) {
  if (!original) throw new ApiError(404, 'Чек продажу не знайдено в цій мережі', { code: 'NOT_FOUND' })
  const back = await returnedOf(network.id, original.id)
  for (const l of draft.lines ?? []) {
    const sold = original.lines?.[l.lineIndex]
    if (!sold) throw new ApiError(400, 'Позиції немає в чеку')
    const left = Math.round(((Number(sold.quantity) || 0) - (back.get(l.lineIndex) ?? 0)) * 1000) / 1000
    if (Number(l.quantity) > left + 0.0001) throw new ApiError(409, `«${sold.name}»: можна повернути не більше ${left}`, { code: 'TOO_MANY' })
    if (Math.abs(Number(l.price) - Number(sold.price)) > 0.001) throw new ApiError(400, `«${sold.name}»: ціна не та, що в чеку`)
  }
  // гроші — не більше, ніж за цей товар заплатили (знижки й бонуси — частками)
  const paid = refundable(draft, original)
  if (round2(draft.total) > paid + 0.02 + 0.01 * draft.lines.length) throw new ApiError(400, `Повернути можна не більше ${paid.toFixed(2).replace('.', ',')} ₴`)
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
      const product = products?.get(String(l.productId ?? '')) ?? { id: l.productId }
      return acc + autoPart({ network, product, gross: round2(l.price * l.quantity), quantity: l.quantity, storeId, at, groups, buyerPct: pct }).auto
    }, 0)
  )
}

/**
 * Покупець і бонуси чека — за даними сервера: продаж — нараховано за програмою мережі, списано не більше, ніж є; повернення — частки
 * від чека продажу. → { customer: { id, name, phone } | null, bonus, delta }.
 */
function bonusOf(network, draft, original, customer, agreed = false) {
  if (draft.type === 'return') {
    if (!original?.customer?.id) return { customer: null, bonus: null, delta: 0 }
    const { share } = returnShare(draft, original)
    const withdrawn = round2((Number(original.bonus?.accrued) || 0) * share)
    const restored = round2((Number(original.bonus?.spent) || 0) * share)
    return { customer: original.customer, bonus: { withdrawn, restored }, delta: round2(restored - withdrawn) }
  }
  if (!draft.customer?.id) return { customer: null, bonus: null, delta: 0 }
  const spent = round2(draft.bonus?.spent ?? 0)
  if (!agreed && spent > round2(customer?.bonus ?? 0) + 0.001) throw new ApiError(409, 'У покупця менше бонусів', { code: 'BAD_BONUS' })
  const accrued = bonusFor(bonusProgramOf(network), round2(draft.total))
  const who = customer
    ? { id: draft.customer.id, name: [customer.firstName, customer.lastName].filter(Boolean).join(' ') || String(draft.customer.name ?? ''), phone: customer.phone }
    : { id: String(draft.customer.id), name: String(draft.customer.name ?? '').slice(0, 120), phone: String(draft.customer.phone ?? '').slice(0, 20) }
  return { customer: who, bonus: { accrued, spent }, delta: round2(accrued - spent) }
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
  const wanted = [[{ fiscalNumber: query }], [{ publicId: query }], ...(/^\d{1,9}$/.test(query) ? [[{ number: Number(query) }]] : [])]
  const slim = ({ data }, receipts) => ({
    id: data.id, number: data.number, registrarId: data.registrarId, networkId: data.networkId, storeId: data.storeId, mode: data.mode,
    openedAt: data.openedAt, cashierName: data.cashierName, runtime: data.runtime, fiscal: data.fiscal ? { openFiscalNumber: data.fiscal.openFiscalNumber } : undefined,
    receipts: receipts.map(receiptWithoutCost), service: [], partial: true,
  })
  const select = (needles) =>
    pool.query(
      `SELECT data FROM records WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted AND data->>'networkId' = $1
         AND (${needles.map((_, i) => `data->'receipts' @> $${i + 2}::jsonb`).join(' OR ')}) ORDER BY seq DESC LIMIT 30`,
      [network.id, ...needles.map((n) => JSON.stringify(n))]
    )
  const isWanted = (r) => r.type !== 'return' && (r.fiscalNumber ? String(r.fiscalNumber) === query || r.publicId === query : r.publicId === query || String(r.number) === query)
  const found = (await select(wanted)).rows.map((row) => slim(row, (row.data.receipts ?? []).filter(isWanted))).filter((s) => s.receipts.length)
  const ids = found.flatMap((s) => s.receipts.map((r) => r.id)).slice(0, 20)
  if (!ids.length) return { shifts: [] }
  const returns = (await select(ids.map((id) => [{ refundOf: { receiptId: id } }]))).rows
    .map((row) => slim(row, (row.data.receipts ?? []).filter((r) => r.type === 'return' && ids.includes(r.refundOf?.receiptId))))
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
  const own = round2((Number(draft.manualDiscount) || 0) - buyer)
  if (own > 0.005 && !hasRule(network, user.id, storeId, 'discount')) {
    // касир знижки не вводив — на пристрої застаріла знижка покупця
    const stale = Math.abs((Number(draft.manualDiscount) || 0) - claimed) <= 0.005
    throw new ApiError(403, stale ? 'Знижка покупця чи акція змінилась — оновіть кошик' : 'Немає правила «Давати знижку»', { code: 'FORBIDDEN' })
  }
  if (Number(draft.bonus?.spent) > 0 && !hasRule(network, user.id, storeId, 'bonusSpend')) throw new ApiError(403, 'Немає правила «Списувати бонуси»', { code: 'FORBIDDEN' })
}

// екземпляр і його номери — з бази (pick), а не з пристрою
const saleLine = ({ cost: claimed, instanceId: _i, serials: _s, ...line }, cost, pick) => ({
  ...line,
  ...(cost != null ? { cost } : Number(claimed) > 0 ? { cost: round2(claimed) } : {}),
  ...(pick ? { instanceId: pick.item.id, serials: instanceSerials(pick.fields, pick.item) } : {}),
})
const returnLine = ({ cost: _c, instanceId: _i, serials: _s, ...line }, sold) => ({
  ...line,
  productId: sold.productId ?? line.productId,
  ...(sold.cost != null ? { cost: sold.cost } : {}),
  ...(sold.instanceId ? { instanceId: sold.instanceId, ...(sold.serials ? { serials: sold.serials } : {}) } : {}),
})

/** Продаж не власника: правила «Знижка» й «Списувати бонуси», ціни й межі знижок — за картками товарів. */
function checkSale(network, user, storeId, draft, customer, products, rates) {
  checkSaleRules(network, user, storeId, draft, customer, products)
  if (network.ownerId === user.id) return
  const limit = Number(rulesOf(network, user.id).locations[storeId]?.discountLimit)
  checkPrices({ network, products, rates, lines: draft.lines, storeId, at: saleMoment(draft), memberLimit: limit > 0 ? Math.min(100, limit) : null, buyerPct: Math.min(100, Math.max(0, Number(customer?.discount) || 0)) })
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
  if (draft?.type !== 'sale') throw new ApiError(400, 'Перевіряється лише продаж')
  checkReceipt(draft, {}, network)
  const customer = await findCustomer(pool, network.id, draft.customer?.id)
  const products = await productsOf(network.id, draft.lines)
  checkSale(network, user, storeId, draft, customer, products, await ratesFor(network, products))
  bonusOf(network, draft, null, customer)
  // екземпляр (унікальні номери) уже продали на іншій касі — картку не списуємо
  saleInstances(draft, products, storeId)
  return { quote: makeQuote({ userId: user.id, networkId: network.id, storeId, draft }) }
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
  if (draft?.type === 'return' && !hasRule(network, user.id, storeId, 'refund')) throw new ApiError(403, 'Немає правила «Оформлювати повернення»', { code: 'FORBIDDEN' })
  // повернення: «Продавець» — той, хто продав (чек продажу може бути з іншого магазину мережі)
  const original = draft?.type === 'return' ? await findSale(network.id, draft.refundOf?.receiptId) : null
  return inQueue(registrarId, async () => {
    const { cashier, shift } = await requireShiftSeller(network, user, storeId, registrarId)
    const existing = shift.receipts.find((x) => x.id === draft?.id)
    if (existing) {
      // повтор запиту (відповідь загубилась): залишки й бонуси вже пораховано — віддаємо, що є
      const stock = await currentStock(pool, network.id, receiptMoves(existing, storeId))
      return seenBy(network, user, { receipt: existing, shift, records: [], stock })
    }
    checkReceipt(draft, shift, network)
    const customer = await findCustomer(pool, network.id, draft.customer?.id)
    // згода, яку дали перед терміналом: картку вже списано — чек проходить за тими цінами
    const agreed = draft.type === 'sale' && validQuote(body?.quote, { userId: user.id, networkId: network.id, storeId, draft })
    const products = await productsOf(network.id, draft.lines)
    const rates = await ratesFor(network, products)
    if (draft.type === 'sale' && !agreed) checkSale(network, user, storeId, draft, customer, products, rates)
    if (draft.type === 'return') await checkReturn(network, draft, original)
    // повернення — на касі в тому самому режимі, що й продаж: фіскальний чек не повертають без ДПС і навпаки
    if (draft.type === 'return' && modeOf(original.mode) !== modeOf(shift.mode)) throw new ApiError(409, returnModeText(original.mode), { code: 'MODE' })
    // фіскалізувати? Продаж — як вибрали в кошику (не фіскалізувати — лише власник і правило «Продавати без фіскалізації»);
    // повернення — як чек продажу (нефіскальний продаж повертається без ДПС)
    const fiscalize = draft.type === 'return' ? !original?.nofiscal : body?.fiscalize !== false
    if (!fiscalize && draft.type === 'sale' && shift.fiscal && network.ownerId !== user.id && !hasRule(network, user.id, storeId, 'noFiscal')) {
      throw new ApiError(403, 'Немає правила «Продавати без фіскалізації»', { code: 'FORBIDDEN' })
    }
    const money = bonusOf(network, draft, original, customer, agreed)
    // унікальні номери: який екземпляр продаємо — перевірено ДО ДПС; поки чек іде в ДПС, той самий екземпляр не продасть інша каса
    const picks = saleInstances(draft, products, storeId)
    const busy = [...picks.keys()].find((id) => selling.has(id))
    if (busy) throw new ApiError(409, 'Цей екземпляр саме зараз продають на іншій касі', { code: 'INSTANCE' })
    picks.forEach((_, id) => selling.add(id))
    try {
      const { nextReceipt } = await counters(registrarId, shift.mode)
      const receipt = {
        ...draft,
        id: typeof draft.id === 'string' && draft.id ? draft.id : randomUUID(),
        number: nextReceipt,
        fiscalNumber: null,
        offline: undefined,
        mode: shift.mode,
        // «Касир» — офіційний касир зміни (від чийого імені чек у ДПС); «Продавець» — учасник, що провів чек
        cashierName: shift.cashierName,
        sellerName: personName(user),
        sellerId: user.id,
        ...(original?.sellerName ? { sellerName: original.sellerName, sellerId: original.sellerId ?? undefined } : {}),
        ...(draft.type === 'return' ? { refundedBy: personName(user), refundedById: user.id } : {}),
        customer: money.customer ?? undefined,
        bonus: money.bonus ? { ...money.bonus, balance: round2(customer?.bonus ?? 0) } : undefined,
        // товар повернення — той, що в чеку продажу; собівартість — з картки товару (повернення — як у продажу)
        lines: draft.lines.map((l) => (draft.type === 'return' ? returnLine(l, original.lines[l.lineIndex]) : saleLine(l, costOf(network, products.get(String(l.productId ?? '')), rates), picks.get(String(l.instanceId ?? ''))))),
        createdAt: new Date().toISOString(),
        // чек не йшов у ДПС (галочка «Фіскалізувати чек» знята) — не входить у Z-звіт
        ...(shift.fiscal && !fiscalize ? { nofiscal: true } : {}),
      }
      const ctx = shift.fiscal && fiscalize ? contextFor(network, storeId, registrarId, shift.mode, cashier) : null
      if (ctx) {
        await fiscalEngine().syncOffline(ctx).catch(() => {})
        const result = await fiscal(() => fiscalEngine().register(ctx, checkDocument(ctx, receipt), { kind: 'check' }))
        Object.assign(receipt, fiscalFields(result), { createdAt: result.at })
      }
      const updated = { ...shift, receipts: [...shift.receipts, receipt] }
      // чек, залишки й бонуси покупця — однією транзакцією
      const { written, stock } = await writeServer([{ collection: 'shifts', id: updated.registrarId, data: updated }], user.id, {
        within: async (client) => {
          const entries = []
          if (receipt.bonus) {
            const fresh = await findCustomer(client, network.id, receipt.customer.id)
            const balance = Math.max(0, round2((Number(fresh?.bonus) || 0) + money.delta))
            receipt.bonus.balance = balance
            if (fresh && money.delta !== 0) entries.push({ collection: 'customers', id: receipt.customer.id, data: { ...fresh, bonus: balance } })
          }
          // екземпляри: продано / знову в залишку — тим самим записом, що й чек
          entries.push(...(await instanceEntries(client, receipt, storeId)))
          return { entries, moves: receiptMoves(receipt, storeId), networkId: network.id }
        },
      })
      return seenBy(network, user, { receipt, shift: updated, records: recordsFor(network, user, written), stock })
    } finally {
      picks.forEach((_, id) => selling.delete(id))
    }
  })
}

/** POST /api/cash/service { networkId, storeId, registrarId, op: { id, type, amount } } → { op, shift, records } */
export async function serviceCash(who, body) {
  const { user } = who
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const registrarId = String(body?.registrarId ?? '')
  await requireWorkplace(who, network, storeId, registrarId)
  return inQueue(registrarId, async () => {
    const { cashier, shift } = await requireShiftSeller(network, user, storeId, registrarId)
    const draft = body?.op ?? {}
    const existing = (shift.service ?? []).find((x) => x.id === draft.id)
    if (existing) return seenBy(network, user, { op: existing, shift, records: [] })
    if (draft.type !== 'in' && draft.type !== 'out') throw new ApiError(400, 'Невідома операція')
    const amount = round2(draft.amount)
    if (!(amount > 0)) throw new ApiError(400, 'Введіть суму більше нуля')
    if (draft.type === 'out') {
      const cash = shift.receipts.reduce((acc, r) => acc + (r.type === 'return' ? -1 : 1) * (r.payments?.cash ?? (r.method === 'card' ? 0 : r.total)), 0)
      const service = (shift.service ?? []).reduce((acc, s) => acc + (s.type === 'in' ? s.amount : -s.amount), 0)
      const inDrawer = round2(cash + service)
      if (amount > inDrawer) throw new ApiError(409, `У касі лише ${inDrawer.toFixed(2).replace('.', ',')} грн готівки`, { code: 'NOT_ENOUGH_CASH' })
    }
    const { nextReceipt } = await counters(registrarId, shift.mode)
    const op = {
      id: typeof draft.id === 'string' && draft.id ? draft.id : randomUUID(),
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
    const ctx = shift.fiscal ? contextFor(network, storeId, registrarId, shift.mode, cashier) : null
    if (ctx) {
      const result = await fiscal(() => fiscalEngine().register(ctx, serviceCashDocument(ctx, op.type, amount), { kind: 'service' }))
      Object.assign(op, fiscalFields(result), { at: result.at })
    }
    const updated = { ...shift, service: [...(shift.service ?? []), op] }
    const records = await saveShift(updated, user.id)
    return seenBy(network, user, { op, shift: updated, records })
  })
}

/**
 * POST /api/cash/close { networkId, storeId, registrarId, auto? } → { shift (закрита, з Z-звітом), records }
 * Закриває той, хто продає від імені касира зміни, або людина з правилом «Закривати чужу зміну».
 */
export async function closeShift({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  const storeId = String(body?.storeId ?? '')
  const registrarId = String(body?.registrarId ?? '')
  return inQueue(registrarId, async () => {
    const shift = await openShiftOf(registrarId)
    if (!shift || shift.storeId !== storeId) return { shift: null, records: [] } // уже закрито
    if (!isPerson(network, user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
    const mine = await cashierOf(network, user.id, storeId)
    const own = await sameCashier(network, shift, mine)
    if (!own && !hasRule(network, user.id, storeId, 'closeOthersShift')) {
      throw new ApiError(403, `Закрити зміну може касир ${shift.cashierName}`, { code: 'FORBIDDEN' })
    }
    // підписує касир зміни (його ключ), хоч би хто натиснув «Закрити»
    let fiscalClose = {}
    const ctx = shift.fiscal ? contextFor(network, storeId, registrarId, shift.mode, await cashierForShift(network, shift)) : null
    if (ctx) {
      const e = fiscalEngine()
      await e.syncOffline(ctx).catch(() => {})
      if (!shift.fiscal.zRegistered) {
        try {
          const z = await fiscal(() => e.register(ctx, zReportDocument(ctx, shift), { financial: false, kind: 'z' }))
          fiscalClose = { zRegistered: true, zFiscalNumber: z.fiscalNumber, zOffline: z.offline, zControlNumber: z.controlNumber ?? null }
        } catch (error) {
          if (error.dpsCode !== 8) throw error // 8 — Z-звіт уже зареєстровано (попередня спроба)
          fiscalClose = { zRegistered: true }
        }
        await saveShift({ ...shift, fiscal: { ...shift.fiscal, ...fiscalClose } }, user.id)
      }
      try {
        const done = await fiscal(() => e.register(ctx, serviceDocument(ctx, DOC.CLOSE_SHIFT), { financial: false, kind: 'close' }))
        fiscalClose = { ...fiscalClose, closeFiscalNumber: done.fiscalNumber, closeOffline: done.offline }
      } catch (error) {
        if (error.dpsCode !== 5) throw error // 5 — зміну в ДПС уже закрито
      }
    }
    const latest = (await openShiftOf(registrarId)) ?? shift
    const closed = {
      ...latest,
      ...(latest.fiscal ? { fiscal: { ...latest.fiscal, ...fiscalClose } } : {}),
      closedAt: new Date().toISOString(),
      autoClosed: Boolean(body?.auto),
      // хто закрив — завжди (журнал «Чеки»); closedBy — старе поле «закрив не касир зміни»
      closedByName: personName(user),
      closedById: user.id,
      ...(!own ? { closedBy: personName(user) } : {}),
    }
    const records = await writeServerRecords(
      [
        { collection: 'shiftsHistory', id: closed.id, data: closed },
        { collection: 'shifts', id: registrarId, data: null },
      ],
      user.id
    )
    return seenBy(network, user, { shift: closed, records })
  })
}

/** Касир зміни (для підпису Z і закриття, навіть якщо закриває інша людина). */
async function cashierForShift(network, shift) {
  const directory = await keyDirectory(network)
  let signerId = null
  if (shift.cashierId === OWNER_CASHIER) signerId = fopSignerId(network, fopOfStore(network, shift.storeId) ?? OWNER_FOP)
  else {
    const cashier = (prroOf(network)?.cashiers ?? []).find((c) => String(c.id) === shift.cashierId)
    signerId = Object.entries(directory).find(([, info]) => cashier?.taxId && String(info.taxId) === String(cashier.taxId))?.[0] ?? null
  }
  if (!signerId || !directory[signerId]) throw new ApiError(409, `Ключ КЕП касира ${shift.cashierName} не знайдено в EBox`, { code: 'NO_CASHIER_KEY' })
  return { cashierId: shift.cashierId, signerId, name: shift.cashierName, hasKey: true }
}

/**
 * GET /api/cash/status?networkId&storeId → { cashier: { cashierId, name, hasKey } | null, canSell,
 *   registers: [{ registrarId, shift: { id, cashierId, cashierName } | null, offline }] }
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
  const cashier = await cashierOf(network, user.id, storeId)
  const unit = prroOf(network)?.units.find((u) => u.storeId === storeId)
  const store = createPgStore()
  // магазин без жодної каси з ДПС або людина без касира чи ключа КЕП — «Каса без ПРРО»: касир — сама людина, ключ КЕП не потрібен
  const noDps = !(unit?.registrars ?? []).some((r) => !r.closed)
  if ((noDps || !cashier?.hasKey) && (network.stores ?? []).some((s) => s.id === storeId)) {
    const registrarId = LOCAL_REGISTRAR + storeId
    const shift = await openShiftOf(registrarId)
    const canSell = hasRule(network, user.id, storeId, 'sell')
    return {
      cashier: canSell ? { cashierId: 'local', name: personName(user), hasKey: true } : null,
      canSell,
      registers: [{ registrarId, shift: shift ? { id: shift.id, cashierId: shift.cashierId, cashierName: shift.cashierName, mine: true } : null, offline: offlineInfo(await store.loadState(registrarId)) }],
    }
  }
  const registers = []
  for (const r of unit?.registrars ?? []) {
    const shift = await openShiftOf(r.id)
    const state = await store.loadState(r.id)
    registers.push({
      registrarId: r.id,
      // mine — зміна мого касира (той самий ключ КЕП): можна продавати
      shift: shift ? { id: shift.id, cashierId: shift.cashierId, cashierName: shift.cashierName, mine: await sameCashier(network, shift, cashier) } : null,
      offline: offlineInfo(state),
    })
  }
  return {
    cashier: cashier ? { cashierId: cashier.cashierId, name: cashier.name, hasKey: cashier.hasKey } : null,
    canSell: hasRule(network, user.id, storeId, 'sell'),
    registers,
  }
}
