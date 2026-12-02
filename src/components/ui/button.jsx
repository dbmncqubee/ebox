import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/*
 * ЄДИНА кнопка програми (DESIGN.md, «Кнопки»). Свого вигляду кнопкам у сторінках не пишемо — лише variant і size.
 * Усі кнопки — 36px, текст 14px, заокруглення 6px, без окантовки (рішення власника 2026-11-28 / 2026-11-29).
 *   default     — головна дія екрана / вікна (одна): помаранчева, стоїть праворуч угорі (сторінка) чи останньою праворуч (вікно)
 *   secondary   — усі інші дії, і значки теж: тло лише при наведенні (outline, ghost — старі назви того самого)
 *   danger      — видалити / звільнити / відключити / вийти: червоний текст; при наведенні — червоне тло, білий текст
 *   destructive — те саме напівжирним: підтвердження «Видалити» у вікні «Видалити …?»
 *   bare        — без тла, лише ВСЕРЕДИНІ поля (кнопка в полі — components/field-button) чи рядка списку
 *   link        — дія в рядку тексту
 * size: усі розміри — 36px (default, sm, lg, xl — ширина й поля різні); icon* — квадрат 36×36.
 */
const OUTLINE = "bg-transparent text-gs-1000 hover:bg-gs-a200 aria-expanded:bg-gs-a200 data-[state=open]:bg-gs-a200"
// важливі дії (видалити, вийти, звільнити) — рішення власника 2026-11-29: червоний текст без тла; при наведенні — червоне тло, білий текст
export const DANGER =
  "bg-transparent text-gs-red-fg hover:bg-gs-red hover:text-white aria-expanded:bg-gs-red aria-expanded:text-white data-[state=open]:bg-gs-red data-[state=open]:text-white"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 aria-invalid:outline-2 aria-invalid:outline-gs-red [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // головна (акцентна) — залита помаранчевим, без окантовки (рішення власника 2026-11-28)
        // з легким переходом у рожевий, як акцентні картки (рішення власника 2026-11-30) — index.css .accent-fill
        default: "accent-fill font-semibold text-gs-accent-fg",
        destructive: `${DANGER} font-semibold`,
        // з ледь помітним тлом (вигляд «1 · Чіткі групи», рішення власника 2026-12-03); значки (icon*) — без тла, див. compoundVariants
        outline: `${OUTLINE} bg-gs-a100`,
        secondary: `${OUTLINE} bg-gs-a100`,
        danger: DANGER,
        ghost: OUTLINE,
        bare: "text-gs-1000 hover:bg-gs-a200",
        link: "h-auto! px-0! text-gs-1000 underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 has-[>svg:first-child]:pl-3 has-[>svg:last-child]:pr-3",
        sm: "h-9 px-3 has-[>svg:first-child]:pl-2.5 has-[>svg:last-child]:pr-2.5",
        lg: "h-9 px-4 has-[>svg:first-child]:pl-3 has-[>svg:last-child]:pr-3",
        xl: "h-9 w-full px-4",
        icon: "size-9",
        "icon-lg": "size-9",
        "icon-sm": "size-9",
      },
    },
    compoundVariants: [
      // кнопка-значок (36×36) лишається прозорою до наведення — рядки значків не стають «кашею» з плашок
      { variant: ["outline", "secondary"], size: ["icon", "icon-lg", "icon-sm"], class: "bg-transparent" },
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
