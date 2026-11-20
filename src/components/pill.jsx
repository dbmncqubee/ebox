import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — колір тексту на тлі сторінки навпаки (bg-foreground); tone="warning" — жовтий текст (тривога: «Закінчується»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-medium whitespace-nowrap tabular-nums outline-none transition-[filter,background-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 pointer-coarse:h-11 [&_svg]:size-4 [&_svg]:shrink-0'
export const PILL_ON = 'border border-foreground bg-foreground font-semibold text-background'
// невибрана — як кнопки: у спокої ні тла, ні окантовки; при наведенні окантовка й напівпрозоре тло з розмиттям (рішення власника 2026-11-20)
export const PILL_OFF = 'border border-transparent hover:border-foreground/15 hover:bg-control/60 hover:backdrop-blur-md'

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
