import { useId } from 'react'

import { cn } from '@/lib/utils'

/**
 * Значок EBox — заокруглений квадрат з легким переходом «Бриз» #4cc3ff → #2b63f0 (блакитний → синій; рішення власника
 * 2026-12-06; до того — індиго #6d78ea → #4f5bd5, ще раніше — салатовий і помаранчевий),
 * без окантовки, і біла «E» лініями із заокругленими кінцями.
 * Той самий — у favicon, на робочому столі, у панелі завдань, у треї й в установнику (scripts/make-icon.cjs, make-splash.cjs).
 * Розмір — класом (напр. size-8).
 */
export function AppLogo({ className }) {
  const id = useId()
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('shrink-0', className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4cc3ff" />
          <stop offset="1" stopColor="#2b63f0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}
