import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * Розділ форми, що згортається (рішення власника 2026-11-30: «спершу видно лише головне», як у Shopify / Square):
 * рядок — назва → що всередині одним рядком сірим → ⌄; лінія згори. forceOpen — розгорнуто примусово (помилка в полі розділу).
 */
export function FormSection({ title, summary, defaultOpen = false, forceOpen = false, className, children }) {
  const id = useId()
  const [open, setOpen] = useState(defaultOpen)
  const shown = open || forceOpen
  return (
    <div className={cn('border-t border-gs-a400', className)}>
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => setOpen(!shown)}
        className="flex min-h-12 w-full items-center gap-3 rounded-md py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      >
        <span className="shrink-0 text-sm font-semibold">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground">{!shown && summary}</span>
        <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform', shown && 'rotate-180')} />
      </button>
      {shown && (
        <div id={id} className="flex flex-col gap-3 pb-4">
          {children}
        </div>
      )}
    </div>
  )
}

/**
 * Розділ форми, що НЕ згортається (вікно товару з варіантами: «Для всіх варіантів», «Варіанти»): той самий вигляд, що й FormSection —
 * лінія згори, назва 14px напівжирна; під нею сірий опис (якщо є) і вміст.
 */
export function StaticSection({ title, description, className, children, ...props }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cn('flex flex-col gap-3 border-t border-gs-a400 pt-3 pb-4', className)} {...props}>
      <div className="flex flex-col gap-1">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}
