import { round2 } from '@/lib/utils'

/*
 * Мінімальна зарплата на 1 січня (закон про бюджет; оновлювати щороку) і ліміти доходу груп ЄП (ліміти ФОП, lib/fops.js).
 */
export const MIN_WAGE = { 2023: 6700, 2024: 7100, 2025: 8000, 2026: 8647 }
const latest = (table, year) => table[year] ?? table[Math.max(...Object.keys(table).map(Number).filter((y) => y <= year))] ?? table[Math.max(...Object.keys(table).map(Number))]
export const minWageOf = (year) => latest(MIN_WAGE, year)

/** Ліміт доходу групи за рік (п. 291.4 ПКУ): 1 група — 167 МЗП, 2 група — 834 МЗП, 3 група — 1167 МЗП (на 1 січня). */
export const incomeLimit = (group, year) => round2(minWageOf(year) * ({ 1: 167, 2: 834, 3: 1167 }[String(group)] ?? 1167))
