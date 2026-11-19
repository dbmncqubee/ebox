import { cn } from "@/lib/utils"

/**
 * Вирівнювання клітинок УСІХ таблиць (рішення власника 2026-11-18): по центру стовпця й по середині рядка.
 * Вміст-рядок (flex) теж по центру: блоки всередині клітинки — по центру, стовпчик (назва → артикул) — по центру.
 */
const CENTER =
  "text-center! align-middle! [&>.flex]:justify-center [&>.flex-col]:items-center [&>span.flex]:justify-center [&>div.flex]:justify-center"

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
        className={cn("w-full caption-bottom text-sm", className)}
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
      className={cn("[&_tr]:border-b", className)}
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
      className={cn("[&_tr:last-child]:border-0", className)}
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
        "border-b transition-colors hover:bg-accent/60 has-aria-expanded:bg-accent/60 data-[state=selected]:bg-accent",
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
        "h-11 px-2 align-middle font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-0.5",
        className,
        // УСІ таблиці (рішення власника 2026-11-18): шапка й уміст — по центру стовпця, по вертикалі — по середині;
        // перебиває text-left / text-right / align-top сторінок
        CENTER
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
        // EBox: висота рядка — щонайменше 40px, як шапка, поля й кнопки (довший вміст — вищий рядок)
        "h-11 p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-0.5",
        className,
        CENTER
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
