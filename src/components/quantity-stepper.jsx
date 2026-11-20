import { Minus, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Кількість «− N +» — ОДНА «пігулка» 40px без рамки (тло на тон світліше за блок): − ліворуч, число по центру,
 * + праворуч; при наведенні − / + світлішають тлом, як усі кнопки; одиниця («шт», «кг») — ЗА полем праворуч, 8px. На сенсорних екранах — 44px.
 * label — назва товару (для диктора: «Менше «…»», «Більше «…»»).
 * Число можна вводити (input: { value, onChange, onBlur, 'aria-label' }) або лише показувати (text).
 */
export function QuantityStepper({ label, text, input, unit, onDec, onInc, decDisabled = false, incDisabled = false, className }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div className="flex h-10 w-32 items-stretch overflow-hidden rounded-lg border border-foreground/15 bg-control/60 focus-within:ring-2 focus-within:ring-ring pointer-coarse:h-11 pointer-coarse:w-36">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="h-full shrink-0 rounded-none pointer-coarse:w-11"
          aria-label={`Менше «${label}»`}
          disabled={decDisabled}
          onClick={onDec}
        >
          <Minus aria-hidden="true" />
        </Button>
        {input ? (
          <input
            {...input}
            inputMode="decimal"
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
          variant="secondary"
          size="icon"
          className="h-full shrink-0 rounded-none pointer-coarse:w-11"
          aria-label={`Більше «${label}»`}
          disabled={incDisabled}
          onClick={onInc}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
      {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
    </div>
  )
}
