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
 * Нова версія ІНТЕРФЕЙСУ (без установника) — ОНОВЛЮЄТЬСЯ САМА В СПОКІЙНИЙ МОМЕНТ (власник 2026-12-07: «Да делай» на
 * «оновлюватися самій, але ніколи посеред роботи»; до того, 2026-12-06, — лише за кнопкою «Оновити»):
 *   програма для Windows — завантажує новий інтерфейс і каже «готово» (electron/main.cjs checkWebUpdate → web:state 'ready');
 *   сайт — раз на 5 хв і коли вкладку відкрили знову дивиться /desktop/web.json: немає там файлу, з якого запущено
 *   цю сторінку, — вийшла нова версія.
 * Спокійний момент (busyReason) — НІЧОГО не відбувається: не відкрито жодного вікна, меню чи списку; курсор не стоїть у полі
 * з написаним; у кошиках порожньо; немає оплати терміналом без підсумку; документ не реєструється в ДПС; усе відправлено
 * на сервер. І ще одне з двох: 2 хв ніхто не торкався (мишка, клавіші, екран) — або програму / вкладку щойно згорнули чи
 * повернулися до неї (ще нічого не натиснули). Інакше — чекаємо далі; не настав — оновиться під час наступного запуску.
 * Після оновлення — коротке «EBox оновлено». У «Сповіщеннях», поки чекає, — «Нова версія EBox готова» з «Оновити зараз».
 * webState — ще й для «Про програму» (дата інтерфейсу): { status, id, builtAt, active: { id, builtAt } }.
 */
const webListeners = new Set()
let webState = { status: 'idle', active: null }
export const hasWebUpdates = () => typeof window !== 'undefined' && typeof window.ebox?.web?.get === 'function'

const freshListeners = new Set()
let fresh = null // { builtAt } — нова версія інтерфейсу готова

const UPDATED_KEY = 'ebox.webUpdated' // оновились самі — після перезавантаження сказати «EBox оновлено»
const QUIET_MS = 2 * 60_000 // стільки ніхто нічого не робив — можна оновлювати
const RETURN_MS = 5_000 // повернулися до програми / вкладки — ще стільки можна оновити, якщо нічого не натиснули
let lastInput = Date.now()
let shownAt = 0
let applying = false

function setFresh(next) {
  if (!next || fresh) return
  fresh = next
  freshListeners.forEach((listener) => listener())
  tryAutoApply()
}

export const subscribeFresh = (listener) => {
  freshListeners.add(listener)
  return () => freshListeners.delete(listener)
}
export const getFresh = () => fresh

/** «Оновити зараз»: програма — перейти на завантажений інтерфейс (сама перезавантажить вікно); сайт — перезавантажити сторінку. */
export async function applyFreshInterface() {
  const applied = hasWebUpdates() ? await Promise.resolve(window.ebox.web.apply()).catch(() => false) : false
  if (!applied) window.location.reload()
}

/** Чим людина зайнята (тоді не оновлюємо) — або null. Модулі каси — динамічно: цей файл вантажиться першим (boot.jsx). */
async function busyReason() {
  const open = document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"], [data-slot="popover-content"][data-state="open"]',
  )
  if (open) return 'вікно'
  const field = document.activeElement
  if (field?.matches?.('input, textarea, select') && String(field.value ?? '').trim()) return 'поле'
  if (field?.isContentEditable) return 'поле'
  const [carts, terminal, fiscal, sync] = await Promise.all([
    import('@/lib/carts'),
    import('@/lib/terminal-remote'),
    import('@/lib/fiscal/engine'),
    import('@/lib/sync'),
  ])
  if (carts.hasFilledCart()) return 'кошик'
  if (terminal.hasPendingPayment()) return 'оплата'
  if (fiscal.isFiscalBusy()) return 'ДПС'
  if (sync.getSyncSnapshot().pending > 0) return 'відправлення'
  return null
}

/** Нова версія є — оновитися, якщо зараз спокійний момент (див. вище). */
async function tryAutoApply() {
  if (!fresh || applying) return
  const now = Date.now()
  const quiet = now - lastInput >= QUIET_MS
  const away = document.hidden
  const justBack = !away && now - shownAt < RETURN_MS && lastInput < shownAt
  if (!quiet && !away && !justBack) return
  applying = true
  try {
    if (await busyReason()) return
    try {
      localStorage.setItem(UPDATED_KEY, '1')
    } catch {
      /* не збереглось — оновимось без «EBox оновлено» */
    }
    await applyFreshInterface()
  } catch {
    // не вдалося — спробуємо наступного разу (і не казатимемо «EBox оновлено» після звичайного перезавантаження)
    try {
      localStorage.removeItem(UPDATED_KEY)
    } catch {
      /* сховище недоступне */
    }
  } finally {
    applying = false
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const touched = () => {
    lastInput = Date.now()
  }
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input']) window.addEventListener(type, touched, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) shownAt = Date.now()
    tryAutoApply()
  })
  setInterval(tryAutoApply, 15_000)

  // щойно оновились самі — коротко сказати про це (за мить: спершу має з’явитися сама програма)
  let updated = false
  try {
    updated = localStorage.getItem(UPDATED_KEY) === '1'
    if (updated) localStorage.removeItem(UPDATED_KEY)
  } catch {
    /* сховище недоступне */
  }
  if (updated) setTimeout(() => showNotice({ title: 'EBox оновлено', text: 'Працює нова версія. Усе збережено.' }), 1500)

  // перевірка під час розробки: window.__eboxFresh() — «вийшла нова версія» (у збірці цього немає)
  if (import.meta.env?.DEV) window.__eboxFresh = () => setFresh({ builtAt: new Date().toISOString() })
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
