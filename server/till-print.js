/**
 * Друк з мобільного пристрою на принтері каси (власник 2026-12-16: «я не могу распечатать чек с телефона на принтер который
 * подключен к пк … выбирать с телефона нельзя на какой принтер … будет идти автоматически … который выбран на пк»).
 *
 *   телефон → сервер → комп’ютер каси (живий канал, подія terminal { type: 'print' }) → його принтер чеків → сервер → телефон.
 *
 * Телефон надсилає лише id документа (чек, Z- / X-звіт, службова операція) — сам документ бере сервер. Каса — вибрана на
 * пристрої, доступ — за роллю (server/till.js). Комп’ютер береться за друк сам, якщо ця каса — його (її термінал під’єднано до
 * нього, на ньому відкрита ця каса чи для неї тут вибрано принтер; src/lib/terminal-host.js). Взяти друк може лише один комп’ютер і лише за
 * QUEUE_SEC: запізнілий чек сам не вилізе. Завдання — у пам’яті, як і пошук термінала: загубилось — натиснуть «Друкувати» ще раз.
 */
import { hideCost, receiptWithoutCost } from './access.js'
import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { findReceipts, withReceipts } from './receipts.js'
import { hostsOf, sendToHost } from './sync.js'
import { canSell, tillOf } from './till.js'
import { formatShortName } from '../src/lib/user-name.js'

const QUEUE_MS = 10 * 1000 // комп’ютер має взятися за стільки
const RUN_MS = 60 * 1000 // принтер відповідає за кілька секунд
const KEEP_MS = 10 * 60 * 1000
const ID_RE = /^[\w-]{8,100}$/
const KINDS = new Set(['receipt', 'z', 'x', 'service'])

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)
const jobs = new Map() // id → { userId, networkId, storeId, kasaId, doc, hosts: Map(hostId → userId), state, at, … }

/** Зміна каси за id: закрита — у shiftsHistory, відкрита — запис самої каси. */
async function shiftOf(networkId, storeId, shiftId, registrarId) {
  const { rows } = await pool.query(
    `SELECT data FROM records WHERE ((collection = 'shiftsHistory' AND id = $1) OR (collection = 'shifts' AND id = $2)) AND NOT deleted`,
    [shiftId, registrarId]
  )
  return rows.map((r) => r.data).find((s) => s.id === shiftId && s.networkId === networkId && s.storeId === storeId) ?? null
}

/** Документ для друку з бази: { doc, registrarId, prroId }. Лише цього магазину, без цін закупівлі. */
async function documentOf(networkId, storeId, want) {
  const kind = str(want?.kind, 20)
  if (!KINDS.has(kind)) throw new ApiError(400, 'Невідомий документ')
  const missing = () => new ApiError(404, 'Документ не знайдено. Оновіть сторінку й спробуйте ще раз.', { code: 'NOT_FOUND' })
  if (kind === 'receipt') {
    const id = str(want.receiptId, 100)
    const found = id ? (await findReceipts({ id }, { networkId, anyRuntime: true, limit: 1 }))[0] : null
    if (!found || found.storeId !== storeId) throw missing()
    const shift = await shiftOf(networkId, storeId, found.shiftId, found.registrarId)
    return { doc: { kind, receipt: receiptWithoutCost({ ...found.receipt, mode: found.receipt.mode ?? shift?.mode }) }, registrarId: found.registrarId, prroId: shift?.prroId ?? null }
  }
  const shift = await shiftOf(networkId, storeId, str(want.shiftId, 100), str(want.registrarId, 100))
  if (!shift) throw missing()
  const where = { registrarId: shift.registrarId, prroId: shift.prroId ?? null }
  if (kind === 'service') {
    const op = (shift.service ?? []).find((x) => x.id === str(want.opId, 100))
    if (!op) throw missing()
    return { doc: { kind, op }, ...where }
  }
  if (kind === 'z' && !shift.closedAt) throw missing()
  const full = hideCost(await withReceipts(shift))
  const at = Number.isFinite(Date.parse(want.at)) ? new Date(want.at).toISOString() : new Date().toISOString()
  return { doc: { kind, shift: full, ...(kind === 'x' ? { at } : {}) }, ...where }
}

const view = (job) => {
  if (job.state === 'queued' && Date.now() - job.at > QUEUE_MS) job.state = 'expired'
  if (job.state === 'running' && Date.now() - job.takenAt > RUN_MS) return { id: job.id, state: 'lost', error: null }
  return { id: job.id, state: job.state, error: job.error ?? null }
}

/** POST /api/terminal/print { id, networkId, storeId, kasaId, doc } → { id, state }. Повтор того самого запиту другого чека не друкує. */
export async function print(who, body) {
  for (const [key, value] of jobs) if (Date.now() - value.at > KEEP_MS) jobs.delete(key)
  const id = str(body?.id, 100)
  if (!ID_RE.test(id)) throw new ApiError(400, 'Неправильне завдання')
  const again = jobs.get(id)
  if (again) {
    if (again.userId !== who.user.id) throw new ApiError(403, 'Немає доступу', { code: 'FORBIDDEN' })
    return view(again)
  }
  const network = await loadNetwork(str(body?.networkId))
  const storeId = str(body?.storeId)
  if (!canSell(network, who.user.id, storeId)) throw new ApiError(403, 'Немає правила на продаж у цьому магазині', { code: 'FORBIDDEN' })
  const kasaId = tillOf(network, storeId, str(body?.kasaId, 100)).id
  const found = await documentOf(network.id, storeId, body?.doc)
  // чек бачить лише той, хто працює в цьому магазині
  const hosts = hostsOf(`net:${network.id}`).filter((h) => canSell(network, h.userId, storeId))
  if (!hosts.length) throw new ApiError(409, 'Комп’ютер каси не на зв’язку. Відкрийте на ньому програму EBox.', { code: 'NO_HOST' })
  const job = {
    id,
    userId: who.user.id,
    userName: formatShortName(who.user.lastName ? who.user : toAccount(who.user)),
    networkId: network.id,
    storeId,
    kasaId,
    ...found,
    hosts: new Map(hosts.map((h) => [h.hostId, h.userId])),
    state: 'queued',
    at: Date.now(),
  }
  jobs.set(id, job)
  for (const host of hosts) sendToHost(host.hostId, { type: 'print', id, networkId: network.id, kasaId })
  return view(job)
}

/** GET /api/terminal/print?id= → { state: queued | running | done | failed | expired | lost, error }. */
export function printState(who, url) {
  const job = jobs.get(str(url.searchParams.get('id'), 100))
  if (!job || job.userId !== who.user.id) throw new ApiError(404, 'Друк не знайдено', { code: 'NOT_FOUND' })
  return view(job)
}

/** Лише комп’ютер, якому завдання надіслали, і лише від імені акаунта його живого каналу. */
function hostJob(who, body) {
  const job = jobs.get(str(body?.id, 100))
  if (!job || job.hosts.get(str(body?.hostId)) !== who.user.id) throw new ApiError(404, 'Завдання не знайдено', { code: 'NOT_FOUND' })
  return job
}

/** POST /api/terminal/print/take { id, hostId } → документ (один раз) або 409 — уже друкує інший комп’ютер чи запізно. */
export function takePrint(who, body) {
  const job = hostJob(who, body)
  if (view(job).state !== 'queued') throw new ApiError(409, 'Завдання вже неактуальне', { code: 'GONE' })
  job.state = 'running'
  job.takenAt = Date.now()
  job.host = str(body.hostId)
  return { id: job.id, networkId: job.networkId, storeId: job.storeId, registrarId: job.registrarId, prroId: job.prroId, userName: job.userName, doc: job.doc }
}

/** POST /api/terminal/print/result { id, hostId, error? } — надруковано чи чому ні. */
export function printResult(who, body) {
  const job = hostJob(who, body)
  if (job.state !== 'running' || job.host !== str(body.hostId)) return { ok: false }
  const error = str(body?.error, 300)
  job.state = error ? 'failed' : 'done'
  job.error = error || null
  job.doc = null
  return { ok: true }
}
