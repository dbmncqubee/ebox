/*
 * Спільні формати чисел і дат (один примірник на всю програму замість копій у кожному файлі; рішення власника 2026-11-29).
 */
/** Кількість: до 3 знаків після коми, з пробілами тисяч («1 250,5»). */
export const qtyFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
/** Дата й час коротко: «29.11.26, 21:56». */
export const dateTimeShort = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })

/** Дата для поля <input type="date"> (місцевий час): «2026-11-14». */
export const toInputDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
