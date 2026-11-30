import { ArrowDown, ArrowUp } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * Головні числа сторінки — картками (рішення власника 2026-11-30, «скло»): перша — акцентна (помаранчева), решта — скляні.
 * Рядок карток: 2 в ряд, з lg — 4 (StatCards). Картка: назва → число 30px → примітка або тренд.
 * trend — { change, good, text }: change — частка (0,12 = +12 %), good — чи зростання на краще (для витрат — ні),
 * text — з чим порівнюємо («до 1–30 жовт.»). Колір значка: краще — зелений, гірше — червоний; на акцентній — білий.
 */
export function StatCards({ className, children }) {
  return <dl className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>{children}</dl>
}

const pct = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 })

export function StatCard({ label, value, note, tone, accent = false, trend }) {
  const up = trend && trend.change > 0
  const better = trend && (trend.change === 0 ? null : up === trend.good)
  const Arrow = up ? ArrowUp : ArrowDown
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 p-4', accent ? 'accent-card' : 'glass-card')}>
      <dt className={cn('text-small', accent ? 'text-white/85' : 'text-muted-foreground')}>{label}</dt>
      <dd className={cn('text-2xl leading-none font-semibold tracking-tight break-words tabular-nums sm:text-3xl', accent ? 'text-white' : tone)}>{value}</dd>
      {trend && Number.isFinite(trend.change) && (
        <dd className={cn('flex flex-wrap items-center gap-1.5 text-xs', accent ? 'text-white/90' : 'text-muted-foreground')}>
          <span
            className={cn(
              'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-semibold tabular-nums [&_svg]:size-3',
              accent ? 'bg-white/20 text-white' : better == null ? 'bg-gs-a100 text-gs-900' : better ? 'bg-gs-green/15 text-gs-green-fg' : 'bg-gs-red-fg/12 text-gs-red-fg'
            )}
          >
            {trend.change !== 0 && <Arrow aria-hidden="true" />}
            {pct.format(Math.abs(trend.change) * 100)} %<span className="sr-only">{up ? ' більше' : ' менше'}</span>
          </span>
          {trend.text}
        </dd>
      )}
      {note && <dd className={cn('text-xs tabular-nums', accent ? 'text-white/85' : 'text-muted-foreground')}>{note}</dd>}
    </div>
  )
}

/** Тренд: зміна від prev до now (null — порівнювати нема з чим). */
export function trendOf(now, prev, good = true, text = '') {
  if (!(Math.abs(prev) > 0.004)) return null
  return { change: (now - prev) / Math.abs(prev), good, text }
}
