/**
 * Каса на сервері EBox — клієнт (сервер — server/cash.js).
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
import { applyServerRecords, getSyncSnapshot, isNewNetworkQueued, subscribeSync } from '@/lib/sync'
import { kasaTerminalHere } from '@/lib/device-terminals'
import { isChosenTill } from '@/lib/till-choice'

/** Зміна серверної каси (відкрита / закрита через сервер EBox). */
export const isServerShift = (shift) => shift?.runtime === 'server'

/**
 * Чи моя ця зміна (будь-який пристрій): касир зміни = мій касир у цьому магазині або той самий ключ КЕП (сервер позначає
 * такі зміни mine — mineIds з useCashStatus).
 */
export function isMyShift(shift, { cashierId, mineIds = [] } = {}) {
  if (!isServerShift(shift)) return false
  return (Boolean(cashierId) && shift.cashierId === cashierId) || mineIds.includes(shift.registrarId)
}

/**
 * Каса магазину для мене (каси — lib/kasy-core.js, lib/prro registrarsHere):
 * вибрана на цьому пристрої (lib/till-choice; у неї свої термінал і принтер — власник 2026-12-16) → каса, до якої прив’язано
 * термінал цього комп’ютера → каса з відкритою зміною (зміна каси — спільна для всіх, хто на ній продає) → перша.
 */
export function pickRegistrar(registrars, shifts) {
  return (
    registrars.find((r) => isChosenTill(r)) ??
    // каса, до якої прив’язано термінал цього комп’ютера (налаштування магазину → «Каса»): картка йде саме на нього
    registrars.find((r) => kasaTerminalHere(r)) ??
    registrars.find((r) => isServerShift(shifts[r.id])) ??
    registrars[0] ??
    null
  )
}

/** Моя зміна: на касі для мене (pickRegistrar), якщо вона моя (isMyShift), інакше null. */
export function myShiftOf(registrars, shifts, cash) {
  const kasa = pickRegistrar(registrars, shifts)
  const shift = kasa ? shifts[kasa.id] : null
  return shift && isMyShift(shift, { cashierId: cash.cashier?.cashierId, mineIds: cash.mineIds }) ? shift : null
}

/**
 * Каса, на якій зміна відкриється САМА з першим чеком (рішення власника 2026-11-16: вхід по ПІН-коду — це «прийшов на
 * роботу», а зміна в ДПС — лише коли є що продавати). null — не можна: на касі вже є зміна, немає зв’язку із сервером EBox
 * чи людина тут не продає.
 */
export function autoOpenRegistrar(registrars, shifts, cash, { online }) {
  if (!online || !cash.cashier?.hasKey) return null
  const registrar = pickRegistrar(registrars, shifts)
  // каса без ДПС — зміна не відкриється (власник 2026-12-12): сама не відкриваємо, причину показує ShiftBar
  return registrar && !shifts[registrar.id] && !registrar.noDps ? registrar : null
}

export class CashError extends Error {
  constructor(message, { code = 'UNKNOWN', status = 0 } = {}) {
    super(message)
    this.name = 'CashError'
    this.code = code
    // відповідь сервера (0 — не дійшло): 4xx — відмова, решту можна повторити (lib/receipt-jobs)
    this.status = status
  }
}

/** Запит до каси на сервері від імені активного профілю (userId — профілю, що продав: чек у фоні, lib/receipt-jobs). */
export async function cashApi(path, body, { userId = null, timeout } = {}) {
  const me = getAuthSnapshot().currentUser?.id ?? null
  const who = userId ?? me
  const token = who ? getAccountToken(who) : null
  if (!token) throw new CashError('Увійдіть в акаунт EBox — каса працює через сервер', { code: 'UNAUTHORIZED' })
  try {
    const data = await apiFetch(`/api/cash/${path}`, { token, timeout, ...(body !== undefined ? { body } : {}) })
    // записи іншого профілю в дані активного не кладемо — прийдуть синхронізацією
    if (who === me && (data?.records?.length || data?.stock?.length)) applyServerRecords(data.records, data.stock)
    return data
  } catch (error) {
    if (error?.code === 'OFFLINE') {
      throw new CashError('Немає зв’язку з EBox — з цього пристрою зараз продавати не можна. Перевірте інтернет.', { code: 'OFFLINE' })
    }
    throw new CashError(error?.message || 'Каса на сервері не відповіла', { code: error?.code || 'SERVER', status: error?.status ?? 0 })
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
 * Мережу щойно створили, і вона ще не на сервері — не питаємо (сервер відповів би «немає такої мережі», і власник бачив би «Ви не
 * продаєте в цьому магазині»): loading, а запит — щойно вона дійде.
 */
const subscribeCash = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCashStatus(networkId, storeId, shiftsVersion) {
  const entry = useSyncExternalStore(subscribeCash, () => cache.get(keyOf(networkId, storeId)) ?? null)
  const queued = useSyncExternalStore(subscribeSync, () => isNewNetworkQueued(networkId))
  useEffect(() => {
    if (!networkId || !storeId || queued) return undefined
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
  }, [networkId, storeId, shiftsVersion, queued])
  return {
    cashier: entry?.data?.cashier ?? null,
    canSell: entry?.data?.canSell ?? false,
    registers: entry?.data?.registers ?? [],
    // каси, де відкрита зміна мого касира (той самий ключ КЕП) — для isMyShift
    mineIds: (entry?.data?.registers ?? []).filter((r) => r.shift?.mine).map((r) => r.registrarId),
    loading: queued || !entry,
    error: entry?.error ?? null,
    errorCode: entry?.code ?? null,
  }
}
