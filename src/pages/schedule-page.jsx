import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BellRing, Building2, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus, Store, Users, Warehouse, X } from 'lucide-react'

import { Breadcrumbs } from '@/components/breadcrumbs'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { EmptyState } from '@/components/empty-state'
import { FormBox, SettingRow, SwitchRow } from '@/components/list-box'
import { NetworkHoursSection, PointHoursSection } from '@/components/networks/work-hours-section'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { PanelIconButton } from '@/components/panel-icon-button'
import { Pill, PillRow } from '@/components/pill'
import { QuantityStepper } from '@/components/quantity-stepper'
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
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork } from '@/hooks/use-networks'
import { endMemberAway, getNetworkPeople, schedulePlacesOf, setMemberAway, setMemberDates, setMemberWeekday, soloOf, workPlacesOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { pushHint, pushHintSeen } from '@/lib/push'
import { schedulePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { addDays, awayOn, clockIn, dayMinutes, daysOf, hasOwnSchedule, hoursSummary, keyOf, pointHoursOf, putAway, staffDayOf, toMinutes, weekdayOfKey } from '@/lib/work-hours'

/*
 * «Графік» (власник 2026-12-13, варіант B «Місяць»: «видеть свой график: выходные, в каком магазине, до скольки … день на два
 * магазини»; «время работы точек сети и настройку времени работы пользователей удали и перенеси сюда»):
 *   працівник — свій місяць: угорі вибраний день (спершу «Сьогодні»: до скількох, смуга дня, магазини по черзі), під ним календар
 *   на всю ширину — у днях мітки «8–20 Соборній» кольору точки; телефон — той самий календар, ширший, гортається вбік;
 *   власник — «Працівники» (першим — він сам: «он же тоже может быть работником», власник 2026-12-17; зведення → місяць людини, день натискається → вікно дня) і «Магазини й склади» (години роботи мережі
 *   й точок — раніше в налаштуваннях мережі й точки). Дані — src/lib/work-hours.js (staffDayOf), зберігає lib/networks.
 */

const TZ = 'Europe/Kyiv'
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']
const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']
const DAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const DAY_LONG = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя']
const OFF_LABEL = { off: 'Вихідний', vacation: 'Відпустка', sick: 'Лікарняний', away: 'Не працює' }
// клітинка місяця: відпустка — жовта, лікарняний — червоний (вихідний — сірий, cellTone); на телефоні — коротко
const AWAY_TINT = { vacation: 'bg-gs-amber/15 text-gs-amber-fg', sick: 'bg-gs-red-fg/12 text-gs-red-fg' }
const OFF_SHORT = { off: 'вих.', vacation: 'відп.', sick: 'лік.', away: 'не пр.' }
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
/** «5 січня», а не цього року — «5 січня 2027»: «Тимчасово не працює» буває й на роки. */
const dateYear = (key) => `${dateOf(key)}${key.slice(0, 4) === clockIn(TZ).date.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`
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
/** «Магазин на Соборній» → «Соборній», «Кіоск біля парку» → «Біля парку» («парку» — незрозуміло де) — для вузьких міток. */
const shortPlace = (name = '') => {
  const rest = name.replace(/^(магазин|склад|кіоск|точка)\s+((на|у|в)\s+)?/i, '').trim()
  return rest ? rest[0].toUpperCase() + rest.slice(1) : name
}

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
    return <MonthPage network={network} userId={self} self />
  }
  if (section === 'people' && a) return <MonthPage network={network} userId={a} editable self={a === self} />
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
  const { owner, members } = getNetworkPeople(network)
  const people = [owner, ...members.filter((p) => p.id !== network.ownerId)].filter(Boolean)
  return (
    <StoreLayout header={<OwnerTabs network={network} value="people" />}>
      <h1 className="sr-only">Графік · Працівники</h1>
      <div data-glass-body="" className={cn(PAGE, 'gap-3')}>
        {people.length > 0 && (
          <SummaryList label="Працівники">
            {people.map((p) => (
              <SummaryRow
                key={p.id}
                media={<UserAvatar user={p} className="size-10" fallbackClassName="text-sm" />}
                title={p.id === network.ownerId ? `${fullName(p)} (ви)` : fullName(p)}
                status={p.id === network.ownerId && !hasOwnSchedule(network, p.id) ? 'Графік не задано' : todayStatus(network, p.id, now, places)}
                to={schedulePath(network.id, 'people', p.id)}
              />
            ))}
          </SummaryList>
        )}
        {!people.some((p) => p.id !== network.ownerId) && (
          <EmptyState icon={Users} title="Працівників ще немає">Додайте людей у «Працівники» — тут з’явиться їхній графік.</EmptyState>
        )}
      </div>
    </StoreLayout>
  )
}

/** «Тимчасово не працює до 20 грудня» / «Тимчасово не працює» — дати повернення немає. */
const awayText = (day) => `Тимчасово не працює${day.until ? ` до ${dateYear(day.until)}` : ''}`

/** «Тимчасово, до 20 грудня» / «Тимчасово, без дати повернення» — у картці дня, де вже великим «Не працює». */
const backText = (day) => (day.until ? `Тимчасово, до ${dateYear(day.until)}` : 'Тимчасово, без дати повернення')

/** «Сьогодні 08:00–12:00 Соборній · 12:30–20:00 Садовій» / «Сьогодні вихідний» / «У відпустці до 31 грудня». */
function todayStatus(network, userId, now, places) {
  const placeIds = workPlacesOf(network, userId)
  const day = staffDayOf(network, userId, placeIds, now.date)
  if (day.kind === 'work')
    // телефон — кожен магазин своїм рядком, час не рветься посередині (власник 2026-12-17)
    return day.shifts.map((s, i) => (
      <span key={i} className="max-sm:block">
        {i === 0 ? 'Сьогодні ' : <span className="max-sm:hidden"> · </span>}
        <span className="whitespace-nowrap">{s.allDay ? 'цілодобово' : `${s.from}–${s.to}`}</span> {places.get(s.at)?.short ?? ''}
      </span>
    ))
  if (day.kind === 'off') return 'Сьогодні вихідний'
  if (day.kind === 'away') return awayText(day)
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
      <div data-glass-body="" className={cn(PAGE, 'gap-3')}>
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
        <p className="px-3 text-xs text-muted-foreground">Працівник без свого графіка працює за годинами своєї точки.</p>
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

/** Зміни дня: точка · час · стан («Ви тут зараз · до 12:00», «через 1 год 50 хв»); власнику про іншу людину — без «Ви». */
function ShiftList({ shifts, places, now, self }) {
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
              {on && <span className="text-xs font-semibold text-gs-accent-ink">{s.allDay ? (self ? 'Ви тут сьогодні' : 'Тут сьогодні') : `${self ? 'Ви тут зараз' : 'Зараз тут'} · до ${s.to}`}</span>}
              {soon > 0 && <span className="text-xs text-muted-foreground">через {soon >= 60 ? `${Math.floor(soon / 60)} год ` : ''}{soon % 60 ? `${soon % 60} хв` : ''}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{s.allDay ? 'Цілодобово' : `${s.from}–${s.to}`}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** Вибраний день угорі: назва → «Працюєте до» → смуга дня → точки по черзі. Власнику — «Змінити», а в «Тимчасово не працює» — ще й «Знову працює». */
function DayCard({ dayKey, day, places, now, self, weekless, onEdit, onReturn }) {
  const today = dayKey === now.date
  const work = day.kind === 'work'
  const timed = day.shifts.filter((s) => !s.allDay)
  const last = timed.length ? timed.reduce((a, s) => (toMinutes(s.to) <= toMinutes(s.from) || toMinutes(s.to) > toMinutes(a.to) ? s : a)) : null
  const minutes = dayMinutes(day.shifts)
  // зміна сьогодні вже закінчилась (нічна — ні)
  const over = today && last && toMinutes(last.to) > toMinutes(last.from) && now.minutes >= toMinutes(last.to)
  const where = day.shifts.length > 1 ? `${day.shifts.length} ${plural(day.shifts.length, 'точка', 'точки', 'точок')}` : places.get(day.shifts[0]?.at)?.name
  return (
    <section aria-label={longLabel(dayKey)} className="glass-card flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold">{today ? `Сьогодні, ${DAY_LONG[weekdayOfKey(dayKey)].toLowerCase()}` : longLabel(dayKey)}</h2>
          <span className="text-sm text-muted-foreground">
            {today ? `${dateOf(dayKey)} · зараз ${nowText(now.minutes)}` : work ? [minutes ? hoursText(minutes) : null, where].filter(Boolean).join(' · ') : day.kind === 'away' ? backText(day) : day.dated ? 'Так задано на цей день' : weekless ? 'Зміну не задано' : 'Як щотижня'}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
            {work && last ? (
              <>
                <span className="text-sm text-muted-foreground">{today ? (self ? (over ? 'Працювали до' : 'Працюєте до') : over ? 'Зміна закінчилась о' : 'Зміна до') : `З ${timed[0].from} до`}</span>
                <span className="text-2xl leading-none font-semibold tabular-nums">{last.to}</span>
              </>
            ) : work ? (
              <span className="text-2xl leading-none font-semibold">Цілодобово</span>
            ) : (
              <span className={cn('text-2xl leading-none font-semibold', OFF_TEXT[day.kind])}>{self && day.kind === 'away' ? 'Не працюєте' : OFF_LABEL[day.kind]}</span>
            )}
        </div>
      </div>
      {work && (
        <>
          <DayBar shifts={day.shifts} places={places} now={today ? now.minutes : null} />
          <ShiftList shifts={day.shifts} places={places} now={today ? now.minutes : null} self={self} />
        </>
      )}
      {today && day.kind === 'away' && <p className="text-sm text-muted-foreground">{backText(day)}</p>}
      {/* власнику — змінити цей день (кнопка під змістом, праворуч — власник 2026-12-09) */}
      {onEdit && (
        <div className="flex flex-wrap justify-end gap-3">
          {day.kind === 'away' && dayKey >= now.date && (
            <Button type="button" variant="secondary" onClick={onReturn}>
              {self ? 'Знову працюю' : 'Знову працює'}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onEdit}>
            Змінити день
          </Button>
        </div>
      )}
    </section>
  )
}

/* ───────────── календар місяця: «Кольорові дні» ───────────── */

/*
 * Варіант C «Кольорові дні» (власник 2026-12-14: «вариант С мне нравится»): робочий день — клітинка кольору точки, час великим,
 * під ним точка; день у двох точках — дві смуги; вихідний — сірий, відпустка — жовта, лікарняний — червоний. Телефон — той самий
 * місяць, компактний, без гортання вбік.
 */

/** Вміст клітинки. compact — телефон: число й час дрібно, точки — лише кольором. */
function CellBody({ dayKey, day, places, compact }) {
  if (day.kind === 'work')
    return day.shifts.map((s, i) => (
      <span key={i} className={cn('flex min-w-0 flex-1 flex-col justify-center gap-0.5', compact ? 'items-center px-0.5 py-1' : 'px-2 py-1.5', places.get(s.at)?.tone.chip ?? 'bg-gs-a200')}>
        {i === 0 && <span className={cn('font-medium tabular-nums opacity-80', compact ? 'text-[11px]' : 'text-xs')}>{dayNum(dayKey)}</span>}
        <ShiftTime s={s} compact={compact} />
        {!compact && <span className="truncate text-xs">{places.get(s.at)?.short ?? 'Точку видалено'}</span>}
      </span>
    ))
  const grey = !AWAY_TINT[day.kind]
  return (
    <span className={cn('flex min-w-0 flex-1 flex-col justify-center gap-0.5', compact ? 'items-center px-0.5 py-1' : 'px-2 py-1.5')}>
      <span className={cn('font-medium tabular-nums opacity-80', compact ? 'text-[11px]' : 'text-xs', grey && 'text-muted-foreground')}>{dayNum(dayKey)}</span>
      <span className={cn('font-semibold', compact ? 'text-[11px]' : 'text-sm', grey && 'text-muted-foreground')}>{compact ? OFF_SHORT[day.kind] : OFF_LABEL[day.kind]}</span>
    </span>
  )
}

/** Час зміни в клітинці. Телефон: «8–20» — рядком; довше («12:30–20») — двома рядками «12:30» / «–20», без випадкового переносу. */
function ShiftTime({ s, compact }) {
  const text = s.allDay ? '0–24' : `${short(s.from)}–${short(s.to)}`
  if (!compact) return <span className="text-base font-semibold tabular-nums">{text}</span>
  const two = !s.allDay && text.length > 5
  return (
    <span className="flex flex-col items-center text-[11px] leading-tight font-semibold whitespace-nowrap tabular-nums">
      {two ? (
        <>
          <span>{short(s.from)}</span>
          <span>–{short(s.to)}</span>
        </>
      ) : (
        text
      )}
    </span>
  )
}

/** Тло клітинки: вихідний — сірий, відпустка — жовта, лікарняний — червоний; робочий — тло дають смуги точок. */
const cellTone = (day) => (day.kind === 'work' ? null : AWAY_TINT[day.kind] ?? 'bg-gs-a200')

function MonthCell({ dayKey, day, places, selected, today, compact, onPick }) {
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
        'flex min-w-0 flex-col overflow-hidden rounded-md text-left outline-none transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
        compact ? 'min-h-14 rounded-[0.75rem]' : 'min-h-24',
        cellTone(day),
        // вибраний — синя рамка, сьогодні — темна (рамка — навколо клітинки, з проміжком, щоб не зливалась з кольором дня)
        selected ? 'ring-2 ring-gs-accent ring-offset-2 ring-offset-card' : today && 'ring-2 ring-gs-900 ring-offset-2 ring-offset-card'
      )}
    >
      <CellBody dayKey={dayKey} day={day} places={places} compact={compact} />
    </button>
  )
}

/** Підпис кольорів: точки, що є в місяці, і відпустка / лікарняний, якщо є. */
function Legend({ days, places }) {
  const ids = [...new Set(days.flatMap((d) => (d.day.kind === 'work' ? d.day.shifts.map((s) => s.at) : [])))]
  const away = ['vacation', 'sick'].filter((k) => days.some((d) => d.day.kind === k))
  if (!ids.length && !away.length) return null
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
      {ids.map((id) => (
        <span key={id} className="flex items-center gap-2">
          <Dot place={places.get(id)} />
          {places.get(id)?.name ?? 'Точку видалено'}
        </span>
      ))}
      {away.map((k) => (
        <span key={k} className="flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', k === 'vacation' ? 'bg-gs-amber' : 'bg-gs-red-fg')} />
          {OFF_LABEL[k]}
        </span>
      ))}
    </div>
  )
}

/** Місяць: дні тижня → клітинки; legend — під ним на телефоні, над ним на ПК. */
function MonthGrid({ month, days, places, selected, now, compact, onPick }) {
  const [y, m] = month
  const lead = weekdayOfKey(keyOf(y, m, 1))
  return (
    <section aria-label={`${MONTHS[m - 1]} ${y}`} className="glass-card flex flex-col gap-3 p-3">
      {!compact && <Legend days={days} places={places} />}
      <div className={cn('grid grid-cols-7', compact ? 'gap-2' : 'gap-3')}>
        {DAY_SHORT.map((x, i) => (
          <span key={x} className={cn('text-center text-xs font-medium', i >= 5 ? 'text-muted-foreground' : 'text-gs-900')}>
            {x}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`e${i}`} />
        ))}
        {days.map((d) => (
          <MonthCell key={d.key} dayKey={d.key} day={d.day} places={places} selected={d.key === selected} today={d.key === now.date} compact={compact} onPick={onPick} />
        ))}
      </div>
      {compact && <Legend days={days} places={places} />}
    </section>
  )
}

/** Відпустка / лікарняний / «Не працює» місяця: «28–31 грудня», «3, 10–12 грудня». */
function runsText(month, days, kinds) {
  const runs = []
  for (const d of days) {
    if (!kinds.includes(d.day.kind)) continue
    const last = runs[runs.length - 1]
    if (last && last.end === dayNum(d.key) - 1) last.end = dayNum(d.key)
    else runs.push({ start: dayNum(d.key), end: dayNum(d.key) })
  }
  return runs.length ? `${runs.map((r) => (r.start === r.end ? r.start : `${r.start}–${r.end}`)).join(', ')} ${MONTHS_OF[month[1] - 1]}` : '—'
}

/** Підсумки місяця великими цифрами — як у «Звітах». */
function MonthFigures({ month, days, self }) {
  const work = days.filter((d) => d.day.kind === 'work')
  const minutes = work.reduce((a, d) => a + dayMinutes(d.day.shifts), 0)
  const sick = days.some((d) => d.day.kind === 'sick')
  const away = days.some((d) => d.day.kind === 'away')
  const figures = [
    { label: 'Робочих днів', value: work.length },
    // цілодобова точка без свого часу — годин не знаємо: «—», а не 0
    { label: 'Годин', value: !minutes && work.length ? '—' : hoursText(minutes).replace(' год', '') },
    { label: 'Вихідних', value: days.filter((d) => d.day.kind === 'off').length },
    away
      ? { label: self ? 'Не працюєте' : 'Не працює', value: runsText(month, days, ['away']) }
      : { label: sick ? 'Відпустка й лікарняний' : 'Відпустка', value: runsText(month, days, ['vacation', 'sick']) },
  ]
  return (
    <section aria-label="Підсумки місяця" className="glass-card grid grid-cols-2 gap-3 p-3 lg:grid-cols-4">
      {figures.map((f) => (
        <div key={f.label} className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-sm text-muted-foreground">{f.label}</span>
          <span className="truncate text-2xl leading-tight font-semibold tracking-tight tabular-nums">{f.value}</span>
        </div>
      ))}
    </section>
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
    // телефон — кнопки ближче (4px), щоб «‹ Листопад 2026 ▾ ›» і «Сьогодні» вмістились у 375px в один рядок
    <div className={cn('flex items-center gap-3 max-lg:gap-1', className)}>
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
            className="flex h-10 min-w-36 flex-1 items-center justify-center gap-1 rounded-ctl px-3 text-sm font-semibold whitespace-nowrap tabular-nums max-lg:min-w-0 max-lg:px-2 outline-none transition-colors hover:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a200 lg:flex-none"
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
                    'flex h-10 w-full items-center justify-center rounded-ctl text-sm outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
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

/** Місяць людини: угорі підсумки й вибраний день, під ними календар. editable — власник змінює графік (вікно). */
function MonthPage({ network, userId, editable = false, self = false }) {
  const wide = useWideScreen()
  const now = useNow()
  const openSettings = useAccountSettings()
  const [params, setParams] = useSearchParams()
  const places = useMemo(() => placeMap(network), [network])
  const placeIds = useMemo(() => workPlacesOf(network, userId), [network, userId])
  const team = getNetworkPeople(network)
  const person = editable ? [team.owner, ...team.members].find((p) => p?.id === userId) : null
  // власник ще не задав собі графіка — замість порожнього місяця підказка й кнопка
  const blank = userId === network.ownerId && !hasOwnSchedule(network, userId)
  // …або задав лише окремі дні: звичайного тижня в нього немає
  const weekless = userId === network.ownerId && !Object.values(network.staffAccess?.[userId]?.hoursAt ?? {}).some((h) => h?.days)
  const asked = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : null
  const initial = asked ?? now.date
  const [selected, setSelected] = useState(initial)
  const [month, setMonth] = useState(() => parts(initial).slice(0, 2))
  // вікно «Змінити графік»: { day } — з дня (лише цей день), { period } — з кнопки над календарем
  const [editing, setEditing] = useState(null)
  // натиснули сповіщення, а «Графік» уже відкрито — інший день прийшов адресою
  const [seen, setSeen] = useState(asked)
  if (asked !== seen) {
    setSeen(asked)
    if (asked && asked !== selected) {
      setSelected(asked)
      setMonth(parts(asked).slice(0, 2))
    }
  }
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

  const days = monthDays(network, userId, placeIds, month)
  const selectedDay = staffDayOf(network, userId, placeIds, selected)

  if (editable && !person) return <Navigate to={schedulePath(network.id)} replace />
  const name = person ? fullName(person) : null
  const openPeriod = () => setEditing({ period: true })
  // «Знову працює» — з вибраного дня, за своїм графіком
  const comeBack = async () => {
    try {
      await endMemberAway(network.id, userId, selected)
    } catch (err) {
      showNotice({ title: 'Графік не змінено', text: err?.message || 'Не вдалося зберегти', tone: 'error' })
    }
  }

  const bar = (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 max-lg:flex-1 max-[359px]:flex-wrap">
        <MonthSwitch month={month} onChange={changeMonth} className="max-lg:flex-1" />
        <Button type="button" variant="secondary" onClick={toToday}>
          Сьогодні
        </Button>
      </div>
      {editable && wide && <Button onClick={openPeriod}>Змінити графік</Button>}
      {/* працівник — сповіщення про зміни (власник 2026-12-16); на телефоні місця в рядку немає — там підказка під карткою дня */}
      {!editable && wide && <PanelIconButton label="Сповіщення про зміни" text="Сповіщення" icon={BellRing} aria-haspopup="dialog" onClick={() => openSettings('notifications')} />}
    </div>
  )
  return (
    <StoreLayout
      // власнику — шлях першим рядком (правило 5: «угорі — шлях»), місяць — під ним
      header={name ? <Breadcrumbs items={[{ label: 'Графік', to: schedulePath(network.id) }, { label: name }]} /> : bar}
    >
      {name && !wide && <h2 className="text-2xl leading-tight font-bold tracking-tight">{name}</h2>}
      <h1 className="sr-only">{name ? `Графік · ${name}` : 'Мій графік'}</h1>
      <div data-glass-body="" className="flex flex-col gap-3">
        {blank ? (
          <EmptyState icon={CalendarDays} title="Свій графік ще не задано">
            <p className="w-full">Вкажіть, коли й де ви працюєте. На ваш доступ це не впливає.</p>
            <Button onClick={openPeriod}>Задати графік</Button>
          </EmptyState>
        ) : (
          <>
            {name && bar}
            <MonthFigures month={month} days={days} self={self} />
            <DayCard dayKey={selected} day={selectedDay} places={places} now={now} self={self} weekless={weekless} onEdit={editable ? () => setEditing({ day: selected }) : null} onReturn={comeBack} />
            {!editable && !wide && pushHint() && (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  pushHintSeen()
                  openSettings('notifications')
                }}
                className="flex w-full items-center gap-3 rounded-md border border-gs-line p-3 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue"
              >
                <BellRing aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm font-medium">Нагадувати про зміни</span>
                  <span className="text-xs text-muted-foreground">Сповіщення увечері напередодні</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            )}
            <MonthGrid month={month} days={days} places={places} selected={selected} now={now} compact={!wide} onPick={pick} />
            {editable && !wide && (
              <div className="flex justify-end">
                <Button onClick={openPeriod}>Змінити графік</Button>
              </div>
            )}
          </>
        )}
      </div>
      {editing && (
        <ScheduleDialog
          self={self}
          title={blank ? 'Задати графік' : 'Змінити графік'}
          network={network}
          userId={userId}
          name={name}
          places={places}
          placeIds={placeIds}
          month={month}
          start={editing.day ?? (selected < now.date ? now.date : selected)}
          single={Boolean(editing.day)}
          now={now}
          onClose={() => setEditing(null)}
        />
      )}
    </StoreLayout>
  )
}

/** Дні місяця людини: [{ key, day }]. */
function monthDays(network, userId, placeIds, [y, m]) {
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length }, (_, i) => {
    const key = keyOf(y, m, i + 1)
    return { key, day: staffDayOf(network, userId, placeIds, key) }
  })
}

/* ───────────── власник: вікно «Змінити графік» ───────────── */

/*
 * Власник 2026-12-14: «чтобы владелец выбивал не каждый день, а как период: хоть 1 день, хоть через день, как угодно»; «гибкой:
 * каждый день, через день, ручная — всё, что реально нужно»; вибрав «В окне». Угорі — місяць-перегляд: обведені дні — як буде
 * після збереження («Вручну» — у ньому натискають дні); далі — які дні, що поставити, де й коли; унизу — «Зміниться N днів».
 */
const MODES = [
  { value: 'manual', label: 'Вручну' },
  { value: 'all', label: 'Кожен день' },
  { value: 'other', label: 'Через день' },
  { value: 'week', label: 'Дні тижня' },
  { value: 'cycle', label: 'Змінами' },
  { value: 'away', label: 'Тимчасово не працює' },
]
const MODE_HINT = {
  manual: 'Будь-які дні — натискайте їх у місяці вгорі',
  all: 'Усі дні від першого до останнього',
  other: 'Перший день, третій, п’ятий…',
  week: 'Лише вибрані дні тижня',
  cycle: 'Робочі й вихідні по черзі, від першого дня',
  away: 'Графік не зникне — після повернення запрацює знову',
}
const KINDS = [
  { value: 'work', label: 'Працює' },
  { value: 'off', label: 'Вихідний' },
  { value: 'vacation', label: 'Відпустка' },
  { value: 'sick', label: 'Лікарняний' },
  { value: 'week', label: 'Як щотижня' },
]
const MAX_DAYS = 366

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

const spanOf = (a, b) => {
  const keys = [a]
  while (keys[keys.length - 1] < b && keys.length < MAX_DAYS) keys.push(addDays(keys[keys.length - 1], 1))
  return keys
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1
const daysText = (n) => `${n} ${plural(n, 'день', 'дні', 'днів')}`
const endOfMonth = (key) => {
  const [y, m] = parts(key)
  return keyOf(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate())
}
/** «14, 16 і 18 грудня», «14–20 грудня», «1 грудня – 3 січня». */
function keysText(keys) {
  if (!keys.length) return ''
  if (keys.length === 1) return dateOf(keys[0])
  const solid = keys.every((k, i) => !i || addDays(keys[i - 1], 1) === k)
  const first = keys[0]
  const last = keys[keys.length - 1]
  const sameMonth = first.slice(0, 7) === last.slice(0, 7)
  if (solid) return sameMonth ? `${dayNum(first)}–${dateOf(last)}` : `${dateOf(first)} – ${dateOf(last)}`
  if (!sameMonth) return `${keys.length} днів з ${dateOf(first)} по ${dateOf(last)}`
  const nums = keys.map(dayNum)
  return nums.length <= 6 ? `${nums.slice(0, -1).join(', ')} і ${dateOf(last)}` : `${nums.slice(0, 4).join(', ')} … ${dateOf(last)}`
}

function ScheduleDialog({ network, userId, self, title, name, places, placeIds, month, start, single, now, onClose }) {
  const mine = schedulePlacesOf(network, userId)
  const ownIds = placeIds.length ? placeIds : mine.map((p) => p.id)
  const startDay = staffDayOf(network, userId, placeIds, start)
  // день, як іде за тижнем (без записів на дати) — для «Як щотижня» в перегляді
  const weekNetwork = useMemo(() => ({ ...network, staffAccess: { ...network.staffAccess, [userId]: { ...network.staffAccess?.[userId], dates: undefined, away: undefined } } }), [network, userId])
  const weekDayOf = (key) => staffDayOf(weekNetwork, userId, placeIds, key)

  const [mode, setMode] = useState(single ? 'manual' : 'all')
  const [picked, setPicked] = useState(single ? [start] : [])
  const [from, setFrom] = useState(start)
  const [to, setTo] = useState(endOfMonth(start))
  const [weekdays, setWeekdays] = useState(() => [weekdayOfKey(start)])
  const [forever, setForever] = useState(false)
  const [cycle, setCycle] = useState({ work: 2, off: 2 })
  // «Тимчасово не працює»: без дати повернення — поки власник не натисне «Знову працює»
  const [endless, setEndless] = useState(true)
  const [kind, setKind] = useState(() => (startDay.kind === 'away' ? 'work' : single && startDay.dated ? startDay.kind : single && startDay.kind !== 'work' ? 'off' : 'work'))
  const [shifts, setShifts] = useState(() => {
    // «Тимчасово не працює» — зміни, що були б за тижнем
    const base = startDay.kind === 'away' ? weekDayOf(start) : startDay
    const timed = base.shifts.filter((s) => !s.allDay).map(({ at, from: a, to: b }) => ({ at, from: a, to: b }))
    return timed.length ? timed : [{ at: base.shifts[0]?.at ?? mine[0]?.id ?? [...places.keys()][0], from: '09:00', to: '18:00' }]
  })
  const [view, setView] = useState(() => parts(single ? start : `${month[0]}-${String(month[1]).padStart(2, '0')}-01`).slice(0, 2))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // «Щотижня, без кінця» — лише «Працює» чи «Вихідний»
  const weekly = mode === 'week' && forever
  // «Тимчасово не працює» вже діє на цей день — вікно відкриває саме цей період: змінити дати, а не починати новий
  const [current, setCurrent] = useState(null)
  const pickMode = (value) => {
    if (value === mode) return
    setMode(value)
    const was = value === 'away' ? awayOn(network, userId, start) : null
    if (was) {
      setFrom(was.from)
      setEndless(was.to == null)
      setTo(was.to ?? endOfMonth(start))
    } else if (current) {
      // інший спосіб — знову від вибраного дня, а не від початку періоду
      setFrom(start)
      setTo(endOfMonth(start))
    }
    setCurrent(was)
  }
  const away = mode === 'away'
  const period = { from, to: endless ? null : to, instead: current?.from }
  const kinds = weekly ? KINDS.filter((k) => k.value === 'work' || k.value === 'off') : KINDS
  const kindNow = weekly && !['work', 'off'].includes(kind) ? 'work' : mode === 'cycle' ? 'work' : away ? 'away' : kind

  // що станеться з кожною датою: key → { kind, shifts } (для перегляду) і що зберегти
  const changes = useMemo(() => {
    const out = new Map()
    const valueOf = (k) => (k === 'work' ? { shifts } : k === 'week' ? null : { off: k })
    const put = (key, k) => out.set(key, { kind: k, value: valueOf(k) })
    if (mode === 'manual') picked.forEach((key) => put(key, kindNow))
    else if (weekly || away) return out
    else {
      const keys = to >= from ? spanOf(from, to) : []
      keys.forEach((key, i) => {
        if (mode === 'all') put(key, kindNow)
        else if (mode === 'other') i % 2 === 0 && put(key, kindNow)
        else if (mode === 'week') weekdays.includes(weekdayOfKey(key)) && put(key, kindNow)
        else if (mode === 'cycle') put(key, i % (cycle.work + cycle.off) < cycle.work ? 'work' : 'off')
      })
    }
    return out
  }, [mode, picked, weekly, away, from, to, weekdays, cycle, kindNow, shifts])

  // мережа, якою вона стане з «Тимчасово не працює», — для перегляду
  const awayNetwork = useMemo(() => {
    if (!away || (!endless && to < from)) return null
    const access = network.staffAccess?.[userId]
    return { ...network, staffAccess: { ...network.staffAccess, [userId]: { ...access, away: putAway(access?.away, { from, to: endless ? null : to, instead: current?.from }) } } }
  }, [away, network, userId, from, to, endless, current])

  /** Як буде день після збереження (перегляд). */
  const preview = (key, day) => {
    if (away) {
      if (!awayNetwork) return null
      const next = staffDayOf(awayNetwork, userId, placeIds, key)
      if (next.kind !== day.kind) return next
      return next.kind === 'away' && key >= from && (endless || key <= to) ? next : null
    }
    if (weekly) {
      // день із записом на дату (відпустка, окрема зміна) лишається як є — запис сильніший за тиждень
      if (!weekdays.includes(weekdayOfKey(key)) || key < now.date || day.dated) return null
      return kindNow === 'work' ? { kind: 'work', shifts } : { kind: 'off', shifts: [] }
    }
    const c = changes.get(key)
    if (!c) return null
    if (c.kind === 'week') return weekDayOf(key)
    return c.kind === 'work' ? { kind: 'work', shifts } : { kind: c.kind, shifts: [] }
  }
  const toggle = (key) => setPicked((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key].sort()))
  const keys = [...changes.keys()]
  const count = weekly ? weekdays.length : away ? Number(Boolean(awayNetwork)) : keys.length

  const setShift = (i, patch) => setShifts((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const addShift = () =>
    setShifts((list) => {
      const last = list[list.length - 1]
      const free = mine.find((p) => !list.some((s) => s.at === p.id))?.id ?? last.at
      // наступна зміна — одразу після попередньої, до 3 год (не пізніше 23:00)
      const a = toMinutes(last.to)
      const b = Math.min(a + 180, 23 * 60)
      const hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
      return [...list, { at: free, from: hm(a), to: b > a ? hm(b) : '23:59' }]
    })

  const save = async () => {
    setError('')
    if (kindNow === 'work') {
      if (shifts.some((s) => !s.at)) return setError('Оберіть магазин чи склад для кожної зміни')
      if (shifts.some((s) => s.from === s.to)) return setError('Початок і кінець зміни однакові')
      if (overlaps(shifts)) return setError('Зміни накладаються — одна людина не може бути у двох місцях одночасно')
      if (weekly && new Set(shifts.map((s) => s.at)).size < shifts.length) return setError('Щотижня — одна зміна в точці за день. Залиште одну або вимкніть «Щотижня, без кінця»')
    }
    if (mode !== 'manual' && !weekly && !(away && endless) && to < from) return setError('Останній день раніше за перший')
    setBusy(true)
    try {
      if (away) await setMemberAway(network.id, userId, period)
      else if (weekly) {
        for (const wd of [...weekdays].sort((x, y) => x - y)) await setMemberWeekday(network.id, userId, wd, kindNow === 'work' ? shifts : [], ownIds)
      } else {
        await setMemberDates(network.id, userId, Object.fromEntries([...changes].map(([key, c]) => [key, c.value])))
      }
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      setBusy(false)
    }
  }

  const goView = (n) => {
    const t = new Date(Date.UTC(view[0], view[1] - 1 + n, 1))
    setView([t.getUTCFullYear(), t.getUTCMonth() + 1])
  }
  const viewDays = monthDays(network, userId, placeIds, view)
  const lead = weekdayOfKey(keyOf(view[0], view[1], 1))
  const summary = away
    ? count
      ? endless
        ? `Не працює з ${dateOf(from)}, доки не натиснете «${self ? 'Знову працюю' : 'Знову працює'}»`
        : `Не працює ${daysText(daysBetween(from, to))}: ${from === to ? '' : from.slice(0, 7) === to.slice(0, 7) ? `${dayNum(from)}–` : `${dateYear(from)} – `}${dateYear(to)}${awayOn(network, userId, addDays(to, 1)) && !awayOn(awayNetwork, userId, addDays(to, 1)) ? `. З ${dateYear(addDays(to, 1))} — знову за графіком` : ''}`
      : 'Останній день раніше за перший'
    : weekly
    ? count
      ? `${[...weekdays].sort((x, y) => x - y).map((d) => DAY_SHORT[d]).join(', ')} — щотижня, від сьогодні. ${awayOn(network, userId, now.date) ? 'Почне діяти після перерви' : 'Дні з відпусткою чи окремою зміною лишаться як є'}`
      : 'Оберіть дні тижня'
    : count
      ? `Зміниться ${daysText(count)}: ${keysText(keys)}`
      : mode === 'manual'
        ? 'Натисніть дні в місяці вгорі'
        : 'Жодного дня — перевірте перший і останній день'

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <FormBox>
          {/* місяць-перегляд: обведені дні — як буде після збереження; «Вручну» — дні натискаються */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">Що зміниться</span>
              <div className="flex items-center gap-1">
                <Button type="button" variant="secondary" size="icon" aria-label="Попередній місяць" onClick={() => goView(-1)}>
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <span className="w-32 text-center text-sm font-semibold tabular-nums" aria-live="polite">
                  {MONTHS[view[1] - 1]} {view[0]}
                </span>
                <Button type="button" variant="secondary" size="icon" aria-label="Наступний місяць" onClick={() => goView(1)}>
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-2" role="group" aria-label={`${MONTHS[view[1] - 1]} ${view[0]}`}>
              {DAY_SHORT.map((x) => (
                <span key={x} className="text-center text-xs text-muted-foreground">
                  {x}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`e${i}`} />
              ))}
              {viewDays.map((d) => {
                const next = preview(d.key, d.day)
                const day = next ?? d.day
                const tone = day.kind === 'work' ? places.get(day.shifts[0]?.at)?.tone.chip ?? 'bg-gs-a200' : cellTone(day)
                const manual = mode === 'manual'
                return (
                  <button
                    key={d.key}
                    type="button"
                    disabled={!manual}
                    onClick={() => toggle(d.key)}
                    aria-pressed={manual ? picked.includes(d.key) : undefined}
                    aria-label={`${longLabel(d.key)}${next ? ` — стане: ${day.kind === 'work' ? day.shifts.map((s) => `${s.from}–${s.to}`).join(', ') : OFF_LABEL[day.kind].toLowerCase()}` : ''}`}
                    className={cn(
                      'flex h-10 items-center justify-center rounded-ctl text-sm font-medium tabular-nums outline-none transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default',
                      tone,
                      next ? 'ring-2 ring-gs-accent ring-inset' : 'opacity-40',
                      manual && !next && 'hover:opacity-70'
                    )}
                  >
                    {dayNum(d.key)}
                  </button>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">{mode === 'manual' ? 'Натискайте дні — ще раз, щоб прибрати' : 'Обведені дні — так буде після збереження'}</p>
          </div>

          <SettingRow
            label="Які дні"
            hint={MODE_HINT[mode]}
            control={
              <PillRow label="Які дні" wrap>
                {MODES.map((x) => (
                  <Pill key={x.value} selected={mode === x.value} onClick={() => pickMode(x.value)}>
                    {x.label}
                  </Pill>
                ))}
              </PillRow>
            }
          />
          {mode === 'week' && (
            <SettingRow
              label="Дні тижня"
              control={
                <PillRow label="Дні тижня" wrap>
                  {DAY_SHORT.map((d, i) => (
                    <Pill key={d} selected={weekdays.includes(i)} onClick={() => setWeekdays((w) => (w.includes(i) ? w.filter((x) => x !== i) : [...w, i]))}>
                      {d}
                    </Pill>
                  ))}
                </PillRow>
              }
            />
          )}
          {mode === 'week' && <SwitchRow id="sched-forever" label="Щотижня, без кінця" description={forever ? 'Стане звичайним тижнем' : 'Інакше — лише в цей період'} checked={forever} onChange={setForever} />}
          {mode !== 'manual' && !weekly && (
            <>
              <SettingRow label="З якого дня" control={<DateField id="sched-from" value={parseIso(from)} onChange={(d) => d && setFrom(isoOf(d))} title="З якого дня" />} />
              {away && <SwitchRow id="sched-endless" label="Без дати повернення" checked={endless} onChange={setEndless} />}
              {!(away && endless) && <SettingRow label="По який день" hint="Включно" control={<DateField id="sched-to" value={parseIso(to)} onChange={(d) => d && setTo(isoOf(d))} min={parseIso(from)} title="По який день" />} />}
            </>
          )}
          {mode === 'cycle' && (
            <SettingRow
              label="Скільки днів"
              hint={`${cycle.work} ${plural(cycle.work, 'робочий', 'робочі', 'робочих')}, потім ${cycle.off} ${plural(cycle.off, 'вихідний', 'вихідні', 'вихідних')} — і знову`}
              control={
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <span className="flex items-center gap-3 text-sm">
                    <QuantityStepper label="Робочих днів" text={cycle.work} onDec={() => setCycle({ ...cycle, work: cycle.work - 1 })} onInc={() => setCycle({ ...cycle, work: cycle.work + 1 })} decDisabled={cycle.work <= 1} incDisabled={cycle.work >= 14} />
                    робочих
                  </span>
                  <span className="flex items-center gap-3 text-sm">
                    <QuantityStepper label="Вихідних днів" text={cycle.off} onDec={() => setCycle({ ...cycle, off: cycle.off - 1 })} onInc={() => setCycle({ ...cycle, off: cycle.off + 1 })} decDisabled={cycle.off <= 1} incDisabled={cycle.off >= 14} />
                    вихідних
                  </span>
                </div>
              }
            />
          )}
          {mode !== 'cycle' && !away && (
            <SettingRow
              label="Що поставити"
              hint={kindNow === 'week' ? 'Дні знову підуть за звичайним тижнем' : undefined}
              control={
                <PillRow label="Що поставити" wrap>
                  {kinds.map((k) => (
                    <Pill key={k.value} selected={kindNow === k.value} onClick={() => setKind(k.value)}>
                      {k.label}
                    </Pill>
                  ))}
                </PillRow>
              }
            />
          )}
          {kindNow === 'work' &&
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
                    <TimeField id={`shift-${i}-from`} value={s.from} onChange={(v) => v && setShift(i, { from: v })} label={`Зміна ${i + 1}: з`} />
                    <span className="text-muted-foreground" aria-hidden="true">
                      –
                    </span>
                    <TimeField id={`shift-${i}-to`} value={s.to} onChange={(v) => v && setShift(i, { to: v })} label={`Зміна ${i + 1}: до`} />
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
          {kindNow === 'work' && shifts.length < 3 && (
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={addShift}>
                <Plus aria-hidden="true" />
                Додати зміну
              </Button>
            </div>
          )}
        </FormBox>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="button" onClick={save} disabled={busy || !count}>
            {count && !away ? `Зберегти · ${weekly ? `${count} ${plural(count, 'день тижня', 'дні тижня', 'днів тижня')}` : daysText(count)}` : 'Зберегти'}
          </Button>
          {/* що зміниться й помилка — у нижній панелі, поза прокруткою: видно одразу після «Зберегти»; ПК — ліворуч від кнопок,
              телефон — над ними */}
          <div className="flex min-w-0 flex-col gap-1 text-sm order-first max-sm:basis-full sm:mr-auto sm:flex-1">
            <span className="text-muted-foreground">{summary}</span>
            {error && (
              <span role="alert" className="text-destructive">
                {error}
              </span>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
