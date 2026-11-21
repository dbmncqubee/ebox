/**
 * Заокруглення (налаштування мережі network.rounding, вкладка «Заокруглення»):
 *  - cash — готівка до 10 коп. (Положення НБУ № 13: монет 1, 2, 5 коп. немає). Увімкнено за замовчуванням;
 *    вимкнено — до сплати готівкою рівно сума чека, рядка «Заокруглення» в кошику немає.
 *  - priceStep / priceMode — ціна товару в іншій валюті, перерахована в гривні за курсом, на касі й етикетці:
 *    крок 0 (до копійки), 0,10 · 0,50 · 1 · 5 · 10 ₴; вгору / до найближчого / вниз.
 *    5,00 $ × 41,30 = 206,50 ₴ → крок 10, вгору → 210 ₴. Ціна в гривнях (введена вручну) не змінюється.
 */
import { updateNetworkWithRule } from '@/lib/networks'
import { roundingOf } from '@/lib/rounding-core'

// чисті функції — у rounding-core.js (їх бере й сервер)
export { PRICE_MODES, PRICE_STEPS, roundingOf, roundPrice } from '@/lib/rounding-core'

export async function saveRounding(networkId, patch) {
  await updateNetworkWithRule(networkId, 'currencies', (network) => ({
    ...network,
    rounding: { ...roundingOf(network), ...patch },
  }))
}
