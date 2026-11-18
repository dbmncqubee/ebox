/**
 * Заокруглення (налаштування мережі network.rounding, вкладка «Заокруглення»):
 *  - cash — готівка до 10 коп. (Положення НБУ № 13: монет 1, 2, 5 коп. немає). Увімкнено за замовчуванням;
 *    вимкнено — до сплати готівкою рівно сума чека, рядка «Заокруглення» в кошику немає.
 *  - priceStep / priceMode — ціна товару в іншій валюті, перерахована в гривні за курсом, на касі й етикетці:
 *    крок 0 (до копійки), 0,10 · 0,50 · 1 · 5 · 10 ₴; вгору / до найближчого / вниз.
 *    5,00 $ × 41,30 = 206,50 ₴ → крок 10, вгору → 210 ₴. Ціна в гривнях (введена вручну) не змінюється.
 */
import { updateNetworkWithRule } from '@/lib/networks'

export const PRICE_STEPS = [0, 0.1, 0.5, 1, 5, 10]
export const PRICE_MODES = ['up', 'nearest', 'down']

export function roundingOf(network) {
  const r = network?.rounding ?? {}
  return {
    cash: r.cash !== false,
    priceStep: PRICE_STEPS.includes(r.priceStep) ? r.priceStep : 0,
    priceMode: PRICE_MODES.includes(r.priceMode) ? r.priceMode : 'up',
  }
}

/** Ціна в гривнях за кроком мережі (null лишається null). */
export function roundPrice(value, rounding) {
  if (value == null || !rounding?.priceStep) return value
  const step = rounding.priceStep
  // працюємо в копійках, щоб 0,1 + 0,2 не давало хвостів
  const cents = Math.round(value * 100)
  const unit = Math.round(step * 100)
  const fn = rounding.priceMode === 'down' ? Math.floor : rounding.priceMode === 'nearest' ? Math.round : Math.ceil
  return (fn(cents / unit) * unit) / 100
}

export async function saveRounding(networkId, patch) {
  await updateNetworkWithRule(networkId, 'currencies', (network) => ({
    ...network,
    rounding: { ...roundingOf(network), ...patch },
  }))
}
