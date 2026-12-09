import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/**
 * Обёртка поля формы: подпись → поле → подсказка/ошибка.
 * Отступы: подпись ↔ поле 8px (gap-2), поле ↔ текст ошибки 8px (gap-2).
 *
 * optional — необязательное поле: в подписи справа «(необов’язково)» приглушённым цветом,
 *   вместо отдельной подсказки под полем.
 * children — функция, получающая атрибуты доступности для поля:
 *   {(fieldProps) => <Input {...fieldProps} />}
 */
export function FormField({ id, label, optional, error, description, hideLabel = false, labelAside = null, className, children }) {
  const descriptionId = `${id}-description`
  const errorId = `${id}-error`
  const showDescription = Boolean(description) && !error

  const describedBy =
    [showDescription && descriptionId, error && errorId].filter(Boolean).join(' ') || undefined

  // назва завжди НАД полем (власник 2026-12-09: «сперва текст с левой стороны а низу поле»)
  return (
    <div className={cn('@container min-w-0', className)}>
    <div data-form-row="" className="flex flex-col gap-2" data-invalid={error ? true : undefined}>
      {/* hideLabel — підпис лише для диктора (назва вже стоїть над панеллю, напр. «Фото» у вікні товару) */}
      {/* labelAside — поруч із назвою праворуч (напр. «Забули пароль?» біля «Пароль»), поза <label> */}
      <div className={cn(labelAside && 'flex items-center justify-between gap-3')}>
        <Label htmlFor={id} className={cn(error && 'text-destructive', hideLabel && 'sr-only', !error && 'text-gs-1000')}>
          <span>
            {label}
            {optional && (
              <span className="text-xs font-normal text-muted-foreground">&nbsp;· необов’язково</span>
            )}
          </span>
        </Label>
        {labelAside}
      </div>

      {/* поле з підказкою / помилкою — одним блоком: у парі полів (FIELD_PAIR) підписи стоять одним рядком, поля — одним */}
      <div className="flex min-w-0 flex-col gap-2">
        {children({
          id,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': describedBy,
        })}

        {showDescription && (
          <p id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </p>
        )}

        {error && (
          <p id={errorId} className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
    </div>
  )
}
