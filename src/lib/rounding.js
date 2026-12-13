/**
 * Заокруглення (налаштування мережі network.rounding, вкладка «Заокруглення») — ОДНЕ спільне (рішення власника 2026-12-02):
 *  { on, step, mode } — увімкнено: УСІ ціни в гривнях (введені в ₴ і перераховані з іншої валюти за курсом) на касі, в
 *  товарах, на етикетці — за кроком 0,10 · 0,50 · 1 · 5 · 10 ₴ вгору / до найближчого / вниз. Суму чека НЕ заокруглюємо
 *  (власник 2026-12-04). Готівка — до 10 коп. (закон; власник 2026-12-12, варіант D), картка — до копійки; ціна зі знижкою —
 *  вниз до кроку цін, якщо ввімкнено «Ціна зі знижкою — теж за правилом цін» (afterDiscount).
 *  Ціна в іншій валюті (6,64 $) сама не змінюється — заокруглюється лише її сума в гривнях.
 *  323,40 ₴ → крок 10, вгору → 330 ₴; 5,00 $ × 41,30 = 206,50 ₴ → 210 ₴.
 */
import { updateNetworkWithRule } from '@/lib/networks'
import { roundingOf } from '@/lib/rounding-core'

// чисті функції — у rounding-core.js (їх бере й сервер)
export { linesGross, roundingOf, roundOffOf, roundPrice } from '@/lib/rounding-core'

export async function saveRounding(networkId, patch) {
  await updateNetworkWithRule(networkId, 'currencies', (network) => {
    const { on, step, mode, afterDiscount } = roundingOf(network)
    // сума чека не заокруглюється — старе receipt не зберігаємо (власник 2026-12-06)
    return { ...network, rounding: { on, step, mode, afterDiscount, ...patch } }
  })
}
