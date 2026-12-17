import { useEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

/**
 * «Пігулка» — фільтр або швидкий вибір (DESIGN.md, «Пігулки»): 40px і заокруглення 12px — як кнопки (сенсорний екран — 44px), 14px.
 * Вибрана — салатова (акцент), невибрана — без тла, тло при наведенні; tone="warning" — жовтий текст (тривога: «Закінчується»),
 * tone="danger" — червоний («Немає»).
 * Роль задає той, хто викликає: aria-pressed (перемикач, за замовчуванням) або role="radio" + aria-checked.
 */
export const PILL =
  'inline-flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-ctl px-4 text-sm font-semibold whitespace-nowrap tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0'
// «як purecss» (2026-12-03): вибрана — салатова з чорним текстом
export const PILL_ON = 'bg-gs-accent text-gs-accent-fg'
// невибрана — без тла, тло лише при наведенні й натисканні, як усі кнопки (власник 2026-12-17: «удали фон со всех кнопок кроме акцентных»)
export const PILL_OFF = 'bg-transparent text-gs-1000 hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200 aria-expanded:bg-gs-a200 data-[state=open]:bg-gs-a200'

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
 * Ряд «пігулок» через 12px. Не вміщається — гортається вбік, правий край м’яко зникає (останню видно повністю,
 * коли догорнули до кінця); поля 4px — щоб прокрутка не обрізала рамку фокуса. ПК (з lg) — переносяться рядками: мишею вбік не
 * гортають, а коли праворуч відкрито панель, місця менше (власник 2026-12-17: «чтобы все вмещалось»). wrap — рядками завжди (вікно);
 * oneRow — завжди один ряд (групи товарів: їх буває десятки, рядки посунули б таблицю вниз).
 */
export function PillRow({ label, wrap = false, oneRow = false, className, children, ...props }) {
  const ref = useRef(null)
  const shown = useRef(null)
  // вибрана «пігулка» за краєм (телефон) — ряд одразу догорнуто до неї; сторінка при цьому не рухається
  useEffect(() => {
    const row = ref.current
    const on = row?.querySelector('[aria-pressed="true"]')
    // лише коли вибрали іншу: ряд, який людина гортає сама, не смикається назад
    if (!on || shown.current === on) return
    shown.current = on
    if (row.scrollWidth <= row.clientWidth) return
    const a = row.getBoundingClientRect()
    const b = on.getBoundingClientRect()
    if (b.right > a.right - 24) row.scrollLeft += b.right - a.right + 24
    else if (b.left < a.left) row.scrollLeft += b.left - a.left - 4
  })
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      className={cn(
        'flex min-w-0 gap-3',
        wrap ? 'flex-wrap' : !oneRow && 'lg:flex-wrap lg:overflow-visible lg:pr-1 lg:[mask-image:none]',
        !wrap && 'no-scrollbar -m-1 overflow-x-auto p-1 pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}
