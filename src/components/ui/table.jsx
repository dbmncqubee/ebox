import { cn } from "@/lib/utils"

/* shadcn/ui Table 1 в 1 (рішення власника 2026-11-20): шапка ліворуч, клітинки p-2; числа праворуч — класами сторінок. */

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
        className={cn("w-full caption-bottom border-separate border-spacing-0 text-sm tabular-nums", className)}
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
        "group/row",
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
        "h-10 border-b border-gs-400 px-2 text-left align-middle font-medium whitespace-nowrap text-gs-900 [&:has([role=checkbox])]:pr-0",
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
        // тонка лінія між рядками (вигляд «1 · Чіткі групи», 2026-12-03); під останнім — немає (TableBody)
        "h-10 border-b border-gs-line px-2 py-2.5 align-middle whitespace-nowrap text-gs-1000 transition-colors group-hover/row:bg-(--table-row-hover) group-has-aria-expanded/row:bg-(--table-row-hover) group-data-[state=selected]/row:bg-(--table-row-hover) [&:has([role=checkbox])]:pr-0",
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
