/**
 * «Моє робоче місце» — у якому магазині мережі людина сьогодні продає з цього пристрою (рішення власника 2026-11-25; сервер —
 * server/workplace.js, він же й перевіряє касу).
 *   Комп’ютер, прив’язаний до магазину (network.devices), — лише цей магазин. Інакше вибір: один магазин з правилом «Продавати» —
 *   сам; кілька — працівник вибирає раз на день, власник — коли захоче. Поки відкрита своя зміна, працівник місця не змінює.
 * Вибір пам’ятає пристрій (на кожного профілю й мережу): ebox.workplace = { 'людина|мережа': { storeId, day } }.
 */
import { useEffect, useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, getCurrentUser, subscribe as subscribeAuth, thisDevice } from '@/lib/auth'
import { boundHere, can, getNetworksSnapshot, soloOf, updateNetworkWithRule } from '@/lib/networks'
import { prroOf, unitOfStore } from '@/lib/prro'
import { getShiftsSnapshot, subscribe as subscribeShifts } from '@/lib/shifts'
import { showNotice } from '@/lib/notices'
import { isStaff } from '@/lib/staff'
import { syncNow } from '@/lib/sync'

const KEY = 'ebox.workplace'
const KYIV_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' })
const today = () => KYIV_DAY.format(new Date())

/* ---------- вибране місце (на цьому пристрої) ---------- */

const listeners = new Set()
let version = 0
const emit = () => {
  version += 1
  listeners.forEach((l) => l())
}
const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
const keyOf = (networkId) => `${getCurrentUser()?.id ?? ''}|${networkId}`
function remember(networkId, storeId) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [keyOf(networkId)]: { storeId, day: today() } }))
  } catch {
    // без сховища — до перезавантаження
  }
  emit()
}

/* ---------- стан із сервера ---------- */

const states = new Map() // ключ → { data, at }
const inflight = new Map()

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

/** Оновити стан місця в мережі (сервер): мережа магазину, прив’язка, запити. */
export function refreshWorkplace(networkId, { maxAge = 0 } = {}) {
  if (!networkId || !getCurrentUser()) return Promise.resolve(null)
  const key = keyOf(networkId)
  if (maxAge && Date.now() - (states.get(key)?.at ?? 0) < maxAge) return Promise.resolve(states.get(key).data)
  if (inflight.has(key)) return inflight.get(key)
  const job = call(`/api/workplace?networkId=${encodeURIComponent(networkId)}`)
    .then((data) => {
      const before = states.get(key)?.data
      states.set(key, { data, at: Date.now() })
      // власник відповів на запит — сказати людині
      for (const r of data.requests ?? []) {
        const was = before?.requests?.find((x) => x.storeId === r.storeId)
        if (was?.status !== 'pending' || r.status === 'pending') continue
        const name = getNetworksSnapshot().find((n) => n.id === networkId)?.stores.find((s) => s.id === r.storeId)?.name
        if (r.status === 'approved') {
          syncNow()
          showNotice({ title: 'Доступ на сьогодні є', text: name ? `Можна працювати в «${name}».` : 'Виберіть магазин у «Моє робоче місце».' })
        } else if (r.status === 'declined') showNotice({ title: 'Власник не дав доступу', text: 'Працюйте у своєму магазині або зателефонуйте власнику.' })
      }
      if (JSON.stringify(before) !== JSON.stringify(data)) emit()
      return data
    })
    .catch(() => states.get(key)?.data ?? null) // немає зв’язку чи старий сервер — за збереженим
    .finally(() => inflight.delete(key))
  inflight.set(key, job)
  return job
}

/** Почати роботу в магазині. Помилка з code: CONFIRM_OUTSIDE (спитати), OUTSIDE, SHIFT_OPEN, BOUND. */
export async function startWork(networkId, storeId, { confirmed = false } = {}) {
  await call('/api/workplace/start', { networkId, storeId, confirmed })
  remember(networkId, storeId)
  refreshWorkplace(networkId)
}

/** «Попросити доступ на сьогодні» у власника. */
export async function requestAccess(networkId, storeId, reason) {
  await call('/api/workplace/request', { networkId, storeId, reason })
  await refreshWorkplace(networkId)
}

/** Хто сьогодні де працює («Магазини й склади») → [{ userId, name, storeId, startedAt, device, inside }]. */
export const fetchWorkingNow = (networkId) => call(`/api/workplace/now?networkId=${encodeURIComponent(networkId)}`).then((r) => r.people)

/* ---------- прив’язані комп’ютери ---------- */

/** Прив’язати цей комп’ютер до магазину (registrarId — лише ця каса; null — будь-яка каса магазину). Правило мережі «Каси». */
export async function bindThisDevice(networkId, storeId, registrarId = null) {
  const device = thisDevice()
  await updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    devices: [
      ...(network.devices ?? []).filter((d) => d.deviceId !== device.id),
      { deviceId: device.id, name: device.name, storeId, registrarId, at: new Date().toISOString() },
    ],
  }))
  // сервер має знати прив’язку раніше, ніж ми повідомимо йому мережу магазину
  await syncNow()
  refreshWorkplace(networkId)
}

export async function unbindDevice(networkId, deviceId) {
  await updateNetworkWithRule(networkId, 'cash', (network) => ({ ...network, devices: (network.devices ?? []).filter((d) => d.deviceId !== deviceId) }))
  await syncNow()
  refreshWorkplace(networkId)
}

/* ---------- де людина працює ---------- */

/** Магазини мережі, де людина може продавати. */
export const sellStores = (network) => (network ? network.stores.filter((s) => can(network, s.id, 'sell')) : [])

/** Своя відкрита зміна людини в магазині (сама відкрила) — для «спершу закрийте зміну». */
export { boundHere }
const ownOpenShift = (shifts, network, userId) => Object.values(shifts).find((s) => s?.networkId === network.id && s.openedBy === userId && !s.partial) ?? null

/**
 * Робоче місце людини в мережі: { stores (де можна продавати), storeId | null, store, registrarName, shiftOpen, bound, locked: 'bound' |
 * 'shift' | null, needsChoice, inside: (storeId) → true | false | null, requests, policy }.
 */
export function workplaceOf(network) {
  const stores = sellStores(network)
  const user = getCurrentUser()
  const state = network ? states.get(keyOf(network.id))?.data ?? null : null
  const owner = Boolean(network?.access?.isOwner)
  const bound = boundHere(network)
  const boundStore = bound ? network.stores.find((s) => s.id === bound.storeId) ?? null : null
  const shifts = getShiftsSnapshot()
  const own = network && user ? ownOpenShift(shifts, network, user.id) : null
  const saved = network ? read()[keyOf(network.id)] : null
  const usable = (id) => (id && stores.some((s) => s.id === id) ? id : null)
  let storeId = null
  if (bound) storeId = usable(bound.storeId)
  else if (own && !owner) storeId = usable(own.storeId)
  else if (stores.length === 1) storeId = stores[0].id
  else storeId = usable(saved && (owner || saved.day === today()) ? saved.storeId : null) ?? usable(state?.current?.storeId)
  const store = stores.find((s) => s.id === storeId) ?? null
  const registrars = store ? (unitOfStore(network, store.id)?.registrars ?? []).filter((r) => !r.closed) : []
  const open = registrars.map((r) => shifts[r.id]).filter((s) => s && s.storeId === storeId)
  const registrar = registrars.find((r) => shifts[r.id]?.openedBy === user?.id) ?? registrars.find((r) => r.id === bound?.registrarId) ?? (registrars.length === 1 ? registrars[0] : null)
  return {
    stores,
    storeId,
    store,
    owner,
    bound: bound ? { ...bound, store: boundStore } : null,
    registrarName: registrar?.name ?? '',
    hasCash: registrars.length > 0,
    shiftOpen: registrar ? Boolean(shifts[registrar.id]) : open.length > 0,
    shiftAt: own?.openedAt ?? null,
    locked: bound ? 'bound' : own && !owner && storeId === own.storeId ? 'shift' : null,
    needsChoice: !storeId && stores.length > 0,
    inside: (id) => state?.stores?.find((s) => s.storeId === id)?.inside ?? null,
    requests: state?.requests ?? [],
    policy: state?.policy ?? 'notify',
  }
}

function subscribe(listener) {
  listeners.add(listener)
  const offAuth = subscribeAuth(listener)
  const offShifts = subscribeShifts(listener) // і мережі, і зміни
  const onStorage = (event) => event.key === KEY && emit()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    offAuth()
    offShifts()
    window.removeEventListener('storage', onStorage)
  }
}

// знімок — рядок: змінився вибір, стан, зміни чи мережі (об’єкти з кешем — порівнюються за посиланням)
let snap = { key: null, value: 0 }
function getSnapshot() {
  const parts = [version, getNetworksSnapshot(), getShiftsSnapshot(), getAuthSnapshot().currentUser?.id, today()]
  if (!snap.key || parts.some((p, i) => p !== snap.key[i])) snap = { key: parts, value: snap.value + 1 }
  return snap.value
}

/** Робоче місце в мережі (оновлюється саме; стан із сервера — раз на 5 хв і коли повернулися до вікна). */
export function useWorkplace(network) {
  useSyncExternalStore(subscribe, getSnapshot)
  const id = network && !soloOf(network) && (sellStores(network).length || boundHere(network)) ? network.id : null
  const userId = getCurrentUser()?.id
  useEffect(() => {
    if (!id) return undefined
    refreshWorkplace(id, { maxAge: 60_000 })
    const pending = () => states.get(keyOf(id))?.data?.requests?.some((r) => r.status === 'pending')
    const timer = setInterval(() => !document.hidden && refreshWorkplace(id, { maxAge: pending() ? 15_000 : 5 * 60_000 }), 20_000)
    const visible = () => !document.hidden && refreshWorkplace(id, { maxAge: 30_000 })
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', visible)
    }
  }, [id, userId])
  return workplaceOf(network)
}

/** Чи потрібне робоче місце: мережа з кількома точками, де людина продає, і каси з ДПС уже є або ні. */
export const usesWorkplace = (network) => Boolean(network && !soloOf(network) && sellStores(network).length > 0)

/** Назва місця: «Центр · Каса 1». */
export const workplaceLabel = (workplace) => [workplace.store?.name, workplace.registrarName].filter(Boolean).join(' · ')

/** Каси магазину (відкриті) — для вибору каси під час прив’язки. */
export const registrarsOf = (network, storeId) => (prroOf(network) ? (unitOfStore(network, storeId)?.registrars ?? []).filter((r) => !r.closed) : [])

/* ---------- сповіщення власнику ---------- */

let notices = {} // userId → [{ id, kind, name, … }]
let seenNotices = null
const noticeListeners = new Set()
let noticeTimer = null

export async function refreshWorkplaceNotices() {
  const user = getCurrentUser()
  if (!user || isStaff(user)) return
  try {
    const { notices: list } = await call('/api/workplace/notices')
    const before = notices[user.id] ?? []
    if (JSON.stringify(before) !== JSON.stringify(list)) {
      notices = { ...notices, [user.id]: list }
      noticeListeners.forEach((l) => l())
    }
    const fresh = seenNotices ? list.filter((n) => !seenNotices.has(n.id)) : []
    seenNotices = new Set([...(seenNotices ?? []), ...list.map((n) => n.id)])
    if (fresh.length) {
      const n = fresh[0]
      showNotice(n.kind === 'request' ? { title: `${n.name} просить доступ`, text: `Продавати сьогодні в «${n.store}». Відповісти — у «Сповіщеннях».` } : { title: 'Не в мережі магазину', text: `${n.name} — «${n.store}». Подробиці — у «Сповіщеннях».` })
    }
  } catch {
    // немає зв’язку — лишається, що було
  }
}

function subscribeNotices(listener) {
  noticeListeners.add(listener)
  if (noticeListeners.size === 1) {
    refreshWorkplaceNotices()
    noticeTimer = setInterval(() => !document.hidden && refreshWorkplaceNotices(), 30_000)
    window.addEventListener('focus', refreshWorkplaceNotices)
  }
  const off = subscribeAuth(() => refreshWorkplaceNotices())
  return () => {
    noticeListeners.delete(listener)
    off()
    if (!noticeListeners.size) {
      clearInterval(noticeTimer)
      window.removeEventListener('focus', refreshWorkplaceNotices)
    }
  }
}
const EMPTY = []
/** Сповіщення власнику про робочі місця: [{ id, kind: 'request' | 'outside', name, store, network, reason, createdAt }]. */
export function useWorkplaceNotices() {
  const map = useSyncExternalStore(subscribeNotices, () => notices)
  const id = getCurrentUser()?.id
  return (id && map[id]) || EMPTY
}

/** action: 'allow' | 'decline' | 'seen'. */
export async function answerWorkplaceNotice(id, action) {
  const user = getCurrentUser()
  await call('/api/workplace/answer', { id, action })
  if (user) notices = { ...notices, [user.id]: (notices[user.id] ?? []).filter((n) => n.id !== id) }
  noticeListeners.forEach((l) => l())
  if (action === 'allow') syncNow()
}
