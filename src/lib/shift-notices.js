/**
 * Сповіщення про зміни в дзвіночку (server/shift-notices.js, власник 2026-12-16): працівнику — «Завтра на роботу», «Завтра вихідний»,
 * «Графік змінено»; власнику, якщо ввімкнув, — «Завтра працюють: 3», «Графік змінено: Лисенко О.». Програма для Windows ще й показує їх сповіщенням Windows (пушів у програмі немає).
 */
import { useSyncExternalStore } from 'react'

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { getNetworksSnapshot } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { isDesktopApp } from '@/lib/push'
import { schedulePath } from '@/lib/routes'
import { onNoticeChange } from '@/lib/sync'

/** Працівник чужої мережі: йому — про його зміни. */
export const worksForOthers = (networks) => networks.some((n) => n.access && !n.access.isOwner)
/** Працівнику — його день; власнику про одну людину — її графік на тому дні, інакше весь «Графік». */
export const shiftNoticePath = (n) => {
  if (n.person) return `${schedulePath(n.networkId, 'people', n.person)}?day=${n.day}`
  return n.kind === 'team' || n.kind === 'staff' ? schedulePath(n.networkId) : `${schedulePath(n.networkId)}?day=${n.day}`
}

/* ---------- сповіщення Windows (лише програма): увімкнено, доки людина не вимкне на цьому комп’ютері ---------- */

const toastKey = () => `ebox.shiftToast.${getCurrentUser()?.id ?? ''}`
export function windowsToastOn() {
  try {
    return localStorage.getItem(toastKey()) !== 'off'
  } catch {
    return true
  }
}
export function setWindowsToast(on) {
  localStorage.setItem(toastKey(), on ? 'on' : 'off')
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

function announce(list) {
  if (!isDesktopApp()) return
  const fresh = takeNew(list)
  if (!windowsToastOn()) return
  // по одному кожного виду — найновіше
  for (const n of fresh.filter((x, i) => fresh.findIndex((y) => y.kind === x.kind) === i)) {
    try {
      const toast = new Notification(n.title, { body: n.body, tag: `shift-${n.kind}` })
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
    announce(list)
    if (JSON.stringify(notices[user.id] ?? []) === JSON.stringify(list)) return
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
