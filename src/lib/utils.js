import { clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// власні назви шкали (index.css @theme): щоб cn() правильно замінював text-small на text-sm тощо
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['2xs', 'small', 'nav', 'action', 'section', 'total'] }],
      rounded: [{ rounded: ['card', 'window'] }],
    },
  },
})

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}

/** Пауза (імітація затримки мок-сервісів). */
export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Новий унікальний id запису. */
export function newId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/** Округлення до копійок / до тисячних (кількість). */
export const round2 = (value) => Math.round(value * 100) / 100
export const round3 = (value) => Math.round(Number(value) * 1000) / 1000
