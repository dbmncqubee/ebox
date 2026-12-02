import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — колір тексту на тлі сторінки навпаки (bg-foreground); tone="warning" — жовтий текст (тривога: «Закінчується»),
 * tone="danger" — червоний («Немає»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0'
export const PILL_ON = 'bg-gs-a200 text-gs-1000'
// невибрана — як кнопки: «тон + об’єм» (--btn-bg, --lift), при наведенні щільніше й з розмиттям (рішення власника 2026-11-20)
export const PILL_OFF = 'text-gs-900 hover:bg-gs-a100 hover:text-gs-1000 aria-expanded:bg-gs-a100 data-[state=open]:bg-gs-a100'

export function Pill({ selected = false, tone, className, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={props.role ? undefined : selected}
      className={cn(PILL, selected ? PILL_ON : PILL_OFF, !selected && tone === 'warning' && 'text-gs-amber-fg', !selected && tone === 'danger' && 'text-destructive', className)}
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
        'flex min-w-0 gap-3',
        wrap ? 'flex-wrap' : 'no-scrollbar overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}
