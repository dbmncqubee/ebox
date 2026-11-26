import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'

/**
 * Верх сторінки керування: назва 24/600 (праворуч — actions, наприклад «⋯» точки) → одне речення (text). Над назвою «‹ …» лише тоді,
 * коли є рівень вище (parent { to, label }: магазин → «Магазини й склади»); пункти — у лівій панелі, окремих «Налаштувань» немає.
 */
export function SettingsHeader({ title, text = '', parent = null, actions = null }) {
  return (
    <header className="flex flex-col gap-1">
      {parent && (
        <Button asChild variant="quiet" className="self-start pl-0 has-[>svg:first-child]:pl-0">
          <Link to={parent.to}>
            <ChevronLeft aria-hidden="true" />
            {parent.label}
          </Link>
        </Button>
      )}
      <div className="flex min-h-9 min-w-0 items-center gap-2">
        <h1 className="min-w-0 flex-1 truncate text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
        {actions}
      </div>
      {text && <p className="text-sm text-muted-foreground">{text}</p>}
    </header>
  )
}
