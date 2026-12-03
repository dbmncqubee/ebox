import { Check, Minus } from 'lucide-react'

/**
 * Галочка в стилі програми (рішення власника 2026-11-17: менша, не системна): квадрат 16px, заокруглення 5px,
 * прозора з помітною сірою рамкою (видно й на виділеному рядку); вибрано — зелена з білою галочкою, «частково» — зелена з рисочкою.
 * Ціль для натискання — уся комірка 40px (label довкола). Таблиця «Товари», вікно «Групи товарів».
 */
export function Checkbox({ checked, indeterminate = false, onChange, label }) {
  return (
    <label className="relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="peer size-5 cursor-pointer appearance-none rounded-[0.375rem] bg-gs-field shadow-[inset_0_0_0_1.5px_var(--gs-field-line)] checked:shadow-none indeterminate:shadow-none outline-none transition-colors group-hover/row:bg-gs-500 hover:bg-gs-500 checked:bg-gs-accent group-hover/row:checked:bg-gs-accent-hover indeterminate:bg-gs-accent group-hover/row:indeterminate:bg-gs-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      />
      <Check className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-indeterminate:block" aria-hidden="true" />
    </label>
  )
}
