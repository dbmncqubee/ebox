import { useId } from 'react'

import { Hint } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/*
 * Перемикач-сегменти — ОДИН вигляд для всіх виборів кнопками (як «Готівка / Картка / Змішана»
 * у кошику): смуга 36px — напівпрозоре затемнення без рамки (видно на склі вікна й на блоці), поле 4px з усіх боків;
 * пункт на всю висоту (32px, заокруглення 8px): іконка (16px) → назва через 8px, 14px, напівжирний, сірий;
 * наведення — темніший текст; вибраний — щільне тло (світла: біле, темна: сіре) й основний колір тексту, без рамки й тіні (тінь знизу робила
 * нижнє поле на вигляд іншим); недоступний — напівпрозорий. Рамка фокуса — всередину.
 */
export const SEGMENT_ITEM =
  'relative inline-flex min-h-0 flex-1 items-center justify-center gap-1.5 rounded-sm border border-transparent px-3 py-0 text-sm font-semibold max-sm:px-2 max-sm:text-[0.8125rem] whitespace-nowrap text-gs-900 tabular-nums transition-all hover:text-gs-1000 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4'
// вибраний — щільне тло без рамки й тіні, основний колір тексту (рішення власника 2026-11-30, 2026-12-01); невибраний — сірий
export const SEGMENT_ACTIVE = 'bg-gs-seg-active text-gs-seg-active-fg shadow-[0_1px_2px_#0000001f] hover:text-gs-seg-active-fg'
// смуга — напівпрозоре затемнення без рамки: видно на будь-якому тлі (рішення власника 2026-12-01)
export const SEGMENT_TRACK = 'bg-gs-seg-track text-gs-900'
// смуга з полем: 36px, поле 4px з усіх боків і МІЖ кнопками теж 4px (рішення власника 2026-11-26) — однакова для всіх перемикачів-сегментів
export const SEGMENT_BAR = 'h-10 items-stretch gap-1 rounded-md p-1 bg-gs-seg-track text-gs-900'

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
        // смуга — 32px, як усі поля; пункти всередині — 24px, як «пігулки» значень у полі ознак (рішення власника 2026-11-21),
        // поле 4px з усіх боків (кратне 4 — рівно на масштабі 125 %),
        // тож тло вибраного рівне згори й знизу (рішення власника 2026-11-20). Смуга й пункт — «пігулки» зі спільним центром.
        SEGMENT_TRACK,
        // між кнопками — стільки ж, скільки від краю (4px)
        'h-10 max-w-full items-stretch gap-1 rounded-md p-1',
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
  if (showLabel) {
    // з видимою назвою — РЯДОК, як у налаштуваннях Claude (2026-12-04): назва ліворуч → сегменти праворуч (колонка 320px);
    // вузько (менше 576px: телефон, бокова панель) — назва над сегментами
    return (
      <div className={cn('@container min-w-0', className)}>
        <div className={cn('flex min-w-0 flex-col gap-2 @xl:flex-row @xl:items-center @xl:gap-8', !stretch && 'items-start')}>
          <span id={`${id}-label`} className="text-sm leading-none font-medium text-gs-900 @xl:flex-1 @xl:leading-5 @xl:text-gs-1000">
            {label}
          </span>
          <div className={cn('flex min-w-0', stretch ? '@xl:w-80' : '@xl:justify-end')}>{group}</div>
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
