import { useId } from 'react'
import { Gift, UserPlus } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/phone-input'
import { useCustomers } from '@/hooks/use-customers'
import { customerDiscountOf, customerName, findCustomer, isFullPhone, phoneDigits } from '@/lib/customers'
import { initials } from '@/lib/user-name'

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
 * Покупець у нижньому блоці кошика. «Номер телефону»: ОДНЕ поле 40px (як на прикладі) —
 * «+38» — постійна частина поля, курсор після неї (набір із 0), далі «067 123 45 67»;
 * ✕ праворуч усередині (очистити), коли щось введено.
 * disabled — немає відкритої зміни (або кошик порожній): поле недоступне, як увесь низ кошика.
 * Номер повний і покупець є → картка (рамка, 12px): ініціали 32px → ім’я і «Є серед покупців · знижка» → бонуси праворуч
 * (телефон — у полі; «+N бонусів» за чек — унизу кошика). Немає → така сама картка «Новий покупець» і поля «Ім’я» та
 * «Прізвище · необов’язково» (в один ряд, коли картка ширша за 24rem); покупця буде створено під час оплати.
 * У полі одразу «+38» (а не підказка — власник 2026-12-03: «сразу +38 а текст вверх над полем»), назва «Номер телефону» над ним.
 * compact (компактний кошик; зараз не вживається — власник повернув звичний кошик): знайдений
 * покупець — одним рядком тексту під полем: ім’я · знижка → бонуси і gain («+N» за цей чек) праворуч.
 * label / invalid / newTitle — для вікна «Відкласти кошик» («Телефон клієнта», помилка номера, «Новий клієнт»).
 */
export function CustomerField({ network, draft, onChange, disabled = false, canCreate = true, compact = false, gain = 0, label = 'Номер телефону', invalid = false, newTitle = 'Новий покупець' }) {
  const id = useId()
  const { full, customer, isNew } = useCartCustomer(network, draft)

  return (
    <section aria-label="Покупець" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-phone`} className={invalid ? 'text-destructive' : undefined}>
          {label}
        </Label>
        <PhoneInput id={`${id}-phone`} value={draft.phone} disabled={disabled} invalid={invalid || undefined} onChange={(phone) => onChange({ phone })} onClear={() => onChange({ phone: '', firstName: '', lastName: '' })} prefixed />
      </div>

      {full && customer && compact && (
        <p className="-mt-1 flex items-center gap-2 text-sm">
          <span className="min-w-0 truncate font-medium">
            {customerName(customer)}
            {customerDiscountOf(customer) > 0 && <span className="font-normal text-gs-green-fg"> · знижка {String(customerDiscountOf(customer)).replace('.', ',')}%</span>}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1 font-semibold tabular-nums">
            <Gift className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">Бонусів:</span>
            {formatBonus(customer.bonus)}
            {gain > 0 && (
              <span className="text-gs-green-fg">
                +{formatBonus(gain)}
                <span className="sr-only"> за цей чек</span>
              </span>
            )}
          </span>
        </p>
      )}

      {full && customer && !compact && (
        // знайдений клієнт — картка (власник 2026-12-04: «не красиво смотрится блок клиента… в стиле сайта»): рамка, 12px,
        // кружок з ініціалами 32px → ім’я, під ним «Є серед покупців · знижка N%» → бонуси праворуч; телефон — у полі вище
        <div className="flex items-center gap-3 rounded-xl bg-gs-bg p-3 shadow-gs-border">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
            aria-hidden="true"
          >
            {initials(customerName(customer))}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold">{customerName(customer)}</span>
            <span className="truncate text-xs text-muted-foreground">
              {customerDiscountOf(customer) > 0 ? (
                <>
                  Є серед покупців · <span className="text-gs-green-fg">знижка {String(customerDiscountOf(customer)).replace('.', ',')}%</span>
                </>
              ) : (
                'Є серед покупців'
              )}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end">
            <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
              <Gift className="size-4 text-muted-foreground" aria-hidden="true" />
              {formatBonus(customer.bonus)}
            </span>
            <span className="text-xs text-muted-foreground">бонусів</span>
          </span>
        </div>
      )}

      {/* немає такого покупця, а створювати не можна — просто продаж без покупця */}
      {isNew && !canCreate && <p className="text-sm text-muted-foreground">Покупця з таким номером немає</p>}

      {isNew && canCreate && (
        // новий клієнт — та сама картка: значок 32px і «Новий клієнт / Номера ще немає серед покупців» → «Ім’я» і «Прізвище»
        // в один ряд, коли картка ширша за 24rem (ПК — вікно й кошик), на телефоні — одне під одним
        <div className="@container flex flex-col gap-3 rounded-xl bg-gs-bg p-3 shadow-gs-border">
          <div className="flex items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gs-a100 text-muted-foreground" aria-hidden="true">
              <UserPlus className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-semibold">{newTitle}</span>
              <span className="text-xs text-muted-foreground">Номера ще немає серед покупців — додамо</span>
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${id}-first`}>Ім’я</Label>
              <Input
                id={`${id}-first`}
                value={draft.firstName}
                disabled={disabled}
                maxLength={60}
                autoComplete="off"
                onChange={(event) => onChange({ firstName: event.target.value })}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${id}-last`}>
                <span>
                  Прізвище <span className="font-normal text-muted-foreground">· необов’язково</span>
                </span>
              </Label>
              <Input
                id={`${id}-last`}
                value={draft.lastName}
                disabled={disabled}
                maxLength={60}
                autoComplete="off"
                onChange={(event) => onChange({ lastName: event.target.value })}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
