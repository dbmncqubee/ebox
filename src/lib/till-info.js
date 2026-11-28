import { updateNetworkWithRule } from '@/lib/networks'

/**
 * Що бачить продавець на касі (налаштовує власник або той, хто має правило «Каси й термінали»). Власник бачить усе.
 * Зберігається в network.cashSettings.productInfo — разом з іншими налаштуваннями каси (сервер пускає за правилом cash).
 * Картку «Про товар» прибрано 2026-11-28 (рішення власника) — лишилась ціна у валюті товару.
 */
export const TILL_INFO_FIELDS = [
  { key: 'foreignPrice', label: 'Ціна у валюті товару', description: 'Під ціною в гривнях — ціна у валюті, в якій її вказано (напр. 5,50 $). Вимкнено — лише гривні' },
]

const DEFAULTS = Object.fromEntries(TILL_INFO_FIELDS.map((f) => [f.key, true]))

/** Що показувати продавцям: { foreignPrice } (не задано — так). */
export function tillInfoOf(network) {
  const saved = network?.cashSettings?.productInfo ?? {}
  return Object.fromEntries(TILL_INFO_FIELDS.map((f) => [f.key, typeof saved[f.key] === 'boolean' ? saved[f.key] : DEFAULTS[f.key]]))
}

/** Що бачить ця людина: власник — усе, інші — як налаштовано. */
export function tillInfoFor(network) {
  if (network?.access?.isOwner) return { ...DEFAULTS }
  return tillInfoOf(network)
}

/** Увімкнути / вимкнути для продавців. */
export function setTillInfo(networkId, key, value) {
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    cashSettings: {
      ...(network.cashSettings ?? {}),
      productInfo: { ...tillInfoOf(network), [key]: Boolean(value) },
    },
  }))
}
