import { useLayoutEffect, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

/*
 * Стовпчиковий графік (SVG, без бібліотек) — DESIGN.md: кольори лише з токенів, текст 12px сірий,
 * лінії сітки кольору рамок. Стовпчик складений із частин series (знизу вгору); наведення — підказка
 * як у всій програмі (темне тло, назва → значення праворуч сірим).
 *   data   — [{ key, short, label, ...значення }]
 *   series — [{ key, label, className }] (className — колір: 'fill-primary', 'fill-chart-2'…)
 *   format — як показати число (гроші); details(item) — [[назва, значення]] для підказки
 */
const HEIGHT = 240
const PAD = { top: 8, right: 0, bottom: 24, left: 56 }

/** «12,5 тис.» — підписи осі. */
const axis = new Intl.NumberFormat('uk-UA', { notation: 'compact', maximumFractionDigits: 1 })

function niceMax(value) {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10
  return step * power
}

export function BarChart({ data, series, format = String, details, label, className }) {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null) // index

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const totalOf = (item) => series.reduce((acc, s) => acc + Math.max(0, item[s.key] ?? 0), 0)
  const max = niceMax(Math.max(0, ...data.map(totalOf)))
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const slot = data.length ? plotW / data.length : 0
  const barW = Math.max(2, Math.min(40, slot * 0.6))
  const y = (v) => PAD.top + plotH - (v / max) * plotH
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max)
  // підписи осі X — не тісніше ніж через 32px
  const every = Math.max(1, Math.ceil(32 / Math.max(slot, 1)))
  const item = hover != null ? data[hover] : null

  return (
    <div ref={ref} className={cn('relative w-full', className)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={label} className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth="1" />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-xs tabular-nums">
                {axis.format(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + i * slot + (slot - barW) / 2
            let acc = 0
            return (
              <g key={d.key}>
                {series.map((s) => {
                  const v = Math.max(0, d[s.key] ?? 0)
                  if (!v) return null
                  const top = y(acc + v)
                  const h = y(acc) - top
                  acc += v
                  return <rect key={s.key} x={x} y={top} width={barW} height={Math.max(h, 0.5)} className={cn(s.className, hover === i && 'opacity-80')} />
                })}
                {i % every === 0 && (
                  <text x={x + barW / 2} y={HEIGHT - 6} textAnchor="middle" className="fill-muted-foreground text-xs tabular-nums">
                    {d.short}
                  </text>
                )}
                {/* уся висота колонки — ціль наведення */}
                <rect
                  x={PAD.left + i * slot}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover((h) => (h === i ? null : h))}
                />
              </g>
            )
          })}
        </svg>
      )}
      {item && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 flex w-max max-w-64 flex-col gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background"
          style={{
            left: Math.min(Math.max(PAD.left + hover * slot + slot / 2 - 96, 0), Math.max(width - 192, 0)),
            top: Math.max(y(totalOf(item)) - 8, 0),
            transform: 'translateY(-100%)',
          }}
        >
          <span className="font-medium">{item.label}</span>
          {(details ? details(item) : series.map((s) => [s.label, format(item[s.key] ?? 0)])).map(([name, value]) => (
            <span key={name} className="flex items-center justify-between gap-4">
              <span>{name}</span>
              <span className="text-background/60 tabular-nums">{value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** Легенда графіка: квадратик кольору → назва, 8px; пункти через 16px. */
export function ChartLegend({ series }) {
  return (
    <ul className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-2">
          <svg width="10" height="10" aria-hidden="true">
            <rect width="10" height="10" rx="2" className={s.className} />
          </svg>
          {s.label}
        </li>
      ))}
    </ul>
  )
}
