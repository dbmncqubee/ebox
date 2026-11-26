import { useId } from 'react'

import { Hint } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/*
 * Перемикач-сегменти — ОДИН вигляд для всіх виборів кнопками (як «Готівка / Картка / Змішана»
 * у кошику): смуга 40px без рамки (тло на тон світліше за блок, заокруглення 12px), поле 4px з усіх боків;
 * пункт на всю висоту (32px, заокруглення 8px): іконка (16px) → назва через 8px, 14px, напівжирний, сірий;
 * наведення — темніший текст; вибраний — тло сторінки й основний колір тексту, БЕЗ тіні (тінь знизу робила
 * нижнє поле на вигляд іншим); недоступний — напівпрозорий. Рамка фокуса — всередину.
 */
export const SEGMENT_ITEM =
  'relative inline-flex min-h-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-transparent px-2.5 py-0 text-sm font-medium whitespace-nowrap text-foreground/60 tabular-nums transition-all hover:text-foreground dark:hover:text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4'
// вибраний — об’ємний, як кнопка (рішення власника 2026-11-20): щільна підкладка, відблиск і тінь
export const SEGMENT_ACTIVE = 'bg-background text-foreground dark:bg-input/30 dark:text-foreground'
// смуга — «втиснута» (тінь усередині згори)
export const SEGMENT_TRACK = 'bg-muted text-muted-foreground'
// смуга з полем: 32px, «пігулка», 3px з усіх боків — однакова для всіх перемикачів-сегментів
export const SEGMENT_BAR = 'h-8 items-stretch gap-1 rounded-full p-1 bg-muted text-muted-foreground'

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
      aria-labelledby={`${id}-label`}
      className={cn(
        // смуга — 32px, як усі поля; пункти всередині — 24px, як «пігулки» значень у полі ознак (рішення власника 2026-11-21),
        // поле 4px з усіх боків (кратне 4 — рівно на масштабі 125 %),
        // тож тло вибраного рівне згори й знизу (рішення власника 2026-11-20). Смуга й пункт — «пігулки» зі спільним центром.
        SEGMENT_TRACK,
        'h-8 max-w-full items-stretch gap-1 rounded-full p-1', // між кнопками — стільки ж, скільки від краю (власник 2026-11-26)
        stretch ? 'grid w-full' : 'inline-flex w-fit',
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
            className={cn(SEGMENT_ITEM, active && SEGMENT_ACTIVE)}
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
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', !stretch && 'items-start', showLabel && className)}>
      {/* підпис — як Label полів (text-sm, рядок 14px): у парі «поле + перемикач» обидва на одному рівні */}
      <span id={`${id}-label`} className={showLabel ? 'text-sm leading-none font-medium' : 'sr-only'}>
        {label}
      </span>
      {group}
    </div>
  )
}
