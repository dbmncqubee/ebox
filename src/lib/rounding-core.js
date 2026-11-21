/**
 * Заокруглення цін — чисті функції без залежностей (їх використовує і сервер: API інтернет-магазину, server/shop.js).
 * Налаштування — network.rounding (вкладка «Заокруглення», lib/rounding.js).
 */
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
