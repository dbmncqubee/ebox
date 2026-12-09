import { useId } from 'react'

import { cn } from '@/lib/utils'

/**
 * Значок EBox — «вихованець» програми (власник 2026-12-09: «оставь обязательно этого чувачка, будет как питомец программы»;
 * вибрав варіант A — «як у відео»): заокруглений квадрат з легким переходом «Бриз» #4cc3ff → #2b63f0, два білі ока з темними
 * зіницями (дивляться трохи вправо-вниз) і біла усмішка. До 2026-12-09 — біла «E».
 * Той самий — у favicon, на робочому столі, у панелі завдань, у треї, в установнику й у листах
 * (public/favicon.svg, electron/*.html, scripts/make-icon.cjs, make-splash.cjs).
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
      <ellipse cx="11.26" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff" />
      <ellipse cx="21.33" cy="13.63" rx="3.26" ry="4.15" fill="#ffffff" />
      <circle cx="12.15" cy="14.52" r="1.78" fill="#0b1a3a" />
      <circle cx="22.22" cy="14.52" r="1.78" fill="#0b1a3a" />
      <path d="M11.26 21.93Q16.3 26.07 21.33 21.93" fill="none" stroke="#ffffff" strokeWidth="1.78" strokeLinecap="round" />
    </svg>
  )
}
