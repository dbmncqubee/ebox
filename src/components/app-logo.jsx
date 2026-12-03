import { useId } from 'react'

import { cn } from '@/lib/utils'

/**
 * Значок EBox — салатовий заокруглений квадрат з легким переходом #c6f43c → #b6e82a (акцент програми; рішення власника
 * 2026-12-03: «скрізь заміни помаранчевий на акцентний зелений»; до того — помаранчевий #f97316 → #f7632c з білою «E»),
 * без окантовки, і майже чорна «E» (#0c0c0d, як текст на салатових кнопках) лініями із заокругленими кінцями.
 * Той самий — у favicon, на робочому столі, у панелі завдань, у треї й в установнику (scripts/make-icon.cjs, make-splash.cjs).
 * Розмір — класом (напр. size-8).
 */
export function AppLogo({ className }) {
  const id = useId()
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('shrink-0', className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c6f43c" />
          <stop offset="1" stopColor="#b6e82a" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13" fill="none" stroke="#0c0c0d" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}
