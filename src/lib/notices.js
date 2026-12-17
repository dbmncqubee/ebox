/**
 * Сповіщення внизу екрана — «що сталося і де це шукати» (напр. після надсилання запиту
 * на переміщення). Одне за раз: нове замінює попереднє; зникає саме через 5 с (будь-яке) або по ×.
 * action — кнопка в сповіщенні ({ label, onClick }, напр. «Перезапустити»).
 */
const listeners = new Set()
let current = null
let timer = null
// відкрите вікно «Сповіщення» — спливаючих не показуємо (власник 2026-12-08: «если открыто окно уведомлений то уведомления не показывай»)
let paused = false

const emit = () => listeners.forEach((listener) => listener())

/** Показати сповіщення: { title, text?, action? }. */
// tone: 'wait' — жовтий годинник: чекає вашої відповіді (запит на вихідний);
// 'error' — червоне коло зі знаком оклику й довше на екрані (10 с): касир має встигнути прочитати, що не так
export function showNotice({ title, text = '', action = null, tone = 'ok' }) {
  if (paused) return
  clearTimeout(timer)
  current = { id: Date.now(), title, text, action, tone }
  emit()
  timer = setTimeout(hideNotice, tone === 'error' ? 10000 : 5000)
}

export function hideNotice() {
  clearTimeout(timer)
  current = null
  emit()
}

/** Розгорнули прочитати повністю (телефон) — саме не зникає, доки не закриють. */
export const holdNotice = () => clearTimeout(timer)

/** Вікно «Сповіщення» відкрилось (true) чи закрилось (false); відкрилось — те, що вже показане, ховаємо. */
export function pauseNotices(value) {
  paused = value
  if (value && current) hideNotice()
}

export function subscribeNotices(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const getNotice = () => current
