import { useSyncExternalStore } from 'react'

/*
 * ПІН-код для каси (4 цифри) — щоб на спільному комп’ютері магазину швидко стати за касу своїм профілем:
 * «Хто відкриває зміну?» / «Хто продає?» → свій профіль → ПІН → програма перемикається на нього
 * (lib/auth switchAccount). Продавець у чеку — той, хто зараз у програмі; касир у ДПС і зміна не змінюються.
 *
 * Зберігається лише на ЦЬОМУ пристрої (localStorage «ebox.pins»), не на сервері: { [userId]: { salt, hash } },
 * hash = SHA-256(salt + userId + ПІН). Задає кожен сам собі (налаштування акаунта → «Безпека»), власник його не знає.
 * ПІН — швидкий замок спільного комп’ютера, а не пароль: вхід у профіль на пристрій усе одно — паролем.
 */

const KEY = 'ebox.pins'
export const PIN_LENGTH = 4
const listeners = new Set()

function readAll() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

let cachedRaw
let cachedIds = []
/** Профілі цього пристрою, у яких є ПІН: [userId] (той самий масив, поки не змінився). */
function getPinIds() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    // сховище недоступне — ПІН-кодів немає
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedIds = Object.keys(readAll())
  }
  return cachedIds
}

function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (event) => event.key === KEY && listener()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** React: id профілів з ПІН-кодом на цьому пристрої. */
export function usePinIds() {
  return useSyncExternalStore(subscribe, getPinIds)
}

export const hasPin = (userId) => getPinIds().includes(userId)

/** Лише 4 цифри. */
export const isPinFormat = (pin) => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(String(pin ?? ''))

async function digest(salt, userId, pin) {
  const bytes = new TextEncoder().encode(`${salt}:${userId}:${pin}`)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function write(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    throw new Error('Не вдалося зберегти ПІН-код на цьому пристрої')
  }
  listeners.forEach((l) => l())
}

/** Задати або змінити ПІН-код профілю на цьому пристрої. */
export async function setPin(userId, pin) {
  if (!isPinFormat(pin)) throw new Error(`ПІН-код — ${PIN_LENGTH} цифри`)
  const salt = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)
  write({ ...readAll(), [userId]: { salt, hash: await digest(salt, userId, pin) } })
}

/** Прибрати ПІН-код профілю з цього пристрою. */
export function clearPin(userId) {
  const { [userId]: _removed, ...rest } = readAll()
  write(rest)
}

/** Чи правильний ПІН-код. */
export async function checkPin(userId, pin) {
  const entry = readAll()[userId]
  if (!entry || !isPinFormat(pin)) return false
  return (await digest(entry.salt, userId, pin)) === entry.hash
}
