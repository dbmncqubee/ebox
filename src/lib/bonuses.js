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
import { updateNetworkWithRule } from '@/lib/networks'
import { round2 } from '@/lib/utils'

export const BONUS_TYPES = [
  { value: 'percent', label: 'Відсоток від чека' },
  { value: 'fixed', label: 'Фіксована сума' },
]

export const BONUS_LIMITS = {
  percent: { min: 0.01, max: 100 },
  amount: { min: 0.01, max: 1_000_000 },
}

export const DEFAULT_BONUS_PROGRAM = {
  enabled: false,
  type: 'percent',
  percent: 1,
  amount: 10,
  minEnabled: false,
  minReceipt: 100,
  maxEnabled: false,
  maxBonus: 100,
}

const positive = (value, fallback, max = BONUS_LIMITS.amount.max) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.min(max, round2(n)) : fallback
}

export function normalizeBonusProgram(raw = {}) {
  const d = DEFAULT_BONUS_PROGRAM
  return {
    enabled: Boolean(raw.enabled),
    type: BONUS_TYPES.some((t) => t.value === raw.type) ? raw.type : d.type,
    percent: positive(raw.percent, d.percent, BONUS_LIMITS.percent.max),
    amount: positive(raw.amount, d.amount),
    minEnabled: Boolean(raw.minEnabled),
    minReceipt: positive(raw.minReceipt, d.minReceipt),
    maxEnabled: Boolean(raw.maxEnabled),
    maxBonus: positive(raw.maxBonus, d.maxBonus),
  }
}

export function bonusProgramOf(network) {
  return normalizeBonusProgram(network?.bonusProgram ?? {})
}

/** Зберегти бонусну програму (лише власник мережі). */
export async function saveBonusProgram(networkId, program) {
  const saved = normalizeBonusProgram(program)
  await updateNetworkWithRule(networkId, 'bonuses', (network) => ({ ...network, bonusProgram: saved }))
  return saved
}

/**
 * Скільки бонусів нарахувати за чек на суму total (₴): 0 — програма вимкнена або чек менший за
 * мінімальну суму; відсоток — округлено до копійок і не більше максимуму (якщо задано).
 */
export function bonusFor(program, total) {
  const p = normalizeBonusProgram(program)
  if (!p.enabled || !(total > 0)) return 0
  if (p.minEnabled && total < p.minReceipt) return 0
  const raw = p.type === 'percent' ? (total * p.percent) / 100 : p.amount
  const capped = p.maxEnabled ? Math.min(raw, p.maxBonus) : raw
  return round2(capped)
}
