/**
 * Де друкується чек (власник 2026-12-16: «какой принтер выбран для печати чеков на выбранной кассе», «у каждой кассы свои
 * настройки»). Принтер чеків, ширину стрічки й «Друкувати одразу» пам’ятає комп’ютер окремо для кожної каси (lib/printers).
 *   програма для Windows — на принтер вибраної тут каси;
 *   телефон і сайт — на комп’ютері цієї каси: сервер передає йому лише id документа (server/till-print.js), доступ — за роллю.
 *     Комп’ютера каси немає на зв’язку — системне вікно друку пристрою, як і було.
 */
import { useEffect, useState } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { pickRegistrar } from '@/lib/cash'
import { kasyOf } from '@/lib/kasy-core'
import { getNetworksSnapshot } from '@/lib/networks'
import { getShiftsSnapshot } from '@/lib/shifts'
import { terminalsHere } from '@/lib/terminal'
import { newId } from '@/lib/utils'

const POLL_MS = 600
const WAIT_MS = 75 * 1000
const FIND_MS = 3000 // скільки чекаємо, хто має принтер каси
const FRESH_MS = 60 * 1000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, ...(body !== undefined ? { body } : {}) })
}

/** Каса магазину на цьому пристрої (та сама, на якій продаємо) або null. place — { networkId, storeId }. */
export function tillHere(place) {
  const network = place?.networkId && place.storeId ? getNetworksSnapshot().find((n) => n.id === place.networkId) : null
  return network ? pickRegistrar(kasyOf(network, place.storeId), getShiftsSnapshot()) : null
}

/** Каса, за налаштуваннями якої друкуємо тут: названа прямо (друк для телефона — place.tillId) або вибрана. */
export const printTillId = (place) => place?.tillId ?? tillHere(place)?.id ?? null

/** «Каса 1» — як є, «Бар» → «Каса «Бар»». */
export const tillTitle = (name) => (/^каса/i.test(name ?? '') ? name : `Каса «${name ?? ''}»`)

/* ---------- принтер каси для телефона й сайту ---------- */

const known = new Map() // id каси → { at, printer }
const asking = new Map() // id каси → запит, що йде

/** Принтер чеків каси, яку бачить комп’ютер на зв’язку: { name, state: 'ok' | 'missing' | 'none' }; null — комп’ютера немає. */
async function ask({ networkId, storeId }, kasaId) {
  const started = await call('/api/terminal/find', { networkId, storeId, kasaId, only: 'printer' })
  if (!started.hosts) return null
  const until = Date.now() + FIND_MS
  for (;;) {
    await sleep(250)
    const page = await call(`/api/terminal/find?id=${encodeURIComponent(started.id)}`)
    if (page.done || page.printer?.state === 'ok' || Date.now() > until) return page.printer ?? null
  }
}

export async function tillPrinter(place, kasaId = tillHere(place)?.id, { fresh = false } = {}) {
  if (terminalsHere() || !kasaId) return null
  const have = known.get(kasaId)
  if (!fresh && have && Date.now() - have.at < FRESH_MS) return have.printer
  if (!asking.has(kasaId)) {
    asking.set(
      kasaId,
      ask(place, kasaId)
        .then((printer) => {
          known.set(kasaId, { at: Date.now(), printer })
          return printer
        })
        .finally(() => asking.delete(kasaId))
    )
  }
  return asking.get(kasaId)
}

/**
 * Принтер каси для вікна чека на телефоні й сайті: { till, printer } | { till, checking: true } | null (програма для Windows,
 * немає каси). printer null — комп’ютера каси немає на зв’язку: друк через системне вікно.
 */
export function useTillPrinter(place) {
  const till = terminalsHere() ? null : tillHere(place)
  const key = till ? `${place.networkId}|${place.storeId}|${till.id}` : null
  const [state, setState] = useState({ key: null, printer: null })
  useEffect(() => {
    if (!key) return undefined
    let live = true
    const [networkId, storeId, kasaId] = key.split('|')
    tillPrinter({ networkId, storeId }, kasaId).then(
      (printer) => live && setState({ key, printer }),
      () => live && setState({ key, printer: null })
    )
    return () => {
      live = false
    }
  }, [key])
  if (!till) return null
  return state.key === key ? { till, printer: state.printer } : { till, checking: true }
}

/* ---------- друк на комп’ютері каси ---------- */

/** Що друкувати — лише посилання на документ, сам документ бере сервер. */
function docRef(doc) {
  if (doc.kind === 'receipt') return { kind: 'receipt', receiptId: doc.receipt.id }
  const at = { shiftId: doc.shift?.id, registrarId: doc.shift?.registrarId }
  return doc.kind === 'service' ? { kind: 'service', opId: doc.op.id, ...at } : { kind: doc.kind, ...at, ...(doc.at ? { at: doc.at } : {}) }
}

/**
 * Телефон і сайт: надрукувати на принтері каси → { tillName, printerName }. null — комп’ютера каси немає на зв’язку (друкуємо
 * самі). Виконано — лише коли комп’ютер сказав «надруковано»; помилка — словами, що робити.
 */
export async function printAtTill(doc, place) {
  const till = terminalsHere() ? null : tillHere(place)
  if (!till) return null
  const printer = await tillPrinter(place, till.id).catch(() => null)
  if (!printer) return null
  const body = { id: newId(), networkId: place.networkId, storeId: place.storeId, kasaId: till.id, doc: docRef(doc) }
  let job
  try {
    // відповідь загубилась — той самий id, другого чека не буде
    job = await call('/api/terminal/print', body).catch((err) => (err?.offline ? call('/api/terminal/print', body) : Promise.reject(err)))
  } catch (err) {
    if (err?.code === 'NO_HOST') {
      known.delete(till.id)
      return null
    }
    throw new Error(err?.offline ? 'Немає зв’язку з EBox. Перевірте інтернет.' : err?.message || 'Не вдалося надрукувати')
  }
  const until = Date.now() + WAIT_MS
  while (job.state === 'queued' || job.state === 'running') {
    if (Date.now() > until) break
    await sleep(POLL_MS)
    try {
      job = await call(`/api/terminal/print?id=${encodeURIComponent(body.id)}`)
    } catch (err) {
      if (!err?.offline && err?.status && err.status < 500) throw new Error(err.message)
    }
  }
  if (job.state === 'done') return { tillName: tillTitle(till.name), printerName: printer.name }
  known.delete(till.id) // наступного разу спитаємо знову
  if (job.state === 'failed') throw new Error(`Комп’ютер каси не надрукував: ${job.error}`)
  if (job.state === 'expired') throw new Error(`Комп’ютер каси не відповів (${tillTitle(till.name)}). Перевірте програму EBox на ньому або натисніть «Друкувати» ще раз.`)
  throw new Error('Комп’ютер каси не сказав, чи надруковано. Перевірте принтер, перш ніж друкувати ще раз.')
}
