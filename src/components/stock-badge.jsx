import { cn } from '@/lib/utils'

/** Колір тексту за станом (lib/products stockState): є — сірий, на мінімумі чи нижче — жовтий, немає — червоний. */
const STOCK_TONES = {
  ok: 'text-muted-foreground',
  low: 'font-medium text-gs-amber-fg',
  out: 'font-medium text-destructive',
}

/** Текст залишку: «Немає», «3 шт · мало», «881 шт» (note — замість «мало», напр. «мало: 2 вар.»). */
function stockLabel(state, text, note = '') {
  if (state === 'out') return 'Немає'
  const qty = text === 'є' ? 'Є' : text
  return state === 'low' || note ? `${qty} · ${note || 'мало'}` : qty
}

/**
 * Залишок товару кольоровим текстом без плашки (вигляд «1 · Чіткі групи», рішення власника 2026-12-03): «Немає» червоним,
 * «3 шт · мало» жовтим — кількість на мінімумі чи нижче, «881 шт» сірим — є. Той самий скрізь, де видно залишок: «Товари», «Каса»,
 * картка товару. state — 'ok' | 'low' | 'out' (lib/products stockState), text — кількість з одиницею («881 шт», «є»).
 */
export function StockBadge({ state, text, note = '', className }) {
  return <span className={cn('inline-flex items-center whitespace-nowrap tabular-nums', STOCK_TONES[state] ?? STOCK_TONES.ok, className)}>{stockLabel(state, text, note)}</span>
}
