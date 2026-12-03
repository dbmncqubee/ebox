import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/**
 * «Порожньо» — ОДИН вигляд на всю програму (DESIGN.md; оновлено 2026-11-30 разом зі «склом»): значок у м’якому
 * помаранчевому колі 56px (або своя картинка art) → назва 16px → пояснення й дії (children), по центру.
 *   за замовчуванням — скляна картка (glass-card) з полями 32px зверху й знизу;
 *   plain — без картки (усередині панелі, вікна чи таблиці): лише відступ 32px зверху й знизу.
 */
export function EmptyState({ icon: Icon, art = null, title, plain = false, className, children }) {
  return (
    <div
      data-empty=""
      data-keep-frame=""
      className={cn('flex flex-col items-center gap-3 text-center whitespace-normal', plain ? 'py-8' : 'glass-card px-4 py-8', className)}
    >
      {/* малюнок — у своїй обгортці (на сторінках керування «Порожньо» — рядок без малюнка, index.css) */}
      {art ? (
        <span data-empty-art="" className="contents">
          {art}
        </span>
      ) : (
        Icon && (
          <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-gs-accent/12 text-gs-accent-ink">
            <Icon className="size-7" />
          </span>
        ))}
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
          <EmptyState icon={icon} title={title} plain className="py-0">
            {children}
          </EmptyState>
        </div>
      </TableCell>
    </TableRow>
  )
}
