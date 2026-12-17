import { useId } from 'react'

import { Hint } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/*
 * Перемикач — «пігулки» (власник 2026-12-11, варіант B: «для елементів варіант Б»): окремі кнопки 40px, повністю заокруглені,
 * між ними 12px, без спільної смуги. Невибрана — без тла й рамки, тло лише при наведенні, як усі кнопки (власник 2026-12-17:
 * «удали фон со всех кнопок кроме акцентных»); вибрана — залита акцентом, білий текст. Іконка 16px → назва через 8px.
 * Недоступна — напівпрозора; рамка фокуса — назовні.
 */
export const SEGMENT_ITEM =
  'inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-full px-3 text-sm max-sm:px-2 font-semibold whitespace-nowrap tabular-nums transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4'
/** Невибрана пігулка: без тла в спокої — як усі кнопки. */
export const SEGMENT_IDLE = 'bg-transparent text-gs-1000 hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200'
/** Вибрана пігулка — акцентом. */
export const SEGMENT_PICKED = 'accent-fill'
/** Ряд пігулок: 12px між ними. */
export const SEGMENT_BAR = 'gap-3'

/**
 * options — [{ value, label, icon? }]; label — назва групи (видима над перемикачем, якщо
 * showLabel, інакше лише для читачів екрана); stretch — на всю ширину, пункти порівну
 * (інакше — за вмістом). iconOnly — пункти лише значками (назва — у підказці й для читачів екрана).
 * Підпис → перемикач 8px.
 */
export function Segmented({
  label,
  showLabel = false,
  options,
  value,
  onChange,
  disabled = false,
  stretch = true,
  iconOnly = false,
  className,
}) {
  const id = useId()
  const group = (
    <div
      role="radiogroup"
      data-slot="segmented"
      aria-labelledby={`${id}-label`}
      className={cn(
        SEGMENT_BAR,
        stretch ? 'grid w-full' : 'inline-flex w-fit max-w-full flex-wrap',
        !showLabel && className
      )}
      style={stretch ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((option) => {
        const Icon = option.icon
        const active = value === option.value
        const item = (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={iconOnly ? option.label : undefined}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(SEGMENT_ITEM, active ? SEGMENT_PICKED : SEGMENT_IDLE, iconOnly && 'px-0')}
          >
            {Icon && <Icon aria-hidden="true" />}
            {!iconOnly && <span className="truncate">{option.label}</span>}
          </button>
        )
        return iconOnly ? (
          <Hint key={String(option.value)} label={option.label}>
            {item}
          </Hint>
        ) : (
          item
        )
      })}
    </div>
  )
  if (showLabel) {
    // з видимою назвою — назва НАД сегментами, як у полів форми (власник 2026-12-09, A1: «сперва текст … а низу поле»)
    return (
      <div className={cn('min-w-0', className)}>
        <div className={cn('flex min-w-0 flex-col gap-2', !stretch && 'items-start')}>
          <span id={`${id}-label`} className="text-sm leading-none font-medium text-gs-1000">
            {label}
          </span>
          <div className="flex min-w-0">{group}</div>
        </div>
      </div>
    )
  }
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', !stretch && 'items-start')}>
      <span id={`${id}-label`} className="sr-only">
        {label}
      </span>
      {group}
    </div>
  )
}
