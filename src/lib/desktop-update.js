/**
 * Оновлення програми для Windows — стан для сторінки (electron/main.cjs, window.ebox.updates):
 *   { status: idle | checking | none | available | downloading | ready | error, version, progress, error, current }.
 * Завантажилось ('ready') — сповіщення «Оновлення X готове» з «Перезапустити»; не перезапустили —
 * оновиться, коли закриють програму. Автозавантаження вимкнено й вийшла нова ('available') —
 * сповіщення «Вийшла нова версія EBox X» з «Завантажити». Сповіщення зникають через 5 с; той самий
 * стан лишається в «Сповіщення» і «Про програму».
 * На сайті (без window.ebox.updates) — завжди { status: 'idle' }.
 */
import { showNotice } from '@/lib/notices'

// автозавантаження вимкнено? (тоді про нову версію лише повідомляємо)
const autoUpdateOff = async () => (await window.ebox?.system?.get?.())?.autoUpdate === false
const mb = (bytes) => `${((bytes || 0) / 1048576).toLocaleString('uk', { maximumFractionDigits: 0 })} МБ`

const listeners = new Set()
let state = { status: 'idle' }
const emit = () => listeners.forEach((listener) => listener())

export const hasDesktopUpdates = () => typeof window !== 'undefined' && typeof window.ebox?.updates?.get === 'function'

function apply(next) {
  const before = state
  state = next ?? { status: 'idle' }
  emit()
  if (state.status === 'ready' && before.status !== 'ready') {
    showNotice({
      title: `Оновлення EBox ${state.version} готове`,
      text: 'Перезапустіть, щоб оновити. Або воно встановиться, коли закриєте програму.',
      action: { label: 'Перезапустити', onClick: installUpdate },
    })
  }
  if (state.status === 'available' && before.status !== 'available') {
    const { version, size } = state
    autoUpdateOff().then((off) => {
      if (!off) return
      showNotice({
        title: `Вийшла нова версія EBox ${version}`,
        text: size ? `Розмір — ${mb(size)}. Завантажте, а встановиться під час перезапуску.` : 'Завантажте, а встановиться під час перезапуску.',
        action: { label: 'Завантажити', onClick: downloadUpdate },
      })
    })
  }
}

if (hasDesktopUpdates()) {
  window.ebox.updates.get().then(apply)
  window.ebox.updates.onState(apply)
}

/*
 * Нова версія ІНТЕРФЕЙСУ (без установника). Сторінка САМА НЕ ПЕРЕЗАВАНТАЖУЄТЬСЯ (власник 2026-12-06: «почему программа сама
 * может обновить страницу исправь и сайт тоже вместо этого в уведомлениях сделай уведомление и кнопку оновить»):
 *   програма для Windows — завантажує новий інтерфейс і каже «готово» (electron/main.cjs checkWebUpdate → web:state 'ready');
 *   сайт — раз на 5 хв і коли вкладку відкрили знову дивиться /desktop/web.json: немає там файлу, з якого запущено
 *   цю сторінку, — вийшла нова версія.
 * Тоді — сповіщення «Вийшла нова версія EBox» з «Оновити» (і в «Сповіщеннях»). Не оновили — програма візьме нове під час
 * наступного запуску, сайт — коли перезавантажите сторінку. Кошики й чернетки — у сховищі, нічого не губиться.
 * webState — ще й для «Про програму» (дата інтерфейсу): { status, id, builtAt, active: { id, builtAt } }.
 */
const webListeners = new Set()
let webState = { status: 'idle', active: null }
export const hasWebUpdates = () => typeof window !== 'undefined' && typeof window.ebox?.web?.get === 'function'

const freshListeners = new Set()
let fresh = null // { builtAt } — нова версія інтерфейсу готова

function setFresh(next) {
  if (!next || fresh) return
  fresh = next
  freshListeners.forEach((listener) => listener())
  showNotice({
    title: 'Вийшла нова версія EBox',
    text: 'Натисніть «Оновити», коли буде зручно. Кошики й чернетки збережуться.',
    action: { label: 'Оновити', onClick: applyFreshInterface },
  })
}

export const subscribeFresh = (listener) => {
  freshListeners.add(listener)
  return () => freshListeners.delete(listener)
}
export const getFresh = () => fresh

/** «Оновити»: програма — перейти на завантажений інтерфейс (сама перезавантажить вікно); сайт — перезавантажити сторінку. */
export async function applyFreshInterface() {
  const applied = hasWebUpdates() ? await Promise.resolve(window.ebox.web.apply()).catch(() => false) : false
  if (!applied) window.location.reload()
}

function applyWeb(next) {
  webState = next ?? { status: 'idle', active: null }
  webListeners.forEach((listener) => listener())
  if (webState.status === 'ready') setFresh({ builtAt: webState.builtAt ?? null })
}

if (hasWebUpdates()) {
  window.ebox.web.get().then(applyWeb)
  window.ebox.web.onState(applyWeb)
  // F5 / Ctrl+R — як у браузері: спершу взяти новий інтерфейс із сайту й перейти на нього, далі перезавантажити сторінку
  let reloading = false
  window.addEventListener('keydown', (event) => {
    const isReload = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyR')
    if (!isReload || reloading) return
    event.preventDefault()
    reloading = true
    const done = () => applyFreshInterface()
    Promise.race([window.ebox.web.download(), new Promise((resolve) => setTimeout(resolve, 8000))]).then(done, done)
  })
} else if (typeof document !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
  // сайт: файл, з якого запущено сторінку (у збірці — assets/index-<відбиток>.js; під час розробки його немає — не перевіряємо)
  const src = document.querySelector('script[type="module"][src*="assets/"]')?.getAttribute('src')
  const entry = src ? new URL(src, window.location.href).pathname.replace(/^\//, '') : null
  const check = async () => {
    if (fresh || document.hidden) return
    try {
      const res = await fetch('/desktop/web.json', { cache: 'no-store' })
      if (!res.ok) return
      const manifest = await res.json()
      const files = Array.isArray(manifest?.files) ? manifest.files : []
      if (files.length && !files.some((f) => f.path === entry)) setFresh({ builtAt: manifest.builtAt ?? null })
    } catch {
      /* немає зв’язку — перевіримо наступного разу */
    }
  }
  if (entry) {
    setTimeout(check, 60_000)
    setInterval(check, 5 * 60_000)
    document.addEventListener('visibilitychange', check)
  }
}

export const subscribeWeb = (listener) => {
  webListeners.add(listener)
  return () => webListeners.delete(listener)
}
export const getWebState = () => webState

export const subscribeUpdate = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getUpdateState = () => state

/** Байти → «12,3 МБ». */
export const formatMb = (bytes) => `${((bytes || 0) / 1048576).toLocaleString('uk', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} МБ`

/** «Скачано X з Y МБ» (розмір оновлення відомий ще до завантаження). */
export const downloadedText = (update) =>
  update.size ? `${formatMb(update.received).replace(' МБ', '')} з ${formatMb(update.size)}` : ''

export const checkForUpdates = () => window.ebox?.updates?.check()
export const downloadUpdate = () => window.ebox?.updates?.download()
export const installUpdate = () => window.ebox?.updates?.install()
