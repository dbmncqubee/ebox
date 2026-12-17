import { cn } from "@/lib/utils"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { Select as SelectPrimitive } from "radix-ui"

function Select({
  ...props
}) {
  return <SelectPrimitive.Root data-slot="select" {...props} />
}

function SelectGroup({
  className,
  ...props
}) {
  // EBox: пункти групи — через 8px, як у всьому списку (власник 2026-12-10: рівні відступи в усіх випадних списках)
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function SelectValue({
  ...props
}) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

// EBox: bare — кнопка вибору, що перемикає, ЩО показано (магазин над списком, розділ налаштувань, «Хто» в журналі): без тла в
// спокої, тло лише при наведенні, як у всіх кнопок (власник 2026-12-17: «вот такие кнопки тоже без фона только при наведение»).
// Без bare — поле форми (назва над ним), тло має, як решта полів
function SelectTrigger({
  className,
  size = "default",
  bare = false,
  children,
  ...props
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-2 rounded-ctl px-4 text-left text-sm whitespace-nowrap text-gs-1000 transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:bg-destructive/10 data-[placeholder]:text-gs-placeholder data-[size=default]:h-10 data-[size=sm]:h-10 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-gs-900",
        bare
          ? "bg-transparent font-medium hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200 data-[state=open]:bg-gs-a200"
          : "bg-gs-field hover:bg-gs-field-hover focus-visible:bg-gs-field-hover data-[state=open]:bg-gs-field-hover",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

// EBox: список завжди відкривається від краю кнопки — вниз, а якщо знизу не вистачає
// місця (кнопка внизу екрана чи вікна) — вгору; ширина як у кнопки. Так на телефоні й на ПК.
function SelectContent({
  className,
  children,
  position = "popper",
  side = "bottom",
  align = "start",
  // EBox: кнопка → список 8px — як від кнопки профілю до краю лівої панелі
  sideOffset = 12,
  ...props
}) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          "relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) bg-popover text-gs-1000 isolate min-w-36 overflow-x-hidden overflow-y-auto rounded-md p-2 shadow-gs-menu duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          position === "popper" &&
            // EBox: рівно як кнопка, навіть вузька (без штатного мінімуму 128px)
            "w-(--radix-select-trigger-width) min-w-0",
          className
        )}
        position={position}
        side={side}
        align={align}
        sideOffset={position === "popper" ? sideOffset : undefined}
        avoidCollisions
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            // EBox: як меню профілю (DropdownMenuContent) — поле 4px з усіх боків дає сам список (p-1),
            // пункти з заокругленням 8px і проміжком 8px — як поле списку з боків, текст переноситься (не обрізається за краєм)
            "flex flex-col gap-2",
            position === "popper" && "scroll-my-1"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("flex h-8 items-center px-2 text-xs text-gs-900", className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md py-2 pr-8 pl-2 text-sm break-words outline-hidden select-none *:[span]:last:min-w-0 hover:bg-gs-a100 focus:bg-gs-a100 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className="pointer-events-none absolute right-2 flex size-4 items-center justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-2 h-0 border-t border-border", className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
