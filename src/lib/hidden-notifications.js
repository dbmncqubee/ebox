/**
 * Сховані сповіщення (власник 2026-12-10: «уведомления можно было удалять типо скрыть но то что не сделанно или не
 * просмотренно будут красные кружки прямо в елементах типо на кнопках»). Сховане зникає з вікна «Сповіщення» й з лічильника
 * дзвіночка, але справа лишається: червона крапка — на самому місці (мережа, «Облік», «Налаштування» → вкладка), поки її не
 * зроблять. Пам’ятаємо на цьому пристрої для кожного акаунта; ключ — id і вид (оновлення «доступне» → «готове» — знову видно).
 */
import { useSyncExternalStore } from 'react'

import { getCurrentUser } from '@/lib/auth'

const keyOf = () => `ebox.hiddenNotes.${getCurrentUser()?.id ?? 'guest'}`
export const noteKey = (n) => `${n.id}:${n.kind}`

/**
 * Важливі — оновлення сайту й програми для Windows: їх не видаляють, кошика немає (власник 2026-12-11: «для важных уведомлений
 * удали удаление, такие как обновление сайта, программы для ПК»). Сховані раніше — знову видно.
 */
// зміни, які сервер не прийняв, — теж: сховати їх означало б загубити дані
const IMPORTANT = new Set(['sync-rejected', 'update-ready', 'update-downloading', 'update-available', 'web-ready'])
export const canHide = (n) => !IMPORTANT.has(n.kind)

let cache = { key: null, set: new Set() }
const listeners = new Set()

function read() {
  const key = keyOf()
  if (cache.key !== key) {
    let list = []
    try {
      list = JSON.parse(localStorage.getItem(key) ?? '[]')
    } catch {
      list = []
    }
    cache = { key, set: new Set(Array.isArray(list) ? list : []) }
  }
  return cache.set
}

function write(set) {
  cache = { key: keyOf(), set }
  try {
    // не більше 300 — старі (давно зроблені) сповіщення зникають зі списку самі
    localStorage.setItem(cache.key, JSON.stringify([...set].slice(-300)))
  } catch {
    // приватний режим — лише до перезавантаження
  }
  listeners.forEach((l) => l())
}

export const hideNotification = (n) => write(new Set([...read(), noteKey(n)]))

const subscribe = (listener) => {
  listeners.add(listener)
  const onStorage = (e) => e.key === keyOf() && ((cache = { key: null, set: new Set() }), listener())
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Set ключів схованих сповіщень цього акаунта. */
export const useHiddenNotifications = () => useSyncExternalStore(subscribe, read, read)
