/**
 * Як інші мережі називають товар з цим штрихкодом — підказка при створенні товару (server/barcode-names.js).
 * Лише назва; вибирати не обов’язково. Внутрішні коди («2…», вагові й власні етикетки) сервер не шукає.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'

const cache = new Map()

/** Заводський штрихкод (8, 12, 13 чи 14 цифр, контрольна цифра; не «2…») — те саме правило, що й на сервері. */
export function isGlobalBarcode(raw) {
  const code = String(raw ?? '').trim()
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false
  if ((code.length === 13 || code.length === 8) && code[0] === '2') return false
  if (/^0+$/.test(code)) return false
  const ean = code.padStart(14, '0')
  let sum = 0
  for (let i = 0; i < 13; i += 1) sum += Number(ean[i]) * (i % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10 === Number(ean[13])
}

/** → [{ name, networks }] (порожньо — немає підказок або немає зв’язку: підказка не заважає створити товар). */
export async function fetchBarcodeNames(networkId, code, { signal } = {}) {
  const clean = String(code ?? '').trim()
  if (!networkId || !isGlobalBarcode(clean)) return []
  const key = `${networkId}:${clean}`
  if (cache.has(key)) return cache.get(key)
  const user = getCurrentUser()
  try {
    const res = await apiFetch(`/api/barcode-names?networkId=${encodeURIComponent(networkId)}&code=${encodeURIComponent(clean)}`, {
      token: user ? getAccountToken(user.id) : null,
      signal,
    })
    const names = Array.isArray(res?.names) ? res.names.filter((n) => typeof n?.name === 'string' && n.name.trim()) : []
    cache.set(key, names)
    return names
  } catch {
    return []
  }
}

/** Мережа ділиться назвами своїх товарів (за замовчуванням — так). */
export const sharesProductNames = (network) => network?.shareProductNames !== false
