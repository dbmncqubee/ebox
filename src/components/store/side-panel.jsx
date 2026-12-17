import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { ChevronLeft, XIcon } from 'lucide-react'

import { useGlassTop } from '@/components/glass-top'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useMediaQuery, useWideScreen } from '@/hooks/use-media-query'
import { useSheetDrag } from '@/hooks/use-sheet-drag'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

/**
 * overlay-режим StoreLayout: права панель виїжджає поверх вмісту (SidePanel читає це з контексту).
 * Значення — { closeRef }: відкрита панель кладе сюди «закрити», а StoreLayout закриває її, щойно таблицю гортають;
 * { hosted: true } — панель уже у виїзній рамці (FloatPanel).
 */
const OverlayContext = createContext(null)
const HOSTED = { hosted: true }
const FLOAT = 'surface-host absolute inset-y-0 right-0 z-30 flex w-96 min-h-0 flex-col border-s border-gs-line bg-gs-bg text-card-foreground shadow-gs-drop transition-[translate,visibility] duration-200 ease-out'
const floatAt = (open) => (open ? 'translate-x-0' : 'invisible translate-x-full')

/** Виїзна рамка для панелей, що змінюють одна одну («Графік»: день, запит, форма): рамка одна й виїжджає раз, а вміст у ній — будь-який. */
function FloatPanel({ open, children }) {
  const last = useRef(null)
  const [gone, setGone] = useState(!open)
  if (open) last.current = children
  useEffect(() => {
    if (open) return setGone(false)
    // поки виїжджає назад (200 мс) — показує те, що було
    const timer = setTimeout(() => setGone(true), 200)
    return () => clearTimeout(timer)
  }, [open])
  return (
    <div inert={!open} data-float-panel="" className={cn(FLOAT, floatAt(open))}>
      <OverlayContext.Provider value={HOSTED}>{open ? children : gone ? null : last.current}</OverlayContext.Provider>
    </div>
  )
}

/**
 * Сторінка магазину з правою панеллю (деталі товару, кошик).
 *
 * ПК (з lg): займає ВСЮ робочу область — відступи робочої області знімаємо, вміст прокручується сам.
 *   overlay (деталі: товар, чек, покупець, документ — рішення власника 2026-11-21): вміст ЗАВЖДИ на всю ширину,
 *     панель 384px виїжджає справа ПОВЕРХ таблиці й нічого не зсуває; закрита — схована за правим краєм.
 *   overlay="form" (день і запит у «Графіку» — власник 2026-12-17: «не нужно основную панель сужжать а просто правую панел
 *     показывай повверз»): так само поверх, але від прокрутки не ховається — у панелі поля, які людина заповнює.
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
  // скло вгорі: панелі над таблицею чи списком + шапка таблиці — один шар (components/glass-top.js); пошук, кнопки й
  // «пігулки» прикріплені вгорі — і на телефоні (власник 2026-12-07: «елементы поле поиска кнопки и тд закрепи вверху»;
  // 2026-12-06 їх відкріплювали, бо наїжджали на смугу «де я», — тепер її немає, мережа в шторці «Ще»)
  const columnRef = useGlassTop()
  const touched = useRef(0)
  const mark = () => {
    touched.current = Date.now()
  }
  const autoHide = overlay === true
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
    // телефон і планшет: висота — екран мінус відступи сторінки (main: 12px угорі й 98px унизу під нижні вкладки), щоб
    // сама сторінка не прокручувалась і прикріплений пошук не з’їжджав під рядок стану; пошук і кнопки на місці,
    // прокручується таблиця (TABLE_FRAME); вміст вищий — прокручується сама колонка.
    // p-1: рамка фокуса (2px + 2px) й окантовка карток — інакше колонка, що прокручується, обрізає їх по краях;
    // -m-1 повертає вміст на 12px від краю екрана — в одну лінію зі смугами кошика й вкладок (2026-12-09)
    return (
      <div ref={columnRef} className="flex h-[calc(100dvh-var(--phone-bar)-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)+8px)] w-[calc(100%+8px)] min-w-0 flex-col gap-3 overflow-y-auto -m-1 p-1 [&>*:not([class*=min-h-0])]:shrink-0">
        {header}
        {children}
        {panel}
      </div>
    )
  }
  return (
    <div
      className={cn(
        '-m-3 grid h-dvh',
        // overflow-clip, а не hidden: закрита панель (за правим краєм) не може «прокрутити» сторінку вбік, коли в неї йде фокус
        overlay ? 'relative grid-cols-1 overflow-clip' : hasPanel ? 'grid-cols-[minmax(0,1fr)_24rem]' : 'grid-cols-1'
      )}
    >
      {/* блоки не стискаються (рамка таблиці з overflow-hidden інакше обрізала б рядки) — колонка прокручується.
          header — рядок інструментів на місці (тло сторінки, без окремої смуги): прокрутка починається під ним */}
      {header ? (
        <div className="flex min-h-0 min-w-0 flex-col" {...autoHide}>
          <div className="shrink-0 px-3 pt-3 pb-3">{header}</div>
          <div ref={columnRef} className="-mt-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-1 pb-3 [&>*]:shrink-0">{children}</div>
        </div>
      ) : (
        <div ref={columnRef} className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-3 [&>*]:shrink-0" {...autoHide}>{children}</div>
      )}
      {overlay === 'form' ? <FloatPanel open={hasPanel}>{panel}</FloatPanel> : overlay ? <OverlayContext.Provider value={overlayRef.current}>{panel}</OverlayContext.Provider> : hasPanel && panel}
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
 * onBack — «‹» перед назвою (друга сторінка панелі, напр. «Оплата» кошика); backLabel — її назва для читачів екрана.
 * Без вмісту (children — null) панель — лише низ: він починається під шапкою й займає всю висоту (сторінка «Оплата»).
 */
export function SidePanel({ open, onOpenChange, title, closable = true, locked = false, actions, subheader, footer, children, onBack, backLabel = 'Назад' }) {
  const wide = useWideScreen()
  const overlayCtx = useContext(OverlayContext)
  const hosted = Boolean(overlayCtx?.hosted)
  const overlay = Boolean(overlayCtx) && !hosted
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
  if (open) last.current = { title, actions, subheader, footer, children, onBack }
  if (overlay && wide && !open && last.current) ({ title, actions, subheader, footer, children, onBack } = last.current)
  const phone = !useMediaQuery('(min-width: 640px)')
  // телефон: потягнути за «ручку» чи шапку вниз — закрити (власник 2026-12-08)
  const drag = useSheetDrag(() => onOpenChange(false))

  // Назва → дії → ×: кнопки 40px притиснуті до верху (край 8px), назва по центру рядка
  const header = (
    <div className="flex shrink-0 items-start gap-3 px-3 pt-3 pb-3">
      {onBack && (
        <Hint label={backLabel}>
          <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label={backLabel} onClick={onBack}>
            <ChevronLeft aria-hidden="true" />
          </Button>
        </Hint>
      )}
      <h2 className="flex min-h-10 min-w-20 flex-1 items-center self-center text-xl leading-snug font-bold tracking-tight break-words">{title}</h2>
      {actions && <div className="flex shrink-0 items-center gap-3 max-[374px]:gap-1">{actions}</div>}
      {/* locked — панель не закривається (каса: термінал ще не відповів) */}
      {(closable || !wide) && !locked && (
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
  const sub = subheader && <div className="shrink-0 px-3 pb-3">{subheader}</div>
  const bodyless = children == null || children === false
  const body = !bodyless && (
    // 12px від краю верхньої панелі й до краю нижньої — як збоку (власник 2026-12-11: «12 px до края нижней панели», «от края
    // верхней панели до элемента тоже сделай как снизу»); розміри верхньої й нижньої панелей ті самі. Рамка фокуса поля (4px)
    // і тінь чека вміщаються в ці 12px і не зрізаються краєм прокрутки
    <div className="flex min-h-28 flex-1 flex-col gap-3 overflow-y-auto p-3 [&>*]:shrink-0">
      {children}
    </div>
  )
  // низ (оплата тощо) не витісняє вміст: вміст — щонайменше 112px, низ, якщо не вміщається, прокручується сам
  const bottom = footer && (
    <div className={cn('flex min-h-0 flex-col gap-3 overflow-y-auto px-3 pb-3', bodyless ? 'flex-1 pt-1' : 'shrink pt-3')}>{footer}</div>
  )

  if (wide && overlay) {
    return (
      <aside
        aria-label={title}
        aria-hidden={!open || undefined}
        inert={!open}
        data-side-panel=""
        className={cn(FLOAT, floatAt(open))}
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
        className={cn('flex h-full min-h-0 flex-col', !hosted && 'surface-host glass-panel border-s border-gs-line text-card-foreground')}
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
        {phone ? (
          // «ручка» й шапка — те, за що тягнуть (кнопки в шапці натискаються як завжди)
          <div {...drag} className="flex shrink-0 cursor-grab touch-none flex-col active:cursor-grabbing">
            <span aria-hidden="true" className="mx-auto mt-2 -mb-2 h-1 w-10 shrink-0 rounded-full bg-gs-200" />
            {header}
          </div>
        ) : (
          header
        )}
        {sub}
        {body}
        {bottom}
      </SheetContent>
    </Sheet>
  )
}
