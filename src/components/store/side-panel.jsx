import { XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useMediaQuery, useWideScreen } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

/**
 * Сторінка магазину з правою панеллю (деталі товару, кошик).
 *
 * ПК (з lg): займає ВСЮ робочу область — відступи робочої області знімаємо (-m-8),
 * вміст ліворуч прокручується сам (край → вміст 32px, блоки через 16px), а панель праворуч —
 * колонка 384px на всю висоту вікна, від самого верху до низу, з лінією зліва.
 * Без панелі — вміст на всю ширину.
 * Телефон і планшет: колонка на висоту екрана (пошук і кнопки на місці, таблиця прокручується сама);
 * панель виїжджає справа на весь екран (SidePanel).
 */
export function StoreLayout({ children, panel, hasPanel, header }) {
  const wide = useWideScreen()
  if (!wide) {
    // телефон і планшет: висота — екран мінус поле зверху (16px) і місце під нижні вкладки (84px); пошук і кнопки
    // на місці, прокручується таблиця (TABLE_FRAME); вміст вищий — прокручується сама колонка
    return (
      <div className="flex h-[calc(100dvh-6.25rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full min-w-0 flex-col gap-2 overflow-y-auto [&>*]:shrink-0">
        {header}
        {children}
        {panel}
      </div>
    )
  }
  return (
    <div
      className={cn(
        '-m-6 grid h-dvh',
        hasPanel ? 'grid-cols-[minmax(0,1fr)_24rem]' : 'grid-cols-1'
      )}
    >
      {/* блоки не стискаються (рамка таблиці з overflow-hidden інакше обрізала б рядки) — колонка прокручується.
          header — рядок інструментів на місці (тло сторінки, без окремої смуги): прокрутка починається під ним */}
      {header ? (
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="shrink-0 px-6 pt-6 pb-2">{header}</div>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-6 pb-6 [&>*]:shrink-0">{children}</div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto p-6 [&>*]:shrink-0">{children}</div>
      )}
      {hasPanel && panel}
    </div>
  )
}

/**
 * Права панель — як вікно: верхня панель (назва + ×) → вміст, що прокручується →
 * нижня панель з кнопками. Від країв — 16px, усі елементи між собою — 8px.
 * ПК: колонка на всю висоту вікна; планшет вертикально (640–1023px): виїжджає праворуч (до 448px);
 * телефон: виїжджає ЗНИЗУ майже на весь екран (угорі видно смужку сторінки), зверху — риска-«ручка».
 * closable — є × (деталі товару); кошик на ПК завжди на місці, тому без ×.
 * actions — кнопки праворуч від назви (напр. «Очистити» в кошику), перед ×, через 8px.
 * subheader — рядок під верхньою панеллю, що не прокручується (напр. робочі столи кошика): 16px, лінія знизу.
 */
export function SidePanel({ open, onOpenChange, title, closable = true, actions, subheader, footer, children }) {
  const wide = useWideScreen()
  const phone = !useMediaQuery('(min-width: 640px)')

  // Назва → дії → ×: кнопки 40px притиснуті до верху (край 8px), назва по центру рядка
  const header = (
    <div className="flex min-h-12 shrink-0 items-start gap-2 px-2 pt-2">
      <h2 className="min-w-0 flex-1 self-center text-xl leading-tight font-semibold tracking-tight break-words">{title}</h2>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      {(closable || !wide) && (
        <Hint label="Закрити">
        <Button
          type="button"
          variant="bare"
          size="icon"
          className="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Закрити"
          onClick={() => onOpenChange(false)}
        >
          <XIcon aria-hidden="true" />
        </Button>
        </Hint>
      )}
    </div>
  )
  // усі відступи між елементами — 8px (шапка → рядок під нею → вміст → низ); від країв панелі — 8px
  const sub = subheader && <div className="shrink-0 px-2 pt-2">{subheader}</div>
  const body = <div className={cn('flex min-h-28 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-2', footer ? 'pb-1' : 'pb-2')}>{children}</div>
  // низ (оплата тощо) не витісняє вміст: вміст — щонайменше 112px, низ, якщо не вміщається, прокручується сам
  const bottom = footer && <div className="flex min-h-0 shrink flex-col gap-2 overflow-y-auto px-2 pt-1 pb-2">{footer}</div>

  if (wide) {
    if (!open) return null
    return (
      <aside
        aria-label={title}
        className="surface-host glass-panel flex h-full min-h-0 flex-col text-card-foreground"
      >
        {header}
        {sub}
        {body}
        {bottom}
      </aside>
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        showCloseButton={false}
        aria-describedby={undefined}
        // фокус не стрибає на «Закрити» (інакше одразу видно її підказку)
        onOpenAutoFocus={(event) => event.preventDefault()}
        className={cn('surface-host gap-0 bg-surface safe-bottom', phone ? 'h-[calc(100dvh-3rem-env(safe-area-inset-top))] rounded-t-window' : 'w-full safe-top sm:max-w-md')}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        {phone && <span aria-hidden="true" className="mx-auto mt-2 -mb-2 h-1 w-10 shrink-0 rounded-full bg-raised" />}
        {header}
        {sub}
        {body}
        {bottom}
      </SheetContent>
    </Sheet>
  )
}
