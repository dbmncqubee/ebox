import { CircleHelp } from 'lucide-react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/**
 * Пояснення за значком «?» поруч із назвою (рішення власника 2026-11-30: «мало тексту — пояснення в підказці», як у Shopify):
 * натиснули (чи торкнулись на планшеті) — коротке спливне вікно з текстом; клік поза ним — закрилось.
 */
export function HelpTip({ text, label = 'Пояснення', className }) {
  if (!text) return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn('inline-flex size-6 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground outline-none transition-colors hover:bg-gs-a200 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue data-[state=open]:bg-gs-a200 data-[state=open]:text-gs-1000 [&_svg]:size-4', className)}
        >
          <CircleHelp aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-auto max-w-xs p-3 text-sm leading-relaxed [--text-sm:0.875rem]">
        {text}
      </PopoverContent>
    </Popover>
  )
}
