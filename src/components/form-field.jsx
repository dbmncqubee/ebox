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
export function FormField({ id, label, optional, error, description, className, children }) {
  const descriptionId = `${id}-description`
  const errorId = `${id}-error`
  const showDescription = Boolean(description) && !error

  const describedBy =
    [showDescription && descriptionId, error && errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex flex-col gap-2', className)} data-invalid={error ? true : undefined}>
      <Label htmlFor={id} className={cn(error && 'text-destructive')}>
        <span>
          {label}
          {optional && (
            <span className="font-normal text-muted-foreground"> (необов’язково)</span>
          )}
        </span>
      </Label>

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
  )
}
