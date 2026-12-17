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
 * Сторінки-повідомлення — MessagePage.
 */
export function PageHeader({ title }) {
  return <h1 className="sr-only">{title}</h1>
}

/**
 * Сторінка-повідомлення («Створіть мережу», «Не знайдено», «Щось пішло не так») — ОДНА для всіх (рішення власника 2026-11-29):
 * на всю центральну панель, блок рівно посередині (по ширині й висоті), до 512px: назва 20px напівжирна → підпис 14px сірим →
 * кнопки по центру (між частинами 12px, між кнопками 12px).
 * heading — 'h2', коли h1 сторінки вже є (для читачів екрана).
 */
export function MessagePage({ title, description, actions, heading: Heading = 'h1', children }) {
  return (
    <Page className="max-w-none flex-1 items-center justify-center">
      {children}
      <div className="flex w-full max-w-lg flex-col items-center gap-3 text-center">
        <Heading className="text-xl leading-tight font-semibold tracking-tight break-words">{title}</Heading>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
        {actions && <div className="flex flex-wrap items-center justify-center gap-3">{actions}</div>}
      </div>
    </Page>
  )
}
