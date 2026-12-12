/**
 * Каса на сервері EBox — клієнт (NETWORKS-PLAN.md, етап 5; сервер — server/cash.js).
 *
 * Сервер EBox — єдиний «пристрій» ПРРО для ДПС; цей пристрій — термінал: каже серверу «відкрити зміну»,
 * «провести чек», «службова операція», «закрити», а сервер підписує ключем КЕП касира, реєструє в ДПС
 * (онлайн або сам переходить в офлайн) і записує зміну. Зміна — у каси магазину (lib/kasy-core.js; рішення власника
 * 2026-12-02): відкрита на всіх пристроях, що працюють на цій касі, від імені касира ДПС каси; переносу немає.
 *
 * Записи зміни, які повернув сервер, одразу кладемо в локальну копію (без черги синхронізації —
 * зміни пише лише сервер); інші пристрої отримують їх звичайною синхронізацією.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAuthSnapshot, getAccountToken } from '@/lib/auth'
import { applyServerRecords, getSyncSnapshot, subscribeSync } from '@/lib/sync'
import { kasaTerminalHere } from '@/lib/device-terminals'

/** Зміна серверної каси (відкрита / закрита через сервер EBox). */
export const isServerShift = (shift) => shift?.runtime === 'server'

/**
 * Чи моя ця зміна: серверна — касир зміни = мій касир у цьому магазині (будь-який пристрій);
 * стара (каса на пристрої) — відкрив я на цьому пристрої (legacyHere).
 */
export function isMyShift(shift, { userId, cashierId, mineIds = [], legacyHere = true } = {}) {
  if (!shift) return false
  // каса на сервері: мій касир або той самий ключ КЕП (сервер позначає такі зміни mine — mineIds з useCashStatus)
  if (isServerShift(shift)) return (Boolean(cashierId) && shift.cashierId === cashierId) || mineIds.includes(shift.registrarId)
  return shift.openedBy === userId && legacyHere
}

/**
 * Каса магазину для мене (каси — lib/kasy-core.js, lib/prro registrarsHere):
 * каса, до якої прив’язано термінал цього комп’ютера → моя стара зміна на цьому пристрої (до каси на сервері) → каса
 * з відкритою зміною (зміна каси — спільна для всіх, хто на ній продає) → перша.
 */
export function pickRegistrar(registrars, shifts, { userId, legacyHere }) {
  return (
    // каса, до якої прив’язано термінал цього комп’ютера (налаштування магазину → «Каса»): картка йде саме на нього
    registrars.find((r) => kasaTerminalHere(r)) ??
    registrars.find((r) => shifts[r.id] && !isServerShift(shifts[r.id]) && shifts[r.id].openedBy === userId && legacyHere(shifts[r.id])) ??
    registrars.find((r) => isServerShift(shifts[r.id])) ??
    registrars[0] ??
    null
  )
}

/** Моя зміна: на касі для мене (pickRegistrar), якщо вона моя (isMyShift), інакше null. */
export function myShiftOf(registrars, shifts, cash, { userId, legacyHere }) {
  const kasa = pickRegistrar(registrars, shifts, { userId, legacyHere })
  const shift = kasa ? shifts[kasa.id] : null
  return shift && isMyShift(shift, { userId, cashierId: cash.cashier?.cashierId, mineIds: cash.mineIds, legacyHere: !isServerShift(shift) && legacyHere(shift) }) ? shift : null
}

/**
 * Каса, на якій зміна відкриється САМА з першим чеком (рішення власника 2026-11-16: вхід по ПІН-коду — це «прийшов на
 * роботу», а зміна в ДПС — лише коли є що продавати). null — не можна: на касі вже є зміна, немає зв’язку із сервером EBox
 * чи людина тут не продає.
 */
export function autoOpenRegistrar(registrars, shifts, cash, { online, userId, legacyHere }) {
  if (!online || !cash.cashier?.hasKey) return null
  const registrar = pickRegistrar(registrars, shifts, { userId, legacyHere })
  // каса без ДПС — зміна не відкриється (власник 2026-12-12): сама не відкриваємо, причину показує ShiftBar
  return registrar && !shifts[registrar.id] && !registrar.noDps ? registrar : null
}

export class CashError extends Error {
  constructor(message, { code = 'UNKNOWN' } = {}) {
    super(message)
    this.name = 'CashError'
    this.code = code
  }
}

/** Запит до каси на сервері від імені активного профілю. */
export async function cashApi(path, body) {
  const user = getAuthSnapshot().currentUser
  const token = user ? getAccountToken(user.id) : null
  if (!token) throw new CashError('Увійдіть в акаунт EBox — каса працює через сервер', { code: 'UNAUTHORIZED' })
  try {
    const data = await apiFetch(`/api/cash/${path}`, { token, ...(body !== undefined ? { body } : {}) })
    if (data?.records?.length || data?.stock?.length) applyServerRecords(data.records, data.stock)
    return data
  } catch (error) {
    if (error?.code === 'OFFLINE') {
      throw new CashError('Немає зв’язку з EBox — з цього пристрою зараз продавати не можна. Перевірте інтернет.', { code: 'OFFLINE' })
    }
    throw new CashError(error?.message || 'Каса на сервері не відповіла', { code: error?.code || 'SERVER' })
  }
}

/* ---------- зв’язок із сервером EBox ---------- */

/**
 * Чи є зв’язок із сервером EBox (каса на сервері): браузер онлайн, синхронізація не каже «немає зв’язку» і
 * останній запит стану каси дійшов (cash — з useCashStatus). Немає — кошик блокується, як без відкритої зміни.
 */
export function useServerOnline(cash) {
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot)
  const [browser, setBrowser] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setBrowser(true)
    const off = () => setBrowser(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return browser && sync.online !== false && cash?.errorCode !== 'OFFLINE'
}

/* ---------- стан каси магазину для цього профілю ---------- */

const cache = new Map() // `${user}|${network}|${store}` → { data, at, error }
const listeners = new Set()
const emit = () => listeners.forEach((l) => l())
const keyOf = (networkId, storeId) => `${getAuthSnapshot().currentUser?.id ?? ''}|${networkId}|${storeId}`

const inflight = new Map() // key → Promise: кілька частин сторінки каси питають одночасно — запит один

/**
 * Оновити стан (мій касир, ключ касира, зміни кас, офлайн) із сервера.
 * maxAge — не питати, якщо відповідь свіжіша (мс): щохвилинне оновлення з кількох місць сторінки — один запит.
 */
export function refreshCashStatus(networkId, storeId, { maxAge = 0 } = {}) {
  if (!networkId || !storeId) return Promise.resolve(null)
  const key = keyOf(networkId, storeId)
  const fresh = cache.get(key)
  if (maxAge && fresh && Date.now() - fresh.at < maxAge) return Promise.resolve(fresh)
  const running = inflight.get(key)
  if (running) {
    // запит уже йде, але його могли почати ДО зміни (відкрили зміну) — тоді після нього ще один, свіжий
    if (!maxAge) running.again = true
    return running.job
  }
  const entry = { again: false, job: null }
  entry.job = loadCashStatus(networkId, storeId, key).then((result) => {
    inflight.delete(key)
    return entry.again ? refreshCashStatus(networkId, storeId) : result
  })
  inflight.set(key, entry)
  return entry.job
}

async function loadCashStatus(networkId, storeId, key) {
  try {
    const data = await cashApi(`status?networkId=${encodeURIComponent(networkId)}&storeId=${encodeURIComponent(storeId)}`)
    cache.set(key, { data, at: Date.now(), error: null })
  } catch (error) {
    const old = cache.get(key)
    cache.set(key, { data: old?.data ?? null, at: Date.now(), error: error.message, code: error.code })
  }
  emit()
  return cache.get(key)
}

/**
 * Стан каси магазину для активного профілю: { cashier: { cashierId, name, hasKey } | null, canSell,
 * registers: [{ registrarId, shift, offline }], loading, error }. Оновлюється при зміні змін і щохвилини.
 */
const subscribeCash = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCashStatus(networkId, storeId, shiftsVersion) {
  const entry = useSyncExternalStore(subscribeCash, () => cache.get(keyOf(networkId, storeId)) ?? null)
  useEffect(() => {
    if (!networkId || !storeId) return undefined
    refreshCashStatus(networkId, storeId)
    // щохвилини, поки вкладку видно; кілька місць сторінки з одним магазином — один запит (maxAge)
    const timer = setInterval(() => {
      if (!document.hidden) refreshCashStatus(networkId, storeId, { maxAge: 50_000 })
    }, 60_000)
    // зв’язок повернувся / вкладку знову видно — одразу перепитати сервер (кошик розблокується без очікування хвилини)
    const back = () => refreshCashStatus(networkId, storeId)
    const visible = () => !document.hidden && refreshCashStatus(networkId, storeId, { maxAge: 50_000 })
    window.addEventListener('online', back)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', back)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [networkId, storeId, shiftsVersion])
  return {
    cashier: entry?.data?.cashier ?? null,
    canSell: entry?.data?.canSell ?? false,
    registers: entry?.data?.registers ?? [],
    // каси, де відкрита зміна мого касира (той самий ключ КЕП) — для isMyShift
    mineIds: (entry?.data?.registers ?? []).filter((r) => r.shift?.mine).map((r) => r.registrarId),
    loading: !entry,
    error: entry?.error ?? null,
    errorCode: entry?.code ?? null,
  }
}
