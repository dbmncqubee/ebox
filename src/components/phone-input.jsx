import { useState } from 'react'
import { X } from 'lucide-react'

import { formatPhone, phoneDigits } from '@/lib/customers'
import { cn } from '@/lib/utils'
import { FIELD_BUTTON } from '@/components/field-button'

/**
 * Цифри номера з того, що ввели після «+38»: вставили з кодом країни («+380…», «380…») — без нього;
 * номер в Україні після +38 завжди починається з 0 — першою набрали іншу цифру, 0 ставимо самі.
 */
export function parsePhone(text) {
  let digits = phoneDigits(text)
  if (digits && !digits.startsWith('0')) digits = `0${digits}`.slice(0, 10)
  return digits
}

/** Текст поля → цифри: «+38» на початку (чи те, що від нього лишилось після стирання) — не частина номера. */
export function phoneFromField(text) {
  const t = String(text ?? '')
  return parsePhone(t.includes('+38') ? t.replace('+38', '') : t.replace(/^\s*\+?3?8?/, ''))
}

/**
 * Поле «Номер телефону» (DESIGN.md): ОДНЕ поле 40px — «+38» постійна частина перед курсором і номер «067 123 45 67».
 * «+38» — у самому полі, ОДНИМ рядком тексту з номером (власник 2026-12-03: окремим написом поруч він на масштабі 125 %
 * ставав на пів пікселя вище й малювався інакше — «різний шрифт і на різних рівнях»). Порожнє поле — підказка
 * «+38 067 123 45 67»; у фокусі — «+38 » і курсор після нього. ✕ праворуч усередині, коли щось введено
 * (onClear, інакше — очистити поле). value — 10 цифр без «+38»; onChange(цифри).
 * prefixed — «+38» у полі завжди, і порожньому (кошик, власник 2026-12-03: «сразу +38»), без підказки номера.
 */
export function PhoneInput({ id, value, onChange, onClear, disabled = false, invalid = false, prefixed = false, onFocus, onBlur, ...props }) {
  const [focused, setFocused] = useState(false)
  const text = value ? `+38 ${formatPhone(value)}` : (focused && !disabled) || prefixed ? '+38 ' : ''
  return (
    <div
      data-slot="phone-input"
      className={cn(
        'bg-gs-field hover:bg-gs-field-hover has-[:focus-visible]:bg-gs-field-hover flex h-10 items-center rounded-ctl transition-[box-shadow,background-color]',
        invalid && 'ring-2 ring-destructive',
        disabled && 'pointer-events-none opacity-50'
      )}
    >
      <input
        id={id}
        type="tel"
        inputMode="tel"
        maxLength={20}
        autoComplete="off"
        placeholder={prefixed ? undefined : "+38 067 123 45 67"}
        value={text}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(phoneFromField(event.target.value))}
        onFocus={(event) => {
          setFocused(true)
          onFocus?.(event)
        }}
        // курсор не заходить у «+38» — він постійний
        onSelect={(event) => {
          const el = event.currentTarget
          if (el.selectionStart === el.selectionEnd && el.selectionStart < 4 && el.value.startsWith('+38 ')) el.setSelectionRange(4, 4)
        }}
        onBlur={(event) => {
          setFocused(false)
          onBlur?.(event)
        }}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent p-0 pl-3 text-base leading-6 tabular-nums outline-none placeholder:text-muted-foreground md:text-sm md:leading-5',
          !value && 'pr-3'
        )}
        {...props}
      />
      {value && !disabled && (
        <button
          type="button"
          aria-label="Очистити номер"
          onClick={() => (onClear ? onClear() : onChange(''))}
          className={cn(FIELD_BUTTON, 'mr-1 flex items-center justify-center outline-none focus-visible:outline-2 focus-visible:outline-gs-blue')}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
