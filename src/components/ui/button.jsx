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
// Obsidian (2026-11-28): звичайна кнопка — тло кнопки з тонкою тінню (світла — біла, темна — #363636), наведення — на тон світліша
const OUTLINE = "bg-ob-btn text-gs-1000 shadow-ob-btn hover:bg-ob-btn-hover aria-expanded:bg-ob-btn-hover data-[state=open]:bg-ob-btn-hover"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ob-accent disabled:pointer-events-none disabled:opacity-50 aria-invalid:outline-2 aria-invalid:outline-gs-red [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-ob-accent text-white hover:bg-ob-accent-hover",
        destructive:
          "bg-gs-red text-white hover:bg-gs-red-hover",
        outline: OUTLINE,
        secondary: OUTLINE,
        danger: "bg-ob-btn text-gs-red-fg shadow-ob-btn hover:bg-ob-btn-hover",
        ghost: OUTLINE,
        bare: "text-gs-1000 hover:bg-gs-a200",
        quiet: OUTLINE,
        link: "h-auto! px-0! text-gs-1000 underline-offset-4 hover:underline",
      },
      size: {
        // Obsidian: усі кнопки 28, поле 12 (зі значком — 8); xl — каса й головна дія документа, 48 з кутом 8
        default: "h-7 px-3 has-[>svg:first-child]:pl-2 has-[>svg:last-child]:pr-2",
        sm: "h-7 px-3 has-[>svg:first-child]:pl-2 has-[>svg:last-child]:pr-2",
        lg: "h-7 px-3 has-[>svg:first-child]:pl-2 has-[>svg:last-child]:pr-2",
        xl: "h-12 w-full rounded-lg px-4 text-base font-semibold",
        xs: "h-6 px-2",
        icon: "size-7",
        "icon-lg": "size-7",
        "icon-sm": "size-7",
        "icon-xs": "size-6",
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
