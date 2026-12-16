import { Check, Minus } from 'lucide-react'

import { CHECKBOX } from '@/components/checkbox-style'

/**
 * Галочка в стилі програми (рішення власника 2026-11-17: менша, не системна; вигляд — checkbox-style): вибрано — з білою
 * галочкою, «частково» — з рисочкою.
 * Ціль для натискання — уся комірка 40px (label довкола). Таблиця «Товари», вікно «Групи товарів».
 */
export function Checkbox({ checked, indeterminate = false, onChange, label }) {
  return (
    <label className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-ctl">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate
        }}
        onChange={(e) => onChange(e.target.checked)}
        className={CHECKBOX}
      />
      <Check className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-indeterminate:block" aria-hidden="true" />
    </label>
  )
}
