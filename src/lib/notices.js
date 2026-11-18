/**
 * Сповіщення внизу екрана — «що сталося і де це шукати» (напр. після надсилання запиту
 * на переміщення). Одне за раз: нове замінює попереднє; зникає саме через 5 с (будь-яке) або по ×.
 * action — кнопка в сповіщенні ({ label, onClick }, напр. «Перезапустити»).
 */
const listeners = new Set()
let current = null
let timer = null

const emit = () => listeners.forEach((listener) => listener())

/** Показати сповіщення: { title, text?, action? }. */
export function showNotice({ title, text = '', action = null }) {
  clearTimeout(timer)
  current = { id: Date.now(), title, text, action }
  emit()
  timer = setTimeout(hideNotice, 5000)
}

export function hideNotice() {
  clearTimeout(timer)
  current = null
  emit()
}

export function subscribeNotices(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const getNotice = () => current
