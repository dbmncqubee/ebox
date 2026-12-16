/**
 * «Є / немає» в чужих точках (правило «Бачити залишки в інших точках» без кількості, lib/rules stockOthersMode): сервер віддає лише
 * позначку (lib/sync, ключ ebox.sync.have) — кількості на пристрої немає зовсім.
 * { мережа: { "товар|точка": 1 | 0 } }; 0 — скінчився; немає запису — товару там не було.
 */
const KEY = 'ebox.sync.have'

let raw = null
let data = {}
/** Усе, що відомо (той самий об’єкт, доки не змінилося). */
export function getHaveSnapshot() {
  let next = null
  try {
    next = localStorage.getItem(KEY)
  } catch {
    // без сховища
  }
  if (next !== raw) {
    raw = next
    try {
      data = next ? JSON.parse(next) : {}
    } catch {
      data = {}
    }
  }
  return data
}

export function subscribeHave(listener) {
  const onStorage = (event) => (event.key === null || event.key === KEY) && listener()
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/** Чи є товар у точці (лише для точок, де видно «є / немає»). */
export const haveAt = (snapshot, networkId, productId, locationId) => Boolean(snapshot[networkId]?.[`${productId}|${locationId}`])
