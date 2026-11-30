import { useId } from 'react'

import { cn } from '@/lib/utils'

/**
 * Значок EBox — помаранчевий заокруглений квадрат з легким переходом #f97316 → #f7632c (рішення власника 2026-11-30: як акцентні
 * кнопки й картки; до того — суцільний #f97316, 2026-11-28), без окантовки, і біла «E» лініями із заокругленими кінцями.
 * Той самий — у favicon, на робочому столі, у панелі завдань, у треї й в установнику (scripts/make-icon.cjs, make-splash.cjs).
 * Розмір — класом (напр. size-8).
 */
export function AppLogo({ className }) {
  const id = useId()
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('shrink-0', className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f97316" />
          <stop offset="1" stopColor="#f7632c" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}
