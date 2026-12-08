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

  // РЯДОК, як у налаштуваннях Claude (2026-12-04): коли поле має місце (контейнер від 576px) — назва ліворуч у колонці 192px,
  // поле праворуч на решту ширини, пояснення й помилка під полем; вузько (телефон, поле в парі, вузьке вікно) — назва над полем.
  // У вікнах введення даних (товар, покупець, постачальник…) — завжди назва над полем (index.css «Поле у вікні»): там поля й по два в ряд
  return (
    <div className={cn('@container min-w-0', className)}>
    <div data-form-row="" className={cn('flex flex-col gap-2', !hideLabel && '@xl:grid @xl:grid-cols-[12rem_minmax(0,1fr)] @xl:items-start @xl:gap-x-6')} data-invalid={error ? true : undefined}>
      {/* hideLabel — підпис лише для диктора (назва вже стоїть над панеллю, напр. «Фото» у вікні товару) */}
      {/* labelAside — поруч із назвою праворуч (напр. «Забули пароль?» біля «Пароль»), поза <label> */}
      <div className={cn(labelAside && 'flex items-center justify-between gap-3')}>
        <Label htmlFor={id} className={cn(error && 'text-destructive', hideLabel && 'sr-only', '@xl:min-h-10 @xl:leading-5', !error && '@xl:text-gs-1000')}>
          <span>
            {label}
            {optional && (
              <span className="font-normal text-muted-foreground"> (необов’язково)</span>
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
