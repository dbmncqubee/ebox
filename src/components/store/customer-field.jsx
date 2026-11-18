import { useId } from 'react'
import { Gift, UserPlus, X } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCustomers } from '@/hooks/use-customers'
import { customerName, findCustomer, formatPhone, isFullPhone, phoneDigits, phoneLabel } from '@/lib/customers'
import { initials } from '@/lib/user-name'
import { cn } from '@/lib/utils'

const bonusFormat = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const formatBonus = (value) => bonusFormat.format(value ?? 0)

/** Стан покупця в кошику: { digits, full, customer (знайдений) | null, isNew }. */
export function useCartCustomer(network, draft) {
  const customers = useCustomers()
  const digits = phoneDigits(draft.phone)
  const full = isFullPhone(digits)
  const customer = full ? findCustomer(customers, network.id, digits) : null
  return { digits, full, customer, isNew: full && !customer }
}

/**
 * Цифри номера з того, що ввели після «+38»: вставили з кодом країни («+380…», «380…») — без нього;
 * номер в Україні після +38 завжди починається з 0 — першою набрали іншу цифру, 0 ставимо самі.
 */
function parsePhone(text) {
  let digits = phoneDigits(text)
  if (digits && !digits.startsWith('0')) digits = `0${digits}`.slice(0, 10)
  return digits
}

/**
 * Покупець у нижньому блоці кошика. «Номер телефону»: ОДНЕ поле 40px (як на прикладі) —
 * «+38» — постійна частина поля, курсор після неї (набір із 0), далі «067 123 45 67»;
 * ✕ праворуч усередині (очистити), коли щось введено.
 * disabled — немає відкритої зміни (або кошик порожній): поле недоступне, як увесь низ кошика.
 * Номер повний і покупець є → картка (рамка, по боках 16px, зверху/знизу 12px): кружок з
 * ініціалами 40px → ім’я і телефон → бонуси праворуч («+N бонусів» за чек — унизу кошика,
 * від суми до сплати). Немає → «Новий покупець» і поля «Ім’я» → «Прізвище (необов’язково)»; покупця
 * буде створено під час оплати. Усе через 16px.
 */
export function CustomerField({ network, draft, onChange, disabled = false, canCreate = true }) {
  const id = useId()
  const { full, customer, isNew } = useCartCustomer(network, draft)

  return (
    <section aria-label="Покупець" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-phone`}>Номер телефону</Label>
        {/* поле — рядок flex: «+38» і номер одним шрифтом і розміром, на одній лінії по центру висоти 40px */}
        <div
          className={cn(
            'bg-control flex h-10 pointer-coarse:h-11 items-center rounded-lg transition-[box-shadow] focus-within:ring-2 focus-within:ring-ring',
            disabled && 'pointer-events-none opacity-50'
          )}
        >
          {/* «+38» — постійна частина поля перед курсором: набір починається з 0 */}
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 pr-1.5 pl-3 text-base leading-6 tabular-nums md:text-sm md:leading-5',
              draft.phone && !disabled ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            +38
          </span>
          <input
            id={`${id}-phone`}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="067 123 45 67"
            value={formatPhone(draft.phone)}
            disabled={disabled}
            onChange={(event) => onChange({ phone: parsePhone(event.target.value) })}
            className={cn(
              'h-full min-w-0 flex-1 bg-transparent p-0 text-base leading-6 tabular-nums outline-none placeholder:text-muted-foreground md:text-sm md:leading-5',
              !draft.phone && 'pr-3'
            )}
          />
          {draft.phone && !disabled && (
            <button
              type="button"
              aria-label="Очистити номер"
              onClick={() => onChange({ phone: '', firstName: '', lastName: '' })}
              className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {full && customer && (
        <div className="flex items-center gap-4 surface rounded-2xl px-4 py-3">
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
            aria-hidden="true"
          >
            {initials(customerName(customer))}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate text-sm font-medium">{customerName(customer)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{phoneLabel(customer.phone)}</span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
              <Gift className="size-4 text-muted-foreground" aria-hidden="true" />
              {formatBonus(customer.bonus)}
            </span>
          </div>
        </div>
      )}

      {/* немає такого покупця, а створювати не можна — просто продаж без покупця */}
      {isNew && !canCreate && <p className="text-sm text-muted-foreground">Покупця з таким номером немає</p>}

      {isNew && canCreate && (
        <div className="flex flex-col gap-4 surface rounded-2xl px-4 py-3">
          <div className="flex min-h-10 items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-sm font-medium">
              <UserPlus className="size-4 text-muted-foreground" aria-hidden="true" />
              Новий покупець
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-first`}>Ім’я</Label>
            <Input
              id={`${id}-first`}
              value={draft.firstName}
              disabled={disabled}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => onChange({ firstName: event.target.value })}
              className="h-10"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-last`}>
              <span>
                Прізвище <span className="font-normal text-muted-foreground">(необов’язково)</span>
              </span>
            </Label>
            <Input
              id={`${id}-last`}
              value={draft.lastName}
              disabled={disabled}
              maxLength={60}
              autoComplete="off"
              onChange={(event) => onChange({ lastName: event.target.value })}
              className="h-10"
            />
          </div>
        </div>
      )}
    </section>
  )
}
