import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { API_BASE, ApiError, apiFetch, getOutOfHours, subscribeOutOfHours } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, getCurrentUser, rememberUsers, subscribe as subscribeAuth } from '@/lib/auth'
import { showNotice } from '@/lib/notices'
import { syncNow } from '@/lib/sync'

/*
 * Працівники власника (server/staff.js). Власник додає людину → одноразове посилання (72 год) → працівник задає
 * пароль і входить. Працівник не може мати своїх мереж; «Призупинити» — профіль лишається й відкривається, але лише
 * перегляд («Роботу призупинено — лише перегляд»), «Звільнити» — вихід з усіх пристроїв.
 * Робочий час — загальний network.staffHours і свій network.staffAccess[id].hours / allowUntil (lib/networks setStaffHours,
 * setMemberHours, allowStaffNow); поза ним — ЛИШЕ ПЕРЕГЛЯД (рішення власника 2026-11-17): сервер дає читати й не дає
 * змінювати (X-EBox-Readonly / OUT_OF_HOURS), програма вимикає все, що змінює дані (lib/networks isReadOnly),
 * унизу — плашка «Неробочий час — лише перегляд» (components/out-of-hours.jsx). Пристрій не блокується.
 */

const SITE = 'https://ebox-web-production.up.railway.app'

export const isStaff = (user) => user?.kind === 'staff'

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

/** Посилання для працівника (сайт; у програмі для Windows — адреса сайту). */
export function joinUrl(token) {
  const origin = API_BASE || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : SITE)
  return `${origin}/#/join?token=${encodeURIComponent(token)}`
}

/** Додати працівника → { staff, link: { token, expiresAt } }. */
export async function createStaff(networkId, { lastName, firstName, middleName, email }) {
  const result = await call('/api/staff/create', { networkId, lastName, firstName, middleName, email })
  rememberUsers([result.staff])
  syncNow() // мережа на сервері вже з новим учасником — підтягнути
  return result
}

export const renewStaffLink = (staffId) => call('/api/staff/link', { staffId })
export const setStaffStatus = (staffId, status) => call('/api/staff/status', { staffId, status })

/** Працівники власника зі станом (потрібен інтернет): { staff, loading, error, reload }. */
export function useStaff(enabled = true) {
  const [state, setState] = useState({ staff: [], loading: enabled, error: '' })
  const reload = useCallback(async () => {
    if (!enabled) return
    try {
      const { staff } = await call('/api/staff')
      setState({ staff, loading: false, error: '' })
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: err instanceof ApiError ? err.message : 'Не вдалося завантажити працівників' }))
    }
  }, [enabled])
  // стан працівників змінюється на інших пристроях (задав пароль за посиланням — «Посилання для входу» зникає):
  // оновлюємо щохвилини, коли вікно знову активне, і при відкритті меню дій (reload)
  useEffect(() => {
    reload()
    if (!enabled) return undefined
    const timer = setInterval(reload, 60000)
    const onFocus = () => reload()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [reload, enabled])
  return { ...state, reload }
}

/** Хто запрошує (сторінка за посиланням, без входу). */
export const getStaffInvite = (token) => apiFetch(`/api/staff/invite?token=${encodeURIComponent(token)}`)

/* ---------- неробочий час (відповідь сервера OUT_OF_HOURS, lib/api) ---------- */

/** Текст «Зараз неробочий час…» для профілю userId (за замовчуванням — поточного) або null. */
export function useOutOfHours(userId) {
  const map = useSyncExternalStore(subscribeOutOfHours, getOutOfHours)
  const id = userId ?? getCurrentUser()?.id
  const token = id ? getAccountToken(id) : null
  return token ? (map[token] ?? null) : null
}

/**
 * Чи працівник зараз у робочому часі (запит до сервера його входом): null — так (або немає зв’язку — тоді
 * перевірить сервер на першому ж запиті), текст — лише перегляд («Зараз неробочий час. Робота — з 09:00.»).
 */
export async function checkStaffHours(userId) {
  const token = getAccountToken(userId)
  if (!token) return null
  try {
    await apiFetch('/api/me', { token })
    return getOutOfHours()[token] ?? null
  } catch (err) {
    return err?.code === 'OUT_OF_HOURS' || err?.code === 'STAFF_PAUSED' ? err.message : null
  }
}

/* ---------- запит «дозвольте працювати» (server/staff.js sendAccessRequest …) ---------- */

/** Працівник: надіслати власнику запит на дозвіл (неробочий час / призупинено) → { request }. */
export const sendAccessRequest = () => call('/api/staff/request', {})
/** Працівник: останній свій запит → { request | null } (заодно оновлює «лише перегляд» з відповіді сервера). */
export const getMyAccessRequest = () => call('/api/staff/request')

/*
 * Власник: запити, що чекають відповіді (сповіщення «… просить дозволу працювати»). Для КОЖНОГО профілю власника на
 * цьому пристрої (своїм входом) — на спільному комп’ютері запит видно на профілі власника, навіть коли відкрито профіль
 * працівника. Оновлюється раз на 30 с, коли вікно знову активне і коли перемкнули профіль; новий запит активному
 * власнику — ще й спливне сповіщення.
 */
let requestsByUser = {}
let loadedFor = new Set()
const requestListeners = new Set()
let requestTimer = null
let requestAuthOff = null
const emitRequests = () => requestListeners.forEach((listener) => listener())

const requestKey = (r) => `${r.staffId}:${r.createdAt}`
const ownerAccounts = () => getAuthSnapshot().accounts.filter((a) => !isStaff(a) && a.token)

export async function refreshAccessRequests() {
  const owners = ownerAccounts()
  const current = getCurrentUser()
  const next = {}
  let changed = Object.keys(requestsByUser).some((id) => !owners.some((a) => a.id === id))
  await Promise.all(
    owners.map(async (account) => {
      try {
        const { requests: fresh } = await apiFetch('/api/staff/requests', { token: account.token })
        const before = requestsByUser[account.id] ?? []
        const known = new Set(before.map(requestKey))
        next[account.id] = fresh
        if (fresh.length !== before.length || fresh.some((r) => !known.has(requestKey(r)))) changed = true
        // новий запит, поки програма відкрита на цьому власнику, — ще й спливне сповіщення
        const added = loadedFor.has(account.id) ? fresh.filter((r) => !known.has(requestKey(r))) : []
        loadedFor.add(account.id)
        if (added.length && account.id === current?.id) {
          const r = added[0]
          showNotice({ title: `${r.name} ${r.kind === 'paused' ? 'просить відновити роботу' : 'просить дозволу працювати'}`, text: 'Відповісти — у «Сповіщеннях»' })
        }
      } catch {
        next[account.id] = requestsByUser[account.id] ?? [] // немає зв’язку — лишаємо, що було
      }
    })
  )
  if (changed) {
    requestsByUser = next
    emitRequests()
  }
}

function subscribeRequests(listener) {
  requestListeners.add(listener)
  if (requestListeners.size === 1) {
    refreshAccessRequests()
    requestTimer = setInterval(refreshAccessRequests, 30000)
    window.addEventListener('focus', refreshAccessRequests)
    // перемкнули / додали профіль — одразу свіжий стан
    requestAuthOff = subscribeAuth(() => refreshAccessRequests())
  }
  return () => {
    requestListeners.delete(listener)
    if (!requestListeners.size) {
      clearInterval(requestTimer)
      requestAuthOff?.()
      requestAuthOff = null
      window.removeEventListener('focus', refreshAccessRequests)
    }
  }
}

const getRequestsByUser = () => requestsByUser

/** Запити працівників до поточного власника: [{ staffId, name, kind: 'hours' | 'paused', createdAt }]. */
export function useAccessRequests() {
  const map = useSyncExternalStore(subscribeRequests, getRequestsByUser)
  const id = getCurrentUser()?.id
  return (id && map[id]) || EMPTY
}
const EMPTY = []

/** Скільки запитів чекає кожен профіль власника на пристрої: { [userId]: N } (кнопка профілю, меню профілів). */
export function useAccessRequestCounts() {
  const map = useSyncExternalStore(subscribeRequests, getRequestsByUser)
  return Object.fromEntries(Object.entries(map).map(([id, list]) => [id, list.length]))
}

/** Власник: «Дозволити» / «Відхилити» запит працівника. */
export async function answerAccessRequest(staffId, allow) {
  const user = getCurrentUser()
  const result = await call('/api/staff/request/answer', { staffId, allow })
  if (user) requestsByUser = { ...requestsByUser, [user.id]: (requestsByUser[user.id] ?? []).filter((r) => r.staffId !== staffId) }
  emitRequests()
  if (allow) syncNow() // дозвіл на сьогодні записано в мережу на сервері — підтягнути
  return result
}
