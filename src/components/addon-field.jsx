import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

/*
 * Поле з вбудованим блоком праворуч (ціна + валюта, кількість + одиниця…) — ОДИН компонент
 * для всіх таких полів, і поле — ОДНЕ ЦІЛЕ: спільна рамка 40px, праворуч усередині — вибір
 * («₴ UAH ⌄», «шт ⌄») БЕЗ своєї рамки й фону (не видно окремої кнопки), текст рівно по центру;
 * або просто знак («₴», «%»), або дія («Скопіювати») — так само без рамки. Фокус підсвічує всю
 * рамку; список відкривається під полем на всю його ширину.
 *
 * <AddonField>
 *   <AddonInput {...fieldProps} {...register('price')} />
 *   <AddonSelect label="Валюта" value={…} onValueChange={…} options={[{ value, label, symbol? }]} />
 * </AddonField>
 */

// праворуч усередині того ж поля, без лінії-розділювача: поле — одне ціле
const ADDON = 'shrink-0'

// лише малі літери (шт, кг, уп, м²) — їхні гліфи нижчі за рядок: такі підписи піднімаємо на 2px
// (знак валюти чи відсотка поруч не заважає: «₴ за од.» — теж малі літери)
const isLowercase = (text) =>
  typeof text === 'string' && /[a-zа-яіїєґ]/u.test(text) && /^[a-zа-яіїєґ².\s₴%]+$/u.test(text.trim())
const LIFT = '-translate-y-0.5'

export function AddonField({ className, ...props }) {
  return (
    <div
      data-addon-field=""
      className={cn(
        'bg-gs-bg shadow-gs-border relative flex h-9 w-full min-w-0 items-stretch overflow-hidden rounded-md transition-[color,box-shadow] focus-within:shadow-gs-input-focus has-[[aria-invalid=true]]:ring-2 has-[[aria-invalid=true]]:ring-destructive',
        className
      )}
      {...props}
    />
  )
}

export function AddonInput({ className, ...props }) {
  return (
    <Input
      className={cn(
        'h-full min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none hover:shadow-none focus-visible:shadow-none focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent',
        className
      )}
      {...props}
    />
  )
}

/** Вибір праворуч у полі. options: [{ value, label, symbol? }]; mono — коди моноширинним шрифтом. */
export function AddonSelect({ ref, value, onValueChange, onBlur, label, options, mono = false }) {
  // список — на всю ширину поля (поле одне ціле), під ним
  const [width, setWidth] = useState(null)
  const triggerRef = useRef(null)
  // лише малі літери без знака (шт, кг, уп) — гліфи нижчі за рядок: піднімаємо на 2px, щоб стояли по центру
  const selected = options.find((option) => option.value === value)
  const lowercase = Boolean(selected) && selected.symbol === undefined && isLowercase(selected.label)
  const setRefs = (node) => {
    triggerRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }
  return (
    <Select
      value={value}
      onValueChange={onValueChange}
      onOpenChange={(open) => open && setWidth(triggerRef.current?.closest('[data-addon-field]')?.offsetWidth ?? null)}
    >
      <SelectTrigger
        ref={setRefs}
        onBlur={onBlur}
        aria-label={label}
        className={cn(
          ADDON,
          // без своєї рамки й фону — поле одне ціле; як «Скопіювати»: сірий текст → при наведенні контрастніший
          // на всю висоту поля (40px), щоб стрілка й текст стояли по центру (сам SelectTrigger — 36px)
          'h-full data-[size=default]:h-full w-auto max-w-[45%] gap-1 rounded-none border-0 bg-transparent pr-3 pl-2 leading-none text-muted-foreground shadow-none hover:shadow-none focus-visible:shadow-none transition-colors hover:bg-transparent hover:text-foreground focus-visible:ring-0 focus-visible:text-foreground data-[state=open]:text-foreground dark:bg-transparent dark:hover:bg-transparent [&_svg:not([class*=text-])]:text-current',
          // знак → код 4px; код обрізається, якщо довгий
          '*:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:gap-1 *:data-[slot=select-value]:*:w-auto *:data-[slot=select-value]:leading-none',
          mono && 'font-mono',
          // малі літери (шт, кг, за од.) — на 1px вище: їхні гліфи нижчі за рядок
          lowercase && '*:data-[slot=select-value]:-translate-y-px'
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="end"
        sideOffset={6}
        className="w-auto min-w-(--radix-select-trigger-width)"
        style={width ? { width } : undefined}
      >
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} className={mono ? 'font-mono' : undefined}>
            {/* знак (₴, $, €, ₿…) → код, 8px; у списку знак у колонці 20px — коди в стовпчик */}
            {option.symbol !== undefined && (
              <span aria-hidden="true" className="w-5 shrink-0 text-center font-sans">
                {option.symbol}
              </span>
            )}
            <span className="truncate">{option.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * Дія всередині поля праворуч («Скопіювати») — як вибір валюти: БЕЗ своєї рамки й фону
 * (поле одне ціле), сірий текст → при наведенні темніший. На телефоні — лише іконка.
 */
export function AddonButton({ className, ...props }) {
  return (
    <Button
      type="button"
      variant="bare"
      className={cn(
        ADDON,
        'h-full gap-1.5 rounded-none border-0 bg-transparent pr-3 pl-2 text-muted-foreground shadow-none hover:shadow-none focus-visible:shadow-none hover:bg-transparent hover:text-foreground focus-visible:ring-0 focus-visible:text-foreground dark:hover:bg-transparent',
        className
      )}
      {...props}
    />
  )
}

/** Незмінний блок праворуч (наприклад, «₴», коли в мережі немає інших валют). */
export function AddonText({ className, children, ...props }) {
  return (
    <span
      className={cn(ADDON, 'flex items-center justify-end pr-3 pl-2 text-sm leading-none text-muted-foreground', className)}
      {...props}
    >
      {/* малі літери (шт, кг) — вище, по центру; знаки (₴, %) і так на лінії числа */}
      {isLowercase(children) ? <span className={LIFT}>{children}</span> : children}
    </span>
  )
}
