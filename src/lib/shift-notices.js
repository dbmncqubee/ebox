/**
 * Сповіщення про зміни в дзвіночку (server/shift-notices.js, власник 2026-12-16): працівнику — «Завтра на роботу», «Завтра вихідний»,
 * «Графік змінено»; власнику, якщо ввімкнув, — «Завтра працюють: 3», «Графік змінено: Лисенко О.». Програма для Windows ще й показує їх сповіщенням Windows (пушів у програмі немає) — за налаштуваннями цього комп’ютера.
 */
import { useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { getNetworksSnapshot } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { isDesktopApp, saveShiftSettings } from '@/lib/push'
import { schedulePath } from '@/lib/routes'
import { onNoticeChange } from '@/lib/sync'

/** Працівник чужої мережі: йому — про його зміни. */
export const worksForOthers = (networks) => networks.some((n) => n.access && !n.access.isOwner)
/** Працівнику — його день; власнику про одну людину — її графік на тому дні, інакше весь «Графік». */
export const shiftNoticePath = (n) => {
  if (n.person) return `${schedulePath(n.networkId, 'people', n.person)}?day=${n.day}`
  return n.kind === 'team' || n.kind === 'staff' ? schedulePath(n.networkId) : `${schedulePath(n.networkId)}?day=${n.day}`
}

/* ---------- сповіщення Windows (лише програма): коли й що показувати, вирішує сервер за налаштуваннями цього комп’ютера ---------- */

// до 2026-12-17 «вимкнено на цьому комп’ютері» жило лише тут — перенести на сервер
function moveOldToast() {
  const key = `ebox.shiftToast.${getCurrentUser()?.id ?? ''}`
  if (localStorage.getItem(key) !== 'off') return false
  saveShiftSettings({ on: false }).then(() => localStorage.removeItem(key), () => {})
  return true
}

// що вже показали на цьому комп’ютері — щоб після перезапуску програми не показувати вдруге
const shownKey = () => `ebox.shiftShown.${getCurrentUser()?.id ?? ''}`
function takeNew(list) {
  let shown = []
  try {
    shown = JSON.parse(localStorage.getItem(shownKey()) ?? '[]')
  } catch {
    shown = []
  }
  const fresh = list.filter((n) => !shown.includes(n.id))
  if (fresh.length) {
    try {
      localStorage.setItem(shownKey(), JSON.stringify(list.map((n) => n.id)))
    } catch {
      // без сховища — може показатись ще раз після перезапуску
    }
  }
  return fresh
}

// запит на вихідний і відповіді (server/day-requests.js)
const isRequest = (n) => n.kind === 'ask' || n.kind === 'offer' || n.kind === 'answer'

/** Браузер, де сповіщення не ввімкнено: поки EBox відкрито, запит чи відповідь — спливним повідомленням унизу. */
function announceHere(list, known) {
  if (!known || (typeof Notification !== 'undefined' && Notification.permission === 'granted')) return
  const n = list.find((x) => isRequest(x) && !x.quiet && !known.some((k) => k.id === x.id))
  if (n) showNotice({ title: n.title, text: n.body, tone: n.kind === 'answer' ? 'ok' : 'wait', action: { label: 'Відкрити', onClick: () => (window.location.hash = `#${shiftNoticePath(n)}`) } })
}

function announce(list, known) {
  if (!isDesktopApp()) return announceHere(list, known)
  const off = moveOldToast()
  // later — час нагадування ще не настав (покажемо, коли настане), quiet — на цьому комп’ютері вимкнено
  const fresh = takeNew(list.filter((n) => !n.later)).filter((n) => !n.quiet)
  if (off) return
  // по одному кожного виду — найновіше; запити й відповіді — кожен окремо
  for (const n of fresh.filter((x, i) => isRequest(x) || fresh.findIndex((y) => y.kind === x.kind) === i)) {
    try {
      const toast = new Notification(n.title, { body: n.body, tag: isRequest(n) ? n.id : `shift-${n.kind}` })
      toast.onclick = () => {
        window.focus()
        window.location.hash = `#${shiftNoticePath(n)}`
      }
    } catch {
      showNotice({ title: n.title, text: n.body })
    }
  }
}

/* ---------- список ---------- */

let notices = {} // userId → [{ id, kind, networkId, day, title, body, createdAt }]
const listeners = new Set()
let timer = null
let remoteOff = null
let asked = { userId: null, at: 0 }

export async function refreshShiftNotices() {
  const user = getCurrentUser()
  if (!user || !getNetworksSnapshot().length) return
  asked = { userId: user.id, at: Date.now() }
  try {
    const { notices: list } = await apiFetch('/api/shift-notices', { token: getAccountToken(user.id) })
    if (getCurrentUser()?.id !== user.id) return
    announce(list, notices[user.id])
    if (notices[user.id] && JSON.stringify(notices[user.id]) === JSON.stringify(list)) return
    notices = { ...notices, [user.id]: list }
    listeners.forEach((l) => l())
  } catch {
    // немає зв’язку чи старий сервер — лишається, що було
  }
}

/** Повернулись у вікно: не частіше разу на хвилину; інший профіль — одразу. */
const onFocus = () => {
  if (asked.userId !== getCurrentUser()?.id || Date.now() - asked.at > 60_000) refreshShiftNotices()
}

function subscribe(listener) {
  listeners.add(listener)
  if (listeners.size === 1) {
    refreshShiftNotices()
    // нове приходить «живим» каналом одразу; раз на 5 хв — якщо канал обірвався
    timer = setInterval(refreshShiftNotices, 5 * 60_000)
    window.addEventListener('focus', onFocus)
    remoteOff = onNoticeChange(refreshShiftNotices)
  }
  const off = subscribeAuth(onFocus)
  return () => {
    listeners.delete(listener)
    off()
    if (listeners.size) return
    clearInterval(timer)
    remoteOff?.()
    remoteOff = null
    window.removeEventListener('focus', onFocus)
  }
}

const EMPTY = []
export function useShiftNotices() {
  const map = useSyncExternalStore(subscribe, () => notices)
  const id = getCurrentUser()?.id
  return (id && map[id]) || EMPTY
}
