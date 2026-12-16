import { Minus, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { filterInput } from '@/lib/input-filter'
import { qtyInput, qtyInputMode } from '@/lib/units'
import { FIELD_BUTTON } from '@/components/field-button'

/**
 * Кількість «− N +» — ОДНА «пігулка» 40px без рамки (тло на тон світліше за блок): − ліворуч, число по центру,
 * + праворуч; при наведенні на будь-яку частину світлішає все поле (як звичайне поле), − / + — ще й своїм тлом, як усі кнопки; одиниця («шт», «кг») — ЗА полем праворуч, 8px. На сенсорних екранах — 44px.
 * label — назва товару (для диктора: «Менше «…»», «Більше «…»»).
 * Число можна вводити (input: { value, onChange, onBlur, 'aria-label' }) або лише показувати (text).
 * measure — одиниця товару (pcs, kg…; lib/units): штуки — лише цифри (на телефоні клавіатура без коми, вставлений дріб — до
 * цілого вгору), кг — з комою, до 3 знаків. Без неї — будь-яке число з комою.
 */
export function QuantityStepper({ label, text, input, unit, measure, onDec, onInc, decDisabled = false, incDisabled = false, compact = false, className }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      {/* наведення на будь-яку частину (−, число, +) чи курсор у числі — світлішає ВСЕ поле, як звичайне поле (рішення власника 2026-12-02).
          compact — вужче (112px), для рядка компактного кошика (одиниця — у рядку під назвою) */}
      <div
        data-slot="quantity-stepper"
        className={cn(
          'flex h-10 items-center overflow-hidden rounded-ctl bg-gs-field px-1 transition-colors hover:bg-gs-field-hover focus-within:bg-gs-field-hover',
          compact ? 'w-28 pointer-coarse:w-32' : 'w-32 pointer-coarse:w-36'
        )}
      >
        <Button
          type="button"
          variant="bare"
          size="icon"
          className={FIELD_BUTTON}
          aria-label={`Менше «${label}»`}
          disabled={decDisabled}
          onClick={onDec}
        >
          <Minus aria-hidden="true" />
        </Button>
        {input ? (
          <input
            {...input}
            // лише цифри й одна кома (lib/input-filter), як у всіх полях для чисел; з одиницею — за її точністю (lib/units)
            onChange={(event) => {
              const clean = measure ? qtyInput(event.target.value, measure) : filterInput(event.target.value, 'decimal')
              if (clean !== event.target.value) event.target.value = clean
              input.onChange?.(event)
            }}
            maxLength={input.maxLength ?? 12}
            inputMode={measure ? qtyInputMode(measure) : 'decimal'}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-center text-sm font-medium tabular-nums outline-none"
          />
        ) : (
          <span className="flex min-w-0 flex-1 items-center justify-center text-sm font-medium tabular-nums" aria-live="polite">
            {text}
          </span>
        )}
        <Button
          type="button"
          variant="bare"
          size="icon"
          className={FIELD_BUTTON}
          aria-label={`Більше «${label}»`}
          disabled={incDisabled}
          onClick={onInc}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
      {unit && !compact && <span className="text-sm text-muted-foreground">{unit}</span>}
    </div>
  )
}
