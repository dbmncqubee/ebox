import * as React from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { XIcon } from "lucide-react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { useGlassTop } from "@/components/glass-top"
import { SheetGrip } from "@/components/ui/sheet-grip"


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
        "fixed inset-0 isolate z-50 bg-black/40 duration-150 dark:bg-black/70 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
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
  'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([tabindex="-1"]), [href], [tabindex]:not([tabindex="-1"])'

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
  // EBox: на телефоні звичайне вікно — шторка знизу (власник 2026-12-18, варіант Б); на весь екран лишаються вікна зі своїм
  // каркасом (bare: налаштування) і FullscreenView (data-fullscreen: Excel, фото, шаблон)
  const sheet = !bare && props["data-fullscreen"] === undefined
  const [header, setHeader] = React.useState(null)
  const [footer, setFooter] = React.useState(null)
  const bodyRef = React.useRef(null)
  // EBox: вікно з таблицею — блоки над нею й шапка таблиці одним склом, як на сторінках (components/glass-top.js)
  const glassRef = useGlassTop({ body: ".table-scroll, [data-glass-body]" })
  const setBody = React.useCallback(
    (node) => {
      bodyRef.current = node
      glassRef(node)
    },
    [glassRef]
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
        data-sheet={sheet ? "" : undefined}
        className={cn(
          // EBox: на телефоні (до 640px) шторка знизу (sheet): висота — за вмістом, не вище за екран мінус 48px угорі (видно сторінку,
          // як у правої панелі), кути вгорі 20px, «ручка» — потягнути вниз, щоб закрити. Інші (bare, FullscreenView) — на весь екран: саме вікно — у межах «чубчика» (safe-inset), а смуги під рядком
          // стану й смужкою «Додому» зафарбовані його тлом (index.css, «вікна на телефоні»; власник 2026-12-07: «окна не на весь
          // экран на телефоне открываются»).
          // з sm — по центру; ширина ЛИШЕ одна з трьох (власник 2026-12-18): вузьке sm:max-w-md (за замовчуванням — форми,
          // підтвердження), широке sm:max-w-3xl (таблиці, прев’ю друку), велике sm:max-w-5xl (товар, налаштування); тонка рамка 1px (у ВСІХ вікон, у темній і світлій темі — прохання власника),
          // заокруглення 20px, тінь, не вище за екран мінус 32px. На весь екран (телефон) рамки немає.
          // По центру — полями (inset-0 + m-auto + h-fit), НЕ зсувом на −50 %: зі зсувом вікно непарної висоти ставало на півпікселя,
          // і всі лінії 1px у ньому розмивались на 2px (власник 2026-12-03: «чому розділювачі тут такі товсті?»).
          "fixed z-50 flex w-full flex-col overflow-hidden bg-popover text-sm text-gs-1000 shadow-gs-modal duration-150 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-[0.98] sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[calc(100dvh-2rem)] sm:max-w-md sm:rounded-xl",
          sheet
            ? "max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[calc(100dvh-3rem-env(safe-area-inset-top))] max-sm:rounded-t-window max-sm:pb-[env(safe-area-inset-bottom)] max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:slide-in-from-bottom"
            : "max-sm:safe-inset",
          className
        )}
        {...props}
      >
        {sheet && <SheetGrip />}
        {bare ? (
          children
        ) : (
          <DialogSlots header={header} footer={footer}>
            <div ref={setHeader} className="shrink-0 empty:hidden" />
            {/* Вміст: край → вміст 8px (як між кнопками — рішення власника 2026-11-19); верхня панель → вміст, вміст → нижня панель і всі елементи між собою — 8px;
                прокручується лише він */}
            <div
              ref={setBody}
              data-slot="dialog-body"
              className={cn(
                // relative: приховані поля перемикачів (Radix, position: absolute) — всередині прокрутки, а не вікна;
                // інакше вони виходили за край вікна, і натискання перемикача зсувало все вікно (нижня панель посередині)
                "relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [&>*:not([class*=min-h-0])]:shrink-0",
                // є кнопки внизу — 12px між вмістом і ними дає сама нижня панель (і коли вміст прокручено під неї)
                !/\bp-0\b/.test(bodyClassName ?? "") && "p-3 has-[+div:not(:empty)]:-mb-1 has-[+div:not(:empty)]:pb-1",
                // смуга прокрутки — місце під неї є завжди, а праве поле менше на її ширину (--scrollbar, lib/scrollbar-width):
                // від краю вікна до поля 12px з обох боків, і коли вміст прокручується, і коли ні (власник 2026-12-09:
                // «испарвь отступы»). Де смуга поверх вмісту (телефон, Mac) — ширина 0, просто 12px
                !/\bp-0\b/.test(bodyClassName ?? "") && "pr-[max(0px,calc(0.75rem-var(--scrollbar,0px)))] [scrollbar-gutter:stable]",
                // є верхня панель — так само: 12px дає вона (вміст, прокручений угору, не прилипає до назви й ×)
                !/\bp-0\b/.test(bodyClassName ?? "") && "[div:not(:empty)+&]:-mt-1 [div:not(:empty)+&]:pt-1",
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
          <DialogCloseIcon className="absolute top-3 right-3 z-20" />
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** EBox: кнопка «Закрити» (×) — кругла 32px secondary, × по центру, як × правої панелі (рішення власника 2026-11-20) — без спливної підказки (вона лишала тонку полоску у вікні при відведенні курсора). */
function DialogCloseIcon({ className, disabled = false }) {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" asChild>
      <Button type="button" variant="secondary" size="icon-sm" disabled={disabled} className={cn("shrink-0", className)} aria-label="Закрити">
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
 * showCloseButton={false} — коли × уже є у вікні (вікна налаштувань); closeDisabled — поки дія виконується.
 */
function DialogHeader({
  className,
  showCloseButton = true,
  closeDisabled = false,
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
        // як нижня панель: 12px з усіх боків + рядок 40px (висота кнопки й ×) = 64px; назва ліворуч, × праворуч (12px від верху й краю),
        // по центру рядка — верхня й нижня панелі однакові (рішення власника 2026-11-29). Було 60px під кнопку 36px — від × до
        // вмісту лишалось 8px замість 12 (власник 2026-12-10: «отступ от верхней панели окна до елементов меньше чем по бокам»)
        "relative flex min-h-16 shrink-0 flex-col justify-center gap-3 py-3 pr-16 pl-3 text-left",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && <DialogCloseIcon disabled={closeDisabled} className="absolute top-3 right-3" />}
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
        // кнопки — свого розміру в правому краю, через 12px, на всіх пристроях однаково (власник 2026-12-17); не вміщаються — рядком нижче
        "flex shrink-0 flex-wrap items-center gap-3 p-3",
        // split — другорядна дія ліворуч, головна праворуч
        split ? "justify-between [&>:last-child]:ml-auto" : "justify-end",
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
      className={cn("text-xl font-semibold tracking-tight", className)}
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
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSlots,
  DialogTitle,
}
