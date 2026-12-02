import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/** Колір мітки за станом (lib/products stockState): є — зелений, на мінімумі чи нижче — жовтий, немає — червоний. */
const TONES = {
  ok: 'bg-gs-green/15 text-gs-green-fg',
  low: 'bg-gs-amber/15 text-gs-amber-fg',
  out: 'bg-destructive/15 text-destructive',
}

/**
 * Залишок товару міткою (рішення власника 2026-12-02): «● 881 шт» зеленим — є; «● 1 шт» жовтим — кількість на мінімумі
 * чи нижче; «● Немає» червоним — закінчився. Та сама мітка скрізь, де видно залишок: «Товари», «Каса», картка товару.
 *   state — 'ok' | 'low' | 'out' (lib/products stockState), text — кількість з одиницею («881 шт», «є»).
 */
export function StockBadge({ state, text, className }) {
  const label = state === 'out' ? 'Немає' : text === 'є' ? 'Є' : text
  return (
    <Badge variant="secondary" className={cn(TONES[state] ?? TONES.ok, className)}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </Badge>
  )
}
