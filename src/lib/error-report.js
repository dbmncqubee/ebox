/**
 * Звіти про помилки на наш сервер (server/client-errors.js): що зламалось, на якому екрані, в якій збірці й на якому
 * пристрої — щоб про збій у касира дізнатися не з дзвінка. Без сторонніх сервісів.
 *
 * Ловимо: помилки скриптів (window 'error'), необроблені відмови промісів ('unhandledrejection') і помилки
 * відображення React (ErrorBoundary → reportError). Та сама помилка — не частіше разу на хвилину, усього не більше
 * 20 за сеанс; немає зв’язку — звіт пропадає (помилки без інтернету переважно про інтернет).
 * Паролі, токени й дані покупців у звіт не потрапляють: лише текст помилки, стек і адреса сторінки (без параметрів).
 */
import { apiUrl } from '@/lib/api'
import { getAccountToken, getAuthSnapshot } from '@/lib/auth'
import { storageMode } from '@/lib/device-storage'

const MAX_PER_SESSION = 20
const REPEAT_MS = 60 * 1000
const recent = new Map() // текст → коли надіслали
let sent = 0

/** Збірка інтерфейсу: назва головного скрипту з хешем (index-XXXX.js) — однозначно каже, яка версія. */
function buildId() {
  const src = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? ''
  return src.split('/').pop() || 'dev'
}

/** Адреса сторінки без параметрів і без хвоста після «?» (там можуть бути токени запрошень). */
function pageWhere() {
  return `${location.pathname}${location.hash.split('?')[0]}`
}

/** Надіслати звіт: error — Error або текст; kind — 'error' | 'promise' | 'render' | інше. */
export function reportError(error, { kind = 'error', extra = '' } = {}) {
  try {
    const message = String(error?.message ?? error ?? 'Невідома помилка').slice(0, 500)
    // шум, який не про EBox: розширення браузера, обриви мережі під час закриття сторінки
    if (/ResizeObserver loop|Script error\.?$|chrome-extension:|moz-extension:/i.test(message)) return
    const now = Date.now()
    if (sent >= MAX_PER_SESSION || now - (recent.get(message) ?? 0) < REPEAT_MS) return
    recent.set(message, now)
    sent += 1
    const user = getAuthSnapshot().currentUser
    const token = user ? getAccountToken(user.id) : null
    const body = {
      kind,
      message,
      stack: `${String(error?.stack ?? '').slice(0, 3500)}${extra ? `\n${String(extra).slice(0, 500)}` : ''}`,
      url: pageWhere(),
      version: buildId(),
      device: { screen: `${window.innerWidth}×${window.innerHeight}`, storage: storageMode() },
    }
    fetch(apiUrl('/api/client-errors'), {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }).catch(() => {})
  } catch {
    // звіт про помилку не має сам ламати програму
  }
}

let installed = false
/** Почати ловити помилки (boot.jsx, одразу після запуску). */
export function installErrorReporting() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (event) => reportError(event.error ?? event.message, { kind: 'error', extra: event.filename ? `${event.filename}:${event.lineno}` : '' }))
  window.addEventListener('unhandledrejection', (event) => reportError(event.reason, { kind: 'promise' }))
}
