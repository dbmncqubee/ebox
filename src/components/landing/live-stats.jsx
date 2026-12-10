import { useState } from 'react'
import { BadgeCheck, ClipboardCheck, ScanBarcode, Store, Users } from 'lucide-react'

import { daysLabel, formatStat, usePublicStats } from '@/lib/public-stats'
import { cn } from '@/lib/utils'

/*
 * «Перевірено в справжньому магазині» + живі цифри з бази окремими панелями з графіками за 14 днів (власник 2026-12-09:
 * «добавить рядом пользователей всего вместе с работниками владельца количество продаж в день количество открытых смен в день
 * в среднем … не ври только в цифрах»; «чтобы это были все разные панели возможно с графиком»).
 * Цифри — server/public-stats.js; немає зв’язку — лише картка без панелей, нічого не вигадуємо.
 *
 * Розкладка «E» (вибір власника 2026-12-09): ширина як в інших блоків головної, картка на всю ширину, під нею три однакові панелі в ряд; на телефоні — одна під одною.
 */

const PILLS = [
  [ScanBarcode, 'Продажі щодня'],
  [ClipboardCheck, 'Прихід та інвентаризація'],
  [Users, 'Покупці й бонуси'],
]

const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** «2026-12-09» → «9 груд.» (дата вже за Києвом — з сервера). */
const dayLabel = (iso) => dayFmt.format(new Date(`${iso}T00:00:00Z`))

/** Пульсуюча крапка «наживо» (на «менше руху» — без пульсу). */
function LiveDot() {
  return (
    <span className="relative flex size-2">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-gs-accent opacity-60 motion-reduce:hidden" />
      <span className="relative inline-flex size-2 rounded-full bg-gs-accent" />
    </span>
  )
}

/*
 * Графік-стовпчики за днями: минулі дні — сірі, сьогодні — акцент; нуль — тонка риска (чесний нуль), дні до першого дня EBox
 * у базі — ледь помітна риска і підпис «EBox ще не працював». Наведення — день і число в підписі під графіком.
 */
function Bars({ daily, field, label, startDay, active, onActive }) {
  const max = Math.max(1, ...daily.map((d) => d[field]))
  return (
    <div className="flex h-full items-end gap-0.5" onMouseLeave={() => onActive(null)}>
      {daily.map((d, i) => {
        const before = startDay && d.date < startDay
        const today = i === daily.length - 1
        const v = d[field]
        return (
          <span
            key={d.date}
            className="flex h-full flex-1 items-end"
            onMouseEnter={() => onActive(i)}
            aria-label={`${dayLabel(d.date)}: ${before ? 'EBox ще не працював' : `${label} ${v}`}`}
          >
            <span
              className={cn(
                'w-full rounded-t-[4px]',
                before ? 'bg-gs-a200' : today || active === i ? 'bg-gs-accent' : 'bg-gs-500',
                active !== null && active !== i && !today && !before && 'opacity-60'
              )}
              style={{ height: before || v === 0 ? 2 : `${Math.max(6, (v / max) * 100)}%` }}
            />
          </span>
        )
      })}
    </div>
  )
}

/* Лінія «усього користувачів на кінець дня» (лише росте — новий працівник, новий власник). */
function Line({ daily, field, active, onActive }) {
  const max = Math.max(1, ...daily.map((d) => d[field]))
  const n = daily.length
  const x = (i) => (n === 1 ? 50 : (i / (n - 1)) * 100)
  const y = (v) => 96 - (v / max) * 88
  const pts = daily.map((d, i) => `${x(i)},${y(d[field])}`)
  return (
    <div className="relative h-full" onMouseLeave={() => onActive(null)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <polygon points={`0,100 ${pts.join(' ')} 100,100`} className="fill-gs-accent opacity-15" />
        <polyline points={pts.join(' ')} fill="none" className="stroke-gs-accent" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {active !== null && <span className="absolute inset-y-0 w-px bg-gs-500" style={{ left: `${x(active)}%` }} />}
      <div className="absolute inset-0 flex">
        {daily.map((d, i) => (
          <span key={d.date} className="h-full flex-1" onMouseEnter={() => onActive(i)} />
        ))}
      </div>
    </div>
  )
}

/** Одна панель: значок і назва · «наживо» · велике число · пояснення · графік за 14 днів і підпис під ним. */
function StatPanel({ icon: Icon, title, value, hint, live, chart, field, unit, daily, startDay }) {
  const [active, setActive] = useState(null)
  const d = active !== null ? daily[active] : null
  const caption = d
    ? `${dayLabel(d.date)} · ${startDay && d.date < startDay ? 'EBox ще не працював' : `${unit}: ${formatStat(d[field])}`}`
    : `${dayLabel(daily[0].date)} — сьогодні`
  const Chart = chart === 'line' ? Line : Bars
  return (
    <div className="glass-card flex flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-gs-a100">
          <Icon className="size-4 text-gs-accent-ink" />
        </span>
        <span className="font-medium">{title}</span>
        <span className="ml-auto flex items-center gap-1.5 text-small text-muted-foreground">
          <LiveDot />
          наживо
        </span>
      </div>
      <div className="flex flex-col">
        <span className="text-4xl font-semibold tracking-tight tabular-nums">{value}</span>
        <span className="text-small text-muted-foreground">{hint}</span>
        {live && <span className="text-small text-muted-foreground">{live}</span>}
      </div>
      <div className="mt-auto flex flex-col gap-1.5">
        <div className="h-16">
          <Chart daily={daily} field={field} label={unit} startDay={startDay} active={active} onActive={setActive} />
        </div>
        <span className="text-small text-muted-foreground tabular-nums" aria-live="polite">
          {caption}
        </span>
      </div>
    </div>
  )
}

function panelsOf(s) {
  if (!s?.daily?.length) return null
  const avg = `у середньому ${daysLabel(s.days)}`
  const base = { daily: s.daily, startDay: s.startDay }
  return {
    users: { ...base, icon: Users, title: 'Користувачі', value: formatStat(s.users), hint: 'власники й працівники', chart: 'line', field: 'users', unit: 'користувачів' },
    sales: { ...base, icon: ScanBarcode, title: 'Продажі за день', value: formatStat(s.salesPerDay), hint: avg, live: `сьогодні: ${formatStat(s.salesToday)}`, chart: 'bars', field: 'sales', unit: 'продажів' },
    shifts: { ...base, icon: Store, title: 'Відкриті зміни за день', value: formatStat(s.shiftsPerDay), hint: avg, live: `зараз відкрито: ${formatStat(s.openNow)}`, chart: 'bars', field: 'shifts', unit: 'змін' },
  }
}

function Intro({ className }) {
  return (
    <div className={cn('glass-card flex flex-col items-center justify-center gap-3 p-3 text-center', className)}>
      <span className="accent-fill flex size-12 items-center justify-center rounded-2xl text-gs-accent-fg">
        <BadgeCheck className="size-6" />
      </span>
      <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Перевірено в справжньому магазині</h2>
      <p className="max-w-xl text-muted-foreground">
        Кожну функцію EBox перевірили в щоденній роботі — за касою, на складі й з покупцями. Лишилось те, що справді зручно.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {PILLS.map(([Icon, label]) => (
          <span key={label} className="flex items-center gap-1.5 rounded-full bg-gs-a100 px-3 py-1.5 text-small font-medium">
            <Icon className="size-4 text-gs-accent-ink" />
            {label}
          </span>
        ))}
      </div>
    </div>
  )
}

export function LiveStatsSection() {
  const p = panelsOf(usePublicStats())
  return (
    <div className="grid grid-cols-1 w-full gap-3 lg:grid-cols-3">
      <Intro className="lg:col-span-3" />
      {p && (
        <>
          <StatPanel {...p.users} />
          <StatPanel {...p.sales} />
          <StatPanel {...p.shifts} />
        </>
      )}
    </div>
  )
}
