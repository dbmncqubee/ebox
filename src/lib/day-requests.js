/**
 * Запити на вихідний (server/day-requests.js, власник 2026-12-17, варіант A) і прохання підмінити (server/shift-swaps.js, swap: true):
 * що чекає відповіді — свої й колег (працівник) і людей своїх мереж (власник). Оновлюється «живим» каналом одразу, раз на хвилину (якщо канал обірвався) і коли повернулись у вікно. Графік після
 * згоди змінює сервер — тут лише підтягуємо його.
 */
import { useMemo, useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { getNetworksSnapshot, subscribe as subscribeNetworks } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { onNoticeChange, syncNow } from '@/lib/sync'

const EMPTY = []
// userId → [{ id, rev, networkId, userId, name?, status, ask, offer, createdAt } | { …, swap: true, role, wait, days, cover, people }]
let requests = {}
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
    const { requests: list, swaps = [] } = await call('/api/day-requests')
    put(user.id, [...list, ...swaps])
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

/** Чекає саме відповіді поточного профілю: власнику — «просить», працівнику — «власник пропонує» чи колега просить підмінити. */
export const waitsForMe = (r) => (r.swap ? r.wait : r.userId === getCurrentUser()?.id ? r.status === 'staff' : r.status === 'owner')

/** Що зараз на розгляді: пропозиція власника, а без неї — сам запит. */
export const proposalOf = (r) => (r.status === 'staff' ? r.offer : r.ask)

/** Чи на розгляді в запиті цей день. */
const isAbout = (r, key) => (r.swap ? key in r.days : proposalOf(r).from <= key && key <= proposalOf(r).to)

/** Запит, на розгляді в якому цей день, або undefined. Їх кілька (просять підмінити двоє) — id, а без нього — той, що чекає на мене. */
export function requestOn(list, key, id = null) {
  const about = list.filter((r) => isAbout(r, key))
  return about.find((r) => r.id === id) ?? about.find(waitsForMe) ?? about[0]
}

/** День, з якого відкрити запит: перший, а якщо він уже минув — найближчий. */
export function firstDay(r, today) {
  if (!r.swap) return proposalOf(r).from < today ? today : proposalOf(r).from
  const keys = Object.keys(r.days).sort()
  return keys.find((key) => key >= today) ?? keys.at(-1)
}

/** Мій запит (чи обіцянка колезі), через який на дні from…to не можна просити ще щось, або undefined. */
export const requestInside = (list, { from, to }) =>
  list.find((r) => {
    if (!r.swap) return proposalOf(r).from <= to && from <= proposalOf(r).to
    const keys = Object.keys(r.days).sort()
    if (r.role === 'asker') return keys[0] <= to && from <= keys.at(-1)
    return !r.wait && keys.some((key) => from <= key && key <= to)
  })

const GONE = ['REQUEST_CHANGED', 'NOT_FOUND', 'SWAP_STALE']

/** Дія, а за нею — свіжий список: і коли вийшло, і коли запит тим часом змінився на іншому пристрої. */
async function act(path, body) {
  try {
    const { request } = await call(path, body)
    // погодились — графік уже змінив сервер: спершу він, тоді зникає запит (інакше на мить видно старі дні)
    if (body.action === 'agree') await Promise.resolve(syncNow()).catch(() => {})
    return request
  } catch (err) {
    // запит змінився на іншому пристрої — панель одразу покаже новий стан, тож пояснення — внизу екрана
    if (GONE.includes(err.code)) showNotice({ title: err.message, tone: 'error' })
    throw err
  } finally {
    await refreshDayRequests()
  }
}

/** Працівник: надіслати запит { kind, from, to, shifts?, comment? }. */
export const sendDayRequest = (networkId, ask) => act('/api/day-requests', { networkId, ...ask })

/** Відповідь на запит: agree, decline, offer (разом із пропозицією), refuse, withdraw. */
export const answerDayRequest = (request, action, offer = {}) => act('/api/day-requests/answer', { id: request.id, rev: request.rev, action, ...offer })

/** Підміна: мої робочі дні в цьому проміжку й колеги, в яких тоді вихідний → { days, people: [{ id, name, days }] }. */
export const freeColleagues = (networkId, { from, to }) => call('/api/shift-swaps/free', { networkId, from, to })

/** Попросити колег підмінити { from, to, people: [id], comment? }. */
export const sendSwap = (networkId, ask) => act('/api/shift-swaps', { networkId, ...ask })

/** Відповідь на прохання: колега — cover, cant; хто просив — withdraw; власник — agree, decline. */
export const answerSwap = (swap, action) => act('/api/shift-swaps/answer', { id: swap.id, rev: swap.rev, action })
