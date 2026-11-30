import { useSyncExternalStore } from 'react'

import { API_BASE, apiFetch, getOutOfHours, subscribeOutOfHours } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { showNotice } from '@/lib/notices'
import { syncNow } from '@/lib/sync'

/*
 * Люди мережі (server/members.js, рішення власника 2026-11-29). Акаунт належить людині: власник не створює працівників, а дає
 * одноразове посилання (QR, 72 год) у свої магазини — людина реєструється чи входить, і її одразу додано з правилами
 * посилання. «Призупинити» й «Звільнити» — лише в цій мережі (звільнили — мережа зникає, акаунт лишається).
 * Робочий час — загальний network.staffHours і свій network.staffAccess[id].hours / allowUntil (lib/networks setStaffHours,
 * setMemberHours, allowStaffNow); поза ним у цій мережі ЛИШЕ ПЕРЕГЛЯД: сервер каже, де саме (X-EBox-Readonly, lib/api),
 * програма вимикає зміни в цій мережі (lib/networks isReadOnly), унизу — плашка (components/out-of-hours.jsx).
 */

const SITE = 'https://ebox.org.ua'

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

/** Посилання в мережу (сайт; у програмі для Windows — адреса сайту). */
export function inviteUrl(token) {
  const origin = API_BASE || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : SITE)
  return `${origin}/#/join?invite=${encodeURIComponent(token)}`
}

/** Нове посилання → { invite: { id, storeIds, preset, expiresAt }, token }. preset — роль мережі (lib/rules rolesOf) чи null. */
export const createInvite = (networkId, storeIds, preset) => call('/api/members/invite', { networkId, storeIds, preset })
export const cancelInvite = (networkId, id) => call('/api/members/invite/cancel', { networkId, id })

/** Куди кличе посилання (без входу) → { network, owner, stores, expiresAt }. */
export const getInviteInfo = (token) => apiFetch(`/api/members/invite?token=${encodeURIComponent(token)}`)

/** Приєднатися за посиланням профілем userId (за замовчуванням — поточним) → { networkId, storeId, already? }. */
export async function joinByInvite(token, userId = getCurrentUser()?.id) {
  const result = await apiFetch('/api/members/join', { token: userId ? getAccountToken(userId) : null, body: { token } })
  await syncNow().catch(() => {})
  return result
}

/*
 * «Код для роботи» (рішення власника 2026-11-29): людина бере код у профілі (одноразовий, година), власник вписує його в «Запросити».
 * Код показуємо як «K7M-4QX»; вписати можна як завгодно — пробіли, дефіси й регістр не важать.
 */
export const formatJoinCode = (code) => (code?.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : (code ?? ''))
const codeKey = (userId) => `ebox.joinCode.${userId}`
const MIN_LEFT_MS = 60000 // лишилось менше хвилини — уже новий

/**
 * Мій код → { code, expiresAt }: ОДИН на годину (рішення власника 2026-11-29) — пристрій пам’ятає його й показує щоразу, доки він
 * діє; сервер підтверджує (не використаний, не застарів), інакше — новий.
 */
export async function getJoinCode() {
  const user = getCurrentUser()
  let saved = null
  try {
    saved = JSON.parse(localStorage.getItem(codeKey(user?.id)) ?? 'null')
  } catch {
    saved = null
  }
  if (saved?.code && Date.parse(saved.expiresAt) - Date.now() > MIN_LEFT_MS) {
    const state = await call(`/api/members/code?code=${encodeURIComponent(saved.code)}`)
    if (state?.valid) return { code: saved.code, expiresAt: state.expiresAt ?? saved.expiresAt }
  }
  const fresh = await call('/api/members/code', {})
  try {
    localStorage.setItem(codeKey(user?.id), JSON.stringify(fresh))
  } catch {
    // немає місця чи заборонено — код усе одно показуємо, наступного разу буде новий
  }
  return fresh
}
/** Хто це за кодом → { name, already }. */
export const checkJoinCode = (networkId, code) => call('/api/members/code/check', { networkId, code })
/** Додати людину з кодом у точки storeIds з роллю preset (чи null — правила потім) → { userId, name }. */
export async function addByJoinCode(networkId, code, storeIds, preset) {
  const result = await call('/api/members/add', { networkId, code, storeIds, preset })
  await syncNow().catch(() => {})
  return result
}

/** Призупинити ('paused') / відновити ('active') / звільнити ('fired') людину в мережі. */
export async function setMemberStatus(networkId, userId, status) {
  const result = await call('/api/members/status', { networkId, userId, status })
  syncNow()
  return result
}

/** Вийти з чужої мережі самому (як звільнення: акаунт лишається). */
export async function leaveNetwork(networkId) {
  const result = await call('/api/members/leave', { networkId })
  await syncNow().catch(() => {})
  return result
}

/* ---------- «лише перегляд» (lib/api: { токен → { мережа | '*' → текст } }) ---------- */

/**
 * Текст «Зараз неробочий час…» профілю userId (за замовчуванням — поточного) у мережі networkId або null. Без networkId —
 * лише коли працювати ніде ('*': своїх мереж немає, усі чужі обмежені) — тоді профіль не відкривається («Хто працює?»).
 */
export function useOutOfHours(userId, networkId = '*') {
  const map = useSyncExternalStore(subscribeOutOfHours, getOutOfHours)
  const id = userId ?? getCurrentUser()?.id
  const token = id ? getAccountToken(id) : null
  return (token && map[token]?.[networkId ?? '*']) || null
}

/** Чи може профіль зараз працювати хоч десь (запит до сервера його входом): null — так, текст — ніде. */
export async function checkStaffHours(userId) {
  const token = getAccountToken(userId)
  if (!token) return null
  try {
    await apiFetch('/api/me', { token })
  } catch {
    // немає зв’язку — перевірить сервер на першому ж запиті
  }
  return getOutOfHours()[token]?.['*'] ?? null
}

/* ---------- запит «дозвольте працювати» (server/members.js) ---------- */

/** Людина: надіслати власнику мережі запит на дозвіл (неробочий час / призупинено) → { request }. */
export const sendAccessRequest = (networkId) => call('/api/members/request', { networkId })
/** Людина: останній свій запит у мережу → { request | null } (заодно оновлює «лише перегляд» з відповіді сервера). */
export const getMyAccessRequest = (networkId) => call(`/api/members/request?networkId=${encodeURIComponent(networkId)}`)

/*
 * Власник: запити, що чекають відповіді (сповіщення «… просить дозволу працювати»). Для КОЖНОГО профілю на цьому пристрої
 * (своїм входом) — на спільному комп’ютері запит видно на профілі власника, навіть коли відкрито профіль працівника.
 * Оновлюється раз на 30 с, коли вікно знову активне і коли перемкнули профіль; новий запит активному профілю — ще й
 * спливне сповіщення.
 */
let requestsByUser = {}
let loadedFor = new Set()
const requestListeners = new Set()
let requestTimer = null
let requestAuthOff = null
const emitRequests = () => requestListeners.forEach((listener) => listener())

const requestKey = (r) => `${r.userId}:${r.networkId}:${r.createdAt}`
const signedIn = () => getAuthSnapshot().accounts.filter((a) => a.token)

export async function refreshAccessRequests() {
  const accounts = signedIn()
  const current = getCurrentUser()
  const next = {}
  let changed = Object.keys(requestsByUser).some((id) => !accounts.some((a) => a.id === id))
  await Promise.all(
    accounts.map(async (account) => {
      try {
        const { requests: fresh } = await apiFetch('/api/members/requests', { token: account.token })
        const before = requestsByUser[account.id] ?? []
        const known = new Set(before.map(requestKey))
        next[account.id] = fresh
        if (fresh.length !== before.length || fresh.some((r) => !known.has(requestKey(r)))) changed = true
        // новий запит, поки програма відкрита на цьому профілі, — ще й спливне сповіщення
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

/** Запити людей до поточного профілю: [{ userId, networkId, name, kind: 'hours' | 'paused', createdAt }]. */
export function useAccessRequests() {
  const map = useSyncExternalStore(subscribeRequests, getRequestsByUser)
  const id = getCurrentUser()?.id
  return (id && map[id]) || EMPTY
}
const EMPTY = []

/** Скільки запитів чекає кожен профіль на пристрої: { [userId]: N } (кнопка профілю, меню профілів). */
export function useAccessRequestCounts() {
  const map = useSyncExternalStore(subscribeRequests, getRequestsByUser)
  return Object.fromEntries(Object.entries(map).map(([id, list]) => [id, list.length]))
}

/** Власник: «Дозволити» / «Відхилити» запит людини в мережі. */
export async function answerAccessRequest(networkId, userId, allow) {
  const user = getCurrentUser()
  const result = await call('/api/members/request/answer', { networkId, userId, allow })
  if (user) requestsByUser = { ...requestsByUser, [user.id]: (requestsByUser[user.id] ?? []).filter((r) => !(r.userId === userId && r.networkId === networkId)) }
  emitRequests()
  if (allow) syncNow() // дозвіл записано в мережу на сервері — підтягнути
  return result
}
