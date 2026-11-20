import { cn } from '@/lib/utils'

/**
 * Значок EBox — з першої програми (Documents\ebox): темний заокруглений квадрат #171717 (тонкий світлий край — видно й на темному тлі)
 * і біла «E» лініями із заокругленими кінцями. Той самий — у favicon, на робочому столі,
 * у панелі завдань і в треї. Розмір — класом (напр. size-8).
 */
export function AppLogo({ className }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="32" height="32" rx="9" fill="#171717" />
      <rect x=".3" y=".3" width="31.4" height="31.4" rx="8.7" fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth=".6" />
      <path
        d="M11.5 9.5h9M11.5 16h7M11.5 22.5h9M11.5 9.5v13"
        fill="none"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  )
}
