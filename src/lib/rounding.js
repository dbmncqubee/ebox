/**
 * Заокруглення (налаштування мережі network.rounding, вкладка «Заокруглення») — ОДНЕ спільне (рішення власника 2026-12-02):
 *  { on, step, mode } — увімкнено: УСІ ціни в гривнях (введені в ₴ і перераховані з іншої валюти за курсом) на касі, в
 *  товарах, на етикетці — за кроком 0,10 · 0,50 · 1 · 5 · 10 ₴ вгору / до найближчого / вниз. Суму чека НЕ заокруглюємо
 *  (власник 2026-12-04): готівка до сплати — до копійки, як і картка; рядка «Заокруглення» в кошику немає.
 *  Ціна в іншій валюті (6,64 $) сама не змінюється — заокруглюється лише її сума в гривнях.
 *  323,40 ₴ → крок 10, вгору → 330 ₴; 5,00 $ × 41,30 = 206,50 ₴ → 210 ₴.
 */
import { updateNetworkWithRule } from '@/lib/networks'
import { roundingOf } from '@/lib/rounding-core'

// чисті функції — у rounding-core.js (їх бере й сервер)
export { roundingOf, roundPrice } from '@/lib/rounding-core'

export async function saveRounding(networkId, patch) {
  await updateNetworkWithRule(networkId, 'currencies', (network) => {
    const { on, step, mode } = roundingOf(network)
    // receipt — як збережено (не roundingOf: він гасить його, поки ціни не заокруглюються, а вибір має пережити вимкнення)
    const receipt = network.rounding?.receipt === true
    return { ...network, rounding: { on, step, mode, receipt, ...patch } }
  })
}
