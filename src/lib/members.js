import { useSyncExternalStore } from 'react'

import { API_BASE, apiFetch, getOutOfHours, subscribeOutOfHours } from '@/lib/api'
import { getAccountToken, getAuthSnapshot, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { showNotice } from '@/lib/notices'
import { onNoticeChange, syncNow } from '@/lib/sync'

/*
 * Люди мережі (server/members.js, рішення власника 2026-12-01). Працівника реєструє власник (чи довірений): прізвище, ім’я,
 * по батькові, пошта, точки й роль → одноразове посилання на 24 години (QR) → власник надсилає його сам → людина створює
 * пароль і вже в мережі (lib/auth acceptStaffInvite). Акаунт працівника — лише для цієї мережі; «Звільнити» — акаунт видаляється.
 * Робочий час — графік точки або свій у цій точці network.staffAccess[id].hoursAt, а ще allowUntil (lib/networks
 * setMemberHours, allowStaffNow); поза ним у цій мережі ЛИШЕ ПЕРЕГЛЯД: сервер каже, де саме (X-EBox-Readonly, lib/api),
 * програма вимикає зміни в цій мережі (lib/networks isReadOnly), унизу — плашка (components/out-of-hours.jsx).
 */

const SITE = 'https://ebox.org.ua'

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

/** Посилання для працівника (сайт; у програмі для Windows — адреса сайту). */
export function inviteUrl(token) {
  const origin = API_BASE || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : SITE)
  return `${origin}/#/join?invite=${encodeURIComponent(token)}`
}

/**
 * Новий працівник: лист із посиланням (власник 2026-12-08) → { invite: { id, lastName, firstName, middleName, email, storeIds, preset,
 * expiresAt, mail, mailAt }, token, mail }. mail 'queued' — лист у черзі; 'off' — пошта не працює, посилання (token) — передати самому.
 * person — { lastName, firstName, middleName, email }; preset — роль мережі (lib/rules rolesOf) чи null.
 */
export const createInvite = (networkId, person, storeIds, preset) => call('/api/members/invite', { networkId, ...person, storeIds, preset })
/** Дійсні посилання мережі (хто ще не створив пароль) → [invite]. */
export const listInvites = (networkId) => call(`/api/members/invites?networkId=${encodeURIComponent(networkId)}`).then((r) => r.invites)
export const cancelInvite = (networkId, id) => call('/api/members/invite/cancel', { networkId, id })
/**
 * «Надіслати лист ще раз» (show — лише нове посилання для «Показати посилання», без листа) → { invite, token, mail }.
 * Нове посилання щоразу: старе перестає діяти, строк — знову 7 днів.
 */
export const resendInvite = (networkId, id, show = false) => call('/api/members/invite/resend', { networkId, id, show })

/** Хто й куди за посиланням (без входу) → { network, owner, stores, expiresAt, lastName, firstName, middleName, email }. */
export const getInviteInfo = (token) => apiFetch(`/api/members/invite?token=${encodeURIComponent(token)}`)

/** Акаунт працівника саме цієї мережі (створив власник за посиланням): свого бізнесу, ключа КЕП і «Вийти з мережі» немає. */
export const isStaffAccount = (user = getCurrentUser()) => Boolean(user?.staffOf)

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
  if (!token) return null
  // уся мережа — «лише перегляд»; інакше — закриті лише деякі точки (робочий час по точках): текст із їхніми назвами
  return map[token]?.[networkId ?? '*'] || (networkId && networkId !== '*' ? map[token]?.[`closed:${networkId}`]?.text : null) || null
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
let requestRemoteOff = null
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
    // сервер каже «є зміни» (новий запит, відповідь — «живий» канал) — одразу, а не за 30 с
    requestRemoteOff = onNoticeChange(refreshAccessRequests)
  }
  return () => {
    requestListeners.delete(listener)
    if (!requestListeners.size) {
      clearInterval(requestTimer)
      requestAuthOff?.()
      requestAuthOff = null
      requestRemoteOff?.()
      requestRemoteOff = null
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
