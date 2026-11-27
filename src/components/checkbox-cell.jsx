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
        className="peer size-4 cursor-pointer appearance-none rounded-sm bg-gs-bg shadow-gs-border outline-none checked:bg-gs-1000 checked:shadow-none indeterminate:bg-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      />
      <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-gs-bg peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-indeterminate:block" aria-hidden="true" />
    </label>
  )
}
