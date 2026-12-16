import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FIELD_BUTTON } from '@/components/field-button'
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
        'bg-gs-field hover:bg-gs-field-hover has-[:focus-visible]:bg-gs-field-hover has-[[data-state=open]]:bg-gs-field-hover relative flex h-10 w-full min-w-0 items-stretch overflow-hidden rounded-ctl transition-[color,box-shadow,background-color] has-[[aria-invalid=true]]:ring-2 has-[[aria-invalid=true]]:ring-destructive has-[[aria-invalid=true]]:bg-destructive/10',
        className
      )}
      {...props}
    />
  )
}

// тло й підсвічування при наведенні — лише в рамки AddonField: поле й кнопка в ньому світлішають разом, одним тоном
export function AddonInput({ className, ...props }) {
  return (
    <Input
      className={cn(
        'h-full min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none hover:bg-transparent hover:shadow-none focus-visible:shadow-none focus-visible:ring-0 focus-visible:bg-transparent aria-invalid:ring-0 aria-invalid:bg-transparent dark:bg-transparent dark:aria-invalid:bg-transparent',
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
          'h-full data-[size=default]:h-full w-auto max-w-[45%] gap-1 rounded-none border-0 bg-transparent pr-3 pl-2 leading-none text-muted-foreground shadow-none hover:shadow-none focus-visible:shadow-none transition-colors hover:bg-transparent hover:text-foreground focus-visible:bg-transparent data-[state=open]:bg-transparent focus-visible:ring-0 focus-visible:text-foreground data-[state=open]:text-foreground dark:bg-transparent dark:hover:bg-transparent [&_svg:not([class*=text-])]:text-current',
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
 * Дія всередині поля праворуч («Копіювати», камера, ×) — кнопка в полі (components/field-button): 32px заввишки, від країв поля
 * 4px згори, знизу й справа; без рамки, тло лише при наведенні. Лише значок — квадрат 32×32; зі словом — поле 6px з боків.
 */
export function AddonButton({ className, ...props }) {
  return (
    <Button
      type="button"
      variant="bare"
      // size="icon": без нього кнопка бере звичайний розмір (min-h-10, поля 16px) і виходить 48×40 замість 32×32
      size="icon"
      className={cn(
        FIELD_BUTTON,
        'mr-1 w-auto min-w-8 gap-1.5 self-center border-0 bg-transparent shadow-none has-[>span]:px-1.5 hover:shadow-none focus-visible:shadow-none focus-visible:ring-0 focus-visible:text-foreground',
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
