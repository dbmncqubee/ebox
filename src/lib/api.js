/**
 * Запити до сервера EBox (server/api.js, SYNC.md).
 * Сайт — той самий адрес (/api/…); програма для Windows (сторінка з app://ebox) — адреса сайту.
 * Розробка: vite передає /api на локальний server.js (vite.config.js).
 * Помилка сервера → ApiError (message, code, field, status); немає зв’язку → ApiError з offline: true.
 */
const SITE = 'https://ebox-web-production.up.railway.app'

export const API_BASE = (() => {
  try {
    const custom = localStorage.getItem('ebox.apiBase') // для перевірок
    if (custom) return custom
  } catch {
    // без сховища — звичайна адреса
  }
  return typeof window !== 'undefined' && window.location.protocol === 'app:' ? SITE : ''
})()

export class ApiError extends Error {
  constructor(message, { code = 'ERROR', field, status = 0, offline = false } = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.field = field
    this.status = status
    this.offline = offline
  }
}

/* «Неробочий час»: працівник поза робочим часом чи роботу призупинено — для КОЖНОГО профілю окремо
   ({ токен входу → текст }): профіль відкривається, але ЛИШЕ ПЕРЕГЛЯД (lib/networks: readOnly, components/out-of-hours.jsx).
   Сервер повідомляє заголовком X-EBox-Readonly у кожній відповіді (читання дозволене) або помилкою OUT_OF_HOURS /
   STAFF_PAUSED (спроба змінити дані); відповідь без заголовка — робочий час, знімає. */
let outOfHours = {}
const outListeners = new Set()
function setOutOfHours(token, message) {
  if (!token || (outOfHours[token] ?? null) === (message ?? null)) return
  const next = { ...outOfHours }
  if (message) next[token] = message
  else delete next[token]
  outOfHours = next
  outListeners.forEach((l) => l())
}
/** { токен → текст «Зараз неробочий час. Робота — …» } (той самий об’єкт, поки не змінився). */
export const getOutOfHours = () => outOfHours
export function subscribeOutOfHours(listener) {
  outListeners.add(listener)
  return () => outListeners.delete(listener)
}

export const OFFLINE_MESSAGE = 'Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.'

/** Запит: path — «/api/…»; body — об’єкт (тоді POST); token — вхід. */
export async function apiFetch(path, { token, body, method, signal } = {}) {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
      cache: 'no-store',
    })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  }
  let json = null
  try {
    json = await res.json()
  } catch {
    // не JSON (напр. сторінка помилки проксі)
  }
  if (!res.ok) {
    // неробочий час або роботу призупинено власником — профіль не відкривається (той самий замок)
    if (json?.code === 'OUT_OF_HOURS' || json?.code === 'STAFF_PAUSED') setOutOfHours(token, json.error)
    // 502–504 — сервер недоступний: для нас це теж «немає зв’язку»
    const offline = res.status >= 502 && res.status <= 504
    throw new ApiError(json?.error || (offline ? OFFLINE_MESSAGE : 'Помилка сервера. Спробуйте ще раз.'), {
      code: json?.code || (offline ? 'OFFLINE' : 'SERVER'),
      field: json?.field,
      status: res.status,
      offline,
    })
  }
  if (token) {
    const readonly = res.headers.get('X-EBox-Readonly')
    setOutOfHours(token, readonly ? decodeURIComponent(readonly) : null)
  }
  return json
}

export const apiUrl = (path) => `${API_BASE}${path}`
