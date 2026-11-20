import * as React from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { Slot, Tooltip as TooltipPrimitive } from "radix-ui"

function TooltipProvider({
  delayDuration = 0,
  ...props
}) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-fit origin-(--radix-tooltip-content-transform-origin) animate-in rounded-2xl bg-foreground px-3 py-1.5 text-xs text-balance text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_0.125rem)] rotate-45 rounded-[0.125rem] bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }

/**
 * EBox: підказка при наведенні — як у лівій панелі (замість системної title). label — текст;
 * дочірній елемент — сама кнопка / значок (asChild). Без label — лише дочірній елемент.
 * Свій Provider — щоб працювало й поза лівою панеллю (вікна, сторінка входу).
 * follow — підказка йде за курсором (великі цілі вище за екран: чек, документ на весь екран).
 * Решту властивостей (onClick, ref, aria-… від AlertDialogTrigger / DialogClose asChild тощо) передає
 * дочірньому елементу — Hint можна класти всередину asChild-тригера.
 */
function Hint({ label, side = "top", follow = false, children, ...props }) {
  if (!label) return <Slot.Root {...props}>{children}</Slot.Root>
  if (follow) return <FollowHint label={label} {...props}>{children}</FollowHint>
  return (
    <TooltipProvider delayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild {...props}>{children}</TooltipTrigger>
        <TooltipContent side={side}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** Підказка біля курсора (той самий вигляд, що TooltipContent): 12px праворуч і 16px нижче від нього. */
function FollowHint({ label, children, ...props }) {
  const [at, setAt] = React.useState(null)
  const child = React.Children.only(children)
  const move = (event) => {
    if (event.pointerType === "touch") return
    setAt({ x: event.clientX, y: event.clientY })
  }
  return (
    <>
      {React.cloneElement(child, {
        ...props,
        onPointerMove: (event) => {
          props.onPointerMove?.(event)
          child.props.onPointerMove?.(event)
          move(event)
        },
        onPointerLeave: (event) => {
          props.onPointerLeave?.(event)
          child.props.onPointerLeave?.(event)
          setAt(null)
        },
        onPointerDown: (event) => {
          props.onPointerDown?.(event)
          child.props.onPointerDown?.(event)
          setAt(null)
        },
      })}
      {at &&
        createPortal(
          <div
            role="tooltip"
            data-slot="tooltip-content"
            className="pointer-events-none fixed z-50 w-fit rounded-2xl bg-foreground px-3 py-1.5 text-xs text-balance text-background"
            style={{ left: Math.min(at.x + 12, window.innerWidth - 220), top: at.y + 16 }}
          >
            {label}
          </div>,
          document.body
        )}
    </>
  )
}

export { Hint }
