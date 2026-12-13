/**
 * Оплата карткою з телефона чи браузера на термінал каси (рішення власника 2026-11-24): шукаємо термінали кас, до яких цей
 * телефон підключили QR-кодом на комп’ютері каси (власник 2026-12-10), і передаємо суму одному з них (server/terminals.js,
 * server/terminal-phones.js; бік комп’ютера — lib/terminal-host.js). Інтерфейс — як у lib/terminal.js runTerminal: { done, interrupt }, помилки — TerminalError.
 *
 * Гроші: id операції дає телефон і пам’ятає його (ebox.terminal.pending) до проведеного чека: сторінку закрили чи зв’язок
 * обірвався посеред оплати — recoverPending дізнається, чи вона пройшла, і чек проводиться без другого списання.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { allKasy } from '@/lib/kasy-core'
import { TerminalError, terminalsHere } from '@/lib/terminal'

const PENDING_KEY = 'ebox.terminal.pending'
const PENDING_KEEP_MS = 12 * 60 * 60 * 1000
const LAST_KEY = 'ebox.terminal.last' // останній вибраний термінал на цьому пристрої (магазин → key)
const FIND_WAIT_MS = 6000
const POLL_MS = 800
const WAIT_MS = 230 * 1000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function call(path, body, signal) {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, signal, ...(body !== undefined ? { body } : {}) })
}
/** Пошук не чекає довше: завис зв’язок — як термінала немає. */
const findSignal = () => AbortSignal.timeout?.(FIND_WAIT_MS)

/**
 * Термінал для оплати тут через комп’ютер каси: { connection: 'remote', … } або null — у програмі для Windows (там термінал
 * свій) чи коли в жодної каси магазину термінала немає (картка — як раніше, без термінала).
 */
export function remoteTerminalFor(network, store) {
  if (terminalsHere() || !network || !store) return null
  const has = allKasy(network).some((k) => k.storeId === store.id && k.terminal)
  return has ? { connection: 'remote', networkId: network.id, storeId: store.id } : null
}

export const isRemote = (terminal) => terminal?.connection === 'remote'

/**
 * Чому телефон не бачить термінала — точна причина словами (власник 2026-12-10: «на пк звязь есть на телефоне нету»):
 * found — з findRemoteTerminals. null — комп’ютер каси відповів.
 */
export function remoteTroubleText(found) {
  if (!found) return 'Немає зв’язку з сервером EBox. Перевірте інтернет на телефоні.'
  if (found.configured === false) return 'До кас магазину не підключено термінал. Підключіть його в програмі EBox на комп’ютері каси.'
  if (!found.paired?.length) return 'Цей телефон ще не підключено до термінала каси. Натисніть кнопку з карткою вгорі → «Підключити до термінала».'
  if (!found.hosts) return 'Комп’ютер каси не на зв’язку з EBox. Відкрийте на ньому програму EBox (не сайт у браузері) і перевірте інтернет.'
  if (!found.answered) return 'Комп’ютер каси знайдено, але програма EBox на ньому не відповіла. Перезапустіть її.'
  return null
}

/* ---------- телефони каси (QR) ---------- */

/** Посилання в QR: камера телефона відкриває EBox і підключає (сторінка #/pair/КОД). */
export const pairLink = (code) => `https://ebox.org.ua/#/pair/${code}`
/** «4F7K9QZ2» → «4F7K 9QZ2» — читати й вводити вручну. */
export const spacedCode = (code) => String(code ?? '').replace(/^(.{3})(.+)$/, '$1–$2')

/** Телефон: віддати код з QR (чи введений) → { kasaId, kasaName, storeId, storeName }. */
export const pairPhone = (code) => call('/api/terminal/pair', { code })

/* ---------- пошук ---------- */

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
const writeJson = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // без сховища — лише на цю сторінку
  }
}

export function rememberTerminal(storeId, key) {
  writeJson(LAST_KEY, { ...(readJson(LAST_KEY) ?? {}), [storeId]: key })
}

/**
 * Термінали підключених кас на зв’язку: { findId, paired, hosts, terminals: [{ key, name, storeName, host, here, state, last }] }
 * (останній вибраний на цьому пристрої — першим). paired — id кас магазину, до яких підключено цей телефон (порожньо — ще
 * не підключено); hosts 0 — немає комп’ютера з програмою EBox на зв’язку.
 */
export async function findRemoteTerminals({ networkId, storeId }) {
  let started
  try {
    started = await call('/api/terminal/find', { networkId, storeId }, findSignal())
  } catch (err) {
    throw new TerminalError(err?.message || 'Немає зв’язку з сервером.')
  }
  const last = readJson(LAST_KEY)?.[storeId]
  let terminals = []
  let lastStates = []
  let answered = 0
  if (started.hosts > 0) {
    const until = Date.now() + FIND_WAIT_MS
    for (;;) {
      await sleep(500)
      try {
        const page = await call(`/api/terminal/find?id=${encodeURIComponent(started.id)}`, undefined, findSignal())
        terminals = page.terminals
        lastStates = page.last ?? []
        answered = page.answered ?? 0
        if (page.done) break
      } catch (err) {
        if (!err?.offline) throw new TerminalError(err?.message || 'Не вдалося знайти термінал.')
      }
      if (Date.now() > until) break
    }
  }
  return {
    findId: started.id,
    hosts: started.hosts,
    away: started.away ?? 0,
    paired: Array.isArray(started.paired) ? started.paired : [],
    // configured false — жодна каса не має термінала; answered — скільки комп’ютерів відповіли
    configured: started.configured !== false,
    answered,
    // відв’язані термінали кас (lastTerminal): лише стан, оплати на них немає
    last: lastStates,
    terminals: terminals.map((t) => ({ ...t, last: t.key === last })).sort((a, b) => Number(b.last) - Number(a.last)),
  }
}

/* ---------- оплата ---------- */

const pendingOf = () => {
  const p = readJson(PENDING_KEY)
  return p && Date.now() - p.at < PENDING_KEEP_MS ? p : null
}
/** Є оплата терміналом з цього пристрою, підсумку якої ще не знаємо — інтерфейс не оновлюємо (lib/desktop-update.js). */
export const hasPendingPayment = () => Boolean(pendingOf())

/** Чек проведено (або гроші повернуто) — операцію більше не пам’ятаємо. */
export function clearPendingPayment() {
  writeJson(PENDING_KEY, null)
}

/** Оплата з цього пристрою в цьому магазині, підсумку якої ще не знаємо (або чека ще немає): { id, amount } або null. */
export function pendingPayment({ networkId, storeId }) {
  const p = pendingOf()
  return p && p.networkId === networkId && p.storeId === storeId && p.userId === getCurrentUser()?.id ? p : null
}

/** Стан завдання: { state, result, lost } або null — сервер про нього не знає; немає зв’язку — кидає. */
async function jobState(id) {
  try {
    return await call(`/api/terminal/job?id=${encodeURIComponent(id)}`)
  } catch (err) {
    if (err?.status === 404) return null
    throw err
  }
}

const FINAL = new Set(['approved', 'declined', 'failed', 'expired', 'cancelled'])

/** Підсумок завдання → дані оплати або TerminalError. */
function settle(job) {
  if (job.state === 'approved') return job.result?.card ?? {}
  const error = job.result?.error
  if (job.state === 'declined') throw new TerminalError(error?.message || 'Термінал відхилив операцію', { code: 'declined' })
  if (job.state === 'cancelled') throw new TerminalError('Скасовано', { code: 'declined' })
  if (job.state === 'expired') throw new TerminalError('Комп’ютер каси не відповів. Перевірте, що програма EBox на ньому відкрита.')
  throw new TerminalError(error?.message || 'Термінал не відповів', { midway: Boolean(error?.midway) })
}

/** Чекати підсумку завдання id; isCancelled — касир скасував (поки завдання ще не на сервері). */
async function waitJob(id, onStage) {
  const until = Date.now() + WAIT_MS
  for (;;) {
    let job = null
    try {
      job = await jobState(id)
      if (!job) throw new TerminalError('Запит не дійшов до сервера. Спробуйте ще раз.')
    } catch (err) {
      if (err instanceof TerminalError) throw err
      job = null // зв’язок пропав — питаємо далі: оплата могла пройти
    }
    if (job && FINAL.has(job.state)) return settle(job)
    if (job?.stage) onStage?.(job.stage)
    if (job?.lost || Date.now() > until) throw new TerminalError('Комп’ютер каси не повідомив результат.', { midway: true })
    await sleep(POLL_MS)
  }
}

/**
 * Оплата / повернення на вибраному терміналі. target — { findId, key }. resumeId — чекати вже відправлену операцію.
 * → { id, done, interrupt }.
 */
export function runRemote(terminal, target, kind, { amount, rrn, ref, onStage, resumeId } = {}) {
  const id = resumeId ?? crypto.randomUUID()
  let cancelled = false
  const work = async () => {
    onStage?.('connecting')
    if (!resumeId) {
      // nonce — мітка кошика (lib/carts), за який платять: обірвана оплата не «переїде» на кошик наступного покупця (аудит 2026-12-13)
      if (kind === 'purchase') writeJson(PENDING_KEY, { id, networkId: terminal.networkId, storeId: terminal.storeId, amount, nonce: ref?.nonce ?? null, at: Date.now(), userId: getCurrentUser()?.id })
      // повернення — з посиланням на чек чи оплату (ref): RRN і межу суми сервер бере звідти (власник 2026-12-12)
      const body = { id, findId: target.findId, key: target.key, kind, amount, rrn, ...(kind === 'refund' && ref ? { receiptId: ref.receiptId, purchaseRrn: ref.purchaseRrn, permit: ref.permit } : {}) }
      for (let attempt = 0; ; attempt++) {
        try {
          await call('/api/terminal/pay', body)
          break
        } catch (err) {
          // сервер відмовив — завдання немає; немає зв’язку — повторюємо (той самий id другої оплати не зробить)
          if (!err?.offline && err?.status && err.status < 500) throw new TerminalError(err.message, { busy: err.code === 'BUSY' })
          if (attempt >= 2) {
            const job = await jobState(id).catch(() => undefined)
            if (job) break
            throw new TerminalError('Немає зв’язку з сервером.', { midway: job === undefined })
          }
          await sleep(1000)
        }
      }
      if (cancelled) call('/api/terminal/cancel', { id }).catch(() => {})
    }
    return waitJob(id, (stage) => onStage?.(cancelled ? 'cancelling' : stage))
  }
  const done = work().then(
    (card) => card,
    (err) => {
      // не пройшла напевно — забуваємо; могла пройти (midway) — пам’ятаємо
      if (kind === 'purchase' && !err?.midway) clearPendingPayment()
      throw err
    }
  )
  return {
    id,
    done,
    interrupt: () => {
      cancelled = true
      onStage?.('cancelling')
      call('/api/terminal/cancel', { id }).catch(() => {})
    },
  }
}

/**
 * Незавершена оплата з цього пристрою в цьому магазині (сторінку закрили, зв’язок обірвався): чекає підсумку.
 * → { amount, info } — гроші вже списано, чека ще немає; null — нічого (або не пройшла).
 */
export async function recoverPending({ networkId, storeId }) {
  const p = pendingPayment({ networkId, storeId })
  if (!p) return null
  try {
    const info = await waitJob(p.id)
    // поки чекали, чек уже провели (або гроші повернули) — нічого не нагадуємо
    return pendingOf()?.id === p.id ? { amount: p.amount, info, nonce: p.nonce ?? null } : null
  } catch (err) {
    if (!err?.midway) clearPendingPayment()
    return null
  }
}

/**
 * Повернення на термінал цього комп’ютера (програма для Windows): спершу дозвіл сервера — RRN і межа суми за чеком
 * (server/terminals.js localRefund; без дозволу гроші не повертаємо), потім підсумок термінала.
 * ref: { networkId, storeId, receiptId + permit (дозвіл сервера після перевірки чека повернення) | purchaseRrn }.
 */
export function allowLocalRefund(id, amount, ref) {
  return call('/api/terminal/local-refund', { id, amount, networkId: ref?.networkId, storeId: ref?.storeId, receiptId: ref?.receiptId, purchaseRrn: ref?.purchaseRrn, permit: ref?.permit })
}

/** Підсумок повернення з термінала цього комп’ютера (повтор безпечний; помилку зв’язку пропускаємо — сума лишиться зайнятою). */
export function finishLocalRefund(id, card) {
  return call('/api/terminal/local-refund/done', { id, approved: Boolean(card), ...(card ? { card: { rrn: card.rrn, authCode: card.authCode, pan: card.pan } } : {}) }).catch(() => {})
}

/** Оплата пройшла на терміналі цього комп’ютера — запис на сервері (для повернення без чека). Помилку пропускаємо. */
export function recordLocalPurchase(amount, ref, card) {
  if (!ref?.networkId || !card?.rrn) return Promise.resolve()
  return call('/api/terminal/local-paid', { id: `lp-${card.rrn}-${Math.round(amount * 100)}`, amount, networkId: ref.networkId, storeId: ref.storeId, card: { rrn: card.rrn, authCode: card.authCode, pan: card.pan } }).catch(() => {})
}
