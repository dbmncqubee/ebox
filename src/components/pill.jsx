import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — колір тексту на тлі сторінки навпаки (bg-foreground); tone="warning" — жовтий текст (тривога: «Закінчується»),
 * tone="danger" — червоний («Немає»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0'
// вигляд «1 · Чіткі групи» (рішення власника 2026-12-03): невибрана — ледь помітне тло, при наведенні щільніше; вибрана — навпаки
// до сторінки (тло кольору тексту), видно здалеку
// «як purecss» (2026-12-03): вибрана — салатова з чорним текстом; невибрана — лінія краю, при наведенні ледь помітне тло
export const PILL_ON = 'bg-gs-accent text-gs-accent-fg'
// без окантовки (власник 2026-12-03) — м’яке тло, при наведенні щільніше
export const PILL_OFF = 'bg-gs-a200 text-gs-1000 hover:bg-gs-a400 aria-expanded:bg-gs-a400 data-[state=open]:bg-gs-a400'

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
