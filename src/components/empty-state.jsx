import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/**
 * «Порожньо» — ОДИН вигляд на всю програму (DESIGN.md): іконка 32px сіра → назва (8px), по центру.
 *   за замовчуванням — блок у рамці (замість списку): край → вміст 16px з боків, 32px зверху й знизу;
 *   plain — без рамки (усередині панелі чи вікна, де рамка вже є): лише відступ 32px зверху й знизу.
 * Кнопок тут немає: дія («Додати…») уже є над списком — не дублюємо.
 * У таблиці — EmptyTableRow.
 */
/** children — дії під назвою (кнопки 40px через 8px): порожньо — одразу видно, що зробити. */
export function EmptyState({ icon: Icon, title, plain = false, className, children }) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 text-center whitespace-normal',
        plain ? 'py-8' : 'surface rounded-[24px] px-4 py-8',
        className
      )}
    >
      {Icon && <Icon className="size-8 text-muted-foreground" aria-hidden="true" />}
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="flex flex-wrap items-center justify-center gap-2 pt-2">{children}</div>}
    </div>
  )
}

/** Порожня таблиця: один рядок на всю ширину (colSpan), без наведення; 48px зверху й знизу. */
export function EmptyTableRow({ colSpan, icon, title, children }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="py-12">
        {/* таблиця ширша за екран (телефон) — напис стоїть по центру видимої рамки (TABLE_FRAME — @container) */}
        <div className="sticky left-4 w-[calc(100cqw-2rem)]">
          <EmptyState icon={icon} title={title} plain className="py-0">
            {children}
          </EmptyState>
        </div>
      </TableCell>
    </TableRow>
  )
}
