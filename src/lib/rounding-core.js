/**
 * Заокруглення цін — чисті функції без залежностей.
 * Налаштування — network.rounding (вкладка «Заокруглення», lib/rounding.js).
 *
 * ОДНЕ спільне заокруглення (рішення власника 2026-12-02): { on, step, mode }. Увімкнено — заокруглюється БУДЬ-ЯКА ціна
 * в гривнях (основна валюта): і введена в ₴, і перерахована з $ / € / … за курсом; саму ціну в іншій валюті не чіпаємо.
 * Крок 0,10 · 0,50 · 1 · 5 · 10 ₴; вгору / до найближчого / вниз.
 * Суму чека НЕ заокруглюємо (власник 2026-12-04: «сделай только на товар… общую сумму чека не закругляй»): cash — завжди false,
 * готівку до сплати рахуємо до копійки, як і картку.
 * Знижки на касі (власник 2026-12-03): сума позиції після знижки — теж за цим правилом (lib/discounts-core roundedDiscount), але
 * лише з перемикачем «Заокруглювати суму чека» (receipt, власник 2026-12-05): вимкнено — сума зі знижкою як вийде; увімкнено —
 * кожна позиція, а отже й увесь чек, — на кроці заокруглення.
 * Старі налаштування { cash, priceStep, priceMode } читаються: увімкнено, якщо було заокруглення готівки чи валют.
 */
export const PRICE_STEPS = [0.1, 0.5, 1, 5, 10]
export const PRICE_MODES = ['up', 'nearest', 'down']

/**
 * { on, step, mode } і для тих, хто читає по-старому: cash (заокруглення готівки — вимкнено назавжди), priceStep (0 — вимкнено), priceMode.
 */
export function roundingOf(network) {
  const r = network?.rounding ?? {}
  const legacyStep = PRICE_STEPS.includes(r.priceStep) ? r.priceStep : 0
  const on = typeof r.on === 'boolean' ? r.on : r.cash !== false || legacyStep > 0
  const step = PRICE_STEPS.includes(r.step) ? r.step : legacyStep || 0.1
  // раніше без кроку валют — до найближчих 10 коп. (як готівку); інакше — як було вибрано
  const fallbackMode = legacyStep ? 'up' : 'nearest'
  const mode = PRICE_MODES.includes(r.mode) ? r.mode : PRICE_MODES.includes(r.priceMode) && legacyStep ? r.priceMode : fallbackMode
  // «Заокруглювати суму чека» (власник 2026-12-05) — окремий перемикач, лише разом із заокругленням цін; вимкнено — сума чека
  // як вийде, і зі знижкою теж (lib/discounts-core roundedDiscount)
  const receipt = on && r.receipt === true
  return { on, step, mode, receipt, cash: false, priceStep: on ? step : 0, priceMode: mode }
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
