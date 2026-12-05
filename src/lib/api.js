/**
 * Запити до сервера EBox (server/api.js, SYNC.md).
 * Сайт — той самий адрес (/api/…); програма для Windows (сторінка з app://ebox) — адреса сайту.
 * Розробка: vite передає /api на локальний server.js (vite.config.js).
 * Помилка сервера → ApiError (message, code, field, status); немає зв’язку → ApiError з offline: true.
 */
const SITE = 'https://ebox.org.ua'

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

/* «Неробочий час»: людина в чужій мережі поза робочим часом чи роботу там призупинено (server/members.js) — для КОЖНОГО
   профілю окремо ({ токен входу → { мережа → текст } }; '*' — працювати ніде): у такій мережі ЛИШЕ ПЕРЕГЛЯД (lib/networks
   isReadOnly, components/out-of-hours.jsx). Сервер повідомляє заголовком X-EBox-Readonly у кожній відповіді (JSON);
   відповідь без заголовка — обмежень немає. */
let outOfHours = {}
const outListeners = new Set()
function setOutOfHours(token, header) {
  if (!token) return
  let map = null
  try {
    map = header ? JSON.parse(decodeURIComponent(header)) : null
  } catch {
    map = null // старий формат (текст) — сервер оновлюється, наступна відповідь буде правильна
  }
  if (JSON.stringify(outOfHours[token] ?? null) === JSON.stringify(map)) return
  const next = { ...outOfHours }
  if (map) next[token] = map
  else delete next[token]
  outOfHours = next
  outListeners.forEach((l) => l())
}
/** { токен → { мережа | '*' → текст «Зараз неробочий час. Робота — …» } } (той самий об’єкт, поки не змінився). */
export const getOutOfHours = () => outOfHours
export function subscribeOutOfHours(listener) {
  outListeners.add(listener)
  return () => outListeners.delete(listener)
}

export const OFFLINE_MESSAGE = 'Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.'

/**
 * Запит: path — «/api/…»; body — об’єкт (тоді POST); token — вхід.
 * timeout (мс) — довше відповіді немає — «немає зв’язку». На телефоні запит, що йшов, коли вкладку приспали чи телефон
 * перейшов з Wi-Fi на мобільний інтернет, міг висіти вічно, і синхронізація стояла до оновлення сторінки (власник 2026-12-05).
 */
export async function apiFetch(path, { token, body, method, signal, timeout } = {}) {
  const timer = timeout && typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeout) : null
  const signals = [signal, timer].filter(Boolean)
  const combined = signals.length > 1 && AbortSignal.any ? AbortSignal.any(signals) : (signals[0] ?? undefined)
  const offlineError = () => new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combined,
      cache: 'no-store',
    })
  } catch (err) {
    if (err?.name === 'AbortError' && !timer?.aborted) throw err
    throw offlineError()
  }
  let json = null
  try {
    json = await res.json()
  } catch {
    // не JSON (напр. сторінка помилки проксі); відповідь не дочиталась за timeout — «немає зв’язку»
    if (timer?.aborted) throw offlineError()
  }
  // де людина лише переглядає (неробочий час, призупинено) — у кожній відповіді, і в помилці теж
  if (token) setOutOfHours(token, res.headers.get('X-EBox-Readonly'))
  if (!res.ok) {
    // 502–504 — сервер недоступний: для нас це теж «немає зв’язку»
    const offline = res.status >= 502 && res.status <= 504
    throw new ApiError(json?.error || (offline ? OFFLINE_MESSAGE : 'Помилка сервера. Спробуйте ще раз.'), {
      code: json?.code || (offline ? 'OFFLINE' : 'SERVER'),
      field: json?.field,
      status: res.status,
      offline,
    })
  }
  return json
}

export const apiUrl = (path) => `${API_BASE}${path}`
