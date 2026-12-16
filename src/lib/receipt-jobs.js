/**
 * ЧЕК У ФОНІ (власник 2026-12-16: «почему не сделать асинхронно подача чека в дпс?! как он будет готов появится в чеках»).
 *
 * Гроші взято (готівка чи схвалена банком картка) — продаж одразу лягає сюди, кошик вільний, і каса бере наступного покупця. А чек
 * тим часом іде на сервер EBox і в ДПС; готовий — з’являється в панелі каси й у «Чеках», друкується («Друкувати одразу»).
 *
 * На пристрої (localStorage 'ebox.receiptJobs'), тож закрита програма, обрив зв’язку чи перезапуск чека не гублять: він піде, щойно
 * буде зв’язок, з тим самим id — сервер віддає вже проведений чек, а не проводить другий (server/cash.js sameReceipt).
 *   [{ id (= receipt.id), userId, networkId, storeId, registrarId, mode, receipt (чернетка), quote, needs (записи, що мають дійти раніше),
 *      key, nonce (спроба оплати, lib/pay-attempts), card { amount, info } | null, cart (знімок кошика — повернути товар),
 *      after (що зробити з відкладеним кошиком, коли чек готовий), phone, at, tries, nextAt, reopened,
 *      state 'queue' | 'done' (чек є, лишилось after) | 'refused', error, result }]
 * refused — сервер чи ДПС відмовили (чека НЕМАЄ): товар повертають у кошик (takeBackJob) з тією самою міткою, тож схвалена картка
 * вдруге не списується — її чек проводять ще раз або повертають гроші.
 */
import { useSyncExternalStore } from 'react'

import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { restoreCart } from '@/lib/carts'
import { cashApi } from '@/lib/cash'
import { formatUah } from '@/lib/currencies'
import { getNetworksSnapshot } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { finishCart, rememberCard } from '@/lib/pay-attempts'
import { getPrinterSettings } from '@/lib/printers'
import { receiptPlace } from '@/lib/prro'
import { addSavedPayment, issueSavedCart, saveCart } from '@/lib/saved-carts'
import { movesStock, testReceipt } from '@/lib/shifts'
import { flushRecords, syncNow } from '@/lib/sync'
import { printTillId } from '@/lib/till-print'

const KEY = 'ebox.receiptJobs'
// відповіді немає довше — вважаємо обривом і питаємо знову (той самий id)
const SEND_TIMEOUT_MS = 60_000
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
// чек готовий пізніше (був обрив) — сам не друкуємо: покупця вже немає
const PRINT_LATE_MS = 3 * 60_000

/* ---------- сховище ---------- */

const EMPTY = []
const listeners = new Set()
let cachedRaw = null
let cached = EMPTY

export function getReceiptJobs() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    // без сховища — порожньо
  }
  if (raw !== cachedRaw) {
    try {
      const list = JSON.parse(raw ?? '[]')
      cached = Array.isArray(list) && list.length ? list : EMPTY
    } catch {
      cached = EMPTY
    }
    cachedRaw = raw
  }
  return cached
}

/** Записати список; не вдалося — кидає (новий продаж тоді не приймаємо, кошик лишається). */
function write(list) {
  if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
  else localStorage.removeItem(KEY)
  listeners.forEach((l) => l())
}

const find = (id) => getReceiptJobs().find((j) => j.id === id) ?? null
const patch = (id, change) => write(getReceiptJobs().map((j) => (j.id === id ? { ...j, ...change } : j)))
const drop = (id) => write(getReceiptJobs().filter((j) => j.id !== id))

export function subscribeReceiptJobs(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export const useReceiptJobs = () => useSyncExternalStore(subscribeReceiptJobs, getReceiptJobs, getReceiptJobs)

// готові чеки цієї сторінки: панель «проведений чек» чекає свій (id → чек)
const ready = new Map()
export const useReadyReceipt = (id) => useSyncExternalStore(subscribeReceiptJobs, () => ready.get(id) ?? null, () => null)

/* ---------- що видно касі ---------- */

/** Чеки магазину з цього пристрою, яких ще немає (у дорозі чи з відмовою) — усіх касирів: товар з відмовою поверне в кошик будь-хто. */
export const jobsHere = (jobs, storeId) => jobs.filter((j) => j.state !== 'done' && j.storeId === storeId)

/** Відкладені кошики, які вже продають чеком у дорозі, — з іншого столу їх не відкривають (інакше гроші взяли б двічі). */
export const cartsInJobs = (jobs) => new Set(jobs.map((j) => j.after?.savedId ?? j.after?.save?.id).filter(Boolean))

/** Товар, проданий чеками в дорозі: Map id товару → кількість (залишок на сервері ще старий). */
export function soldInJobs(jobs, storeId) {
  const sold = new Map()
  for (const j of jobs) {
    if (j.state !== 'queue' || j.storeId !== storeId || !movesStock(j.receipt) || testReceipt(j.receipt)) continue
    for (const l of j.receipt.lines) sold.set(l.productId, (sold.get(l.productId) ?? 0) + (Number(l.quantity) || 0))
  }
  return sold
}

/** Скільки чеків профілю ще не дійшло до ДПС (вихід з акаунта). */
export const unsentReceipts = (userId) => getReceiptJobs().filter((j) => j.userId === userId && j.state !== 'done').length

/* ---------- черга ---------- */

/** Прийняти продаж. Не вдалося записати на пристрій — кидає: кошик і схвалена картка лишаються як були. */
export function addReceiptJob(job) {
  const user = getCurrentUser()
  try {
    write([...getReceiptJobs().filter((j) => j.id !== job.receipt.id), { ...job, id: job.receipt.id, userId: user?.id, at: Date.now(), tries: 0, nextAt: 0, state: 'queue', error: null }])
  } catch {
    throw new Error('Не вдалося зберегти чек на пристрої — звільніть місце на диску й спробуйте ще раз.')
  }
  runReceiptJobs()
}

// відмова, після якої чека точно немає: повтор дасть те саме. Решта (обрив, збій сервера, ДПС ще перевіряється) — повторюємо
const WAIT_CODES = new Set(['OFFLINE', 'DPS_PENDING', 'PRRO_BUSY', 'UNAUTHORIZED'])
const refusedBy = (error) => error?.status >= 400 && error.status < 500 && ![401, 408, 425, 429].includes(error.status) && !WAIT_CODES.has(error.code)
// зміну тим часом закрили (з іншого пристрою, північ) — гроші вже взято: відкриваємо нову й проводимо в ній
const NEW_SHIFT = new Set(['NO_SHIFT', 'SHIFT_CLOSING', 'SHIFT_TOO_LONG'])
// товар, ціну чи права щойно змінили деінде — підтягнути свіже, щоб повернутий кошик був правильний
const STALE = new Set(['PRICE', 'PRODUCT', 'DISCOUNT_LIMIT', 'FORBIDDEN', 'BAD_BONUS', 'NO_STOCK', 'CART_DONE', 'PART_DONE'])

async function send(job) {
  const where = { networkId: job.networkId, storeId: job.storeId, registrarId: job.registrarId }
  const options = { userId: job.userId, timeout: SEND_TIMEOUT_MS }
  // новий покупець чи товар — на сервер раніше за чек
  if (job.needs?.length) await flushRecords(job.needs).catch(() => {})
  const post = () => cashApi('receipt', { ...where, receipt: job.receipt, ...(job.quote ? { quote: job.quote } : {}) }, options)
  try {
    return (await post()).receipt
  } catch (error) {
    if (!NEW_SHIFT.has(error?.code)) throw error
    await cashApi('open', where, options)
    return (await post()).receipt
  }
}

async function step(id) {
  const job = find(id)
  if (!job || job.state === 'refused') return
  if (job.state === 'done') return finish(job, job.result)
  let receipt
  try {
    receipt = await send(job)
  } catch (error) {
    if (!find(id)) return
    if (refusedBy(error)) {
      patch(id, { state: 'refused', error: error.message })
      if (STALE.has(error.code)) syncNow()?.catch?.(() => {})
      // на самій «Касі» причина й кнопка вже на екрані
      if (!/\/sale(\?|$)/.test(globalThis.location?.hash ?? '')) showNotice({ title: `Чек на ${formatUah(job.receipt.total)} не проведено`, text: `${error.message} Поверніть товар у кошик на сторінці «Каса».`, tone: 'error' })
      return
    }
    patch(id, { tries: job.tries + 1, nextAt: Date.now() + RETRY_MS[Math.min(job.tries, RETRY_MS.length - 1)], error: error?.code === 'OFFLINE' ? 'Немає зв’язку з EBox.' : (error?.message ?? null) })
    return
  }
  // чек є: далі його вже не надсилаємо, навіть якщо програму закриють на півдорозі
  if (!find(id)) return
  patch(id, { state: 'done', result: receipt, error: null })
  finish(find(id), receipt)
}

/** Чек готовий: спробу оплати закрито, відкладений кошик — оплачено чи видано, друк. */
function finish(job, receipt) {
  // відкладені кошики пише профіль, що продав; тут зараз інший — допишеться, коли повернеться (сервер удруге кошик не продасть)
  if (job.after && getCurrentUser()?.id !== job.userId) return
  // спершу чек, тоді прибираємо з черги: панель каси не має миті, коли немає ні того, ні того
  ready.set(job.id, receipt)
  if (ready.size > 20) ready.delete(ready.keys().next().value)
  drop(job.id)
  finishCart(job.nonce, job.key)
  if (job.after) settleSaved(job, receipt)
  const late = Date.now() - job.at > PRINT_LATE_MS
  if (late) showNotice({ title: `Чек на ${formatUah(receipt.total)} зареєстровано`, text: `№${receipt.fiscalNumber || receipt.number} — у «Чеках».` })
  const network = getNetworksSnapshot().find((n) => n.id === job.networkId)
  const place = receiptPlace(network, job.storeId, job.registrarId)
  if (!late && getPrinterSettings(printTillId(place)).receiptOnSale) {
    import('@/lib/receipt-print')
      .then(({ printDocument }) => printDocument({ kind: 'receipt', receipt }, place))
      .catch((err) => showNotice({ title: 'Чек не надруковано', text: err?.message || 'Перевірте принтер і натисніть «Друкувати».', tone: 'error' }))
  }
}

const round = (value) => Math.round(value * 100) / 100

/** Відкладений кошик після чека: передоплата, чергова частина, «оплатити й відкласти», видача. */
function settleSaved({ after, cart, networkId, storeId }, receipt) {
  try {
    if (after.kind === 'prepay') {
      const record = saveCart({ ...after.save, networkId, storeId, cart, total: receipt.partPay?.order ?? receipt.total, prepay: receipt })
      showNotice({ title: `Передоплату прийнято · ${record.number}`, text: `«${record.name}»: залишок ${formatUah(round(record.order.total - receipt.total))} — доплатять при видачі.` })
    } else if (after.kind === 'part') {
      const record = addSavedPayment(after.savedId, receipt)
      if (receipt.partPay?.kind !== 'final') showNotice({ title: `Внесено ${formatUah(receipt.total)} · ${record.number}`, text: `Залишок ${formatUah(round(after.left - receipt.total))}.` })
    } else if (after.kind === 'paid') {
      const paid = { receiptId: receipt.id, number: receipt.number ?? null, ...(receipt.fiscalNumber ? { fiscalNumber: receipt.fiscalNumber } : {}), amount: receipt.total, at: receipt.createdAt ?? new Date().toISOString() }
      const record = saveCart({ ...after.save, networkId, storeId, cart, total: receipt.total, paid })
      showNotice({ title: `Оплачено й відкладено · ${record.number}`, text: `«${record.name}» — у «Відкладених кошиках»; коли заберуть, натисніть «Видати».` })
    } else if (after.kind === 'issue') issueSavedCart(after.savedId, receipt.id)
  } catch (err) {
    // запис видалили на іншому пристрої чи він не записався — чек уже проведено
    if (after.save) showNotice({ title: 'Чек проведено, але кошик не відкладено', text: err?.message || 'Відкладіть його ще раз.', tone: 'error' })
  }
}

let running = null
let timer = null

/** Надіслати все, що чекає. Чеки — по одному, у порядку продажу; той, що не дійшов, наступних не тримає. */
export function runReceiptJobs({ now = false } = {}) {
  clearTimeout(timer)
  running ??= (async () => {
    // «now» — з’явився зв’язок чи закривають зміну: не чекаємо своєї черги повтору
    for (let first = now; ; first = false) {
      const due = getReceiptJobs().filter((j) => j.state !== 'refused' && (first || j.nextAt <= Date.now()) && !(j.state === 'done' && j.after && getCurrentUser()?.id !== j.userId))
      if (!due.length) break
      for (const job of due) await exclusive(job.id)
    }
  })()
    .catch(() => {})
    .finally(() => {
      running = null
      const waiting = getReceiptJobs().filter((j) => j.state === 'queue')
      if (waiting.length) timer = setTimeout(runReceiptJobs, Math.max(500, Math.min(...waiting.map((j) => j.nextAt)) - Date.now()))
    })
  return running
}

/** Один чек — одна вкладка: інша вкладка каси вже його надсилає — не заважаємо (перевіримо за дві секунди). */
function exclusive(id) {
  if (!globalThis.navigator?.locks) return step(id)
  return navigator.locks.request(`ebox.receiptJob.${id}`, { ifAvailable: true }, (lock) => {
    if (lock) return step(id)
    if (find(id)) patch(id, { nextAt: Date.now() + 2_000 })
    return undefined
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Дочекатися чеків (каси registrarId чи профілю userId) — не довше timeout. → ті, яких ще немає (у дорозі й з відмовою). Чек касира,
 * що вийшов з акаунта, без його входу не піде — закрити зміну він не заважає: проведеться в наступній, коли касир увійде.
 */
export async function settleReceiptJobs({ registrarId = null, userId = null, timeout = 20_000 } = {}) {
  const mine = () => getReceiptJobs().filter((j) => j.state !== 'done' && (j.state === 'refused' || getAccountToken(j.userId)) && (!registrarId || j.registrarId === registrarId) && (!userId || j.userId === userId))
  const until = Date.now() + timeout
  while (mine().some((j) => j.state === 'queue') && Date.now() < until) {
    await Promise.race([runReceiptJobs({ now: true }), sleep(Math.max(0, until - Date.now()))])
    if (mine().some((j) => j.state === 'queue')) await sleep(Math.min(500, Math.max(0, until - Date.now())))
  }
  return mine()
}

/**
 * Чек з відмовою — товар назад у кошик (вибраний стіл, якщо порожній, інакше новий) з тією самою міткою: схвалена картка лишається за
 * ним. → true | false (немає вільного столу).
 */
export function takeBackJob(id) {
  const job = find(id)
  if (job?.state !== 'refused' || !restoreCart(job.storeId, job.cart)) return false
  if (job.card) rememberCard(job.key, job.card)
  drop(id)
  return true
}

export function startReceiptJobs() {
  const wake = () => getReceiptJobs().length && runReceiptJobs({ now: true })
  window.addEventListener('online', wake)
  // повернувся профіль, що продав, — дописати його відкладений кошик
  subscribeAuth(wake)
  // інша вкладка додала чек чи відклала повтор — лише те, чий час настав (інакше дві вкладки будили б одна одну без кінця)
  window.addEventListener('storage', (event) => event.key === KEY && runReceiptJobs())
  document.addEventListener('visibilitychange', () => !document.hidden && wake())
  wake()
}
