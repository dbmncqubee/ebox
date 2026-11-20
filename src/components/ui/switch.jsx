import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}) {
  return (
    // Висота — як у всіх кнопок, 32px, кружок менший — 16px (рішення власника 2026-11-21); усе кратне 4px: смуга 52×32,
    // поле 8px з усіх боків — на масштабі екрана 125 / 150 / 175 % цілі пікселі, поля однакові. Хід кружка: 52 − 2×8 − 16 = 20px.
    // Анімація — лише рух кружка й колір (150 мс), без transition-all — не смикається.
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex h-8 w-[52px] shrink-0 cursor-pointer items-center rounded-full p-2 outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform duration-150 ease-out will-change-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
