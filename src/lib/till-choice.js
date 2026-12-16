/**
 * Каса, вибрана на цьому пристрої в магазині (власник 2026-12-16: «выбор кассы только в самом начале когда смена закрыта»,
 * «именно у каждой кассы свои настройки»). Пам’ятає пристрій, а не людина: каса на прилавку — одна для всіх, хто за цим
 * комп’ютером. Питає екран «На якій касі працюєте?» (components/store/till-picker.jsx) — лише коли кас кілька.
 *   ebox.till = { [id магазину]: { id: каса, day: день вибору; null — спитати знову (зміну закрито) } }
 */
const KEY = 'ebox.till'

export const tillDay = () => new Date().toLocaleDateString('sv-SE')

const listeners = new Set()
let cachedRaw
let cached = {}
function read() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return cached
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    try {
      const data = JSON.parse(raw ?? '{}')
      cached = data && typeof data === 'object' ? data : {}
    } catch {
      cached = {}
    }
  }
  return cached
}

function write(storeId, value) {
  const next = { ...read(), [storeId]: value }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // сховище не приймає запис — вибір діє до перезавантаження сторінки: те, що там лежить, уже прочитано (cachedRaw)
    cached = next
  }
  listeners.forEach((l) => l())
}

/** Знімок для useSyncExternalStore — міняється лише разом із вибором. */
export const getTillChoiceSnapshot = () => read()

/** Чи цю касу (з kasyOf / registrarsHere) вибрано на цьому пристрої. */
export const isChosenTill = (kasa) => Boolean(kasa) && read()[kasa.storeId]?.id === kasa.id

/** Вибрати касу магазину на цьому пристрої (на сьогодні). */
export function chooseTill(storeId, kasaId) {
  const now = read()[storeId]
  if (now?.id !== kasaId || now.day !== tillDay()) write(storeId, { id: kasaId, day: tillDay() })
}

/** Зміну закрито — наступного разу спитати, на якій касі далі (попередня лишається вибраною в списку). */
export function askTill(storeId) {
  const now = read()[storeId]
  if (now?.day) write(storeId, { ...now, day: null })
}

export function subscribeTillChoice(listener) {
  listeners.add(listener)
  const onStorage = (event) => (event.key === KEY || event.key === null) && listener()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
