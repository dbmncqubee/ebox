import { cn } from "@/lib/utils"

/* shadcn/ui Table 1 в 1 (рішення власника 2026-11-20): шапка ліворуч, клітинки p-2; числа праворуч — класами сторінок. */

/*
 * Лінія під шапкою — справжня рамка клітинки (border-separate): однакової товщини на будь-якому масштабі екрана (тінь 1px
 * на 125% малювалась товщою — зауваження власника 2026-11-20), а прилипла шапка не губить лінію.
 * Рядки — без ліній, через 12px, як від краю сторінки (прозора рамка клітинок), тло наведення заокруглене 12px, як пункти випадного списку (власник 2026-12-10, варіант C:
 * «как везде также и в таблицах всех и края элементов с закруглениями»).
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
      // від лінії під шапкою до першого рядка — 12px, як від краю (власник 2026-12-10: «отступ от верха таблицы не такой как по
      // бокам»): у клітинок прозора рамка 6px, першому рядку — 12px згори. Кут тла рахується від зовнішнього краю рамки, тож у
      // першого рядка верхні кути — 20px/32px (32 − 12 = 20), інакше вони пласкіші за нижні (власник 2026-12-18: «скругления кривые»)
      className={cn(
        "[&>tr:first-child>td]:border-t-12 [&>tr:first-child>td:first-child]:[border-top-left-radius:20px_32px] [&>tr:first-child>td:last-child]:[border-top-right-radius:20px_32px]",
        className
      )}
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
        // без ліній між рядками; рядки через 12px, як від краю сторінки (власник 2026-12-10: «отступы между елементами должны
        // быть такие самые как от краев») — прозора рамка 6px згори й знизу (висоту рядка міряє віртуальна прокрутка, тож не
        // border-spacing), тло — лише всередині неї, кут 20px (варіант C; круглі — власник 2026-12-16)
        "h-10 border-y-6 border-transparent bg-clip-padding px-2 py-2.5 first:[border-radius:20px_0_0_20px/26px_0_0_26px] last:[border-radius:0_20px_20px_0/0_26px_26px_0] align-middle whitespace-nowrap text-gs-1000 transition-colors group-hover/row:bg-(--table-row-hover) group-has-aria-expanded/row:bg-(--table-row-hover) group-data-[state=selected]/row:bg-(--table-row-hover) [&:has([role=checkbox])]:pr-0",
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
