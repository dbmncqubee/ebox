/**
 * Бонусна програма мережі (налаштування мережі → «Бонуси»; лише власник).
 * Зберігається в network.bonusProgram. 1 бонус = 1 ₴.
 *
 *   enabled     — програма увімкнена;
 *   type        — 'percent': відсоток від суми чека; 'fixed': фіксована кількість бонусів за чек;
 *   percent     — відсоток (0,01–100);
 *   amount      — бонусів за чек (фіксована сума);
 *   minEnabled / minReceipt — нараховувати лише від цієї суми чека (₴);
 *   maxEnabled / maxBonus   — не більше стільки бонусів за один чек (₴).
 */
import { normalizeBonusProgram } from '@/lib/bonus-core'
import { updateNetworkWithRule } from '@/lib/networks'

export { BONUS_LIMITS, BONUS_TYPES, DEFAULT_BONUS_PROGRAM, bonusFor, bonusProgramOf, normalizeBonusProgram } from '@/lib/bonus-core'

/** Зберегти бонусну програму (лише власник мережі). */
export async function saveBonusProgram(networkId, program) {
  const saved = normalizeBonusProgram(program)
  await updateNetworkWithRule(networkId, 'bonuses', (network) => ({ ...network, bonusProgram: saved }))
  return saved
}
