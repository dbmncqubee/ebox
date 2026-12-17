/**
 * Запит працівника на вихідний, відпустку, лікарняний чи інші години (власник 2026-12-17, варіант A «В календарі»): слова й дати —
 * однакові на сервері (server/day-requests.js, пуш і дзвіночок) і на екрані «Графік». Тут лише чисті функції.
 */

import { addDays } from './work-hours.js'

const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']

export const REQUEST_KINDS = ['off', 'vacation', 'sick', 'work']
/** Найдовший запит, днів, і на скільки днів уперед можна просити. */
export const MAX_REQUEST_DAYS = 62
export const MAX_REQUEST_AHEAD = 366
export const MAX_COMMENT = 300

export const REQUEST_LABEL = { off: 'Вихідний', vacation: 'Відпустка', sick: 'Лікарняний', work: 'Інші години' }
/** «просить …», «пропонує …» */
export const REQUEST_WANT = { off: 'вихідний', vacation: 'відпустку', sick: 'лікарняний', work: 'інші години' }
const cap = (text) => text[0].toLocaleUpperCase('uk') + text.slice(1)
export const agreedTitle = (kind) => `${cap(REQUEST_WANT[kind])} погоджено`
export const declinedTitle = (kind) => `${cap(REQUEST_WANT[kind])} не погоджено`

const dayOf = (key) => Number(key.slice(8))
const monthOf = (key) => MONTHS_OF[Number(key.slice(5, 7)) - 1]

/** «26 грудня» / «25–26 грудня» / «30 грудня – 2 січня». */
export function rangeText(from, to = from) {
  if (from === to) return `${dayOf(from)} ${monthOf(from)}`
  if (from.slice(0, 7) === to.slice(0, 7)) return `${dayOf(from)}–${dayOf(to)} ${monthOf(to)}`
  return `${dayOf(from)} ${monthOf(from)} – ${dayOf(to)} ${monthOf(to)}`
}

/** Дні, не обов’язково поспіль: «25–26 грудня», «25 і 28 грудня», «30 грудня – 2 січня і 5 січня». keys — за порядком. */
export function daysText(keys) {
  const runs = []
  for (const key of keys) {
    const last = runs.at(-1)
    if (last && addDays(last[1], 1) === key) last[1] = key
    else runs.push([key, key])
  }
  // місяць той самий — один раз, у кінці
  const same = new Set(keys.map((key) => key.slice(0, 7))).size === 1
  const texts = runs.map(([a, b], i) => (same && i < runs.length - 1 ? (a === b ? String(dayOf(a)) : `${dayOf(a)}–${dayOf(b)}`) : rangeText(a, b)))
  return texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')} і ${texts.at(-1)}`
}

/** Дні { день: зміни } з однаковими змінами — разом: [['25–26 грудня', '09:00–21:00 · Центр'], …]. */
export function shiftDayGroups(days, names) {
  const groups = new Map()
  for (const key of Object.keys(days).sort()) {
    const line = shiftsLine(days[key], names)
    groups.set(line, [...(groups.get(line) ?? []), key])
  }
  return [...groups].map(([line, keys]) => [daysText(keys), line])
}

/** Те саме одним рядком: «25–26 грудня, 09:00–21:00 · Центр», різні зміни — через «; ». */
export const shiftDaysText = (days, names) =>
  shiftDayGroups(days, names)
    .map((group) => group.join(', '))
    .join('; ')

/** Години змін: «12:00–20:00 · Центр» (names — id точки → назва; без неї — лише час). */
export const shiftsLine = (shifts, names) => (shifts ?? []).map((s) => [`${s.from}–${s.to}`, names?.get(s.at)].filter(Boolean).join(' · ')).join(', ')

/** Про що запит: «25–26 грудня», для інших годин — «26 грудня, 12:00–20:00 · Центр». */
export const whatText = (p, names) => [rangeText(p.from, p.to), p.kind === 'work' ? shiftsLine(p.shifts, names) : ''].filter(Boolean).join(', ')

/** «вихідний 26 грудня», «інші години 26 грудня, 12:00–20:00». */
export const wantText = (p, names) => `${REQUEST_WANT[p.kind]} ${whatText(p, names)}`
