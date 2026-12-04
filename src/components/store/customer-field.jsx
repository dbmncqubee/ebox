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
 * Номер повний і покупець є → рядок 36px: кружок з
 * ініціалами 20px → ім’я (телефон — у полі) → бонуси праворуч («+N бонусів» за чек — унизу кошика,
 * від суми до сплати). Немає → «Новий покупець» і поля «Ім’я» → «Прізвище (необов’язково)»; покупця
 * буде створено під час оплати. Усе через 16px.
 * У полі одразу «+38» (а не підказка — власник 2026-12-03: «сразу +38 а текст вверх над полем»), назва «Номер телефону» над ним.
 * compact (компактний кошик; зараз не вживається — власник повернув звичний кошик): знайдений
 * покупець — одним рядком тексту під полем: ім’я · знижка → бонуси і gain («+N» за цей чек) праворуч.
 * label / invalid / newTitle / row — для вікна «Відкласти кошик» («Телефон клієнта», помилка номера, «Новий клієнт»,
 * «Ім’я» і «Прізвище» в один ряд на ширшому екрані — вікно й так високе).
 */
export function CustomerField({ network, draft, onChange, disabled = false, canCreate = true, compact = false, gain = 0, label = 'Номер телефону', invalid = false, newTitle = 'Новий покупець', row = false }) {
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
        // рядок 36px, як усі кнопки (рішення власника 2026-11-21): кружок 20px (як у списку профілів) → ім’я → бонуси;
        // телефону тут немає — він уже в полі вище
        <div className="flex h-10 items-center gap-2.5 rounded-md bg-gs-field px-3">
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-2xs font-semibold text-primary-foreground"
            aria-hidden="true"
          >
            {initials(customerName(customer))}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {customerName(customer)}
            {customerDiscountOf(customer) > 0 && <span className="font-normal text-gs-green-fg"> · знижка {String(customerDiscountOf(customer)).replace('.', ',')}%</span>}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums">
            <Gift className="size-4 text-muted-foreground" aria-hidden="true" />
            {formatBonus(customer.bonus)}
          </span>
        </div>
      )}

      {/* немає такого покупця, а створювати не можна — просто продаж без покупця */}
      {isNew && !canCreate && <p className="text-sm text-muted-foreground">Покупця з таким номером немає</p>}

      {isNew && canCreate && (
        <div className="flex flex-col gap-3 surface rounded-xl p-3">
          <div className="flex min-h-9 items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              <UserPlus className="size-4 text-muted-foreground" aria-hidden="true" />
              {newTitle}
            </span>
          </div>
          <div className={row ? 'grid gap-3 sm:grid-cols-2' : 'contents'}>
          <div className="flex flex-col gap-2">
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
            />
          </div>
          </div>
        </div>
      )}
    </section>
  )
}
