import { useSyncExternalStore } from 'react'

import { getAuthSnapshot, subscribe as subscribeAuth } from '@/lib/auth'

/*
 * Блокування пристрою — екран «Хто працює?» (components/lock-screen.jsx). Одне рішення для всіх:
 * пристрій пам’ятає людей (вхід паролем один раз), щодня — свій ПІН-код. Як каси великих мереж і POS малого бізнесу.
 *
 * Налаштувань НЕМАЄ (рішення власника 2026-11-16: програма вирішує сама, максимально безпечно):
 *   блокування діє, коли на пристрої два й більше профілів АБО хоч один профіль працівника (робочий пристрій);
 *   лише один власник (його особистий пристрій) — без блокування.
 * Блокується ЛИШЕ кнопкою «Заблокувати». Ні при запуску, ні через бездіяльність, ні після Z-звіту, ні коли скінчився
 * робочий час працівника (тоді — лише перегляд, components/out-of-hours.jsx) — рішення власника 2026-11-17.
 * Стан «заблоковано» — на пристрої («ebox.locked»): перезавантаження сторінки його не знімає.
 * Новий профіль, доданий паролем («Інша людина»), знімає блокування.
 */

const LOCKED_KEY = 'ebox.locked'

const listeners = new Set()
const notify = () => listeners.forEach((listener) => listener())

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}
function write(key, value) {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // сховище недоступне — лише в пам’яті
  }
}

// старе налаштування «Коли блокувати» більше не діє
try {
  localStorage.removeItem('ebox.lock')
} catch {
  // немає сховища
}

let locked = Boolean(read(LOCKED_KEY, false))
let snapshot = null

/** Чи блокується цей пристрій: два й більше профілів або хоч один працівник. */
export function lockEnabled() {
  const accounts = getAuthSnapshot().accounts
  return accounts.length >= 2 || accounts.some((a) => a.kind === 'staff')
}

function getSnapshot() {
  const enabled = lockEnabled()
  const next = { enabled, locked: enabled && locked }
  if (!snapshot || snapshot.enabled !== next.enabled || snapshot.locked !== next.locked) snapshot = next
  return snapshot
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** { enabled, locked } — для компонентів. */
export function useLock() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Заблокувати (якщо блокування на цьому пристрої увімкнене). */
export function lockDevice() {
  if (!lockEnabled()) return false
  locked = true
  write(LOCKED_KEY, true)
  notify()
  return true
}

export function unlockDevice() {
  locked = false
  write(LOCKED_KEY, null)
  notify()
}

// новий профіль на пристрої (увійшли паролем через «Інша людина») — знімаємо блокування; зміна профілів
// може ввімкнути / вимкнути блокування
let knownIds = new Set(getAuthSnapshot().accounts.map((a) => a.id))
subscribeAuth(() => {
  const ids = getAuthSnapshot().accounts.map((a) => a.id)
  const added = ids.some((id) => !knownIds.has(id))
  knownIds = new Set(ids)
  if (added && locked) unlockDevice()
  else notify()
})
