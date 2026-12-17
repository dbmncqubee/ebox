/**
 * Запити на вихідний (server/day-requests.js, власник 2026-12-17, варіант A): що чекає відповіді — свої (працівник) і людей своїх мереж
 * (власник). Оновлюється «живим» каналом одразу, раз на хвилину (якщо канал обірвався) і коли повернулись у вікно. Графік після
 * згоди змінює сервер — тут лише підтягуємо його.
 */
import { useMemo, useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { getNetworksSnapshot, subscribe as subscribeNetworks } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { onNoticeChange, syncNow } from '@/lib/sync'

const EMPTY = []
let requests = {} // userId → [{ id, rev, networkId, userId, name?, status, ask, offer, createdAt }]
const listeners = new Set()
let timer = null
let remoteOff = null
let authOff = null
let networksOff = null
let askedFor = null // чиї запити вже питали

const put = (userId, list) => {
  if (JSON.stringify(requests[userId] ?? EMPTY) === JSON.stringify(list)) return
  requests = { ...requests, [userId]: list }
  listeners.forEach((l) => l())
}

const call = (path, body) => apiFetch(path, { token: getAccountToken(getCurrentUser()?.id), body })

export async function refreshDayRequests() {
  const user = getCurrentUser()
  if (!user || !getNetworksSnapshot().length) return
  askedFor = user.id
  try {
    const { requests: list } = await call('/api/day-requests')
    put(user.id, list)
  } catch {
    // немає зв’язку чи старий сервер — лишається, що було
  }
}

function subscribe(listener) {
  listeners.add(listener)
  if (listeners.size === 1) {
    refreshDayRequests()
    timer = setInterval(refreshDayRequests, 60_000)
    window.addEventListener('focus', refreshDayRequests)
    remoteOff = onNoticeChange(refreshDayRequests)
    authOff = subscribeAuth(refreshDayRequests)
    // щойно ввійшли: мережі ще їхали — питаємо, коли з’явились
    networksOff = subscribeNetworks(() => askedFor !== getCurrentUser()?.id && refreshDayRequests())
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    clearInterval(timer)
    window.removeEventListener('focus', refreshDayRequests)
    remoteOff?.()
    authOff?.()
    networksOff?.()
    remoteOff = authOff = networksOff = null
  }
}

/** Запити мережі, що чекають відповіді: працівнику — його, власнику — усіх його людей. */
export function useDayRequests(networkId) {
  const map = useSyncExternalStore(subscribe, () => requests)
  const all = map[getCurrentUser()?.id] ?? EMPTY
  return useMemo(() => (networkId ? all.filter((r) => r.networkId === networkId) : EMPTY), [all, networkId])
}

/** Чекає саме відповіді поточного профілю: власнику — «просить», працівнику — «власник пропонує». */
export const waitsForMe = (r) => (r.userId === getCurrentUser()?.id ? r.status === 'staff' : r.status === 'owner')

/** Що зараз на розгляді: пропозиція власника, а без неї — сам запит. */
export const proposalOf = (r) => (r.status === 'staff' ? r.offer : r.ask)

/** Запит, на розгляді в якому цей день, або undefined. */
export const requestOn = (list, key) => list.find((r) => proposalOf(r).from <= key && key <= proposalOf(r).to)

/** Дія, а за нею — свіжий список: і коли вийшло, і коли запит тим часом змінився на іншому пристрої. */
async function act(path, body) {
  try {
    const { request } = await call(path, body)
    // погодились — графік уже змінив сервер: спершу він, тоді зникає запит (інакше на мить видно старі дні)
    if (body.action === 'agree') await Promise.resolve(syncNow()).catch(() => {})
    return request
  } catch (err) {
    // запит змінився на іншому пристрої — панель одразу покаже новий стан, тож пояснення — внизу екрана
    if (err.code === 'REQUEST_CHANGED' || err.code === 'NOT_FOUND') showNotice({ title: err.message, tone: 'error' })
    throw err
  } finally {
    await refreshDayRequests()
  }
}

/** Працівник: надіслати запит { kind, from, to, shifts?, comment? }. */
export const sendDayRequest = (networkId, ask) => act('/api/day-requests', { networkId, ...ask })

/** Відповідь на запит: agree, decline, offer (разом із пропозицією), refuse, withdraw. */
export const answerDayRequest = (request, action, offer = {}) => act('/api/day-requests/answer', { id: request.id, rev: request.rev, action, ...offer })
