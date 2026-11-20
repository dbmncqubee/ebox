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
 *   secondary   — усі інші дії. outline і ghost — старі назви того самого
 *   danger      — видалити / звільнити / відключити: як усі, червоний текст
 *   destructive — підтвердження видалення у вікні «Видалити …?»: як усі, червоний текст
 *   bare        — без тла, лише ВСЕРЕДИНІ елемента з тлом (кнопка в полі, «− / +» лічильника, рядок-перемикач)
 *   quiet       — значок без тла: сірий, при наведенні світлішає («+» біля «Ваші місця»)
 *   link        — дія в рядку тексту
 * size:
 * Форма — прямокутник із заокругленням 12px (rounded-lg).
 *   default (lg) 40px · sm 32px (у картці, поруч із «пігулками») · xl 52px (головна дія екрана: «Оплатити»)
 *   icon (icon-lg) 40×40 · icon-sm 32×32
 */
// shadcn/ui 1 в 1 (рішення власника 2026-11-20: «сделай 1 в 1»): варіанти й розміри — як у ui.shadcn.com/docs/components/button.
// Назви EBox: secondary = outline (інші дії), danger = outline з червоним текстом, bare / quiet = ghost.
// без окантовки (власник 2026-11-20): інші дії — заливка secondary
const OUTLINE = "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground data-[state=open]:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-2xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        outline: OUTLINE,
        secondary: OUTLINE,
        danger: "bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30",
        ghost: "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        bare: "hover:bg-muted hover:text-foreground dark:hover:bg-muted/50",
        quiet: "text-muted-foreground hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 data-[state=open]:text-foreground",
        link: "h-auto! px-0! text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-8 gap-1.5 px-3 has-[>svg:last-child]:pr-2.5 has-[>svg:first-child]:pl-2.5",
        sm: "h-7 gap-1 px-2.5",
        lg: "h-9 gap-1.5 px-3.5",
        xl: "h-9 w-full gap-1.5 px-3.5",
        xs: "h-6 gap-1 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        icon: "size-8",
        "icon-lg": "size-9",
        "icon-sm": "size-7",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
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
