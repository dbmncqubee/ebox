import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Building2, ChevronDown, ChevronLeft, ChevronRight, Plus, Store, Warehouse, X } from 'lucide-react'

import { Breadcrumbs } from '@/components/breadcrumbs'
import { ChoiceCards } from '@/components/choice-cards'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { EmptyState } from '@/components/empty-state'
import { FormBox, SettingRow, SwitchRow } from '@/components/list-box'
import { NetworkHoursSection, PointHoursSection } from '@/components/networks/work-hours-section'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { Pill, PillRow } from '@/components/pill'
import { StoreLayout } from '@/components/store/side-panel'
import { SummaryList, SummaryRow } from '@/components/summary'
import { TimeField } from '@/components/time-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Hint } from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/user-avatar'
import { useWideScreen } from '@/hooks/use-media-query'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork } from '@/hooks/use-networks'
import { getNetworkPeople, schedulePlacesOf, setMemberDays, setMemberWeekday, soloOf, workPlacesOf } from '@/lib/networks'
import { schedulePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { addDays, clockIn, daysOf, hoursSummary, keyOf, pointHoursOf, shiftMinutes, staffDayOf, toMinutes, weekdayOfKey } from '@/lib/work-hours'

/*
 * «Графік» (власник 2026-12-13, варіант B «Місяць»: «видеть свой график: выходные, в каком магазине, до скольки … день на два
 * магазини»; «время работы точек сети и настройку времени работы пользователей удали и перенеси сюда»):
 *   працівник — свій місяць: угорі вибраний день (спершу «Сьогодні»: до скількох, смуга дня, магазини по черзі), під ним календар
 *   на всю ширину — у днях мітки «8–20 Соборній» кольору точки; телефон — той самий календар, ширший, гортається вбік;
 *   власник — «Працівники» (зведення → місяць людини, день натискається → вікно дня) і «Магазини й склади» (години роботи мережі
 *   й точок — раніше в налаштуваннях мережі й точки). Дані — src/lib/work-hours.js (staffDayOf), зберігає lib/networks.
 */

const TZ = 'Europe/Kyiv'
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']
const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']
const DAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const DAY_LONG = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя']
// «Щоп’ятниці так само»
const EVERY = ['Щопонеділка', 'Щовівторка', 'Щосереди', 'Щочетверга', 'Щоп’ятниці', 'Щосуботи', 'Щонеділі']
const OFF_LABEL = { off: 'Вихідний', vacation: 'Відпустка', sick: 'Лікарняний' }
// мітка в клітинці місяця: вихідний — сіра (власник 2026-12-14: «почему нету надписи выходной в календаре»)
const OFF_TONE = { off: 'bg-gs-a200 text-gs-900', vacation: 'bg-gs-amber/15 text-gs-amber-fg', sick: 'bg-gs-red-fg/12 text-gs-red-fg' }
const OFF_TEXT = { vacation: 'text-gs-amber-fg', sick: 'text-gs-red-fg', off: 'text-muted-foreground' }
// кольори точок: синя, зелена, сіра — по черзі (жовта й червона — відпустка й лікарняний)
const TONES = [
  { dot: 'bg-gs-accent', chip: 'bg-gs-accent/12 text-gs-accent-ink' },
  { dot: 'bg-gs-green', chip: 'bg-gs-green/12 text-gs-green-fg' },
  { dot: 'bg-gs-900', chip: 'bg-gs-a200 text-gs-1000' },
]

const parts = (key) => key.split('-').map(Number)
const dayNum = (key) => parts(key)[2]
const dateOf = (key) => `${dayNum(key)} ${MONTHS_OF[parts(key)[1] - 1]}`
const longLabel = (key) => `${DAY_LONG[weekdayOfKey(key)]}, ${dateOf(key)}`
// «08:00» → «8», «12:30» → «12:30»
const short = (t) => t.replace(/^0(?=\d)/, '').replace(/:00$/, '')
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100
  const b = a % 10
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many
}
const hoursText = (min) => `${String(Math.round((min / 60) * 10) / 10).replace('.', ',')} год`
const fullName = (p) => [p?.lastName, p?.firstName].filter(Boolean).join(' ') || formatShortName(p) || 'Працівник'
/** «Магазин на Соборній» → «Соборній» — для вузьких міток. */
const shortPlace = (name = '') => name.replace(/^(магазин|склад|кіоск|точка)\s+((на|у|в|біля)\s+)?/i, '').trim() || name

/** Точки мережі з кольорами (за порядком у мережі). */
function placeMap(network) {
  const all = [...(network?.stores ?? []).map((p) => ({ ...p, kind: 'stores' })), ...(network?.warehouses ?? []).map((p) => ({ ...p, kind: 'warehouses' }))]
  return new Map(all.map((p, i) => [p.id, { ...p, short: shortPlace(p.name), tone: TONES[i % TONES.length] }]))
}

/** Сьогодні й зараз у Києві. */
function useNow() {
  const [now, setNow] = useState(() => clockIn(TZ))
  useEffect(() => {
    const t = setInterval(() => setNow(clockIn(TZ)), 60000)
    return () => clearInterval(t)
  }, [])
  return now
}

const nowText = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/* ───────────── сторінка ───────────── */

/** /networks/:id/schedule — свій графік (працівник) чи «Працівники» (власник); …/people/:userId, …/places[/…] — власник. */
export function SchedulePage() {
  const { networkId, section, a, b } = useParams()
  const network = useNetwork(networkId)
  const { currentUser } = useAuth()
  useEffect(() => {
    if (network) document.title = `Графік · ${network.name} — EBox`
  }, [network])
  if (!network) return <NotFound title="Мережу не знайдено" />
  const owner = Boolean(network.access?.isOwner)
  const self = currentUser?.id ?? null
  if (!owner) {
    if (section) return <Navigate to={schedulePath(network.id)} replace />
    return <MonthPage network={network} userId={self} />
  }
  if (section === 'people' && a) return <MonthPage network={network} userId={a} editable />
  if (section === 'places' && a === 'network' && !b) return <NetworkHoursPage network={network} />
  if (section === 'places' && (a === 'stores' || a === 'warehouses') && b) return <PointHoursPage network={network} kind={a} itemId={b} />
  if (section === 'places' && !a) return <PlacesPage network={network} />
  if (section) return <Navigate to={schedulePath(network.id)} replace />
  return <PeoplePage network={network} />
}

/** Власник: «Працівники · Магазини й склади». */
function OwnerTabs({ network, value }) {
  const navigate = useNavigate()
  return (
    <PillRow label="Графік">
      <Pill selected={value === 'people'} onClick={() => navigate(schedulePath(network.id))}>
        Працівники
      </Pill>
      <Pill selected={value === 'places'} onClick={() => navigate(schedulePath(network.id, 'places'))}>
        {soloOf(network) ? (soloOf(network).kind === 'stores' ? 'Магазин' : 'Склад') : 'Магазини й склади'}
      </Pill>
    </PillRow>
  )
}

/* ───────────── власник: працівники ───────────── */

function PeoplePage({ network }) {
  const now = useNow()
  const places = useMemo(() => placeMap(network), [network])
  const people = getNetworkPeople(network).members.filter((p) => p.id !== network.ownerId)
  return (
    <StoreLayout header={<OwnerTabs network={network} value="people" />}>
      <h1 className="sr-only">Графік · Працівники</h1>
      <div data-glass-body="" className="flex flex-col gap-3">
        {people.length ? (
          <SummaryList label="Працівники">
            {people.map((p) => (
              <SummaryRow
                key={p.id}
                media={<UserAvatar user={p} className="size-10" fallbackClassName="text-sm" />}
                title={fullName(p)}
                status={todayStatus(network, p.id, now, places)}
                to={schedulePath(network.id, 'people', p.id)}
              />
            ))}
          </SummaryList>
        ) : (
          <EmptyState title="Працівників ще немає">Додайте людей у «Працівники» — тут з’явиться їхній графік.</EmptyState>
        )}
      </div>
    </StoreLayout>
  )
}

/** «Сьогодні 08:00–12:00 Соборній · 12:30–20:00 Садовій» / «Сьогодні вихідний» / «У відпустці до 31 грудня». */
function todayStatus(network, userId, now, places) {
  const placeIds = workPlacesOf(network, userId)
  const day = staffDayOf(network, userId, placeIds, now.date)
  if (day.kind === 'work') return `Сьогодні ${day.shifts.map((s) => `${s.allDay ? 'цілодобово' : `${s.from}–${s.to}`} ${places.get(s.at)?.short ?? ''}`.trim()).join(' · ')}`
  if (day.kind === 'off') return 'Сьогодні вихідний'
  let end = now.date
  while (staffDayOf(network, userId, placeIds, addDays(end, 1)).kind === day.kind && end < addDays(now.date, 90)) end = addDays(end, 1)
  return `${day.kind === 'vacation' ? 'У відпустці' : 'На лікарняному'} до ${dateOf(end)}`
}

/* ───────────── власник: магазини й склади ───────────── */

function pointStatus(network, item) {
  const h = pointHoursOf(network, item)
  if (h.kind === 'any') return 'Цілодобово'
  if (h.kind === 'own') return `Свій графік · ${hoursSummary(h.days)}`
  return `Як у мережі · ${h.days ? hoursSummary(h.days) : 'цілодобово'}`
}

function PlacesPage({ network }) {
  const solo = soloOf(network)
  const common = daysOf(network.hours)
  return (
    <StoreLayout header={<OwnerTabs network={network} value="places" />}>
      <h1 className="sr-only">Графік · Магазини й склади</h1>
      <div data-glass-body="" className="flex flex-col gap-3">
        <SummaryList label="Години роботи">
          {!solo && (
            <SummaryRow
              key="network"
              icon={Building2}
              title="Уся мережа"
              status={common ? `${hoursSummary(common)} · для точок без свого графіка` : 'Цілодобово · для точок без свого графіка'}
              to={schedulePath(network.id, 'places', 'network')}
            />
          )}
          {[...network.stores.map((x) => ['stores', x]), ...network.warehouses.map((x) => ['warehouses', x])].map(([kind, item]) => (
            <SummaryRow
              key={item.id}
              icon={kind === 'stores' ? Store : Warehouse}
              title={item.name}
              status={pointStatus(network, item)}
              to={schedulePath(network.id, 'places', kind, item.id)}
            />
          ))}
        </SummaryList>
        <p className="px-3 text-sm text-muted-foreground">Працівник без свого графіка працює за годинами своєї точки.</p>
      </div>
    </StoreLayout>
  )
}

function NetworkHoursPage({ network }) {
  if (soloOf(network)) return <Navigate to={schedulePath(network.id, 'places')} replace />
  return (
    <div className={PAGE}>
      <SettingsHeader
        title="Уся мережа"
        crumbs={[{ label: 'Графік', to: schedulePath(network.id) }, { label: 'Магазини й склади', to: schedulePath(network.id, 'places') }, { label: 'Уся мережа' }]}
      />
      <Blocks blocks={[{ title: 'Години роботи', untitled: true, content: <NetworkHoursSection network={network} /> }]} />
    </div>
  )
}

function PointHoursPage({ network, kind, itemId }) {
  const item = network[kind]?.find((x) => x.id === itemId)
  if (!item) return <Navigate to={schedulePath(network.id, 'places')} replace />
  return (
    <div className={PAGE}>
      <SettingsHeader
        title={item.name}
        crumbs={[{ label: 'Графік', to: schedulePath(network.id) }, { label: soloOf(network) ? (kind === 'stores' ? 'Магазин' : 'Склад') : 'Магазини й склади', to: schedulePath(network.id, 'places') }, { label: item.name }]}
      />
      <Blocks blocks={[{ title: 'Години роботи', untitled: true, content: <PointHoursSection network={network} kind={kind} item={item} /> }]} />
    </div>
  )
}

/* ───────────── місяць людини ───────────── */

/** Кружок кольору точки. */
function Dot({ place, className }) {
  return <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', place?.tone.dot ?? 'bg-gs-900', className)} />
}

/** Смуга дня: відрізки кольором точки, риска «зараз»; межі — від 07:00 до 21:00 або ширше, якщо зміни довші. */
function DayBar({ shifts, places, now }) {
  const ends = shifts.map((s) => (s.allDay ? [0, 1440] : [toMinutes(s.from), toMinutes(s.to) <= toMinutes(s.from) ? 1440 : toMinutes(s.to)]))
  const from = Math.min(7 * 60, ...ends.map((e) => Math.floor(e[0] / 60) * 60))
  const to = Math.max(21 * 60, ...ends.map((e) => Math.ceil(e[1] / 60) * 60))
  const pos = (m) => `${((m - from) / (to - from)) * 100}%`
  const step = to - from > 16 * 60 ? 6 : 4
  const ticks = []
  for (let h = Math.ceil((from / 60 + 1) / step) * step; h * 60 < to; h += step) ticks.push(h)
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      <div className="relative h-3 rounded-full bg-gs-a200">
        {shifts.map((s, i) => (
          <span key={i} className={cn('absolute inset-y-0 rounded-full', places.get(s.at)?.tone.dot ?? 'bg-gs-900')} style={{ left: pos(ends[i][0]), width: `calc(${pos(ends[i][1])} - ${pos(ends[i][0])})` }} />
        ))}
        {now != null && now >= from && now <= to && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-gs-1000" style={{ left: pos(now) }} />}
      </div>
      <div className="relative h-4 text-xs text-muted-foreground tabular-nums">
        {ticks.map((h) => (
          <span key={h} className="absolute -translate-x-1/2" style={{ left: pos(h * 60) }}>
            {String(h).padStart(2, '0')}:00
          </span>
        ))}
      </div>
    </div>
  )
}

/** Зміни дня: точка · час · стан («Ви тут зараз · до 12:00», «через 1 год 50 хв»). */
function ShiftList({ shifts, places, now }) {
  return (
    <ul className="flex flex-col gap-3">
      {shifts.map((s, i) => {
        const start = toMinutes(s.from)
        let end = toMinutes(s.to)
        if (end <= start) end += 1440
        const on = now != null && (s.allDay || (start <= now && now < end))
        const soon = now != null && !s.allDay && start > now ? start - now : 0
        return (
          <li key={i} className="flex min-h-6 items-center gap-3 text-sm">
            <Dot place={places.get(s.at)} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium break-words">{places.get(s.at)?.name ?? 'Точку видалено'}</span>
              {on && <span className="text-xs font-semibold text-gs-accent-ink">{s.allDay ? 'Ви тут сьогодні' : `Ви тут зараз · до ${s.to}`}</span>}
              {soon > 0 && <span className="text-xs text-muted-foreground">через {soon >= 60 ? `${Math.floor(soon / 60)} год ` : ''}{soon % 60 ? `${soon % 60} хв` : ''}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{s.allDay ? 'Цілодобово' : `${s.from}–${s.to}`}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** Вибраний день угорі: назва → «Працюєте до» → смуга дня → точки по черзі. Власнику — «Змінити». */
function DayCard({ dayKey, day, places, now, wide, self, onEdit }) {
  const today = dayKey === now.date
  const work = day.kind === 'work'
  const timed = day.shifts.filter((s) => !s.allDay)
  const last = timed.length ? timed.reduce((a, s) => (toMinutes(s.to) <= toMinutes(s.from) || toMinutes(s.to) > toMinutes(a.to) ? s : a)) : null
  const minutes = day.shifts.reduce((a, s) => a + shiftMinutes(s), 0)
  // зміна сьогодні вже закінчилась (нічна — ні)
  const over = today && last && toMinutes(last.to) > toMinutes(last.from) && now.minutes >= toMinutes(last.to)
  const where = day.shifts.length > 1 ? `${day.shifts.length} ${plural(day.shifts.length, 'точка', 'точки', 'точок')}` : places.get(day.shifts[0]?.at)?.name
  return (
    <section aria-label={longLabel(dayKey)} className="glass-card flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold">{today ? `Сьогодні, ${DAY_LONG[weekdayOfKey(dayKey)].toLowerCase()}` : longLabel(dayKey)}</h2>
          <span className="text-sm text-muted-foreground">
            {today ? `${dateOf(dayKey)} · зараз ${nowText(now.minutes)}` : work ? [minutes ? hoursText(minutes) : null, where].filter(Boolean).join(' · ') : day.dated ? 'Так задано на цей день' : 'Як щотижня'}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
            {work && last ? (
              <>
                <span className="text-sm text-muted-foreground">{today ? (self ? (over ? 'Працювали до' : 'Працюєте до') : 'Зміна до') : `З ${timed[0].from} до`}</span>
                <span className="text-2xl leading-none font-semibold tabular-nums">{last.to}</span>
              </>
            ) : work ? (
              <span className="text-2xl leading-none font-semibold">Цілодобово</span>
            ) : (
              <span className={cn('text-2xl leading-none font-semibold', OFF_TEXT[day.kind])}>{OFF_LABEL[day.kind]}</span>
            )}
        </div>
      </div>
      {work && (
        <>
          <DayBar shifts={day.shifts} places={places} now={today ? now.minutes : null} />
          <ShiftList shifts={day.shifts} places={places} now={today ? now.minutes : null} />
        </>
      )}
      {/* власнику — змінити цей день (кнопка під змістом, праворуч — власник 2026-12-09) */}
      {onEdit && (
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={onEdit}>
            Змінити день
          </Button>
        </div>
      )}
    </section>
  )
}

/** Зміна в клітинці: «8–12 Соборній» — мітка кольору точки (не кнопка). */
function ShiftChip({ s, place }) {
  return (
    <span className={cn('flex h-6 min-w-0 items-center gap-1 rounded-sm px-1 text-xs', place?.tone.chip ?? 'bg-gs-a200')}>
      <span className="shrink-0 font-semibold tabular-nums">{s.allDay ? '0–24' : `${short(s.from)}–${short(s.to)}`}</span>
      <span className="truncate">{place?.short ?? '—'}</span>
    </span>
  )
}

function MonthCell({ dayKey, day, places, selected, today, onPick }) {
  const work = day.kind === 'work'
  const label = work ? day.shifts.map((s) => `${places.get(s.at)?.name ?? ''} ${s.allDay ? 'цілодобово' : `${s.from}–${s.to}`}`).join(', ') : OFF_LABEL[day.kind].toLowerCase()
  return (
    <button
      type="button"
      onClick={() => onPick(dayKey)}
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      aria-label={`${longLabel(dayKey)}: ${label}`}
      className={cn(
        'flex min-h-16 min-w-0 flex-col gap-1 rounded-md px-1 py-1.5 text-left outline-none transition-colors hover:bg-gs-a200 focus-visible:bg-gs-a200',
        // вибраний — синя рамка всього дня, сьогодні — сіра (власник 2026-12-13: «обводку числа не делай синей, только обводку
        // полного блока с числом»)
        selected ? 'ring-2 ring-gs-accent ring-inset' : today && 'ring-2 ring-gs-line ring-inset'
      )}
    >
      <span className={cn('flex size-6 shrink-0 items-center justify-center text-sm tabular-nums', work || today ? 'font-semibold' : 'text-muted-foreground')}>{dayNum(dayKey)}</span>
      {work && day.shifts.map((s, i) => <ShiftChip key={i} s={s} place={places.get(s.at)} />)}
      {OFF_TONE[day.kind] && <span className={cn('flex h-6 items-center rounded-sm px-1.5 text-xs font-semibold', OFF_TONE[day.kind])}>{OFF_LABEL[day.kind]}</span>}
    </button>
  )
}

/**
 * Перемикач місяця: ‹ Грудень 2026 ▾ ›. Назва натискається — список місяців року, рік стрілками (власник 2026-12-13: «выбор месяца
 * сделай как в календаре: при нажатии на месяц сразу показывается выбор месяца» — як у components/date-picker).
 */
function MonthSwitch({ month, onChange, className }) {
  const [y, m] = month
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(y)
  const go = (n) => {
    const t = new Date(Date.UTC(y, m - 1 + n, 1))
    onChange([t.getUTCFullYear(), t.getUTCMonth() + 1])
  }
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <Hint label="Попередній місяць">
        <Button type="button" variant="secondary" size="icon" aria-label="Попередній місяць" onClick={() => go(-1)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
      </Hint>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setYear(y)
          setOpen(next)
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${MONTHS[m - 1]} ${y} — обрати місяць`}
            className="flex h-10 min-w-36 flex-1 items-center justify-center gap-1 rounded-md px-3 text-sm font-semibold tabular-nums outline-none transition-colors hover:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a200 lg:flex-none"
          >
            {MONTHS[m - 1]} {y}
            <ChevronDown className={cn('size-4 text-gs-900 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="center" className="flex w-[21rem] flex-col gap-3 p-3">
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="secondary" size="icon" aria-label="Попередній рік" onClick={() => setYear(year - 1)}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <span className="text-base font-semibold tabular-nums" aria-live="polite">
              {year}
            </span>
            <Button type="button" variant="secondary" size="icon" aria-label="Наступний рік" onClick={() => setYear(year + 1)}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-2" role="listbox" aria-label={`Місяці ${year}`}>
            {MONTHS.map((name, i) => {
              const current = year === y && i === m - 1
              return (
                <button
                  key={name}
                  type="button"
                  role="option"
                  aria-selected={current}
                  onClick={() => {
                    onChange([year, i + 1])
                    setOpen(false)
                  }}
                  className={cn(
                    'flex h-10 w-full items-center justify-center rounded-md text-sm outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                    current ? 'accent-fill font-semibold' : 'text-gs-1000 hover:bg-gs-a200'
                  )}
                >
                  {name}
                </button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
      <Hint label="Наступний місяць">
        <Button type="button" variant="secondary" size="icon" aria-label="Наступний місяць" onClick={() => go(1)}>
          <ChevronRight aria-hidden="true" />
        </Button>
      </Hint>
    </div>
  )
}

/** Підсумок місяця: «15 робочих днів · 169 год · відпустка 24–31 грудня». */
function monthSummary(month, days) {
  const work = days.filter((d) => d.day.kind === 'work')
  const minutes = work.reduce((a, d) => a + d.day.shifts.reduce((b, s) => b + shiftMinutes(s), 0), 0)
  const out = [`${work.length} ${plural(work.length, 'робочий день', 'робочі дні', 'робочих днів')}`]
  if (minutes) out.push(hoursText(minutes))
  for (const kind of ['vacation', 'sick']) {
    const runs = []
    for (const d of days) {
      const last = runs[runs.length - 1]
      if (d.day.kind !== kind) continue
      if (last && last.end === dayNum(d.key) - 1) last.end = dayNum(d.key)
      else runs.push({ start: dayNum(d.key), end: dayNum(d.key) })
    }
    if (runs.length) out.push(`${kind === 'vacation' ? 'відпустка' : 'лікарняний'} ${runs.map((r) => (r.start === r.end ? r.start : `${r.start}–${r.end}`)).join(', ')} ${MONTHS_OF[month[1] - 1]}`)
  }
  return out
}

/** Місяць людини: угорі вибраний день, під ним календар. editable — власник змінює день (вікно). */
function MonthPage({ network, userId, editable = false }) {
  const wide = useWideScreen()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const places = useMemo(() => placeMap(network), [network])
  const placeIds = useMemo(() => workPlacesOf(network, userId), [network, userId])
  const person = editable ? getNetworkPeople(network).members.find((p) => p.id === userId) : null
  const initial = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : now.date
  const [selected, setSelected] = useState(initial)
  const [month, setMonth] = useState(() => parts(initial).slice(0, 2))
  const [editing, setEditing] = useState(false)
  const pick = (key) => {
    setSelected(key)
    setParams((p) => {
      const next = new URLSearchParams(p)
      if (key === now.date) next.delete('day')
      else next.set('day', key)
      return next
    }, { replace: true })
  }
  const toToday = () => {
    setMonth(parts(now.date).slice(0, 2))
    pick(now.date)
  }
  const changeMonth = (next) => {
    setMonth(next)
    const [ty, tm] = parts(now.date)
    pick(next[0] === ty && next[1] === tm ? now.date : keyOf(next[0], next[1], 1))
  }

  const [y, m] = month
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const days = Array.from({ length }, (_, i) => {
    const key = keyOf(y, m, i + 1)
    return { key, day: staffDayOf(network, userId, placeIds, key) }
  })
  const lead = weekdayOfKey(keyOf(y, m, 1))
  const selectedDay = staffDayOf(network, userId, placeIds, selected)
  const summary = monthSummary(month, days)

  // телефон (власник 2026-12-13: «шире … как на ПК, приближённый»): календар тієї самої ширини, що на ПК, гортається вбік —
  // вибраний день посередині
  const scrollRef = useRef(null)
  const firstScroll = useRef(true)
  useEffect(() => {
    const box = scrollRef.current
    const cell = box?.querySelector('[aria-pressed="true"]')
    if (wide || !box || !cell) return
    box.scrollTo({ left: cell.offsetLeft - (box.clientWidth - cell.offsetWidth) / 2, behavior: firstScroll.current ? 'instant' : 'smooth' })
    firstScroll.current = false
  }, [selected, wide, month])

  if (editable && !person) return <Navigate to={schedulePath(network.id)} replace />
  const name = person ? fullName(person) : null

  const bar = (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 max-lg:flex-1">
        <MonthSwitch month={month} onChange={changeMonth} className="max-lg:flex-1" />
        <Button type="button" variant="secondary" onClick={toToday}>
          Сьогодні
        </Button>
      </div>
      {wide && <span className="text-sm text-muted-foreground">{summary.join(' · ')}</span>}
    </div>
  )
  return (
    <StoreLayout
      // власнику — шлях першим рядком (правило 5: «угорі — шлях»), місяць — під ним
      header={name ? <Breadcrumbs items={[{ label: 'Графік', to: schedulePath(network.id) }, { label: name }]} /> : bar}
    >
      <h1 className="sr-only">{name ? `Графік · ${name}` : 'Мій графік'}</h1>
      <div data-glass-body="" className="flex flex-col gap-3">
        {name && bar}
        <DayCard dayKey={selected} day={selectedDay} places={places} now={now} wide={wide} self={!editable} onEdit={editable ? () => setEditing(true) : null} />
        <section aria-label={`${MONTHS[m - 1]} ${y}`} className="flex flex-col gap-3">
          <div ref={scrollRef} className={cn(!wide && 'no-scrollbar relative -mx-3 overflow-x-auto px-3')}>
            <div className={cn('flex flex-col gap-3', !wide && 'w-[60rem]')}>
              {/* дні тижня — як шапка таблиці: сіра лінія лише під нею */}
              <div className="grid grid-cols-7 gap-3 border-b border-gs-line px-1 pb-3">
                {DAY_SHORT.map((x) => (
                  <span key={x} className="w-6 text-center text-xs font-medium text-muted-foreground">
                    {x}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-3">
                {Array.from({ length: lead }, (_, i) => (
                  <span key={`e${i}`} />
                ))}
                {days.map((d) => (
                  <MonthCell key={d.key} dayKey={d.key} day={d.day} places={places} selected={d.key === selected} today={d.key === now.date} onPick={pick} />
                ))}
              </div>
            </div>
          </div>
          {!wide && <p className="text-sm text-muted-foreground">{summary.map((x, i) => <span key={i} className="whitespace-nowrap">{i ? ` · ${x}` : x}</span>)}</p>}
        </section>
      </div>
      {editing && <DayDialog network={network} userId={userId} name={name} dayKey={selected} day={selectedDay} places={places} placeIds={placeIds} onClose={() => setEditing(false)} />}
    </StoreLayout>
  )
}

/* ───────────── власник: вікно дня людини ───────────── */

const KINDS = [
  { value: 'week', label: 'Як щотижня' },
  { value: 'work', label: 'Працює' },
  { value: 'off', label: 'Вихідний' },
  { value: 'vacation', label: 'Відпустка' },
  { value: 'sick', label: 'Лікарняний' },
]

/** Зміни перетинаються? (нічна — до ранку наступного дня) */
function overlaps(shifts) {
  const spans = shifts.map((s) => {
    const a = toMinutes(s.from)
    let b = toMinutes(s.to)
    if (b <= a) b += 1440
    return [a, b]
  })
  return spans.some((x, i) => spans.some((y, j) => i < j && x[0] < y[1] && y[0] < x[1]))
}

function DayDialog({ network, userId, name, dayKey, day, places, placeIds, onClose }) {
  const mine = schedulePlacesOf(network, userId)
  const first = mine[0]?.id ?? [...places.keys()][0]
  const weekday = weekdayOfKey(dayKey)
  const [kind, setKind] = useState(day.dated ? day.kind : 'week')
  const [shifts, setShifts] = useState(() => {
    const timed = day.shifts.filter((s) => !s.allDay).map(({ at, from, to }) => ({ at, from, to }))
    return timed.length ? timed : [{ at: day.shifts[0]?.at ?? first, from: '09:00', to: '21:00' }]
  })
  const [until, setUntil] = useState(dayKey)
  const [repeat, setRepeat] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const setShift = (i, patch) => setShifts((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const addShift = () =>
    setShifts((list) => {
      const last = list[list.length - 1]
      const free = mine.find((p) => !list.some((s) => s.at === p.id))?.id ?? last.at
      // друга зміна — одразу після першої, до 3 год (не пізніше 23:00)
      const start = toMinutes(last.to)
      const end = Math.min(start + 180, 23 * 60)
      const at = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      return [...list, { at: free, from: at(start), to: end > start ? at(end) : '23:59' }]
    })
  const weekShift = staffDayOf({ ...network, staffAccess: { ...network.staffAccess, [userId]: { ...network.staffAccess?.[userId], dates: undefined } } }, userId, placeIds, dayKey)
  const weekText = weekShift.kind === 'work' ? weekShift.shifts.map((s) => `${s.allDay ? 'цілодобово' : `${s.from}–${s.to}`} ${places.get(s.at)?.short ?? ''}`).join(' · ') : 'вихідний'

  const save = async () => {
    setError('')
    if (kind === 'work') {
      if (shifts.some((s) => !s.at)) return setError('Оберіть магазин чи склад для кожної зміни')
      if (shifts.some((s) => s.from === s.to)) return setError('Початок і кінець зміни однакові')
      if (overlaps(shifts)) return setError('Зміни накладаються — одна людина не може бути у двох місцях одночасно')
      if (repeat && new Set(shifts.map((s) => s.at)).size < shifts.length) return setError('Щотижня — одна зміна в точці за день. Вимкніть «так само» або залиште одну')
    }
    if ((kind === 'vacation' || kind === 'sick') && until < dayKey) return setError('Кінець раніше за початок')
    setBusy(true)
    try {
      if (kind === 'week') await setMemberDays(network.id, userId, [dayKey], null)
      else if (kind === 'work' && repeat) await setMemberWeekday(network.id, userId, weekday, shifts, placeIds.length ? placeIds : mine.map((p) => p.id), dayKey)
      else if (kind === 'off' && repeat) await setMemberWeekday(network.id, userId, weekday, [], placeIds.length ? placeIds : mine.map((p) => p.id), dayKey)
      else if (kind === 'work') await setMemberDays(network.id, userId, [dayKey], { shifts })
      else {
        const keys = [dayKey]
        while (keys[keys.length - 1] < until && keys.length < 366) keys.push(addDays(keys[keys.length - 1], 1))
        await setMemberDays(network.id, userId, keys, { off: kind })
      }
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {name} · {longLabel(dayKey).toLowerCase()}
          </DialogTitle>
          <DialogDescription>Щотижня цього дня: {weekText}.</DialogDescription>
        </DialogHeader>
        <FormBox>
          <SettingRow label="Цей день" control={<ChoiceCards label="Цей день" options={KINDS} value={kind} onChange={setKind} />} />
          {kind === 'work' &&
            shifts.map((s, i) => (
              <div key={i} className="flex flex-col gap-2">
                <span className="text-sm font-medium">{shifts.length === 1 ? 'Де й коли' : i === 0 ? 'Спершу' : 'Потім'}</span>
                <div className="flex flex-col gap-3">
                  <Select value={s.at} onValueChange={(at) => setShift(i, { at })}>
                    <SelectTrigger className="w-full" aria-label={`Зміна ${i + 1}: де`}>
                      <SelectValue placeholder="Магазин чи склад" />
                    </SelectTrigger>
                    <SelectContent>
                      {mine.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-3">
                    <TimeField id={`shift-${i}-from`} value={s.from} onChange={(from) => from && setShift(i, { from })} label={`Зміна ${i + 1}: з`} />
                    <span className="text-muted-foreground" aria-hidden="true">
                      –
                    </span>
                    <TimeField id={`shift-${i}-to`} value={s.to} onChange={(to) => to && setShift(i, { to })} label={`Зміна ${i + 1}: до`} />
                    {shifts.length > 1 && (
                      <Hint label="Прибрати зміну">
                        <Button type="button" variant="ghost" size="icon" aria-label={`Прибрати зміну ${i + 1}`} className="ml-auto" onClick={() => setShifts((list) => list.filter((_, j) => j !== i))}>
                          <X aria-hidden="true" />
                        </Button>
                      </Hint>
                    )}
                  </div>
                </div>
              </div>
            ))}
          {kind === 'work' && mine.length > 1 && (
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={addShift}>
                <Plus aria-hidden="true" />
                Додати ще точку
              </Button>
            </div>
          )}
          {(kind === 'vacation' || kind === 'sick') && (
            <SettingRow
              label="До якого дня"
              hint="Включно"
              control={<DateField id="day-until" value={parseIso(until)} onChange={(d) => d && setUntil(isoOf(d))} min={parseIso(dayKey)} title="До якого дня" />}
            />
          )}
          {(kind === 'work' || kind === 'off') && (
            <SwitchRow id="day-repeat" label={`${EVERY[weekday]} так само`} description={repeat ? 'Стане звичайним тижнем людини' : `Інакше — лише ${dateOf(dayKey)}`} checked={repeat} onChange={setRepeat} />
          )}
        </FormBox>
        {/* помилка — над кнопками, поза прокруткою: її видно одразу після «Зберегти» */}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="button" onClick={save} disabled={busy}>
            Зберегти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

