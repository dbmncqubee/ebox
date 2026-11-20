import { cn } from "@/lib/utils"

/* shadcn/ui Table 1 в 1 (рішення власника 2026-11-20): шапка ліворуч, клітинки p-2; числа праворуч — класами сторінок. */

/**
 * EBox (рішення власника 2026-11-20): у ВСІХ таблицях шапка й уміст стовпців — по центру. Перебиває text-left /
 * text-right клітинок і притиснуті до краю блоки всередині (ціни, кількість, кнопки рядка).
 */
export const TABLE_CENTER =
  "[&_th]:text-center [&_td]:text-center [&_td_.items-end]:items-center [&_td_.items-start]:items-center [&_th_.justify-end]:justify-center [&_th_.justify-start]:justify-center [&_td_.justify-end]:justify-center [&_td_.justify-start]:justify-center [&_th_.ml-auto]:mx-auto [&_td_.ml-auto]:mx-auto"

/*
 * Лінії таблиці — справжні рамки клітинок (border-separate): шапка й рядки однакової товщини на будь-якому масштабі
 * екрана (тінь 1px на 125% малювалась товщою — зауваження власника 2026-11-20), а прилипла шапка не губить лінію.
 */
function Table({
  className,
  ...props
}) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn(TABLE_CENTER, "w-full caption-bottom border-separate border-spacing-0 text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({
  className,
  ...props
}) {
  return (
    <thead
      data-slot="table-header"
      className={className}
      {...props}
    />
  )
}

function TableBody({
  className,
  ...props
}) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child>td]:border-b-0", className)}
      {...props}
    />
  )
}

function TableRow({
  className,
  ...props
}) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

function TableHead({
  className,
  ...props
}) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 border-b px-2 text-left align-middle font-medium whitespace-nowrap text-foreground first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

function TableCell({
  className,
  ...props
}) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        // як у shadcn/ui: p-2 (рядок ~40px), крайні клітинки — 16px від заокругленої рамки
        "border-b p-2 align-middle whitespace-nowrap first:pl-4 last:pr-4 [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
}
