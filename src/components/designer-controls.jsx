import { useEffect, useState } from 'react'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Hint } from '@/components/ui/tooltip'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { SEGMENT_BAR, SEGMENT_IDLE, SEGMENT_ITEM, SEGMENT_PICKED } from '@/components/segmented'
import { cn } from '@/lib/utils'

/*
 * Налаштування елемента в конструкторах етикетки й чека — тими самими елементами, що й скрізь у програмі:
 * підпис → поле / смуга 8px, блоки через 8px.
 */

const fmt = (value) => String(Math.round(value * 100) / 100).replace('.', ',')
const toNumber = (text) => Number(String(text).replace(',', '.').trim())

/**
 * «Розмір шрифту, pt»: підпис → повзунок (на всю ширину) і поле з числом праворуч (96px), 8px.
 * Поле приймає будь-яке число в межах; поза межами — червона рамка й «Від … до …».
 */
export function SliderField({ id, label, unit, value, min, max, step = 1, onChange }) {
  const [text, setText] = useState(fmt(value))
  const [focused, setFocused] = useState(false)
  const shown = focused ? text : fmt(value)
  const parsed = toNumber(shown)
  const invalid = focused && (shown.trim() === '' || !Number.isFinite(parsed) || parsed < min || parsed > max)

  useEffect(() => {
    if (!focused) setText(fmt(value))
  }, [value, focused])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id} className={cn(invalid && 'text-destructive')}>
        {label}
      </Label>
      <div className="flex items-center gap-3">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="h-9 min-w-0 flex-1 cursor-pointer accent-primary"
        />
        <AddonField className="w-24 shrink-0">
          <AddonInput
            id={id}
            value={shown}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            className="text-right tabular-nums"
            onFocus={() => {
              setText(fmt(value))
              setFocused(true)
            }}
            onBlur={() => setFocused(false)}
            onChange={(event) => {
              setText(event.target.value)
              const next = toNumber(event.target.value)
              if (event.target.value.trim() !== '' && Number.isFinite(next) && next >= min && next <= max) onChange(next)
            }}
          />
          {unit && <AddonText>{unit}</AddonText>}
        </AddonField>
      </div>
      {invalid && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          Від {fmt(min)} до {fmt(max)}
        </p>
      )}
    </div>
  )
}

/**
 * «Стиль»: пігулки як у `Segmented` (40px, 8px між ними), але кожна кнопка вмикається окремо (жирний, великими
 * літерами, білим по чорному…); увімкнена — як вибрана пігулка. Кнопки лише значками, назва — у підказці.
 * items — [{ key, label, icon, pressed, onClick }]; stretch={false} — за вмістом (кнопки 40px).
 */
export function ToggleStrip({ label, items, stretch = true }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', !stretch && 'items-start')}>
      <span className="text-sm leading-none font-medium">{label}</span>
      <div
        role="toolbar"
        aria-label={label}
        data-slot="segmented"
        className={cn(SEGMENT_BAR, stretch ? 'grid w-full' : 'inline-flex w-fit')}
        style={stretch ? { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` } : undefined}
      >
        {items.map(({ key, label: name, icon: Icon, pressed, onClick }) => (
          <Hint key={key} label={name}>
            <button type="button" aria-label={name} aria-pressed={pressed} onClick={onClick} className={cn(SEGMENT_ITEM, pressed ? SEGMENT_PICKED : SEGMENT_IDLE, 'px-0')}>
              <Icon aria-hidden="true" />
            </button>
          </Hint>
        ))}
      </div>
    </div>
  )
}

/** Рядок «назва → перемикач» усередині картки (як `SwitchRow`, але без власних полів): 40px, натискається назва. */
export function SwitchLine({ id, label, checked, onChange }) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      <Label htmlFor={id} className="min-w-0 flex-1 cursor-pointer leading-snug">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}
