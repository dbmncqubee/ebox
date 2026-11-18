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
 * Оновлення лише ІНТЕРФЕЙСУ (без установника): програма сама завантажує новий інтерфейс із сайту й
 * одразу тихо перезавантажує вікно (electron/main.cjs → checkWebUpdate) — без кнопок і сповіщень.
 * Тут лише стан для «Про програму» (дата інтерфейсу): { status, id, builtAt, active: { id, builtAt } }.
 */
const webListeners = new Set()
let webState = { status: 'idle', active: null }
export const hasWebUpdates = () => typeof window !== 'undefined' && typeof window.ebox?.web?.get === 'function'

function applyWeb(next) {
  webState = next ?? { status: 'idle', active: null }
  webListeners.forEach((listener) => listener())
}

if (hasWebUpdates()) {
  window.ebox.web.get().then(applyWeb)
  window.ebox.web.onState(applyWeb)
  // F5 / Ctrl+R — як у браузері: спершу взяти новий інтерфейс із сайту (є — програма сама перезавантажить
  // вікно з ним), далі перезавантажити сторінку. Дані (кошики, чернетки) — у сховищі, нічого не губиться
  let reloading = false
  window.addEventListener('keydown', (event) => {
    const isReload = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyR')
    if (!isReload || reloading) return
    event.preventDefault()
    reloading = true
    const done = () => window.location.reload()
    Promise.race([window.ebox.web.download(), new Promise((resolve) => setTimeout(resolve, 8000))]).then(done, done)
  })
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
