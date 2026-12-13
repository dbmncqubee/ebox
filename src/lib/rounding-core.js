/**
 * Заокруглення цін — чисті функції без залежностей.
 * Налаштування — network.rounding (вкладка «Заокруглення», lib/rounding.js).
 *
 * ОДНЕ спільне заокруглення (рішення власника 2026-12-02): { on, step, mode }. Увімкнено — заокруглюється БУДЬ-ЯКА ціна
 * в гривнях (основна валюта): і введена в ₴, і перерахована з $ / € / … за курсом; саму ціну в іншій валюті не чіпаємо.
 * Крок 0,10 · 0,50 · 1 · 5 · 10 ₴; вгору / до найближчого / вниз.
 * Суму чека НЕ заокруглюємо (власник 2026-12-04: «сделай только на товар… общую сумму чека не закругляй»).
 * Готівка — завжди до 10 коп. (власник 2026-12-12, варіант D: так вимагає закон, монет 1, 2 і 5 коп. немає; карткою — точно).
 * «Ціна зі знижкою — теж за правилом цін» (afterDiscount, власник 2026-12-12, варіант D): ціна одиниці після знижки — вниз
 * до кроку цін (roundOffOf), на користь покупця.
 * Сума позиції зі знижкою й сума чека НЕ заокруглюються ніколи — перемикач «Заокруглювати суму чека» прибрано
 * (власник 2026-12-06: «эту функции удали вообще закруглять сумму в чеке никогда не закругляй»); старе network.rounding.receipt ігнорується.
 * Старі налаштування { cash, priceStep, priceMode } читаються: увімкнено, якщо було заокруглення готівки чи валют.
 */
export const PRICE_STEPS = [0.1, 0.5, 1, 5, 10]
export const PRICE_MODES = ['up', 'nearest', 'down']

/**
 * { on, step, mode, afterDiscount } і для тих, хто читає по-старому: cash (готівка до 10 коп. — завжди), priceStep (0 — вимкнено), priceMode.
 */
export function roundingOf(network) {
  const r = network?.rounding ?? {}
  const legacyStep = PRICE_STEPS.includes(r.priceStep) ? r.priceStep : 0
  const on = typeof r.on === 'boolean' ? r.on : r.cash !== false || legacyStep > 0
  const step = PRICE_STEPS.includes(r.step) ? r.step : legacyStep || 0.1
  // раніше без кроку валют — до найближчих 10 коп. (як готівку); інакше — як було вибрано
  const fallbackMode = legacyStep ? 'up' : 'nearest'
  const mode = PRICE_MODES.includes(r.mode) ? r.mode : PRICE_MODES.includes(r.priceMode) && legacyStep ? r.priceMode : fallbackMode
  return { on, step, mode, afterDiscount: on && r.afterDiscount === true, cash: true, priceStep: on ? step : 0, priceMode: mode }
}

/**
 * Ціна зі знижкою — теж за правилом цін (власник 2026-12-12, варіант D): скільки ще додати до знижки позиції, щоб ціна одиниці
 * після знижки стала кратною кроку цін — завжди ВНИЗ (на користь покупця, ціна не може бути більшою, ніж на ціннику).
 * Лише позиції зі знижкою й цілою кількістю (вагове — до копійки); ціна не стає нулем. → ₴ (0 — нічого не додаємо).
 * Каса й сервер рахують цією самою функцією.
 */
export function roundOffOf({ gross, quantity, discount, rounding }) {
  const step = rounding?.afterDiscount ? rounding.priceStep : 0
  const qty = Number(quantity)
  if (!(step > 0) || !(discount > 0.004) || !Number.isInteger(qty) || !(qty > 0)) return 0
  const unit = Math.round(step * 100)
  const netC = Math.round((Number(gross) - Number(discount)) * 100)
  // ціна одиниці після знижки, вниз до кроку (у копійках; 1e-9 — щоб 12000/1000 не стало 11,999…)
  const target = Math.floor(netC / qty / unit + 1e-9) * unit
  if (!(target > 0)) return 0
  const extra = netC - target * qty
  return extra > 0 ? extra / 100 : 0
}

/** Ціна в гривнях за кроком мережі (null лишається null; вимкнено — як є). */
export function roundPrice(value, rounding) {
  if (value == null || value === '' || !rounding?.priceStep) return value
  const n = Number(value)
  if (!Number.isFinite(n)) return value
  const step = rounding.priceStep
  // працюємо в копійках, щоб 0,1 + 0,2 не давало хвостів
  const cents = Math.round(n * 100)
  const unit = Math.round(step * 100)
  const fn = rounding.priceMode === 'down' ? Math.floor : rounding.priceMode === 'nearest' ? Math.round : Math.ceil
  const out = (fn(cents / unit) * unit) / 100
  // ціна менша за крок не стає нулем (3 ₴ «вниз до 10 ₴» — 10 ₴, а не безкоштовно)
  return out <= 0 && n > 0 ? step : out
}

/**
 * Сума позицій чека: кожна позиція — до копійки (так вона стоїть у кошику, у чеку й у ДПС — COST рядка), потім разом
 * (аудит 2026-12-13). Раніше сума бралась від неокруглених добутків: 2 × (10,01 ₴ × 0,5 кг) — рядки 5,01 + 5,01 = 10,02, а
 * чек 10,01 — у ДПС сума рядків не сходилась із сумою чека. Рахуємо в копійках — без похибки дробів.
 */
export function linesGross(lines) {
  const cents = (lines ?? []).reduce((acc, l) => acc + Math.round((Number(l?.price) || 0) * (Number(l?.quantity) || 0) * 100), 0)
  return cents / 100
}
