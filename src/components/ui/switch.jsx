import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

function Switch({
  className,
  size = "default",
  ...props
}) {
  return (
    // Geist: смуга 40×24; кружок 16, поле 4px з усіх боків; хід кружка 40 − 2×4 − 16 = 16px. Усе кратне 4px: на масштабі екрана
    // 125 / 150 / 175 % це цілі пікселі — кружок рівно посередині (поле 2px ставало 2,5px і кружок зсувався вгору — 2026-11-25).
    // Анімація — лише рух кружка й колір (150 мс), без transition-all — не смикається.
    // Поле від кружка до краю однакове з усіх боків І у вимкненого, і в увімкненого: без зовнішньої лінії довкола смуги
    // (вона робила край вимкненого на 1px далі — 2026-11-21), вимкнена смуга — суцільна сіра gray-500.
    // Кружок — білий і у вимкненого (чорний на сірому виглядав як «щось не так» — 2026-12-04).
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 outline-none transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-gs-accent data-[state=unchecked]:bg-gs-a400",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-5 rounded-full bg-white shadow-[0_1px_2px_#0000002e] transition-transform duration-200 will-change-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
