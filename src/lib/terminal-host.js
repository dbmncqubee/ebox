/**
 * Програма для Windows як посередник (рішення власника 2026-11-24): телефон чи браузер у тій самій мережі платить карткою
 * через термінал каси, до якого з’єднується цей комп’ютер (server/terminals.js; lib/terminal-remote.js — бік телефона).
 * «Живий» канал (lib/sync.js) приносить подію ebox-terminal:
 *   find   — які термінали кас мережі зараз відповідають (PingDevice; той, де йде оплата, — «зайнятий»);
 *   job    — взяти завдання (лише раз), провести на терміналі, повернути результат;
 *   print  — чек з телефона чи сайту: каса — цього комп’ютера (tillRank) → взяти й надрукувати на принтері чеків цієї каси
 *            (server/till-print.js, власник 2026-12-16);
 *   cancel — перервати на терміналі.
 * Результат, який ще не дійшов до сервера, лежить у localStorage й відправляється знову (і після перезапуску програми).
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, thisDevice } from '@/lib/auth'
import { formatUah } from '@/lib/currencies'
import { pickRegistrar } from '@/lib/cash'
import { deviceTerminalFor, kasaTerminalHere } from '@/lib/device-terminals'
import { allKasy, kasyOf } from '@/lib/kasy-core'
import { getNetworksSnapshot } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { hasTillPrinter, receiptPrinterHere } from '@/lib/printers'
import { getShiftsSnapshot } from '@/lib/shifts'
import { pingTerminal, runTerminal, terminalBusyHere, terminalHostId } from '@/lib/terminal'
import { workplaceOf } from '@/lib/workplace'

const FIND_PING_MS = 3500
const RESULTS_KEY = 'ebox.terminal.results'
const RETRY_MS = [1000, 2000, 4000, 8000, 15000]
const RESULT_KEEP_MS = 24 * 60 * 60 * 1000

const ops = new Map() // id завдання → операція на терміналі

const tokenNow = () => {
  const user = getAuthSnapshot().currentUser
  return user ? getAccountToken(user.id) : null
}
const networkOf = (id) => getNetworksSnapshot().find((n) => n.id === id)
const call = (path, body) => apiFetch(path, { token: tokenNow(), body: { hostId: terminalHostId(), ...body } })

/**
 * Чи ця каса — цього комп’ютера: 1 — її термінал під’єднано сюди; 2 — тут працюють у цьому магазині саме на ній (та сама каса,
 * що відкриється в «Касі», lib/cash pickRegistrar); 3 — зараз тут інша каса, але для цієї тут вибирали принтер; 0 — ні.
 * Друкує чеки з телефонів лише такий комп’ютер.
 */
function tillRank(networkId, kasaId) {
  const network = networkOf(networkId)
  const kasa = allKasy(network).find((k) => k.id === kasaId)
  if (!kasa) return 0
  if (kasaTerminalHere(kasa)) return 1
  const working = workplaceOf(network).storeId === kasa.storeId && pickRegistrar(kasyOf(network, kasa.storeId), getShiftsSnapshot())?.id === kasaId
  return working ? 2 : hasTillPrinter(kasaId) ? 3 : 0
}

const addressOf = (terminal) => (terminal.connection === 'usb' ? 'usb' : `${terminal.host}:${terminal.port ?? 2000}`)

/** Термінал каси, якщо він відповідає цьому комп’ютеру: [{ registrarId, state }]; каса не названа — всі (той самий термінал — один раз). */
async function reachable(networkId, kasaId) {
  const byAddress = new Map()
  const kasy = allKasy(networkOf(networkId))
    .filter((k) => !kasaId || k.id === kasaId)
    .map((k) => ({ id: k.id, terminal: kasaTerminalHere(k) }))
    .filter((k) => k.terminal)
  for (const r of kasy) if (!byAddress.has(addressOf(r.terminal))) byAddress.set(addressOf(r.terminal), r)
  const checked = await Promise.all(
    [...byAddress.values()].map(async (r) => {
      const row = (state) => ({ registrarId: r.id, state })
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

/** only: 'printer' — телефон питає лише про принтер (вікно чека): термінал не турбуємо. */
async function onFind({ id, networkId, kasaId, only }) {
  const rank = kasaId ? tillRank(networkId, kasaId) : 0
  const [terminals, printer] = await Promise.all([only === 'printer' ? [] : reachable(networkId, kasaId), rank ? receiptPrinterHere(kasaId) : null])
  await call('/api/terminal/found', { id, name: thisDevice().name, terminals, ...(printer ? { printer: { rank, ...printer } } : {}) })
}

/** Кілька комп’ютерів тієї самої каси: менш «свій» чекає — стільки мс на кожен щабель; без принтера — останній. */
const YIELD_MS = 1200

/** Чек (Z- / X-звіт, службова операція) з мобільного пристрою — на принтер чеків цього комп’ютера. */
async function onPrint({ id, networkId, kasaId }) {
  const rank = tillRank(networkId, kasaId)
  if (!rank) return
  const network = networkOf(networkId)
  const printer = await receiptPrinterHere(kasaId)
  const ahead = (rank === 3 ? 2 : rank === 2 && allKasy(network).find((k) => k.id === kasaId)?.terminal ? 1 : 0) + (printer.state === 'ok' ? 0 : 3)
  if (ahead) await new Promise((resolve) => setTimeout(resolve, ahead * YIELD_MS))
  let job
  try {
    job = await call('/api/terminal/print/take', { id })
  } catch {
    return // друкує інший комп’ютер або вже запізно
  }
  let error = ''
  try {
    if (printer.state === 'none') throw new Error('на ньому немає принтера')
    if (printer.state === 'missing') throw new Error(`принтер «${printer.name}» не знайдено — виберіть його ще раз у вікні друку на комп’ютері`)
    const [{ printDocument }, { receiptPlace }] = await Promise.all([import('@/lib/receipt-print'), import('@/lib/prro')])
    await printDocument(job.doc, { ...receiptPlace(network, job.storeId, job.registrarId, job.prroId), tillId: kasaId })
  } catch (err) {
    error = err?.message || 'перевірте принтер'
  }
  const body = { id, ...(error ? { error } : {}) }
  // відповідь загубилась — ще раз (чек уже надруковано, пристрій чекає на підсумок)
  await call('/api/terminal/print/result', body).catch(() => new Promise((resolve) => setTimeout(resolve, 1500)).then(() => call('/api/terminal/print/result', body)))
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
  const network = networkOf(job.networkId)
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
    else if (detail?.type === 'print') onPrint(detail).catch(() => {})
  })
  // програму закрили, поки результат не дійшов, — відправити зараз
  for (const record of readResults()) sendResult(record)
}
