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
// «тон + об’єм» (рішення власника 2026-11-20): без окантовки; напівпрозора підкладка --btn-bg, відблиск угорі й тінь (--lift);
// при наведенні, натисканні й відкритому меню — підкладка щільніша (--btn-bg-hover) і розмиття того, що під кнопкою
const GLASS =
  "bg-(--btn-bg) shadow-(--lift) hover:bg-(--btn-bg-hover) hover:backdrop-blur-md active:bg-(--btn-bg-hover) active:backdrop-blur-md data-[state=open]:bg-(--btn-bg-hover) data-[state=open]:backdrop-blur-md"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: GLASS,
        secondary: GLASS,
        outline: GLASS,
        ghost: GLASS,
        danger: `${GLASS} text-destructive`,
        destructive: `${GLASS} text-destructive`,
        bare: "hover:bg-control",
        // «quiet» — значок без тла ні в спокої, ні при наведенні: сірий → світлий (як вибір валюти в полі); «+» біля заголовка групи
        quiet: "text-muted-foreground hover:text-foreground focus-visible:text-foreground data-[state=open]:text-foreground",
        link: "h-auto! px-0! text-action underline-offset-4 hover:underline dark:text-primary",
      },
      size: {
        default: "h-10 px-4 pointer-coarse:h-11",
        lg: "h-10 px-4 pointer-coarse:h-11",
        sm: "h-8 gap-1.5 px-3 pointer-coarse:h-10",
        xl: "h-13 pointer-coarse:h-14 w-full rounded-card px-6",
        xs: "h-6 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        icon: "size-10 pointer-coarse:size-11",
        "icon-lg": "size-10 pointer-coarse:size-11",
        "icon-sm": "size-8 relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-['']",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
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
