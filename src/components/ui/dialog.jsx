import * as React from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"


function Dialog({
  ...props
}) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogPortal({
  ...props
}) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogOverlay({
  className,
  ...props
}) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/80 duration-100 supports-backdrop-filter:backdrop-blur-xs data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className
      )}
      {...props}
    />
  )
}

/*
 * EBox: вікно з трьох частин —
 *   верхня панель (DialogHeader: назва дії і ×),
 *   вміст, що прокручується (лише він — смуга прокрутки між панелями),
 *   нижня панель (DialogFooter: кнопки).
 * Панелі можна писати будь-де всередині вікна: вони переносяться (портал) у свої місця.
 */
const DialogSlotsContext = React.createContext(null)

/**
 * Місця для панелей у власному каркасі вікна (наприклад, права частина вікна налаштувань).
 * header / footer — DOM-елемент місця; header не передано — верхня панель лишається на місці.
 */
function DialogSlots({ header, footer, children }) {
  const value = React.useMemo(() => ({ header, footer }), [header, footer])
  return <DialogSlotsContext.Provider value={value}>{children}</DialogSlotsContext.Provider>
}

/** Панель — у своє місце (якщо воно є) або там, де її написано. */
function placeIn(slots, key, node) {
  if (!slots || slots[key] === undefined) return node
  return slots[key] ? createPortal(node, slots[key]) : null
}

/**
 * EBox: чи прокручено вміст від верху (top) і чи є ще нижче (bottom) — для лінії під верхньою панеллю й над нижньою
 * (рішення власника 2026-11-20: вміст не повинен «різатися» під назвою чи кнопками без межі).
 * Повертає [ref-колбек для елемента, що прокручується, { top, bottom }].
 */
function useScrollEdges() {
  const [el, setEl] = React.useState(null)
  const [edges, setEdges] = React.useState({ top: false, bottom: false })
  React.useEffect(() => {
    if (!el) return
    const update = () => {
      const top = el.scrollTop > 1
      const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
      setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const resize = new ResizeObserver(update)
    resize.observe(el)
    const watchKids = () => {
      for (const kid of el.children) resize.observe(kid)
    }
    watchKids()
    const mutations = new MutationObserver(() => {
      watchKids()
      update()
    })
    mutations.observe(el, { childList: true, subtree: true })
    return () => {
      el.removeEventListener('scroll', update)
      resize.disconnect()
      mutations.disconnect()
    }
  }, [el])
  return [setEl, edges]
}

/** Лінія під верхньою панеллю / над нижньою — лише коли під нею є прокручений вміст. */
const EDGE_TOP = "relative z-10 shadow-[0_1px_0_var(--color-border)]"
const EDGE_BOTTOM = "relative z-10 shadow-[0_-1px_0_var(--color-border)]"

const FOCUSABLE =
  'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

function DialogContent({
  className,
  bodyClassName,
  children,
  // EBox: × зазвичай стоїть у верхній панелі (DialogHeader). Тут — лише для вікон зі своїм
  // каркасом (bare), як-от вікна налаштувань: × у правому верхньому куті вікна.
  showCloseButton = false,
  // EBox: bare — без готових частин (вікно саме будує свій каркас, напр. SettingsLayout)
  bare = false,
  onInteractOutside,
  onOpenAutoFocus,
  // EBox: у вікнах немає підказок під заголовком — лише назва дії, тому опис не прив’язуємо
  "aria-describedby": describedBy,
  ...props
}) {
  const [header, setHeader] = React.useState(null)
  const [footer, setFooter] = React.useState(null)
  const bodyRef = React.useRef(null)
  const [setScroller, edges] = useScrollEdges()
  const setBody = React.useCallback(
    (node) => {
      bodyRef.current = node
      setScroller(node)
    },
    [setScroller]
  )

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        aria-describedby={describedBy}
        // EBox: вікно закривається лише клавішею Esc або кнопками «Закрити» / ×,
        // клік поза вікном його не закриває (щоб випадково не втратити введене).
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          event.preventDefault()
        }}
        // EBox: при відкритті фокус — на перше поле вмісту, а не на × у верхній панелі;
        // немає в що вводити — на саме вікно (інакше над × одразу спливала б підказка «Закрити»)
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented || bare) return
          event.preventDefault()
          const first = bodyRef.current?.querySelector(FOCUSABLE)
          ;(first ?? event.currentTarget)?.focus()
        }}
        className={cn(
          // EBox: на телефоні (до 640px) вікно на весь екран (у межах «чубчика» — safe-inset),
          // з sm — по центру, тонка рамка 1px (у ВСІХ вікон, у темній і світлій темі — прохання власника),
          // заокруглення 20px, тінь, не вище за екран мінус 32px. На весь екран (телефон) рамки немає.
          "fixed z-50 flex w-full flex-col overflow-hidden bg-popover text-sm text-popover-foreground ring-1 ring-foreground/5 duration-100 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-rise max-sm:safe-inset sm:top-[50%] sm:left-[50%] sm:max-h-[calc(100dvh-2rem)] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-4xl",
          className
        )}
        {...props}
      >
        {bare ? (
          children
        ) : (
          <DialogSlots header={header} footer={footer}>
            <div ref={setHeader} className={cn("peer/head shrink-0 transition-shadow empty:hidden", edges.top && EDGE_TOP)} />
            {/* Вміст: край → вміст 8px (як між кнопками — рішення власника 2026-11-19); верхня панель → вміст, вміст → нижня панель і всі елементи між собою — 8px;
                прокручується лише він */}
            <div
              ref={setBody}
              data-slot="dialog-body"
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto [&>*:not([class*=min-h-0])]:shrink-0",
                !/\bp-0\b/.test(bodyClassName ?? "") && "p-6 peer-[:not(:empty)]/head:pt-2 [&:has(+*:not(:empty))]:pb-2",
                bodyClassName
              )}
            >
              {children}
            </div>
            <div ref={setFooter} className={cn("shrink-0 transition-shadow empty:hidden", edges.bottom && EDGE_BOTTOM)} />
          </DialogSlots>
        )}
        {showCloseButton && (
          // EBox: кнопка-иконка 40×40px (палец), 8px от верхнего и правого края окна.
          <DialogCloseIcon className="absolute top-5 right-6 z-20" />
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** EBox: кнопка «Закрити» (×) — кругла 32px secondary, × по центру, як × правої панелі (рішення власника 2026-11-20) — без спливної підказки (вона лишала тонку полоску у вікні при відведенні курсора). */
function DialogCloseIcon({ className }) {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" asChild>
      <Button type="button" variant="secondary" size="icon" className={cn("shrink-0 rounded-full", className)} aria-label="Закрити">
        <XIcon aria-hidden="true" />
      </Button>
    </DialogPrimitive.Close>
  )
}

/**
 * EBox: верхня панель вікна — назва дії і × праворуч (підказок під назвою немає).
 * На всю ширину вікна, без лінії, не прокручується.
 * Від верхнього й бічних країв 8px, до вмісту — 8px; × — 8px від верхнього і правого краю,
 * текст до × не заходить (pr-16 = 8 + 32 + 24); × — 20px від верху (по центру першого рядка назви), 24 від правого краю.
 * showCloseButton={false} — коли × уже є у вікні (вікна налаштувань).
 */
function DialogHeader({
  className,
  showCloseButton = true,
  children,
  ...props
}) {
  const slots = React.useContext(DialogSlotsContext)
  return placeIn(
    slots,
    "header",
    <div
      data-slot="dialog-header"
      className={cn(
        // назва — по центру рядка 32px разом із × (обидва на 20px від верху); під панеллю 16px
        "relative flex min-h-[4.25rem] shrink-0 flex-col justify-center gap-2 px-6 pt-5 pb-4 pr-16 text-left",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && <DialogCloseIcon className="absolute top-5 right-6" />}
    </div>
  )
}

/**
 * EBox: нижня панель вікна — кнопки дій. На всю ширину, без лінії, не прокручується;
 * на телефоні — внизу екрана. Край вікна → кнопки 8px (кут вікна 20 = кнопка 12 + 8: кути зі спільним центром,
 * рішення власника 2026-11-18); на телефоні так само 8px.
 */
/**
 * Нижня панель вікна — ОДИН рядок (DESIGN.md, «Вікна»): головна дія — остання праворуч; split — ще дія ліворуч
 * («Видалити», «Скинути», перемикач «Друкувати етикетку»). Кнопки через 16px; не вміщаються — переносяться.
 */
function DialogFooter({
  className,
  split = false,
  children,
  ...props
}) {
  const slots = React.useContext(DialogSlotsContext)
  return placeIn(
    slots,
    "footer",
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2 px-6 pt-4 pb-6 sm:flex-row sm:flex-wrap sm:items-center",
        split ? "sm:justify-between" : "sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-base leading-none font-medium", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  useScrollEdges,
  EDGE_TOP,
  EDGE_BOTTOM,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSlots,
  DialogTitle,
}
