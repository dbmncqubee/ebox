import * as React from "react"
import { cn } from "@/lib/utils"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"

// EBox: відкрити / закрити меню з кнопки (див. DropdownMenuTrigger)
const MenuToggle = React.createContext(() => {})

function DropdownMenu({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  ...props
}) {
  const [own, setOwn] = React.useState(defaultOpen)
  const open = openProp ?? own
  const change = (next) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  return (
    <MenuToggle.Provider value={() => change(!open)}>
      <DropdownMenuPrimitive.Root data-slot="dropdown-menu" open={open} onOpenChange={change} {...props} />
    </MenuToggle.Provider>
  )
}

/**
 * EBox: палець — меню відкриває НАТИСКАННЯ, а не дотик (власник 2026-12-17: «кнопки, которые открывают списки, не листаются, а
 * сразу список открывается… контролируй, где пролистывание, а где нажатие»). Radix відкриває вже на pointerdown, тож почати
 * гортати з такої кнопки було неможливо. Для дотику й пера його обробник пропускаємо (preventDefault; прокрутці це не заважає)
 * і чекаємо click: браузер надсилає його, лише коли палець не поїхав. Миша й клавіатура — як у Radix.
 */
function DropdownMenuTrigger({
  onPointerDown,
  onPointerCancel,
  onClick,
  ...props
}) {
  const toggle = React.useContext(MenuToggle)
  const pressed = React.useRef(false) // палець торкнувся саме цієї кнопки
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        pressed.current = event.pointerType !== "mouse"
        if (pressed.current) event.preventDefault()
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event)
        pressed.current = false // поїхала прокрутка
      }}
      onClick={(event) => {
        onClick?.(event)
        // миша вже відкрила на pointerdown. Меню відкрите, а палець — на кнопці: дотик дістався сторінці (меню закрилось саме),
        // а click — кнопці; вдруге не відкриваємо. detail 0 — натиснув озвучувач екрана (VoiceOver, TalkBack)
        if ((pressed.current || event.detail === 0) && !event.defaultPrevented) toggle()
        pressed.current = false
      }}
    />
  )
}

function DropdownMenuContent({
  className,
  // EBox: кнопка → меню 8px — як від кнопки профілю до краю лівої панелі
  sideOffset = 12,
  ...props
}) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 flex max-h-(--radix-dropdown-menu-content-available-height) min-w-40 origin-(--radix-dropdown-menu-content-transform-origin) flex-col gap-2 overflow-x-hidden overflow-y-auto rounded-md bg-popover p-2 text-gs-1000 shadow-gs-menu duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({
  ...props
}) {
  return (
    // EBox: проміжок між пунктами — як поле меню з боків (8px)
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" className="flex flex-col gap-2" {...props} />
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  onPointerLeave,
  ...props
}) {
  return (
    <DropdownMenuPrimitive.Item
      // EBox: меню вже закривається (пункт відкрив вікно) — мишка «йде» з пункту, бо зверху з’являється вікно, і Radix переводить
      // фокус на меню, забираючи його з першого поля вікна: поле вважається «торкнутим» і одразу червоніє («Введіть назву товару»).
      // Закрите меню фокус не чіпає (2026-12-04).
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        if (event.currentTarget.closest('[data-state="closed"]')) event.preventDefault()
      }}
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-hidden select-none focus:bg-gs-a100 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 data-[variant=destructive]:text-gs-red-fg data-[variant=destructive]:focus:bg-gs-red data-[variant=destructive]:focus:text-white [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-gs-900 data-[variant=destructive]:*:[svg]:text-current!",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "flex h-8 items-center px-2 text-xs text-gs-900 data-[inset]:pl-8",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-2 h-0 border-t border-border", className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
}
