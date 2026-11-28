import { updateNetworkWithRule } from '@/lib/networks'

/**
 * «Про товар» на касі (рішення власника 2026-11-28): продавець бачить картку товару — назву й ціну завжди, а решту —
 * лише те, що увімкнув власник (або той, хто має правило «Каси й термінали»). Власник бачить усе.
 * Зберігається в network.cashSettings.productInfo — разом з іншими налаштуваннями каси (сервер пускає за правилом cash).
 */
export const TILL_INFO_FIELDS = [
  { key: 'foreignPrice', label: 'Ціна у валюті товару', description: 'Під ціною в гривнях — ціна у валюті, в якій її вказано (напр. 5,50 $). Вимкнено — лише гривні' },
  { key: 'photo', label: 'Фото', description: 'Головне фото й інші фото товару' },
  { key: 'sku', label: 'Артикул' },
  { key: 'code', label: 'Штрихкод' },
  { key: 'description', label: 'Опис', description: 'Текст з поля «Опис» у вікні товару' },
  { key: 'specs', label: 'Характеристики', description: 'Бренд, розміри та інше з вкладки «Характеристики»' },
  { key: 'stock', label: 'Залишки в інших точках', description: 'Скільки товару в інших магазинах і на складах мережі' },
]

const DEFAULTS = Object.fromEntries(TILL_INFO_FIELDS.map((f) => [f.key, true]))

/** Що показувати продавцям: { photo, sku, code, description, specs, stock } (не задано — усе). */
export function tillInfoOf(network) {
  const saved = network?.cashSettings?.productInfo ?? {}
  return Object.fromEntries(TILL_INFO_FIELDS.map((f) => [f.key, typeof saved[f.key] === 'boolean' ? saved[f.key] : DEFAULTS[f.key]]))
}

/** Що бачить ця людина: власник — усе, інші — як налаштовано. */
export function tillInfoFor(network) {
  if (network?.access?.isOwner) return { ...DEFAULTS }
  return tillInfoOf(network)
}

/** Увімкнути / вимкнути поле для продавців. */
export function setTillInfo(networkId, key, value) {
  return updateNetworkWithRule(networkId, 'cash', (network) => ({
    ...network,
    cashSettings: {
      ...(network.cashSettings ?? {}),
      productInfo: { ...tillInfoOf(network), [key]: Boolean(value) },
    },
  }))
}
