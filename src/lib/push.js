/**
 * Сповіщення на ЦЕЙ пристрій, навіть коли EBox закрито (Web Push; власник 2026-12-16). Сервер — server/push.js, показ — public/sw.js.
 *   iPhone / iPad — лише з EBox, доданого на екран «Додому» (вимога Apple); програма для Windows — без пушів: поки вона відкрита чи в
 *   треї, показує сповіщення Windows сама (lib/shift-notices.js).
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'

const call = (path, body) => {
  const user = getCurrentUser()
  return apiFetch(path, { token: user ? getAccountToken(user.id) : null, body })
}

export const isDesktopApp = () => typeof window !== 'undefined' && Boolean(window.ebox?.desktop)
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true

/**
 * Що можливо на цьому пристрої: 'app' — програма для Windows; 'ios-home' — iPhone, спершу на екран «Додому»; 'denied' — заборонено в
 * браузері; 'none' — браузер не вміє; 'ready' — можна вмикати.
 */
export function pushSupport() {
  if (isDesktopApp()) return 'app'
  if (isIos() && !isInstalled()) return 'ios-home'
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'none'
  return Notification.permission === 'denied' ? 'denied' : 'ready'
}

const HINT = 'ebox.shiftHint'
/** Запропонувати ввімкнути («Графік» на телефоні): доки браузер не питав дозволу; iPhone — доки не відкрили пояснення. */
export function pushHint() {
  const support = pushSupport()
  if (support === 'ready') return Notification.permission === 'default'
  return support === 'ios-home' && localStorage.getItem(HINT) !== 'seen'
}
export function pushHintSeen() {
  localStorage.setItem(HINT, 'seen')
}

const subscriptionOf = async () => (pushSupport() === 'ready' ? ((await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null) : null)

/** Сповіщення ЦЬОГО пристрою (у кожного свої, власник 2026-12-17): { evening, at, changes, key, on }. */
export async function fetchShiftSettings() {
  if (isDesktopApp()) return call('/api/shift-notices/state', { app: true })
  const sub = await subscriptionOf().catch(() => null)
  const state = await call('/api/shift-notices/state', { endpoint: sub?.endpoint ?? '' })
  return { ...state, on: Boolean(sub && state.on && Notification.permission === 'granted') }
}
/** Змінити на цьому пристрої: { evening, at, changes, requests }, у програмі для Windows — ще й on. */
export const saveShiftSettings = (patch) => call('/api/shift-notices/prefs', { ...patch, ...(isDesktopApp() ? { app: true } : {}) })

const bytesOf = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const sameKey = (a, b) => a && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i])

/** Увімкнути на цьому пристрої (лише з натискання: браузер питає дозвіл). Помилка — з текстом для людини. */
export async function enablePush(key) {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Сповіщення заборонено в браузері.' : 'Щоб отримувати сповіщення, натисніть «Дозволити» у вікні браузера.')
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  const serverKey = bytesOf(key)
  let sub = await registration.pushManager.getSubscription()
  // підписка під інший ключ сервера — вже не дійде
  if (sub && !sameKey(sub.options?.applicationServerKey, serverKey)) {
    await sub.unsubscribe()
    sub = null
  }
  try {
    sub ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey })
  } catch {
    throw new Error('Не вдалося увімкнути: служба сповіщень браузера не відповіла. Спробуйте ще раз.')
  }
  await call('/api/push/subscribe', sub.toJSON())
}

/** Вимкнути для цього акаунта. Підписку браузера не чіпаємо: на ній може бути інший профіль цього пристрою. */
export async function disablePush() {
  const sub = await subscriptionOf()
  if (sub) await call('/api/push/unsubscribe', { endpoint: sub.endpoint })
}

// натиснули сповіщення, а EBox уже відкрито — перейти туди (public/sw.js)
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const { type, hash } = event.data ?? {}
    if (type === 'ebox-open' && typeof hash === 'string' && hash.startsWith('#/')) window.location.hash = hash
  })
}
