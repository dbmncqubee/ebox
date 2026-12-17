import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/**
 * «Порожньо» — ОДИН вигляд на всю програму (власник 2026-12-17: «Исправь все 12»): без рамки й картки, по центру —
 * значок у м’якому колі 56px → назва 16px → пояснення й дії (children); зверху й знизу 32px. Так само в таблиці, вікні,
 * панелі й на сторінках налаштувань.
 */
export function EmptyState({ icon: Icon, title, className, children }) {
  return (
    <div
      data-empty=""
      data-keep-frame=""
      className={cn('flex flex-col items-center gap-3 px-3 py-8 text-center whitespace-normal [--text-sm:0.875rem]', className)}
    >
      {Icon && (
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-gs-accent/12 text-gs-accent-ink">
          <Icon className="size-7" />
        </span>
      )}
      <p className="text-base font-semibold">{title}</p>
      {children && <div className="flex max-w-md flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground">{children}</div>}
    </div>
  )
}

/** Порожня таблиця: один рядок на всю ширину (colSpan), без наведення; 48px зверху й знизу. */
export function EmptyTableRow({ colSpan, icon, title, children }) {
  return (
    <TableRow className="hover:bg-transparent">
      {/* без наведення: під мишкою лишається тло картки таблиці (index.css «Таблиця — картка») */}
      <TableCell colSpan={colSpan} className="py-12 group-hover/row:bg-(--table-card)">
        {/* таблиця ширша за екран (телефон) — напис стоїть по центру видимої рамки (TABLE_FRAME — @container) */}
        <div className="sticky left-4 w-[calc(100cqw-2rem)]">
          <EmptyState icon={icon} title={title} className="py-0">
            {children}
          </EmptyState>
        </div>
      </TableCell>
    </TableRow>
  )
}
