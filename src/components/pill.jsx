import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — салатова (акцент), невибрана — на світло-сірому тлі; tone="warning" — жовтий текст (тривога: «Закінчується»),
 * tone="danger" — червоний («Немає»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-ctl px-4 text-sm font-semibold whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0'
// «як purecss» (2026-12-03): вибрана — салатова з чорним текстом
export const PILL_ON = 'bg-gs-accent text-gs-accent-fg'
// невибрана — як кнопка з текстом: світло-сіре тло вже в спокої (власник 2026-12-17: «кнопка удаление и остатки без фона… исправляем»)
export const PILL_OFF = 'bg-gs-a200 text-gs-1000 hover:bg-gs-a400 focus-visible:bg-gs-a400 aria-expanded:bg-gs-a400 data-[state=open]:bg-gs-a400'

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
 * коли догорнули до кінця); поля 4px — щоб прокрутка не обрізала рамку фокуса. wrap — переносити рядками (у вікні, де ширина відома).
 */
export function PillRow({ label, wrap = false, className, children, ...props }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex min-w-0 gap-3',
        wrap ? 'flex-wrap' : 'no-scrollbar -m-1 overflow-x-auto p-1 pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}
