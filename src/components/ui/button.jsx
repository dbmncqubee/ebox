import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

/*
 * ЄДИНА кнопка програми (DESIGN.md, «Кнопки»). Свого вигляду кнопкам у сторінках не пишемо — лише variant і size.
 *
 * variant:
 * УСІ кнопки однакові (рішення власника 2026-11-20): без окантовки й акцентного кольору; напівпрозора підкладка з відблиском
 * угорі й м’якою тінню («тон + об’єм», index.css --btn-bg / --lift); при наведенні — щільніша, з розмиттям (GLASS).
 *   default     — головна дія екрана / вікна (одна): вигляд як у всіх (зеленої головної кнопки більше немає)
 *   secondary   — усі інші дії, і значки теж (× вікна й панелі, ✎, «Прибрати»). outline, ghost і quiet — старі назви того самого
 *   danger      — видалити / звільнити / відключити: як усі, червоний текст
 *   destructive — підтвердження видалення у вікні «Видалити …?»: як усі, червоний текст
 *   bare        — без тла, лише ВСЕРЕДИНІ поля чи іншого елемента з тлом (👁 пароля, × пошуку, «− / +» лічильника, рядок списку).
 *                 Більше ніде кнопок без тла немає (рішення власника 2026-11-26)
 *   link        — дія в рядку тексту
 * size:
 * Форма — прямокутник із заокругленням 12px (rounded-lg).
 *   default (lg) 40px · sm 32px (у картці, поруч із «пігулками») · xl 52px (головна дія екрана: «Оплатити»)
 *   icon (icon-lg) 40×40 · icon-sm 32×32
 */
// shadcn/ui 1 в 1 (рішення власника 2026-11-20: «сделай 1 в 1»): варіанти й розміри — як у ui.shadcn.com/docs/components/button.
// Назви EBox: secondary = outline (інші дії), danger = outline з червоним текстом, bare / quiet = ghost.
// без окантовки (власник 2026-11-20): інші дії — заливка secondary
// Geist (vercel.com/geist/button, вибір 2026-11-21): primary — gray-1000 (чорна / світла в темній), secondary — тло
// background-100 з тонкою лінією shadow-border, tertiary — без тла; радіус 6 (великі 8), 14px medium; розміри small 32 ·
// medium 36 (за замовчуванням) · large 40; фокус — синє кільце.
// рішення власника 2026-11-28: УСІ кнопки без окантовки, тло — лише при наведенні (і поки відкрито меню кнопки)
const OUTLINE = "bg-transparent text-gs-1000 hover:bg-gs-a200 aria-expanded:bg-gs-a200 data-[state=open]:bg-gs-a200"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50 aria-invalid:outline-2 aria-invalid:outline-gs-red [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // головна (акцентна) — залита помаранчевим, без окантовки (рішення власника 2026-11-28)
        default: "bg-gs-accent font-semibold text-gs-accent-fg hover:bg-gs-accent-hover aria-expanded:bg-gs-accent-hover data-[state=open]:bg-gs-accent-hover",
        destructive:
          "bg-transparent font-semibold text-gs-red-fg hover:bg-gs-a200",
        outline: OUTLINE,
        secondary: OUTLINE,
        danger: "bg-transparent text-gs-red-fg hover:bg-gs-a200",
        ghost: OUTLINE,
        bare: "text-gs-1000 hover:bg-gs-a200",
        quiet: OUTLINE,
        link: "h-auto! px-0! text-gs-1000 underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 has-[>svg:first-child]:pl-3 has-[>svg:last-child]:pr-3",
        sm: "h-9 px-3 has-[>svg:first-child]:pl-2.5 has-[>svg:last-child]:pr-2.5",
        lg: "h-9 px-4 has-[>svg:first-child]:pl-3 has-[>svg:last-child]:pr-3",
        xl: "h-9 w-full px-4",
        xs: "h-9 px-3",
        icon: "size-9",
        "icon-lg": "size-9",
        "icon-sm": "size-9",
        "icon-xs": "size-9",
      },
    },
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
