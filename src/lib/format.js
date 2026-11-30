/*
 * Спільні формати чисел і дат (один примірник на всю програму замість копій у кожному файлі; рішення власника 2026-11-29).
 */
/** Кількість: до 3 знаків після коми, з пробілами тисяч («1 250,5»). */
export const qtyFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
/** Дата й час коротко: «29.11.26, 21:56». */
export const dateTimeShort = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })
