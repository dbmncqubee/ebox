import { cn } from '@/lib/utils'

/**
 * Лічильник сповіщень — червоний кружечок із числом (від 20px, 99+), для диктора — «сповіщень: N».
 * Нуль — нічого не показуємо. dot — лише крапка (компактна ліва панель, на іконці).
 */
export function CountBadge({ count, dot = false, className }) {
  if (!count) return null
  if (dot) {
    return (
      <span className={cn('absolute -top-0.5 -right-0.5 size-2 rounded-full bg-destructive ring-2 ring-sidebar', className)}>
        <span className="sr-only">сповіщень: {count}</span>
      </span>
    )
  }
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-white tabular-nums',
        className
      )}
    >
      <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
      <span className="sr-only">сповіщень: {count}</span>
    </span>
  )
}
