import { createContext, useContext, useEffect, useRef } from 'react'
import { SquareArrowOutUpRight, XIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useMediaQuery, useWideScreen } from '@/hooks/use-media-query'
import { openTab } from '@/lib/tabs'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

/**
 * overlay-режим StoreLayout: права панель виїжджає поверх вмісту (SidePanel читає це з контексту).
 * Значення — { closeRef }: відкрита панель кладе сюди «закрити», а StoreLayout закриває її, щойно таблицю гортають.
 */
const OverlayContext = createContext(null)

/**
 * Сторінка магазину з правою панеллю (деталі товару, кошик).
 *
 * ПК (з lg): займає ВСЮ робочу область — відступи робочої області знімаємо, вміст прокручується сам.
 *   overlay (деталі: товар, чек, покупець, документ — рішення власника 2026-11-21): вміст ЗАВЖДИ на всю ширину,
 *     панель 384px виїжджає справа ПОВЕРХ таблиці й нічого не зсуває; закрита — схована за правим краєм.
 *   без overlay (кошик каси, документ обліку — панель потрібна постійно): колонка 384px праворуч, вміст ліворуч.
 * Телефон і планшет: колонка на висоту екрана (пошук і кнопки на місці, таблиця прокручується сама);
 * панель виїжджає справа на весь екран (SidePanel).
 */
export function StoreLayout({ children, panel, hasPanel, header, overlay = false }) {
  const wide = useWideScreen()
  // overlay: гортають таблицю (колесо, палець, смуга прокрутки) — відкрита панель ховається сама (рішення власника
  // 2026-11-21). Прокрутка, яку робить сама програма (стрілки ↑ / ↓ ведуть до вибраного рядка), панель НЕ ховає:
  // ховаємо лише прокрутку одразу після дії людини з цією областю.
  const overlayRef = useRef(null)
  if (!overlayRef.current) overlayRef.current = { closeRef: { current: null } }
  const touched = useRef(0)
  const mark = () => {
    touched.current = Date.now()
  }
  const autoHide = overlay
    ? {
        onWheelCapture: mark,
        onTouchMoveCapture: mark,
        // смуга прокрутки: натиснули саму область, що прокручується (клік по рядку панель не ховає)
        onPointerDownCapture: (event) => {
          const el = event.target
          if (el instanceof Element && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) mark()
        },
        onScrollCapture: () => {
          if (Date.now() - touched.current < 500) overlayRef.current.closeRef.current?.()
        },
      }
    : {}
  if (!wide) {
    // телефон і планшет: висота — екран мінус шапка «де я» (56px) і місце під нижні вкладки (76px); пошук і кнопки
    // на місці, прокручується таблиця (TABLE_FRAME); вміст вищий — прокручується сама колонка
    return (
      <div className="flex h-[calc(100dvh-8rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full min-w-0 flex-col gap-3 overflow-y-auto [&>*:not([class*=min-h-0])]:shrink-0">
        {header}
        {children}
        {panel}
      </div>
    )
  }
  return (
    <div
      className={cn(
        // Obsidian: над вмістом вкладки 40, унизу рядок стану 28 — колонка між ними; край вмісту 8
        '-mx-2 -mt-2 -mb-9 grid h-[calc(100dvh-4.25rem)]',
        overlay ? 'relative grid-cols-1 overflow-hidden' : hasPanel ? 'grid-cols-[minmax(0,1fr)_24rem]' : 'grid-cols-1'
      )}
    >
      {/* блоки не стискаються (рамка таблиці з overflow-hidden інакше обрізала б рядки) — колонка прокручується.
          header — рядок інструментів на місці (тло сторінки, без окремої смуги): прокрутка починається під ним */}
      {header ? (
        <div className="flex min-h-0 min-w-0 flex-col" {...autoHide}>
          <div className="shrink-0 px-2 pt-2 pb-2">{header}</div>
          <div className="-mt-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-1 pb-2 [&>*]:shrink-0">{children}</div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto p-2 [&>*]:shrink-0" {...autoHide}>{children}</div>
      )}
      {overlay ? <OverlayContext.Provider value={overlayRef.current}>{panel}</OverlayContext.Provider> : hasPanel && panel}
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
export function SidePanel({ open, onOpenChange, title, closable = true, actions, subheader, footer, openTo = null, children }) {
  const wide = useWideScreen()
  const overlayCtx = useContext(OverlayContext)
  const overlay = Boolean(overlayCtx)
  // відкрита — StoreLayout може закрити її, коли таблицю гортають
  const closeRef = overlayCtx?.closeRef
  const close = useRef(onOpenChange)
  close.current = onOpenChange
  useEffect(() => {
    if (!closeRef || !open) return
    const fn = () => close.current(false)
    closeRef.current = fn
    return () => {
      if (closeRef.current === fn) closeRef.current = null
    }
  }, [closeRef, open])
  // Escape — закрити (рішення власника 2026-11-26; як стрілки в таблицях — виняток із «без гарячих клавіш»). Лише ПК
  // і лише панель з × (кошик каси — ні); телефон / планшет — Sheet закривається Escape сам. Не чіпаємо Escape,
  // який уже обробили (поле, вікно), і коли відкрито вікно, меню чи список — там Escape закриває їх.
  useEffect(() => {
    if (!wide || !open || !closable) return
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target
      if (target instanceof Element && target.closest('textarea, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]')) return
      close.current(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [wide, open, closable])
  // поки панель виїжджає назад — показує те, що було (а не порожнечу)
  const last = useRef(null)
  if (open) last.current = { title, actions, subheader, footer, children }
  if (overlay && wide && !open && last.current) ({ title, actions, subheader, footer, children } = last.current)
  const navigate = useNavigate()
  const phone = !useMediaQuery('(min-width: 640px)')

  // Назва → дії → «Відкрити у вкладці» → ×: кнопки 28 за 8 від краю (Obsidian), назва — текст у 16 від краю
  const header = (
    <div className="flex shrink-0 items-start gap-1 px-2 pt-2 pb-2">
      <h2 className="min-w-0 flex-1 self-center pl-2 text-base font-semibold break-words">{title}</h2>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      {openTo && wide && (
        <Hint label="Відкрити у вкладці">
          <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label="Відкрити у вкладці" onClick={() => navigate(openTab(openTo))}>
            <SquareArrowOutUpRight aria-hidden="true" />
          </Button>
        </Hint>
      )}
      {(closable || !wide) && (
        <Hint label="Закрити">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="shrink-0"
          aria-label="Закрити"
          onClick={() => onOpenChange(false)}
        >
          <XIcon aria-hidden="true" />
        </Button>
        </Hint>
      )}
    </div>
  )
  // усі відступи — 12px: від країв панелі, шапка → вміст, вміст → кнопки внизу (і коли вміст прокручено), кнопки → низ
  const sub = subheader && <div className="shrink-0 px-4 pb-2">{subheader}</div>
  const body = (
    // -mt-1 pt-1 (і -mb-1 pb-1 над кнопками): рамка фокуса поля (4px) і лінія першої картки не зрізається краєм прокрутки
    <div className={cn('-mt-1 flex min-h-28 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 [&>*]:shrink-0', footer ? 'pb-1' : 'pb-4')}>
      {children}
    </div>
  )
  // низ (оплата тощо) не витісняє вміст: вміст — щонайменше 112px, низ, якщо не вміщається, прокручується сам
  const bottom = footer && <div className="-mt-1 flex min-h-0 shrink flex-col gap-2 overflow-y-auto px-2 pt-2 pb-2">{footer}</div>

  if (wide && overlay) {
    return (
      <aside
        aria-label={title}
        aria-hidden={!open || undefined}
        inert={!open}
        data-side-panel=""
        className={cn(
          'surface-host absolute inset-y-0 right-0 z-30 flex w-96 min-h-0 flex-col border-s border-gs-a400 bg-gs-bg text-card-foreground shadow-gs-drop transition-[translate,visibility] duration-200 ease-out',
          open ? 'translate-x-0' : 'invisible translate-x-full'
        )}
      >
        {header}
        {sub}
        {body}
        {bottom}
      </aside>
    )
  }

  if (wide) {
    if (!open) return null
    return (
      <aside
        aria-label={title}
        data-side-panel=""
        className="surface-host glass-panel flex h-full min-h-0 flex-col border-s border-gs-a400 text-card-foreground"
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
        data-side-panel=""
        className={cn('surface-host gap-0 bg-surface safe-bottom', phone ? 'h-[calc(100dvh-3rem-env(safe-area-inset-top))] rounded-t-window' : 'w-full safe-top sm:max-w-md')}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        {phone && <span aria-hidden="true" className="mx-auto mt-2 -mb-2 h-1 w-10 shrink-0 rounded-full bg-gs-200" />}
        {header}
        {sub}
        {body}
        {bottom}
      </SheetContent>
    </Sheet>
  )
}
