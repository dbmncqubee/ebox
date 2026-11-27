import { cn } from '@/lib/utils'

/**
 * Обёртка страницы в рабочей области: ширина до 768px (max-w-3xl),
 * блоки страницы через 24px (gap-4).
 */
export function Page({ className, children }) {
  return <div className={cn('flex w-full max-w-3xl flex-col gap-8', className)}>{children}</div>
}

/**
 * Заголовок сторінки. На сторінках видимої назви й підпису НЕМАЄ: де ми — видно з лівої панелі (вибраний розділ,
 * назва магазину вгорі панелі), тож назва лишається тільки для читачів екрана (h1.sr-only і місця не займає).
 * showTitle — для сторінок-повідомлень («Не знайдено», «Щось пішло не так»): назва 28px напівжирна → підпис 13px
 * сірим через 4px → кнопки під ними зліва через 16px (між кнопками 8px).
 */
export function PageHeader({ title, description, actions, showTitle = false }) {
  if (!showTitle && !actions) return <h1 className="sr-only">{title}</h1>
  return (
    // сторінка-повідомлення (showTitle): назва → підпис → кнопки під ними зліва (16px), а не врозкид по ширині
    <header className={showTitle ? 'flex flex-col items-start gap-3' : 'flex flex-wrap items-end justify-between gap-3'}>
      {showTitle ? (
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight break-words">{title}</h1>
          {description && <div className="text-sm text-muted-foreground">{description}</div>}
        </div>
      ) : (
        <h1 className="sr-only">{title}</h1>
      )}
      {actions && <div className={showTitle ? 'flex flex-wrap items-center gap-3' : 'ml-auto flex shrink-0 flex-wrap items-center gap-3'}>{actions}</div>}
    </header>
  )
}
