/**
 * Тема оформлення — на цьому пристрої (вкладка «Вигляд» у налаштуваннях):
 *   'system' — як у системі (за замовчуванням; змінюється разом із системою), 'light', 'dark'.
 * Застосування: атрибут data-theme="dark" | "light" на <html> (index.css: :root[data-theme="dark"]
 * і варіант Tailwind dark:). Перший раз ставиться ще до показу сторінки (скрипт в index.html), щоб
 * не блимало світлим.
 */
const KEY = 'ebox.theme'
export const THEMES = ['system', 'light', 'dark']

const listeners = new Set()
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

export function getThemePref() {
  try {
    const saved = localStorage.getItem(KEY)
    return THEMES.includes(saved) ? saved : 'system'
  } catch {
    return 'system'
  }
}

/** Тема, яка діє зараз: 'light' | 'dark'. */
export const effectiveTheme = (pref = getThemePref()) =>
  pref === 'system' ? (media?.matches ? 'dark' : 'light') : pref

export function applyTheme() {
  const theme = effectiveTheme()
  document.documentElement.dataset.theme = theme
  // програма для Windows: шапка вікна — у тій самій темі (electron/preload.cjs)
  window.ebox?.window?.setTheme?.(theme)
}

/**
 * Змінити тему ПЛАВНО (≈0,4 с): View Transitions — уся сторінка перетікає зі старої теми в нову;
 * де їх немає — тимчасовий клас theme-fade (index.css) з переходом кольорів. Якщо в системі
 * «зменшити рух» — одразу, без анімації. Тема та сама — нічого не робимо.
 */
function switchTheme() {
  const next = effectiveTheme()
  const root = document.documentElement
  if (root.dataset.theme === next) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (reduce) return applyTheme()
  if (document.startViewTransition) {
    document.startViewTransition(applyTheme)
    return
  }
  root.classList.add('theme-fade')
  applyTheme()
  setTimeout(() => root.classList.remove('theme-fade'), 450)
}

export function setThemePref(pref) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
  } catch {
    // не вдалося зберегти — тема діє до перезавантаження
  }
  switchTheme()
  listeners.forEach((listener) => listener())
}

/**
 * Колір акценту (вкладка «Вигляд», Obsidian 2026-11-28): головні кнопки, вибрані пункти, посилання, перемикачі.
 * 'violet' — як в Obsidian (за замовчуванням, атрибута немає), інші — data-accent на <html> (index.css).
 */
const ACCENT_KEY = 'ebox.accent'
export const ACCENTS = ['violet', 'blue', 'orange', 'red']

export function getAccentPref() {
  try {
    const saved = localStorage.getItem(ACCENT_KEY)
    return ACCENTS.includes(saved) ? saved : 'violet'
  } catch {
    return 'violet'
  }
}

export function setAccentPref(accent) {
  try {
    if (accent === 'violet') localStorage.removeItem(ACCENT_KEY)
    else localStorage.setItem(ACCENT_KEY, accent)
  } catch {
    // не вдалося зберегти — діє до перезавантаження
  }
  if (accent === 'violet') delete document.documentElement.dataset.accent
  else document.documentElement.dataset.accent = accent
  listeners.forEach((listener) => listener())
}

export function subscribeTheme(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) {
      switchTheme()
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

// «Системна» — стежимо за зміною теми в системі
media?.addEventListener?.('change', () => {
  if (getThemePref() === 'system') {
    switchTheme()
    listeners.forEach((listener) => listener())
  }
})
