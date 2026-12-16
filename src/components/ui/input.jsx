import { cn } from "@/lib/utils"
import { filterInput, inputLimit } from "@/lib/input-filter"

/**
 * Поле вводу. Власник 2026-12-09: «в поля для цифр только цифры писать можно было также ограничение по символам»:
 *   inputMode="numeric" — лише цифри; inputMode="decimal" — цифри й одна кома (крапка); filter={false} — без фільтра;
 *   filter={(text) => text} — свій фільтр (напр. кількість за одиницею товару)
 *   (напр. пошук чека: фіскальний номер офлайн-чека з крапками «123.4.5678»).
 *   maxLength не задано — береться межа за видом поля (lib/input-filter), щоб у поле не можна було вставити «простирадло».
 */
function Input({
  className,
  type,
  filter,
  onChange,
  maxLength,
  ...props
}) {
  const mode = filter === false ? null : props.inputMode
  // filter-функція — свій фільтр поля (кількість за одиницею товару: lib/units qtyInput)
  const own = typeof filter === 'function' ? filter : null
  return (
    <input
      type={type}
      data-slot="input"
      maxLength={maxLength ?? inputLimit(type, mode)}
      onChange={(event) => {
        if (mode || own) {
          const clean = own ? own(event.target.value) : filterInput(event.target.value, mode)
          if (clean !== event.target.value) event.target.value = clean
        }
        onChange?.(event)
      }}
      className={cn(
        "h-10 w-full min-w-0 rounded-ctl border-0 bg-gs-field hover:bg-gs-field-hover px-4 text-sm text-gs-1000 transition-colors outline-none selection:bg-primary selection:text-primary-foreground file:text-foreground selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-gs-placeholder disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:bg-gs-field-hover",
        "aria-invalid:bg-destructive/10",
        className
      )}
      {...props}
    />
  )
}

export { Input }
