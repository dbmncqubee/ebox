import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/*
 * ЄДИНА кнопка програми (DESIGN.md, «Кнопки»). Свого вигляду кнопкам у сторінках не пишемо — лише variant і size.
 * Усі кнопки — «пігулки» 40px, текст 14px напівжирний («як purecss», рішення власника 2026-12-03).
 *   default     — головна дія екрана / вікна (одна): салатова з чорним текстом, стоїть праворуч угорі (сторінка) чи останньою праворуч (вікно)
 *   secondary   — усі інші дії (outline, ghost — старі назви того самого). З текстом — світло-сіре тло вже в спокої: видно, що це
 *                 кнопка (власник 2026-12-17: «я хочу первый пункт и на ПК»; до того — без тла). Лише значок (×, ‹, кошик) — без тла,
 *                 тло при наведенні й коли відкрито меню.
 *   danger      — видалити / звільнити / відключити / вийти: червоний текст на сірому тлі; при наведенні — червоне тло, білий текст
 *   destructive — те саме напівжирним: підтвердження «Видалити» у вікні «Видалити …?»
 *   bare        — без тла, лише ВСЕРЕДИНІ поля (кнопка в полі — components/field-button) чи рядка списку
 *   link        — дія в рядку тексту
 * size: усі розміри — 40px (default, sm, lg, xl — ширина й поля різні); icon* — коло 40×40. min-h-10 — і тоді, коли кнопка тягнеться
 * (flex-1) у стовпчику: нижня панель вікна на телефоні — стовпчиком, там flex-1 стискав кнопку до висоти тексту (власник 2026-12-06:
 * «кнопки багнутые… чтобы были по размерам как остальные кнопки»).
 */
// фокус клавіатури (Tab) — те саме тло, що й наведення: без нього не видно, де фокус (власник 2026-12-03)
const ICON_ONLY = "bg-transparent text-gs-1000 hover:bg-gs-a200 focus-visible:bg-gs-a200 aria-expanded:bg-gs-a200 data-[state=open]:bg-gs-a200"
const OUTLINE = "bg-gs-a200 text-gs-1000 hover:bg-gs-a400 focus-visible:bg-gs-a400 aria-expanded:bg-gs-a400 data-[state=open]:bg-gs-a400"
// важливі дії (видалити, вийти, звільнити): червоний текст на тому ж сірому тлі, що й решта кнопок (власник 2026-12-17: «кнопка
// удаление и остатки без фона… исправляем, и для ПК тоже»); лише значок (кошик) — без тла; при наведенні — червоне тло, білий текст
export const DANGER =
  "bg-gs-a200 text-gs-red-fg hover:bg-gs-red hover:text-white focus-visible:bg-gs-red focus-visible:text-white aria-expanded:bg-gs-red aria-expanded:text-white data-[state=open]:bg-gs-red data-[state=open]:text-white"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-1.5 rounded-ctl text-sm font-semibold whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 aria-invalid:outline-2 aria-invalid:outline-gs-red [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // головна (акцентна) — залита салатовим, без окантовки — index.css .accent-fill; єдина кольорова кнопка
        default: "accent-fill font-semibold text-gs-accent-fg",
        destructive: `${DANGER} font-semibold`,
        // світло-сіре тло (власник 2026-12-17) — три назви одного вигляду; лише значок — без тла (compoundVariants)
        outline: OUTLINE,
        secondary: OUTLINE,
        danger: DANGER,
        ghost: OUTLINE,
        bare: "text-gs-1000 hover:bg-gs-a200 focus-visible:bg-gs-a200",
        link: "h-auto! min-h-0! px-0! text-gs-1000 underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 min-h-10 px-5 has-[>svg]:px-4",
        sm: "h-10 min-h-10 px-4 has-[>svg]:px-3.5",
        lg: "h-10 min-h-10 px-5 has-[>svg]:px-4",
        xl: "h-10 min-h-10 w-full px-5",
        icon: "size-10",
        "icon-lg": "size-10",
        "icon-sm": "size-10",
      },
    },
    compoundVariants: [
      { variant: ["outline", "secondary", "ghost"], size: ["icon", "icon-lg", "icon-sm"], class: ICON_ONLY },
      { variant: ["danger", "destructive"], size: ["icon", "icon-lg", "icon-sm"], class: "bg-transparent" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
