import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}) {
  return (
    // Висота — як у всіх кнопок, 32px (рішення власника 2026-11-20); усе кратне 4px: смуга 56×32, кружок 24, поле 4px
    // з усіх боків — на масштабі екрана 125 / 150 / 175 % цілі пікселі, поля однакові. Хід кружка: 56 − 2×4 − 24 = 24px.
    // Анімація — лише рух кружка й колір (150 мс), без transition-all — не смикається.
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-6 rounded-full bg-background shadow-sm transition-transform duration-150 ease-out will-change-transform data-[state=checked]:translate-x-6 data-[state=unchecked]:translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
