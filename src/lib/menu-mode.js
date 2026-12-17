/**
 * Ліва панель на ПК: повна чи згорнута до значків (власник 2026-12-17: «нужно чтобы левую панель можно было скрывать в
 * компактный режим», варіант C). Вибір — на цьому пристрої, для всіх профілів.
 */
const KEY = 'ebox.menuCompact'
const listeners = new Set()

export function getMenuCompact() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setMenuCompact(compact) {
  try {
    if (compact) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // без сховища — не запам’ятали, панель лишається як була
  }
  listeners.forEach((listener) => listener())
}

export function subscribeMenuMode(listener) {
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
