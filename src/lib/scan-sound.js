/**
 * Сигнали сканера (налаштування цього пристрою, вкладка «Звук» у налаштуваннях акаунта).
 *   'found'    — приємний короткий «дзень» із двох м’яких тонів угору (сі → мі, ≈0,25 с; товар знайдено);
 *   'notFound' — спокійний сигнал із двох м’яких тонів униз (товар за штрихкодом не знайдено або
 *                його немає в наявності), на телефоні ще й вібрація.
 * Звук вимкнено — лише повідомлення на екрані (і вібрація на телефоні).
 * Звуки малює сам браузер (Web Audio), без файлів.
 */

const KEY = 'ebox.sound'
const DEFAULTS = { scanSound: true }

const listeners = new Set()
let cachedRaw
let cached = DEFAULTS

function readRaw() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function getSoundSettings() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    try {
      const data = raw ? JSON.parse(raw) : {}
      cached = { scanSound: typeof data.scanSound === 'boolean' ? data.scanSound : DEFAULTS.scanSound }
    } catch {
      cached = DEFAULTS
    }
  }
  return cached
}

export function saveSoundSettings(patch) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getSoundSettings(), ...patch }))
  } catch {
    throw new Error('Не вдалося зберегти налаштування. Перевірте налаштування браузера.')
  }
  listeners.forEach((listener) => listener())
}

export function subscribeSound(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

let audio
function context() {
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  audio ??= new Ctx()
  if (audio.state === 'suspended') audio.resume()
  return audio
}

/**
 * Звук сканера — наготові заздалегідь: перший сигнал не гальмує скан (створити звук браузера — 70–350 мс). Створюємо
 * після першого натискання на сторінці каси чи документа (без натискання браузер звук не вмикає), окремим кроком —
 * саме натискання не чекає. Клавіші — це може бути вже сам сканер: чекаємо паузи, щоб не зупинити скан посередині.
 * → прибрати очікування.
 */
const KEYS_QUIET_MS = 400
export function warmScanSound() {
  if (audio || typeof window === 'undefined') return () => {}
  const events = ['pointerdown', 'keydown']
  let timer = null
  const stop = () => events.forEach((name) => window.removeEventListener(name, warm, true))
  const off = () => {
    stop()
    clearTimeout(timer)
  }
  function warm(event) {
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        stop()
        if (getSoundSettings().scanSound) context()
      },
      event.type === 'keydown' ? KEYS_QUIET_MS : 0
    )
  }
  events.forEach((name) => window.addEventListener(name, warm, true))
  return off
}

/** Один тон: частота (Гц), тривалість (с), коли почати (с від зараз), гучність, форма хвилі. */
function tone(ctx, frequency, duration, { start = 0, volume = 0.12, type = 'square', attack = 0.01 } = {}) {
  const at = ctx.currentTime + start
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.value = frequency
  // м’який початок і плавне згасання — без клацання
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(volume, at + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
  osc.connect(gain).connect(ctx.destination)
  osc.start(at)
  osc.stop(at + duration + 0.02)
}

/**
 * Подати сигнал сканера. force — грати навіть із вимкненим звуком (кнопки «Перевірити звук»).
 */
export function playScanSignal(kind, { force = false } = {}) {
  if (kind === 'notFound') navigator.vibrate?.([120, 60, 120])
  if (!force && !getSoundSettings().scanSound) return
  // звук ще не готовий (скан — перша дія на сторінці): спершу товар на екрані, а сигнал — одразу за ним
  if (!audio && !force) requestAnimationFrame(() => setTimeout(() => play(kind), 0))
  else play(kind)
}

function play(kind) {
  const ctx = context()
  if (!ctx) return
  if (kind === 'found') {
    // приємно й коротко (сканують часто): два м’які тони вгору, синусоїда, з легким дзвоном
    tone(ctx, 988, 0.14, { type: 'sine', volume: 0.16, attack: 0.005 })
    tone(ctx, 1319, 0.2, { start: 0.07, type: 'sine', volume: 0.14, attack: 0.005 })
    tone(ctx, 2638, 0.12, { start: 0.07, type: 'sine', volume: 0.025, attack: 0.005 })
  } else {
    // спокійно: два м’які тони вниз (синусоїда, тихо, з плавним згасанням), а не різке гудіння
    tone(ctx, 523, 0.22, { type: 'sine', volume: 0.18, attack: 0.02 })
    tone(ctx, 392, 0.32, { start: 0.16, type: 'sine', volume: 0.16, attack: 0.02 })
  }
}
