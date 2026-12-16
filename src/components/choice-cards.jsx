import { useId, useRef } from 'react'

import { cn } from '@/lib/utils'

/**
 * Вибір одного з кількох — картками з поясненням (власник 2026-12-10, «Ключ касира» варіант B, потім: «такой самый элемент для
 * режима работы кассы … найти такие элементы и замени кроме … мгновенных»). Для налаштувань, де від вибору щось залежить
 * (режим каси, що бачить працівник, графік); швидкі перемикачі в роботі (оплата, ширина стрічки, Wi-Fi / USB) — Segmented.
 *
 *   options — [{ value, label, description?, disabled? }]; label — назва групи для читачів екрана (видима назва — зверху, як у
 *   полів: передайте labelledBy з її id). Картка — рамка 1px, 12px усередині, кружок по центру; вибрана — синя рамка й тло.
 *   Стрілки ↑↓ — сусідня картка (як у звичайних перемикачів).
 *   title / hint — назва над картками й пояснення під ними (як у SettingRow: 8px), коли картки стоять не в SettingRow;
 *   instant — вибір діє одразу (шторка каси на телефоні): натиснути можна й вибрану, а стрілки лише переводять фокус.
 *   describedBy — id пояснення групи (SettingRow передає сам). Вимкнена група лишається в порядку Tab (aria-disabled).
 */
export function ChoiceCards({ title, hint, tone, ...props }) {
  const id = useId()
  if (!title) return <ChoiceGroup {...props} />
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span id={`${id}-title`} className="flex min-h-6 items-center text-sm font-medium break-words">
        {title}
      </span>
      <ChoiceGroup {...props} labelledBy={`${id}-title`} describedBy={hint ? `${id}-hint` : props.describedBy} />
      {hint && (
        <span id={`${id}-hint`} className={cn("max-w-[42rem] text-xs", tone === "warning" ? "text-gs-amber-fg" : "text-muted-foreground")}>
          {hint}
        </span>
      )}
    </div>
  )
}

function ChoiceGroup({ label, labelledBy, describedBy, options, value, onChange, disabled = false, instant = false, className }) {
  const id = useId()
  const refs = useRef([])
  const enabled = options.map((o) => !disabled && !o.disabled)
  const pick = (index) => {
    const option = options[index]
    if (!enabled[index] || (option.value === value && !instant)) return
    onChange(option.value)
  }
  const onKeyDown = (event, index) => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    for (let i = 1; i < options.length; i += 1) {
      const next = (index + step * i + options.length) % options.length
      if (enabled[next]) {
        refs.current[next]?.focus()
        if (!instant) pick(next)
        return
      }
    }
  }
  const current = options.findIndex((o) => o.value === value)
  // вимкнена група теж досяжна Tab-ом: фокус на вибраній чи першій картці
  const focusable = current >= 0 && (enabled[current] || disabled) ? current : disabled ? 0 : enabled.indexOf(true)

  return (
    <div role="radiogroup" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} aria-describedby={describedBy} aria-disabled={disabled || undefined} className={cn('flex w-full flex-col gap-3', className)}>
      {options.map((o, index) => {
        const active = index === current
        const off = !enabled[index]
        const descId = o.description ? `${id}-${index}` : undefined
        return (
          <button
            key={String(o.value)}
            ref={(el) => (refs.current[index] = el)}
            type="button"
            role="radio"
            aria-checked={active}
            aria-disabled={off || undefined}
            aria-describedby={descId}
            tabIndex={index === focusable ? 0 : -1}
            onClick={() => pick(index)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              'flex min-h-10 w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
              active ? 'border-gs-accent bg-gs-a100' : 'border-gs-line',
              !active && !off && 'hover:bg-gs-100',
              // рамка лишається суцільною — тьмяніє лише вміст
              off && 'cursor-not-allowed [&>*]:opacity-50'
            )}
          >
            <span aria-hidden="true" className={cn('grid size-4 shrink-0 place-items-center rounded-full border', active ? 'border-gs-accent bg-gs-accent' : 'border-gs-900')}>
              {active && <span className="size-1.5 rounded-full bg-white" />}
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-medium">{o.label}</span>
              {o.description && (
                <span id={descId} aria-hidden="true" className="text-xs text-muted-foreground">
                  {o.description}
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
