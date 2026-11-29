import { round2 } from '@/lib/utils'

/*
 * Мінімальна зарплата й прожитковий мінімум на 1 січня (закон про бюджет; оновлювати щороку) і ліміти доходу груп ЄП.
 * Окремо від lib/declaration.js, щоб ліміти ФОП (lib/fops.js) не тягнули на старт усю декларацію.
 */

/** Мінімальна зарплата на 1 січня (військовий збір 1–2 групи: × 10 % × місяці) і прожитковий мінімум для працездатних
 * на 1 січня (єдиний податок 1 групи — до 10 % від нього; 2 групи — до 20 % мінімальної зарплати). */
export const MIN_WAGE = { 2023: 6700, 2024: 7100, 2025: 8000, 2026: 8647 }
export const LIVING_WAGE = { 2023: 2684, 2024: 3028, 2025: 3028, 2026: 3328 }
const latest = (table, year) => table[year] ?? table[Math.max(...Object.keys(table).map(Number).filter((y) => y <= year))] ?? table[Math.max(...Object.keys(table).map(Number))]
export const minWageOf = (year) => latest(MIN_WAGE, year)
export const livingWageOf = (year) => latest(LIVING_WAGE, year)

/** Ліміт доходу групи за рік (п. 291.4 ПКУ): 1 група — 167 МЗП, 2 група — 834 МЗП, 3 група — 1167 МЗП (на 1 січня). */
export const incomeLimit = (group, year) => round2(minWageOf(year) * ({ 1: 167, 2: 834, 3: 1167 }[String(group)] ?? 1167))
