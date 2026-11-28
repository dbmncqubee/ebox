/**
 * Вкладки й ліва панель (Obsidian, етап 2, 2026-11-28) — на цьому пристрої.
 *
 * Вкладка — місце в програмі (адреса з пошуком) і назва. Як в Obsidian: перехід у меню відкриває розділ У ПОТОЧНІЙ вкладці
 * (вона «їде» за адресою), «+» — нова вкладка; закрили поточну — відкривається сусідня. Остання вкладка не закривається.
 * Назва — з заголовка сторінки («Каса · ФОРСАЖ — EBox» → «Каса»), щойно сторінка його поставила.
 * Ліва панель: відкрита / схована (кнопка вгорі стрічки).
 */
const KEY = 'ebox.tabs.v1'
const PANEL_KEY = 'ebox.leftPanel'
const MAX_TABS = 12

const listeners = new Set()
const emit = () => listeners.forEach((l) => l())

let uid = 0
const newId = () => `t${Date.now().toString(36)}${(uid++).toString(36)}`

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (raw && Array.isArray(raw.tabs) && raw.tabs.length && raw.tabs.every((t) => t && typeof t.path === 'string')) {
      const active = raw.tabs.some((t) => t.id === raw.active) ? raw.active : raw.tabs[0].id
      return { tabs: raw.tabs.slice(0, MAX_TABS), active }
    }
  } catch {
    // зіпсоване сховище — з чистого аркуша
  }
  return { tabs: [], active: null }
}

let state = load()
let panelOpen = (() => {
  try {
    return localStorage.getItem(PANEL_KEY) !== 'closed'
  } catch {
    return true
  }
})()

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // не вдалося зберегти — вкладки діють до перезавантаження
  }
}

function set(next) {
  state = next
  save()
  emit()
}

export const subscribeTabs = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getTabsSnapshot = () => state
export const getPanelOpen = () => panelOpen

/** Назва для вкладки з заголовка сторінки: перша частина до « · » або « — ». */
export function titleFromDocument(title) {
  const t = String(title ?? '').replace(/\s+—\s+EBox$/, '').trim()
  if (!t || t === 'EBox') return ''
  return t.split(' · ')[0].trim()
}

/** Програма перейшла на адресу path: поточна вкладка «їде» за нею (вкладок ще немає — перша). */
export function followLocation(path) {
  const tabs = state.tabs
  if (!tabs.length) {
    const id = newId()
    return set({ tabs: [{ id, path, title: '' }], active: id })
  }
  const cur = tabs.find((t) => t.id === state.active) ?? tabs[0]
  if (cur.path === path && state.active === cur.id) return
  set({ tabs: tabs.map((t) => (t.id === cur.id ? { ...t, path, title: t.path === path ? t.title : '' } : t)), active: cur.id })
}

/** Назва поточної вкладки (з заголовка сторінки). */
export function setActiveTitle(title) {
  if (!title) return
  const cur = state.tabs.find((t) => t.id === state.active)
  if (!cur || cur.title === title) return
  set({ ...state, tabs: state.tabs.map((t) => (t.id === cur.id ? { ...t, title } : t)) })
}

/** Перейти на вкладку: повертає її адресу (куди перейти програмі). */
export function activateTab(id) {
  const tab = state.tabs.find((t) => t.id === id)
  if (!tab) return null
  if (state.active !== id) set({ ...state, active: id })
  return tab.path
}

/** Нова вкладка з адресою path (після поточної). Повертає path. */
export function openTab(path) {
  const id = newId()
  const i = state.tabs.findIndex((t) => t.id === state.active)
  const tabs = [...state.tabs]
  tabs.splice(i < 0 ? tabs.length : i + 1, 0, { id, path, title: '' })
  // забагато — закриваємо найстарішу неактивну
  while (tabs.length > MAX_TABS) tabs.splice(tabs.findIndex((t) => t.id !== id), 1)
  set({ tabs, active: id })
  return path
}

/** Закрити вкладку. Повертає адресу, куди перейти (якщо закрили поточну), інакше null. Останню не закриваємо. */
export function closeTab(id) {
  const i = state.tabs.findIndex((t) => t.id === id)
  if (i < 0 || state.tabs.length === 1) return null
  const tabs = state.tabs.filter((t) => t.id !== id)
  if (state.active !== id) {
    set({ ...state, tabs })
    return null
  }
  const next = tabs[Math.max(0, i - 1)]
  set({ tabs, active: next.id })
  return next.path
}

/** Забути всі вкладки (вихід з акаунта). */
export function resetTabs() {
  set({ tabs: [], active: null })
}

export function setPanelOpen(open) {
  panelOpen = open
  try {
    localStorage.setItem(PANEL_KEY, open ? 'open' : 'closed')
  } catch {
    // не запам’ятали
  }
  emit()
}
