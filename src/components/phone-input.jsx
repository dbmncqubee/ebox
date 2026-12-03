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

/**
 * Поле «Номер телефону» (DESIGN.md): ОДНЕ поле 40px — «+38» постійна частина перед курсором і номер «067 123 45 67»
 * одним шрифтом, розміром і висотою рядка; ✕ праворуч усередині, коли щось введено (onClear, інакше — очистити поле).
 * value — 10 цифр без «+38»; onChange(цифри).
 */
export function PhoneInput({ id, value, onChange, onClear, disabled = false, invalid = false, ...props }) {
  return (
    <div
      data-slot="phone-input"
      className={cn(
        'bg-gs-field hover:bg-gs-field-hover has-[:focus-visible]:bg-gs-field-hover flex h-10 items-center rounded-full transition-[box-shadow,background-color]',
        invalid && 'ring-2 ring-destructive/60',
        disabled && 'pointer-events-none opacity-50'
      )}
    >
      <span
        aria-hidden="true"
        className={cn('shrink-0 pr-1.5 pl-3 text-base leading-6 tabular-nums md:text-sm md:leading-5', value && !disabled ? 'text-foreground' : 'text-muted-foreground')}
      >
        +38
      </span>
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="off"
        placeholder="067 123 45 67"
        value={formatPhone(value)}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(parsePhone(event.target.value))}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent p-0 text-base leading-6 tabular-nums outline-none placeholder:text-muted-foreground md:text-sm md:leading-5',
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
