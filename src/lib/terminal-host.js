/**
 * Програма для Windows як посередник (рішення власника 2026-11-24): телефон чи браузер у тій самій мережі платить карткою
 * через термінал каси, до якого з’єднується цей комп’ютер (server/terminals.js; lib/terminal-remote.js — бік телефона).
 * «Живий» канал (lib/sync.js) приносить подію ebox-terminal:
 *   find   — які термінали кас мережі зараз відповідають (PingDevice; той, де йде оплата, — «зайнятий»);
 *   job    — взяти завдання (лише раз), провести на терміналі, повернути результат;
 *   cancel — перервати на терміналі.
 * Результат, який ще не дійшов до сервера, лежить у localStorage й відправляється знову (і після перезапуску програми).
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, thisDevice } from '@/lib/auth'
import { formatUah } from '@/lib/currencies'
import { deviceTerminalFor, kasaLastTerminalHere, kasaTerminalHere } from '@/lib/device-terminals'
import { allKasy } from '@/lib/kasy-core'
import { getNetworksSnapshot } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { pingTerminal, runTerminal, terminalBusyHere, terminalHostId } from '@/lib/terminal'

const FIND_PING_MS = 3500
const RESULTS_KEY = 'ebox.terminal.results'
const RETRY_MS = [1000, 2000, 4000, 8000, 15000]
const RESULT_KEEP_MS = 24 * 60 * 60 * 1000

const ops = new Map() // id завдання → операція на терміналі

const tokenNow = () => {
  const user = getAuthSnapshot().currentUser
  return user ? getAccountToken(user.id) : null
}
const call = (path, body) => apiFetch(path, { token: tokenNow(), body: { hostId: terminalHostId(), ...body } })

/**
 * Каси мережі з терміналом ЦЬОГО комп’ютера: [{ id, terminal, last }]. last — термінал відв’язали («Без термінала»): телефон лише
 * перевіряє його зв’язок (власник 2026-12-10: «проверить соединение только того терминала который был подключенный последний или
 * сейчас»), оплати на нього немає.
 */
const kasyHere = (networkId) =>
  allKasy(getNetworksSnapshot().find((n) => n.id === networkId))
    .map((k) => {
      const terminal = kasaTerminalHere(k)
      return terminal ? { id: k.id, terminal, last: false } : { id: k.id, terminal: kasaLastTerminalHere(k), last: true }
    })
    .filter((k) => k.terminal)

const addressOf = (terminal) => (terminal.connection === 'usb' ? 'usb' : `${terminal.host}:${terminal.port ?? 2000}`)

/** Які термінали кас відповідають цьому комп’ютеру: [{ registrarId, state, last? }] (той самий термінал — один раз, прив’язаний першим). */
async function reachable(networkId) {
  const byAddress = new Map()
  const kasy = kasyHere(networkId).sort((a, b) => Number(a.last) - Number(b.last))
  for (const r of kasy) if (!byAddress.has(addressOf(r.terminal))) byAddress.set(addressOf(r.terminal), r)
  const checked = await Promise.all(
    [...byAddress.values()].map(async (r) => {
      const row = (state) => ({ registrarId: r.id, state, ...(r.last ? { last: true } : {}) })
      if (terminalBusyHere(r.terminal)) return row('busy')
      try {
        await pingTerminal(r.terminal, { waitMs: FIND_PING_MS })
        return row('ok')
      } catch (err) {
        return err?.busy ? row('busy') : null
      }
    })
  )
  return checked.filter(Boolean)
}

/* ---------- результати, що ще не дійшли до сервера ---------- */

const readResults = () => {
  try {
    const list = JSON.parse(localStorage.getItem(RESULTS_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((r) => Date.now() - r.at < RESULT_KEEP_MS) : []
  } catch {
    return []
  }
}
const writeResults = (list) => {
  try {
    localStorage.setItem(RESULTS_KEY, JSON.stringify(list))
  } catch {
    // без сховища — лише повтори в пам’яті
  }
}

async function sendResult(record, attempt = 0) {
  try {
    await call('/api/terminal/result', record.body)
  } catch (err) {
    // немає зв’язку чи помилка сервера — ще раз; завдання немає або доступ забрали — далі не намагаємось
    if (err?.offline || !err?.status || err.status >= 500 || err.status === 401) {
      setTimeout(() => sendResult(record, attempt + 1), RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)])
      return
    }
  }
  writeResults(readResults().filter((r) => r.body.id !== record.body.id))
}

function finish(id, body) {
  ops.delete(id)
  const record = { at: Date.now(), body: { id, ...body } }
  writeResults([...readResults().filter((r) => r.body.id !== id), record])
  sendResult(record)
}

/* ---------- події ---------- */

async function onFind({ id, networkId }) {
  const terminals = await reachable(networkId)
  await call('/api/terminal/found', { id, name: thisDevice().name, terminals })
}

async function onJob({ id }) {
  if (ops.has(id)) return
  ops.set(id, null)
  let job
  try {
    job = await call('/api/terminal/take', { id })
  } catch {
    ops.delete(id)
    return // уже взято, скасовано або запізно — нічого не проводимо
  }
  // термінал, прив’язаний до цієї каси на цьому комп’ютері (lib/device-terminals.js)
  const network = getNetworksSnapshot().find((n) => n.id === job.networkId)
  const terminal = deviceTerminalFor(network, job.registrarId)
  if (!terminal) return finish(id, { error: { code: 'unavailable', message: 'До цієї каси на цьому комп’ютері термінал не прив’язано. Перевірте налаштування магазину → «Каса».' } })
  if (terminalBusyHere(terminal)) return finish(id, { error: { code: 'unavailable', message: 'Термінал зайнятий іншою оплатою. Завершіть її й повторіть.' } })
  showNotice({
    title: `${job.kind === 'refund' ? 'Повернення' : 'Оплата'} з телефона: ${formatUah(job.amount)}`,
    text: `${job.userName || 'Продавець'} — сума вже на терміналі цього комп’ютера.`,
  })
  const op = runTerminal(terminal, job.kind, {
    amount: job.amount,
    rrn: job.rrn,
    onStage: (stage) => call('/api/terminal/stage', { id, stage }).catch(() => {}),
  })
  ops.set(id, op)
  op.done.then(
    (card) => finish(id, { card }),
    (err) => finish(id, { error: { code: err?.code ?? 'unavailable', message: err?.message ?? 'Помилка термінала', midway: Boolean(err?.midway) } })
  )
}

function onCancel({ id }) {
  ops.get(id)?.interrupt()
}

let started = false
/** Запустити (boot.jsx): лише програма для Windows, що вміє з’єднатися з терміналом. */
export function startTerminalHost() {
  if (started || !terminalHostId()) return
  started = true
  window.addEventListener('ebox-terminal', ({ detail }) => {
    if (detail?.type === 'find') onFind(detail).catch(() => {})
    else if (detail?.type === 'job') onJob(detail).catch((err) => finish(detail.id, { error: { code: 'unavailable', message: err?.message ?? 'Помилка програми каси', midway: Boolean(ops.get(detail.id)) } }))
    else if (detail?.type === 'cancel') onCancel(detail)
  })
  // програму закрили, поки результат не дійшов, — відправити зараз
  for (const record of readResults()) sendResult(record)
}

/* ---------- телефони каси (QR, власник 2026-12-10) ---------- */

/** Новий одноразовий код на 2 хв для QR: { code, expiresAt }. Лише тут — у програмі EBox на комп’ютері каси. */
export const pairCodeFor = (networkId, kasaId) => call('/api/terminal/pair/code', { networkId, kasaId })

/** Підключені до каси телефони: [{ id, userName, deviceName, deviceType, at, active }]. */
export async function kasaPhones(networkId, kasaId) {
  const query = new URLSearchParams({ networkId, kasaId })
  const { phones } = await apiFetch(`/api/terminal/phones?${query}`, { token: tokenNow() })
  return phones
}

/** «Відключити» телефон від каси. */
export const removeKasaPhone = (networkId, kasaId, id) => call('/api/terminal/phones/remove', { networkId, kasaId, id })
