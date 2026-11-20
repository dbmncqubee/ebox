import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — колір тексту на тлі сторінки навпаки (bg-foreground); tone="warning" — жовтий текст (тривога: «Закінчується»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-2xl px-3 text-sm font-medium whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0'
export const PILL_ON = 'bg-primary text-primary-foreground'
// невибрана — як кнопки: «тон + об’єм» (--btn-bg, --lift), при наведенні щільніше й з розмиттям (рішення власника 2026-11-20)
export const PILL_OFF = 'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground data-[state=open]:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]'

export function Pill({ selected = false, tone, className, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={props.role ? undefined : selected}
      className={cn(PILL, selected ? PILL_ON : PILL_OFF, !selected && tone === 'warning' && 'text-amber-600 dark:text-amber-400', className)}
      {...props}
    >
      {children}
    </button>
  )
}

/**
 * Ряд «пігулок» через 8px. Не вміщається — гортається вбік, правий край м’яко зникає (останню видно повністю,
 * коли догорнули до кінця). wrap — переносити рядками (у вікні, де ширина відома).
 */
export function PillRow({ label, wrap = false, className, children, ...props }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex min-w-0 gap-2',
        wrap ? 'flex-wrap' : 'no-scrollbar overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}
