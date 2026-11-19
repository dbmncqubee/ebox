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

function DialogClose({
  ...props
}) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/50 backdrop-blur-sm data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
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
          "fixed z-50 flex w-full flex-col overflow-hidden bg-background shadow-lg duration-200 outline-none sm:border data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-rise max-sm:safe-inset sm:top-[50%] sm:left-[50%] sm:max-h-[calc(100dvh-2rem)] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-window",
          className
        )}
        {...props}
      >
        {bare ? (
          children
        ) : (
          <DialogSlots header={header} footer={footer}>
            <div ref={setHeader} className="peer/head shrink-0 empty:hidden" />
            {/* Вміст: край → вміст 8px (як між кнопками — рішення власника 2026-11-19); верхня панель → вміст, вміст → нижня панель і всі елементи між собою — 8px;
                прокручується лише він */}
            <div
              ref={bodyRef}
              data-slot="dialog-body"
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto",
                !/\bp-0\b/.test(bodyClassName ?? "") && "p-2 [&:has(+*:not(:empty))]:pb-0.5",
                bodyClassName
              )}
            >
              {children}
            </div>
            <div ref={setFooter} className="shrink-0 empty:hidden" />
          </DialogSlots>
        )}
        {showCloseButton && (
          // EBox: кнопка-иконка 40×40px (палец), 8px от верхнего и правого края окна.
          <DialogCloseIcon className="absolute top-2 right-2 z-20" />
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** EBox: кнопка «Закрити» (×) 40×40px: у спокої без тла, сіра; при наведенні — тло поля (bg-control) і світлий значок (рішення власника 2026-11-19) — без спливної підказки (вона лишала тонку полоску у вікні при відведенні курсора). */
function DialogCloseIcon({ className }) {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" asChild>
      <Button
        type="button"
        variant="bare"
        size="icon"
        className={cn("text-muted-foreground hover:text-foreground", className)}
        aria-label="Закрити"
      >
        <XIcon aria-hidden="true" />
      </Button>
    </DialogPrimitive.Close>
  )
}

/**
 * EBox: верхня панель вікна — назва дії і × праворуч (підказок під назвою немає).
 * На всю ширину вікна, без лінії, не прокручується.
 * Від верхнього й бічних країв 8px, до вмісту — 8px; × — 8px від верхнього і правого краю,
 * текст до × не заходить (pr-14 = 8 + 40 + 8). Висота щонайменше 48px (8 + ×).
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
        "relative flex min-h-12 shrink-0 flex-col justify-center gap-1.5 bg-background pt-2 pr-14 pl-2 text-left",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && <DialogCloseIcon className="absolute top-2 right-2" />}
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
        "flex shrink-0 flex-row flex-wrap items-center gap-2 bg-background px-2 pt-1.5 pb-2",
        split ? "justify-between" : "justify-end",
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
      className={cn("text-xl leading-tight font-semibold tracking-tight", className)}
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSlots,
  DialogTitle,
}
