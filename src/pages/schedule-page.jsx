import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BedDouble, BellRing, Building2, CalendarDays, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, CirclePause, Clock, Cross, PencilLine, Repeat, Store, Sun, Users, Warehouse } from 'lucide-react'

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
import { AskPanel, OfferCard, RequestCard, RequestPanel } from '@/components/schedule/day-requests'
import { Dot, nowText, overlaps, ShiftsFields, shiftsError } from '@/components/schedule/shifts-fields'
import { AddButton, EditMode, nextRange, RangeBar, RangeMenu, RangePanel, S, ShiftPage, ShiftPick, shiftName, ShiftsPage, StoreShifts, V } from '@/components/schedule/range-mock'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SummaryList, SummaryRow } from '@/components/summary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Hint } from '@/components/ui/tooltip'
import { UserAvatar } from '@/components/user-avatar'
import { useWideScreen } from '@/hooks/use-media-query'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork } from '@/hooks/use-networks'
import { REQUEST_WANT, whatText } from '@/lib/day-request-text'
import { proposalOf, requestOn, useDayRequests, waitsForMe } from '@/lib/day-requests'
import { endMemberAway, getNetworkPeople, schedulePlacesOf, setMemberAway, setMemberDates, setMemberPlan, soloOf, workPlacesOf } from '@/lib/networks'
import { pushHint, pushHintSeen } from '@/lib/push'
import { schedulePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { addDays, awayOn, clockIn, dayMinutes, daysOf, hasOwnSchedule, hoursSummary, keyOf, nextPlan, planOn, planShifts, pointHoursOf, staffDayOf, toMinutes, weekdayOfKey } from '@/lib/work-hours'

/*
 * «Графік» (власник 2026-12-13, варіант B «Місяць»: «видеть свой график: выходные, в каком магазине, до скольки … день на два
 * магазини»; «время работы точек сети и настройку времени работы пользователей удали и перенеси сюда»):
 *   працівник — свій місяць: угорі «Сьогодні …» і графік одним реченням, під ним календар; день натискається → панель дня;
 *   власник — «Працівники» (першим — він сам: «он же тоже может быть работником», власник 2026-12-17; зведення → місяць людини, день натискається → змінити лише його, «Змінити графік» → постійний графік) і «Магазини й склади» (години роботи мережі
 *   й точок — раніше в налаштуваннях мережі й точки). Дані — src/lib/work-hours.js (staffDayOf), зберігає lib/networks.
 */

const TZ = 'Europe/Kyiv'
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']
const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']
const DAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const DAY_LONG = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя']
const OFF_LABEL = { off: 'Вихідний', vacation: 'Відпустка', sick: 'Лікарняний', away: 'Не працює' }
// плитка місяця на телефоні — коротко
const OFF_SHORT = { vacation: 'відп.', sick: 'лік.', away: 'не пр.' }
const OFF_TEXT = { vacation: 'text-gs-amber-fg', sick: 'text-gs-red-fg', off: 'text-muted-foreground' }
// кольори точок: синя, зелена, сіра — по черзі (жовта й червона — відпустка й лікарняний)
const TONES = [
  { dot: 'bg-gs-accent', chip: 'bg-gs-accent/12', text: 'text-gs-accent-ink' },
  { dot: 'bg-gs-green', chip: 'bg-gs-green/12', text: 'text-gs-green-fg' },
  { dot: 'bg-gs-900', chip: 'bg-gs-a200', text: 'text-gs-1000' },
]

const parts = (key) => key.split('-').map(Number)
const dayNum = (key) => parts(key)[2]
const dateOf = (key) => `${dayNum(key)} ${MONTHS_OF[parts(key)[1] - 1]}`
/** «5 січня», а не цього року — «5 січня 2027»: «Тимчасово не працює» буває й на роки. */
const dateYear = (key) => `${dateOf(key)}${key.slice(0, 4) === clockIn(TZ).date.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`
const longLabel = (key) => `${DAY_LONG[weekdayOfKey(key)]}, ${dateOf(key)}`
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
  if (S && section === 'shifts') return a ? <ShiftMockPage network={network} id={a} /> : <ShiftsMockPage network={network} />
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
      {S === '1' && (
        <Pill selected={value === 'shifts'} onClick={() => navigate(schedulePath(network.id, 'shifts'))}>
          Зміни
        </Pill>
      )}
      <Pill selected={value === 'places'} onClick={() => navigate(schedulePath(network.id, 'places'))}>
        {soloOf(network) ? (soloOf(network).kind === 'stores' ? 'Магазин' : 'Склад') : 'Магазини й склади'}
      </Pill>
    </PillRow>
  )
}

function ShiftsMockPage({ network }) {
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  return (
    <StoreLayout header={
        <div className="flex min-w-0 justify-between gap-3 max-sm:flex-col">
          <OwnerTabs network={network} value="shifts" />
          <span className="flex justify-end">
            <AddButton onClick={() => setAdding(true)} />
          </span>
        </div>
      }>
      <h1 className="sr-only">Графік · Зміни</h1>
      <div data-glass-body="" className={cn(PAGE, 'gap-3')}>
        <ShiftsPage adding={adding} setAdding={setAdding} places={placeMap(network)} onOpen={(s) => navigate(schedulePath(network.id, 'shifts', s.id))} />
      </div>
    </StoreLayout>
  )
}
function ShiftMockPage({ network, id }) {
  return (
    <div className={PAGE}>
      <SettingsHeader title="Повний день" crumbs={[{ label: 'Графік', to: schedulePath(network.id) }, { label: 'Зміни', to: schedulePath(network.id, 'shifts') }, { label: 'Повний день' }]} />
      <ShiftPage id={id} places={placeMap(network)} />
    </div>
  )
}

/* ───────────── власник: працівники ───────────── */

function PeoplePage({ network }) {
  const now = useNow()
  const places = useMemo(() => placeMap(network), [network])
  const { owner, members } = getNetworkPeople(network)
  const people = [owner, ...members.filter((p) => p.id !== network.ownerId)].filter(Boolean)
  // запити на вихідний, що чекають власника, — над людьми (власник 2026-12-17)
  const waiting = useDayRequests(network.id).filter(waitsForMe)
  const placeNames = new Map([...places].map(([id, p]) => [id, p.name]))
  return (
    <StoreLayout header={<OwnerTabs network={network} value="people" />}>
      <h1 className="sr-only">Графік · Працівники</h1>
      <div data-glass-body="" className={cn(PAGE, 'gap-3')}>
        {waiting.map((r) => (
          <RequestCard
            key={r.id}
            title={`${r.name} просить ${REQUEST_WANT[r.ask.kind]}`}
            hint={`${whatText(r.ask, placeNames)} · чекає вашої відповіді`}
            to={`${schedulePath(network.id, 'people', r.userId)}?day=${firstDay(r, now.date)}`}
          />
        ))}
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
        {people.some((p) => p.id !== network.ownerId) ? (
          <PushHint title="Сповіщення про запити" text="Працівник просить вихідний — одразу на телефон" />
        ) : (
          <EmptyState icon={Users} title="Працівників ще немає">Додайте людей у «Працівники» — тут з’явиться їхній графік.</EmptyState>
        )}
      </div>
    </StoreLayout>
  )
}

/** День, з якого відкрити запит: перший, а якщо він уже минув — сьогодні. */
const firstDay = (request, today) => (proposalOf(request).from < today ? today : proposalOf(request).from)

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
      <Blocks blocks={[{ title: 'Години роботи', untitled: S !== '2', content: <PointHoursSection network={network} kind={kind} item={item} /> }, S === '2' && { title: 'Зміни', content: <StoreShifts places={placeMap(network)} at={item.id} /> }]} />
    </div>
  )
}

/* ───────────── місяць людини ───────────── */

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

/* ───────────── календар місяця ───────────── */

/*
 * Варіант B «Готові графіки» (власник 2026-12-17: «страницу календаря сделай в стиле сайта более красивее и понятнее» → «Вариант Б»):
 * угорі — графік одним реченням («2 через 2, 09:00–21:00 · Центр · без кінця») і «Змінити графік»; під ним місяць: робочий день —
 * плитка кольору точки з годинами, вихідний — лише число, змінений окремо день і відпустка — жовті, лікарняний — червоний. День
 * натискається → панель дня (ПК — праворуч, телефон — шторка): лише цей день. Без карток і рамок.
 */

// «09:00» → «09», «09:30» → «09:30»
const brief = (t) => t.replace(/:00$/, '')

/** Час зміни в плитці. Телефон: довше за «09–21» — двома рядками, без випадкового переносу. */
function CellTime({ s, compact, className }) {
  const text = s.allDay ? '0–24' : `${brief(s.from)}–${brief(s.to)}`
  const two = compact && !s.allDay && text.length > 5
  return (
    <span className={cn('font-semibold whitespace-nowrap tabular-nums', compact ? 'flex flex-col items-center text-[11px] leading-tight' : 'truncate text-sm', className)}>
      {two ? (
        <>
          <span>{brief(s.from)}</span>
          <span>–{brief(s.to)}</span>
        </>
      ) : (
        text
      )}
    </span>
  )
}

// точка цілодобова, а свого графіка немає — годин не знаємо
const noHours = (day) => day.shifts.length > 0 && day.shifts.every((s) => s.allDay)

/** Тло плитки: вихідний — без тла; changed — день, змінений окремо від постійного графіка. */
const cellTone = (day, places, changed) => {
  if (day.kind === 'work') return noHours(day) ? 'bg-gs-a100' : changed ? 'bg-gs-amber/15' : places.get(day.shifts[0]?.at)?.tone.chip ?? 'bg-gs-a200'
  return { vacation: 'bg-gs-amber/15', sick: 'bg-gs-red-fg/12', away: 'bg-gs-a200' }[day.kind] ?? 'hover:bg-gs-a100'
}

/** asked — запит на цей день чекає відповіді: 'ask' — просить працівник, 'offer' — пропонує власник; доти день жовтий. */
function MonthCell({ dayKey, day, changed, asked, places, selected, chosen, today, compact, names, past, onPick }) {
  const work = day.kind === 'work'
  const label = work ? day.shifts.map((s) => `${places.get(s.at)?.name ?? ''} ${s.allDay ? 'цілодобово' : `${s.from}–${s.to}`}`).join(', ') : OFF_LABEL[day.kind].toLowerCase()
  return (
    <button
      type="button"
      data-day={dayKey}
      disabled={past}
      onClick={() => onPick(dayKey)}
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      aria-label={`${longLabel(dayKey)}: ${label}${changed ? ' (змінено)' : ''}${asked ? ', запит чекає відповіді' : ''}`}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-[1rem] outline-none transition-[opacity,background-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
        compact ? 'min-h-13 items-center justify-center gap-0.5 px-0.5 py-1' : cn(V ? 'min-h-19' : 'min-h-21', 'justify-between gap-1 px-3 py-2 text-left'),
        asked ? 'bg-gs-amber/15' : V && chosen ? 'bg-gs-accent/25' : cellTone(day, places, changed),
        past ? 'opacity-40' : (asked || day.kind !== 'off') && 'hover:opacity-80',
        // жовтий день, який саме обирають (власник пропонує інші дні), — теж із синьою рамкою
        chosen || (!asked && (selected || (compact && today && !V))) ? 'ring-2 ring-gs-accent ring-inset' : asked && 'ring-2 ring-gs-amber ring-inset'
      )}
    >
      <span
        className={cn(
          'text-sm font-semibold tabular-nums',
          today && compact && V ? 'accent-fill flex size-6 items-center justify-center rounded-full' : today && !compact ? 'accent-fill -mt-1 -ml-1.5 flex size-7 items-center justify-center rounded-full' : day.kind === 'off' ? 'text-muted-foreground' : 'text-foreground'
        )}
      >
        {dayNum(dayKey)}
      </span>
      {asked ? (
        <span className={cn('truncate font-semibold text-gs-amber-fg', compact ? 'max-w-full text-[11px] leading-tight' : 'text-sm')}>{asked === 'offer' ? (compact ? '?' : 'нове') : 'запит'}</span>
      ) : work ? (
        <span className={cn('flex min-w-0 flex-col', compact && 'items-center')}>
          {V && names && !compact && shiftName(day.shifts[0]) && <span className="truncate text-xs text-muted-foreground">{shiftName(day.shifts[0])}</span>}
          {(noHours(day) ? day.shifts.slice(0, 1) : day.shifts).map((s, i) => (
            // колір часу — колір точки; змінений день — жовтий
            <CellTime key={i} s={s} compact={compact} className={noHours(day) ? 'text-muted-foreground' : changed ? 'text-gs-amber-fg' : places.get(s.at)?.tone.text} />
          ))}
        </span>
      ) : (
        day.kind !== 'off' && (
          <span className={cn('truncate font-semibold', compact ? 'max-w-full text-[11px] leading-tight' : '-mx-1.5 text-xs', OFF_TEXT[day.kind] ?? 'text-muted-foreground')}>{compact ? OFF_SHORT[day.kind] : day.kind === 'away' ? 'Не працює' : OFF_LABEL[day.kind]}</span>
        )
      )}
    </button>
  )
}

/** Підпис кольорів: точки (коли їх кілька) і «змінений день». */
function Legend({ days, places }) {
  const ids = [...new Set(days.flatMap((d) => (d.day.kind === 'work' && !noHours(d.day) ? d.day.shifts.map((s) => s.at) : [])))]
  const changed = days.some((d) => d.changed && d.day.kind === 'work')
  if (ids.length < 2 && !changed) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
      {ids.length > 1 &&
        ids.map((id) => (
          <span key={id} className="flex items-center gap-2">
            <Dot place={places.get(id)} />
            {places.get(id)?.name ?? 'Точку видалено'}
          </span>
        ))}
      {changed && (
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-gs-amber" />
          Змінений день
        </span>
      )}
    </div>
  )
}

/** Місяць: дні тижня → плитки. */
function MonthGrid({ month, days, places, selected, range, requests, now, compact, names = true, past = false, onPick }) {
  const askedOn = (key) => {
    const request = requestOn(requests, key)
    return request ? (request.status === 'staff' ? 'offer' : 'ask') : null
  }
  const chosen = (key) => Boolean(range && range.from <= key && key <= range.to)
  const [y, m] = month
  return (
    <section aria-label={`${MONTHS[m - 1]} ${y}`} className={cn('grid grid-cols-7', compact ? 'gap-1.5' : 'gap-2')}>
      {DAY_SHORT.map((x) => (
        <span key={x} className="pb-1 text-center text-xs text-muted-foreground">
          {x}
        </span>
      ))}
      {Array.from({ length: weekdayOfKey(keyOf(y, m, 1)) }, (_, i) => (
        <span key={`e${i}`} />
      ))}
      {days.map((d) => (
        <MonthCell key={d.key} dayKey={d.key} day={d.day} changed={d.changed} asked={askedOn(d.key)} places={places} selected={d.key === selected || chosen(d.key)} chosen={chosen(d.key)} today={d.key === now.date} compact={compact} names={names} past={past && d.key < now.date} onPick={onPick} />
      ))}
    </section>
  )
}

/** Підсумки місяця: робочих днів, годин, вихідних, відпустка. */
function MonthFigures({ days, className }) {
  const count = (...kinds) => days.filter((d) => kinds.includes(d.day.kind)).length
  // дні без годин (графік задано з середини місяця) — не рахуємо, якщо є дні з годинами
  const timed = days.filter((d) => d.day.kind === 'work' && !noHours(d.day)).length
  const work = timed || count('work')
  const off = count('off')
  const free = ['vacation', 'sick', 'away'].filter((k) => count(k))
  const hours = Math.round((days.reduce((a, d) => a + dayMinutes(d.day.shifts), 0) / 60) * 10) / 10
  const figures = [
    [work, plural(work, 'робочий день', 'робочі дні', 'робочих днів')],
    // цілодобова точка без свого часу — годин не знаємо: «—», а не 0
    [!hours && work ? '—' : String(hours).replace('.', ','), Number.isInteger(hours) ? plural(hours, 'година', 'години', 'годин') : 'години'],
    [off, plural(off, 'вихідний', 'вихідні', 'вихідних')],
    [count('vacation', 'sick', 'away'), free.length > 1 || free[0] === 'away' ? 'не працює' : free[0] === 'sick' ? 'лікарняний' : 'відпустка'],
  ]
  return (
    <section aria-label="Підсумки місяця" className={cn('flex gap-12 max-sm:justify-between max-sm:gap-2', className)}>
      {figures.map(([value, label], i) => (
        <div key={i} className="flex min-w-0 flex-col">
          <span className="text-xl leading-7 font-bold tracking-tight tabular-nums">{value}</span>
          <span className="truncate text-xs text-muted-foreground">{label}</span>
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
            className="flex h-10 min-w-36 flex-1 items-center justify-center gap-1 rounded-ctl px-3 text-sm font-semibold whitespace-nowrap tabular-nums max-lg:min-w-0 max-lg:px-2 outline-none transition-colors hover:bg-gs-a200 active:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a200 lg:flex-none"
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

/* ───────────── графік одним реченням ───────────── */

const sameShifts = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const plainShifts = (list) => list.filter((s) => !s.allDay).map(({ at, from, to }) => ({ at, from, to }))
const timesText = (shifts) => shifts.map((s) => `${s.from}–${s.to}`).join(', ')

/** Плитки «Як працює». week — дні тижня (Пн…Нд), cycle — [робочих, вихідних]; bar — смужка-приклад. */
const TEMPLATES = [
  { value: '5/2', label: '5 / 2', hint: 'Сб і Нд вихідні', bar: '1111100', week: [1, 1, 1, 1, 1, 0, 0], title: 'Пн–Пт' },
  { value: '6/1', label: '6 / 1', hint: 'Вихідний лише Нд', bar: '1111110', week: [1, 1, 1, 1, 1, 1, 0], title: 'Пн–Сб' },
  { value: '7/0', label: 'Щодня', hint: 'Без вихідних', bar: '1111111', week: [1, 1, 1, 1, 1, 1, 1], title: 'Щодня' },
  { value: 'week', label: 'Свій тиждень', hint: 'Кожен день окремо', bar: '1011010' },
  { value: '2/2', label: '2 / 2', hint: 'Два через два', bar: '11001100', cycle: [2, 2], title: '2 через 2' },
  { value: '3/3', label: '3 / 3', hint: 'Три через три', bar: '111000', cycle: [3, 3], title: '3 через 3' },
  { value: '1/1', label: 'Через день', hint: 'День через день', bar: '101010', cycle: [1, 1], title: 'Через день' },
  { value: 'custom', label: 'Свої зміни', hint: 'Скільки завгодно', bar: '10001000' },
]
const templateOf = (value) => TEMPLATES.find((t) => t.value === value)

/** Тиждень (7 × зміни, від понеділка) → плитка, що йому відповідає: однакові години Пн–Пт — «5/2»… */
function weekTemplate(week) {
  const first = week.find((x) => x.length)
  return TEMPLATES.find((t) => t.week && first && t.week.every((on, i) => (on ? sameShifts(week[i], first) : !week[i].length)))?.value ?? 'week'
}

/** План → { tpl, week | cycle, shifts } — щоб показати й змінити. week — від понеділка. */
function readPlan(plan) {
  const days = plan.days.map((_, i) => planShifts(plan, addDays(plan.from, i)))
  const shifts = days.find((x) => x.length) ?? []
  const work = days.filter((x) => x.length).length
  // 7 днів — тиждень, крім «Своїх змін» (напр. 3 через 4)
  if (days.length === 7 && plan.tpl !== 'custom') {
    const week = Array.from({ length: 7 }, (_, wd) => days[(wd - weekdayOfKey(plan.from) + 7) % 7])
    return { tpl: weekTemplate(week), week, shifts }
  }
  const off = days.length - work
  return { tpl: TEMPLATES.find((t) => t.cycle && t.cycle[0] === work && t.cycle[1] === off)?.value ?? 'custom', cycle: [work, off], shifts }
}

/** Звичайний тиждень без постійного графіка: старий свій тиждень чи години точок. */
function plainWeek(network, userId, placeIds, key) {
  const bare = { ...network, staffAccess: { ...network.staffAccess, [userId]: { ...network.staffAccess?.[userId], dates: undefined, away: undefined, plans: undefined } } }
  const monday = addDays(key, -weekdayOfKey(key))
  return Array.from({ length: 7 }, (_, i) => staffDayOf(bare, userId, placeIds, addDays(monday, i)).shifts)
}

/** «Пн–Пт 09:00–18:00 · Сб 10:00–15:00» */
function weekText(week) {
  const runs = []
  week.forEach((shifts, i) => {
    const last = runs[runs.length - 1]
    if (last && last.end === i - 1 && sameShifts(last.shifts, shifts)) last.end = i
    else if (shifts.length) runs.push({ start: i, end: i, shifts })
  })
  return runs.map((r) => `${r.start === r.end ? DAY_SHORT[r.start] : `${DAY_SHORT[r.start]}–${DAY_SHORT[r.end]}`} ${timesText(r.shifts)}`).join(' · ')
}

/** Графік людини одним реченням: { title: «2 через 2, 09:00–21:00», text: «Центр · без кінця» }. */
function ruleOf(network, userId, placeIds, places, today) {
  const names = (shifts) => [...new Set(shifts.map((s) => places.get(s.at)?.name).filter(Boolean))].join(', ')
  const describe = ({ tpl, week, cycle, shifts }) => {
    if (tpl === 'week') return { title: 'Свій тиждень', text: weekText(week) }
    return { title: `${tpl === 'custom' ? `${cycle[0]} через ${cycle[1]}` : templateOf(tpl).title}, ${timesText(shifts)}`, text: names(shifts) }
  }
  const current = planOn(network, userId, today)
  const coming = nextPlan(network, userId, today)
  if (current) {
    const { title, text } = describe(readPlan(current))
    const after = current.to == null ? null : planOn(network, userId, addDays(current.to, 1)) ?? coming
    const end = current.to == null ? 'без кінця' : `до ${dateYear(current.to)}${after ? `, далі\u00a0— ${describe(readPlan(after)).title.split(',')[0]}` : ''}`
    return { title, text: [text, end].filter(Boolean).join(' · ') }
  }
  const soon = coming ? `З ${dateYear(coming.from)} — ${describe(readPlan(coming)).title}` : null
  const own = Object.values(network.staffAccess?.[userId]?.hoursAt ?? {}).some((h) => h?.days)
  if (userId === network.ownerId && !own) return { title: soon ? 'Графік ще не почався' : 'Постійного графіка немає', text: soon ?? 'Задано лише окремі дні' }
  const week = plainWeek(network, userId, placeIds, today)
  const sure = week.every((x) => x.every((s) => !s.allDay))
  if (!own || !sure) return { title: 'За годинами роботи точки', text: soon ?? (sure ? weekText(week) || 'Усі дні вихідні' : 'Свій графік не задано') }
  if (!week.some((x) => x.length)) return { title: 'Усі дні вихідні', text: soon ?? 'Без кінця' }
  const { title, text } = describe({ tpl: weekTemplate(week), week, shifts: week.find((x) => x.length) })
  return { title, text: [text, soon ?? 'без кінця'].filter(Boolean).join(' · ') }
}

/** Телефон, де сповіщень ще не вмикали: запропонувати — відкриває їхні налаштування. */
function PushHint({ title, text }) {
  const wide = useWideScreen()
  const openSettings = useAccountSettings()
  if (wide || !pushHint()) return null
  return (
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
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

/* ───────────── місяць людини ───────────── */

/** Дні місяця людини: [{ key, day, changed }]; changed — задано окремо від постійного графіка. */
function monthDays(network, userId, placeIds, [y, m]) {
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length }, (_, i) => {
    const key = keyOf(y, m, i + 1)
    const day = staffDayOf(network, userId, placeIds, key)
    return { key, day, changed: day.dated && Boolean(planOn(network, userId, key)) }
  })
}

/** Місяць людини. editable — власник змінює графік; інакше — працівник дивиться свій. */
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
  // відкритий день — в адресі (?day=…): так його відкриває й сповіщення
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : null
  const [month, setMonth] = useState(() => parts(selected ?? now.date).slice(0, 2))
  const [planning, setPlanning] = useState(false)
  const [sel, setSel] = useState(null)
  const [form, setForm] = useState(null)
  const [edit, setEdit] = useState(false)
  const [sent, setSent] = useState([])
  const placeNow = useRef(null)
  // запити на вихідний цієї людини, що чекають відповіді; asking — відкрито кнопкою «Попросити вихідний» (теж в адресі: сповіщення
  // відкриває свій день і закриває форму); range — дні, які саме обирають
  const networkRequests = useDayRequests(network.id)
  const requests = useMemo(() => [...networkRequests.filter((r) => r.userId === userId), ...sent], [networkRequests, userId, sent])
  const asking = !editable && params.has('ask')
  const [range, setRange] = useState(null)
  // натиснули сповіщення, а «Графік» уже відкрито — інший день прийшов адресою
  const [seen, setSeen] = useState(selected)
  if (selected !== seen) {
    setSeen(selected)
    if (selected) setMonth(parts(selected).slice(0, 2))
  }
  const openAsk = () =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      next.set('ask', '1')
      return next
    }, { replace: true })
  const pick = (key) => {
    setParams((p) => {
      const next = new URLSearchParams(p)
      next.delete('ask')
      if (key) next.set('day', key)
      else next.delete('day')
      return next
    }, { replace: true })
  }

  if (editable && !person) return <Navigate to={schedulePath(network.id)} replace />
  const name = person ? fullName(person) : null
  const days = monthDays(network, userId, placeIds, month)
  const rule = ruleOf(network, userId, placeIds, places, now.date)
  const thisMonth = month[0] === parts(now.date)[0] && month[1] === parts(now.date)[1]
  const change = (V && sel) || edit ? null : V === 'd' ? (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <Button variant={editable ? 'secondary' : 'default'} onClick={() => setEdit(true)}>
        <PencilLine aria-hidden="true" />
        Редагувати
      </Button>
      {editable && <Button onClick={() => setPlanning(true)}>Змінити графік</Button>}
    </div>
  ) : editable ? (
    <Button onClick={() => setPlanning(true)}>Змінити графік</Button>
  ) : V ? null : (
    <Button onClick={openAsk}>
      <CalendarPlus aria-hidden="true" />
      Попросити вихідний
    </Button>
  )
  const request = selected ? requestOn(requests, selected) : null
  // «Попросити вихідний» починається з вибраного дня, а без нього — з найближчого робочого без запиту
  const askFrom = () => {
    if (selected && selected > now.date && !request) return selected
    const free = Array.from({ length: 31 }, (_, i) => addDays(now.date, i + 1)).filter((key) => !requestOn(requests, key))
    return free.find((key) => staffDayOf(network, userId, placeIds, key).kind === 'work') ?? free[0] ?? addDays(now.date, 1)
  }
  // відповідь сервера прийшла, коли панель уже закрили чи відкрили інший день, — нічого не відкриваємо
  const place = `${selected}:${asking}`
  placeNow.current = place
  const done = (key) => placeNow.current === place && pick(wide ? key : null)
  const shared = { network, places, today: now.date, onRange: setRange, onClose: () => pick(null) }
  const about = { network, userId, placeIds, places }
  const clearSel = () => {
    setSel(null)
    setForm(null)
  }
  const onDay = (key) => {
    if (V === 'd') {
      if (!edit) return requestOn(requests, key) && pick(key)
      if (key < now.date || requestOn(requests, key)) return
      return setSel(nextRange(sel, key))
    }
    if (V && !requestOn(requests, key)) {
      setForm(null)
      return setSel(nextRange(sel, key))
    }
    pick(key === selected && !asking ? null : key)
  }
  const monthSwitch = <MonthSwitch month={month} onChange={setMonth} className="max-lg:flex-1" />
  const grid = <MonthGrid month={month} days={days} places={places} selected={asking ? null : selected} range={V ? sel : range} requests={requests} now={now} compact={!wide} names={!edit} past={edit} onPick={onDay} />
  const panel = blank ? null : edit ? (
    <EditMode
      sel={sel}
      wide={wide}
      owner={editable}
      self={self}
      about={about}
      mine={schedulePlacesOf(network, userId)}
      calendar={
        <>
          <div className="flex items-center">{monthSwitch}</div>
          {grid}
        </>
      }
      onDone={(proposal) => {
        if (!editable) setSent([...sent, { id: `mock${sent.length}`, rev: 1, userId, status: 'owner', ask: proposal }])
        setSel(null)
      }}
      onClose={() => {
        clearSel()
        setEdit(false)
      }}
    />
  ) : V && sel && form ? (
    <RangePanel sel={sel} kind={form} onKind={setForm} owner={editable} self={self} about={about} mine={schedulePlacesOf(network, userId)} onBack={() => setForm(null)} onClose={clearSel} />
  ) : V && !request ? null : asking ? (
    <AskPanel {...shared} userId={userId} placeIds={placeIds} dayKey={askFrom()} free onSent={done} />
  ) : request ? (
    <RequestPanel key={`${request.id}.${request.rev}`} {...shared} request={request} person={person} onDone={(key) => done(key ?? selected)} />
  ) : (
    <DaySide
      dayKey={selected}
      day={selected ? staffDayOf(network, userId, placeIds, selected) : null}
      network={network}
      userId={userId}
      placeIds={placeIds}
      places={places}
      now={now}
      self={self}
      editable={editable}
      onClose={() => pick(null)}
      onSaved={() => !wide && pick(null)}
      onRange={setRange}
      onSent={done}
    />
  )
  return (
    <StoreLayout overlay={edit ? false : 'form'} hasPanel={edit ? true : V ? Boolean((sel && form) || request) : (Boolean(selected) || asking) && !blank} panel={panel} header={name ? <Breadcrumbs items={[{ label: 'Графік', to: schedulePath(network.id) }, { label: name }]} /> : undefined}>
      <div data-glass-body="" className="flex flex-col gap-3">
        {blank ? (
          <>
            {!wide && <h1 className="text-2xl leading-tight font-bold tracking-tight">{name}</h1>}
            <EmptyState icon={CalendarDays} title="Свій графік ще не задано">
              <p className="w-full">Вкажіть, коли й де ви працюєте. На ваш доступ це не впливає.</p>
              <Button onClick={() => setPlanning(true)}>Задати графік</Button>
            </EmptyState>
          </>
        ) : (
          <>
            {/* працівнику — пропозиція власника, що чекає його відповіді */}
            {!editable && requests.filter(waitsForMe).map((r) => <OfferCard key={r.id} request={r} places={places} onClick={() => pick(firstDay(r, now.date))} />)}
            {/* графік одним реченням; на телефоні власнику великим — ім’я людини, працівнику — його сьогодні */}
            <div className="flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h1 className="text-2xl leading-tight font-bold tracking-tight break-words">{!name ? todayStatus(network, userId, now, places) : wide ? rule.title : name}</h1>
                <p className="text-sm text-muted-foreground">{name && wide ? rule.text : `${rule.title} · ${rule.text}`}</p>
              </div>
              {/* вирішують запит — головна кнопка лише в панелі */}
              {wide && !(editable && request) && change}
            </div>
            {V === 'd' && !wide && change && <div className="flex justify-end">{change}</div>}
            {!wide && <MonthFigures days={days} />}
            <div className="flex items-center gap-1 lg:gap-3">
              {monthSwitch}
              {(wide || !thisMonth) && (
                <Button type="button" variant="secondary" onClick={() => setMonth(parts(now.date).slice(0, 2))}>
                  Сьогодні
                </Button>
              )}
              {/* працівник — сповіщення про зміни (власник 2026-12-16); на телефоні — підказка під календарем */}
              {!editable && wide && (
                <span className="ml-auto flex">
                  <PanelIconButton label="Сповіщення про зміни" text="Сповіщення" icon={BellRing} aria-haspopup="dialog" onClick={() => openSettings('notifications')} />
                </span>
              )}
            </div>
            {(wide || !edit) && grid}
            {V === 'c' && <RangeMenu sel={form ? null : sel} about={about} onAct={setForm} onClear={clearSel} />}
            <div className="flex flex-wrap items-end justify-between gap-3 empty:hidden">
              {wide && <MonthFigures days={days} className="pt-1" />}
              <Legend days={days} places={places} />
            </div>
            {V !== 'd' && !wide && change && <div className="flex justify-end">{change}</div>}
            {!editable && <PushHint title="Нагадувати про зміни" text="Сповіщення увечері напередодні" />}
          </>
        )}
      </div>
      {(V === 'a' || V === 'b') && !blank && !form && !request && <RangeBar sel={sel} wide={wide} owner={editable} about={about} onAct={setForm} onClear={clearSel} />}
      {planning && <PlanDialog network={network} userId={userId} name={name} places={places} placeIds={placeIds} now={now} onClose={() => setPlanning(false)} />}
    </StoreLayout>
  )
}

/* ───────────── день: панель праворуч (ПК) чи шторка (телефон) ───────────── */

/** Власнику — змінити лише цей день (DayEditor), працівнику — попросити інше чи подивитись (OwnDay). */
function DaySide({ dayKey, day, editable, onRange, onSent, ...rest }) {
  if (!dayKey) return null
  // key — інший день або щойно збережений: поля починаються заново
  if (editable) return <DayEditor key={`${dayKey}:${JSON.stringify(day)}`} dayKey={dayKey} day={day} {...rest} />
  return <OwnDay key={`${dayKey}:${day.kind}`} dayKey={dayKey} day={day} onRange={onRange} onSent={onSent} {...rest} />
}

/** Працівник: день попереду, коли працює, — одразу запит; сьогодні й вихідні — перегляд, запит кнопкою; минуле — лише перегляд. */
function OwnDay({ dayKey, day, network, userId, placeIds, places, now, self, onClose, onRange, onSent }) {
  const direct = dayKey > now.date && day.kind === 'work'
  const [asking, setAsking] = useState(direct)
  if (!asking) return <DayView dayKey={dayKey} day={day} places={places} now={now} self={self} onClose={onClose} onAsk={dayKey >= now.date ? () => setAsking(true) : null} />
  return (
    <AskPanel
      network={network}
      userId={userId}
      placeIds={placeIds}
      places={places}
      dayKey={dayKey}
      heading={longLabel(dayKey)}
      today={now.date}
      onRange={onRange}
      onBack={direct ? undefined : () => setAsking(false)}
      onClose={onClose}
      onSent={onSent}
    />
  )
}

/** Працівник: свій день — години, смуга дня, точки по черзі. */
function DayView({ dayKey, day, places, now, self, onClose, onAsk }) {
  const today = dayKey === now.date
  const minutes = dayMinutes(day.shifts)
  return (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      title={longLabel(dayKey)}
      footer={
        onAsk && (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={onAsk}>
              <CalendarPlus aria-hidden="true" />
              {today ? 'Попросити на сьогодні' : 'Попросити на цей день'}
            </Button>
          </div>
        )
      }
    >
      {day.kind === 'work' ? (
        <>
          <p className="text-sm text-muted-foreground">{[today ? `Сьогодні, зараз ${nowText(now.minutes)}` : null, minutes ? hoursText(minutes) : null].filter(Boolean).join(' · ') || 'Робочий день'}</p>
          <DayBar shifts={day.shifts} places={places} now={today ? now.minutes : null} />
          <ShiftList shifts={day.shifts} places={places} now={today ? now.minutes : null} self={self} />
        </>
      ) : (
        <>
          <p className={cn('text-2xl leading-tight font-semibold', OFF_TEXT[day.kind])}>{self && day.kind === 'away' ? 'Не працюєте' : OFF_LABEL[day.kind]}</p>
          {day.kind === 'away' && <p className="text-sm text-muted-foreground">{backText(day)}</p>}
        </>
      )}
    </SidePanel>
  )
}

const KINDS = {
  work: { label: 'Працює', icon: Clock },
  off: { label: 'Вихідний', icon: BedDouble },
  vacation: { label: 'Відпустка', icon: Sun },
  sick: { label: 'Лікарняний', icon: Cross },
  away: { label: 'Тимчасово не працює', icon: CirclePause },
  // прибрати окремий запис — день знову за постійним графіком
  plan: { label: 'Повернути за графіком', icon: Repeat },
  back: { label: 'Знову працює', icon: Repeat },
}

const MAX_DAYS = 366
const spanOf = (a, b) => {
  const keys = [a]
  while (keys[keys.length - 1] < b && keys.length < MAX_DAYS) keys.push(addDays(keys[keys.length - 1], 1))
  return keys
}

/** Останній день поспіль із таким самим станом, заданим на дати (відпустка 28–31 → 31). */
function runEnd(network, userId, placeIds, key, kind) {
  let end = key
  for (let i = 0; i < MAX_DAYS; i += 1) {
    const next = staffDayOf(network, userId, placeIds, addDays(end, 1))
    if (next.kind !== kind || !next.dated) break
    end = addDays(end, 1)
  }
  return end
}

/** День за постійним графіком — без окремих записів на дати. */
const plannedDay = (network, userId, placeIds, key) =>
  staffDayOf({ ...network, staffAccess: { ...network.staffAccess, [userId]: { ...network.staffAccess?.[userId], dates: undefined, away: undefined } } }, userId, placeIds, key)

/** Власник: змінити один день — години й магазин, або вихідний, відпустка, лікарняний («по який день»), «Тимчасово не працює». */
function DayEditor({ dayKey, day, network, userId, placeIds, places, self, onClose, onSaved }) {
  const mine = schedulePlacesOf(network, userId)
  const period = day.kind === 'away' ? awayOn(network, userId, dayKey) : null
  const startEnd = day.dated && day.kind !== 'work' && !period ? runEnd(network, userId, placeIds, dayKey, day.kind) : dayKey
  const planned = plannedDay(network, userId, placeIds, dayKey)
  const startShifts = plainShifts(day.kind === 'work' ? day.shifts : planned.shifts)
  const [kind, setKind] = useState(day.kind)
  const [shifts, setShifts] = useState(() => (startShifts.length ? startShifts : [{ at: mine[0]?.id ?? [...places.keys()][0], from: '09:00', to: '18:00' }]))
  const [to, setTo] = useState(period?.to ?? startEnd)
  const [endless, setEndless] = useState(period ? period.to == null : true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const same = kind === day.kind
  const pickKind = (next) => {
    setError('')
    setKind(next)
    // інший стан — лише цей день, поки не продовжать; «за графіком» — увесь період, що був
    setTo(next === day.kind ? period?.to ?? startEnd : next === 'plan' ? startEnd : dayKey)
  }
  const others = Object.keys(KINDS).filter((k) => k !== kind && (k === 'plan' ? day.dated && !period : k === 'back' ? Boolean(period) : true))
  const ranged = ['off', 'vacation', 'sick', 'plan'].includes(kind) || (kind === 'away' && !endless)
  const changed = !same || (kind === 'work' ? !sameShifts(shifts, plainShifts(day.shifts)) : kind === 'away' ? endless !== (period.to == null) || (!endless && to !== period.to) : to !== startEnd)

  const save = async () => {
    const wrong = kind === 'work' ? shiftsError(shifts) : ranged && to < dayKey ? 'Останній день раніше за перший' : null
    setError(wrong ?? '')
    if (wrong) return
    setBusy(true)
    try {
      if (kind === 'back') await endMemberAway(network.id, userId, dayKey)
      else if (kind === 'away') await setMemberAway(network.id, userId, { from: period?.from ?? dayKey, to: endless ? null : to, instead: period?.from })
      // повернули ті самі години, що й у графіку, — окремий запис не потрібен
      else if (kind === 'work') await setMemberDates(network.id, userId, { [dayKey]: !period && planned.kind === 'work' && sameShifts(planned.shifts, shifts) ? null : { shifts } })
      else {
        const value = kind === 'plan' ? null : { off: kind }
        // відпустку вкоротили — дні після нового кінця знову за графіком
        const rest = same && to < startEnd ? spanOf(addDays(to, 1), startEnd).map((k) => [k, null]) : []
        await setMemberDates(network.id, userId, Object.fromEntries([...spanOf(dayKey, to).map((k) => [k, value]), ...rest]))
      }
      setBusy(false)
      onSaved()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      setBusy(false)
    }
  }

  const label = (k) => (k === 'back' && self ? 'Знову працюю' : KINDS[k].label)
  const Icon = KINDS[kind].icon
  return (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      title={longLabel(dayKey)}
      footer={
        <>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="button" onClick={save} disabled={busy || !changed}>
              Зберегти
            </Button>
          </div>
        </>
      }
    >
      <FormBox>
        {kind === 'work' ? (
          <>
            <p className="text-sm text-muted-foreground">Лише цей день, решта графіка не зміниться</p>
            <ShiftsFields id="day" shifts={shifts} onChange={setShifts} mine={mine} places={places} />
          </>
        ) : (
          <>
            <p className={cn('flex min-h-10 items-center gap-3 text-base font-semibold', OFF_TEXT[kind] ?? 'text-foreground')}>
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label(kind)}
            </p>
            {kind === 'away' && <SwitchRow id="day-endless" label="Без дати повернення" description="Графік не зникне — запрацює після повернення" checked={endless} onChange={setEndless} />}
            {ranged && <SettingRow label="По який день" hint="Включно" control={<DateField id="day-to" value={parseIso(to)} onChange={(d) => d && setTo(isoOf(d))} min={parseIso(dayKey)} title="По який день" />} />}
            {kind === 'back' && <p className="text-sm text-muted-foreground">Від цього дня знову діє постійний графік</p>}
          </>
        )}
        <div className="flex flex-col gap-2" role="group" aria-label="Або">
          <span className="text-sm font-medium">Або</span>
          <div className="flex flex-col gap-3">
            {others.map((k) => {
              const Item = KINDS[k].icon
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => pickKind(k)}
                  className="flex h-10 w-full items-center gap-3 rounded-ctl px-3 text-left text-sm font-semibold outline-none transition-colors hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                >
                  <Item aria-hidden="true" className="size-4 shrink-0" />
                  {label(k)}
                </button>
              )
            })}
          </div>
        </div>
      </FormBox>
    </SidePanel>
  )
}

/* ───────────── вікно «Графік роботи» ───────────── */

/*
 * Власник 2026-12-17: «настройка графика работы не удобно и не понятно должны быть просто и понятно» → варіант B: плитка, як
 * працює → години й магазин → перший робочий день → без кінця чи до дати. Унизу — одним реченням, що вийде. Окремі дні — у календарі.
 */

/** Плитки «Як працює»: вибір одного, стрілки — сусідня. */
function TemplateCards({ value, onChange }) {
  const refs = useRef([])
  const move = (event, i) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = (i + step + TEMPLATES.length) % TEMPLATES.length
    onChange(TEMPLATES[next].value)
    refs.current[next]?.focus()
  }
  return (
    <div role="radiogroup" aria-label="Як працює" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {TEMPLATES.map((t, i) => {
        const on = t.value === value
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(event) => move(event, i)}
            className={cn(
              'flex min-w-0 flex-col gap-1 rounded-md text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
              on ? 'border-2 border-gs-accent p-[11px]' : 'border border-gs-line p-3'
            )}
          >
            <span className="flex h-5 w-full min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.label}</span>
              {on && (
                <span aria-hidden="true" className="accent-fill flex size-5 shrink-0 items-center justify-center rounded-full">
                  <Check className="size-3" />
                </span>
              )}
            </span>
            <span className="w-full truncate text-xs text-muted-foreground">{t.hint}</span>
            <span aria-hidden="true" className="mt-2 flex w-full gap-1">
              {[...t.bar].map((x, j) => (
                <span key={j} className={cn('h-2 flex-1 rounded-full', x === '1' ? (on ? 'bg-gs-accent' : 'bg-gs-900') : 'bg-gs-a200')} />
              ))}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** «Свій тиждень»: сім рядків — перемикач, день, години; години натискаються → години й магазин цього дня під рядком. */
function WeekRows({ week, onChange, mine, places, spare }) {
  const [openDay, setOpenDay] = useState(null)
  const set = (i, shifts) => onChange(week.map((x, j) => (j === i ? shifts : x)))
  const toggle = (i, on) => {
    // увімкнули — години попереднього робочого дня
    const like = week.slice(0, i).reverse().find((x) => x.length) ?? week.find((x) => x.length) ?? spare
    set(i, on ? like.map((s) => ({ ...s })) : [])
    if (!on && openDay === i) setOpenDay(null)
  }
  return (
    <div className="flex flex-col gap-3" role="group" aria-label="Дні тижня">
      {DAY_LONG.map((label, i) => {
        const shifts = week[i]
        const on = shifts.length > 0
        const expanded = on && openDay === i
        return (
          <div key={label} className="flex flex-col gap-3">
            <div className="flex min-h-10 items-center gap-3">
              <Switch checked={on} onCheckedChange={(next) => toggle(i, next)} aria-label={`${label}: ${on ? 'працює' : 'вихідний'}`} />
              <span className={cn('min-w-0 flex-1 truncate text-sm font-medium', !on && 'text-muted-foreground')}>{label}</span>
              {on ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`${label}, ${timesText(shifts)} — змінити`}
                  onClick={() => setOpenDay(expanded ? null : i)}
                  className="flex h-10 min-w-0 items-center gap-2 rounded-ctl px-3 text-sm font-medium tabular-nums outline-none transition-colors hover:bg-gs-a200 active:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a200"
                >
                  {mine.length > 1 && shifts.map((s, j) => <Dot key={j} place={places.get(s.at)} />)}
                  <span className="truncate">{timesText(shifts)}</span>
                  <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-gs-900 transition-transform', expanded && 'rotate-180')} />
                </button>
              ) : (
                <span className="px-3 text-sm text-muted-foreground">Вихідний</span>
              )}
            </div>
            {expanded && (
              <div className="flex flex-col gap-6 pb-3">
                <ShiftsFields id={`week-${i}`} shifts={shifts} onChange={(next) => set(i, next)} mine={mine} places={places} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** З чого починається вікно: графік, що діє чи скоро почнеться; немає — звичайний тиждень людини. */
function planStart({ network, userId, placeIds, mine, places, now }) {
  const spare = [{ at: mine[0]?.id ?? [...places.keys()][0], from: '09:00', to: '18:00' }]
  const plan = planOn(network, userId, now.date) ?? nextPlan(network, userId, now.date)
  if (plan) {
    const { tpl, week, cycle, shifts } = readPlan(plan)
    const passed = Math.round((Date.parse(now.date) - Date.parse(plan.from)) / 86400000)
    // зміни 2/2 — з найближчого першого робочого дня, щоб черга днів не зсунулась
    const left = passed > 0 && cycle ? (plan.days.length - (passed % plan.days.length)) % plan.days.length : 0
    const from = passed > 0 ? addDays(now.date, left) : plan.from
    return { tpl, week, shifts: shifts.length ? shifts : spare, cycle: tpl === 'custom' ? cycle : [1, 3], from, to: plan.to != null && plan.to >= from ? plan.to : null, spare }
  }
  const raw = plainWeek(network, userId, placeIds, now.date)
  const sure = raw.some((x) => x.length) && raw.every((x) => x.every((s) => !s.allDay) && !overlaps(x))
  const week = sure ? raw.map(plainShifts) : null
  return { tpl: week ? weekTemplate(week) : '5/2', week, shifts: week?.find((x) => x.length) ?? spare, cycle: [1, 3], from: now.date, to: null, spare }
}

const endOfMonth = (key) => {
  const [y, m] = parts(key)
  return keyOf(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate())
}

function PlanDialog({ network, userId, name, places, placeIds, now, onClose }) {
  const mine = schedulePlacesOf(network, userId)
  const [start] = useState(() => planStart({ network, userId, placeIds, mine, places, now }))
  const [tpl, setTpl] = useState(start.tpl)
  const [shifts, setShifts] = useState(start.shifts)
  const [week, setWeek] = useState(start.week)
  const [cycle, setCycle] = useState(start.cycle)
  const [from, setFrom] = useState(start.from)
  const [endless, setEndless] = useState(start.to == null)
  const [to, setTo] = useState(start.to ?? endOfMonth(start.from))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const chosen = templateOf(tpl)
  const turns = tpl === 'custom' ? cycle : chosen.cycle ?? null
  const pickTpl = (next) => {
    if (next === tpl) return
    setError('')
    // «Свій тиждень» починається з того, що вже вибрано
    if (next === 'week') setWeek((chosen.week ?? [1, 1, 1, 1, 1, 0, 0]).map((on) => (on ? shifts.map((s) => ({ ...s })) : [])))
    if (tpl === 'week') setShifts(week.find((x) => x.length) ?? start.spare)
    setTpl(next)
    // день не чіпали — новий графік від сьогодні, а той, що був, — зі своєї черги днів
    if (from === start.from || from === now.date) setFrom(next === start.tpl ? start.from : now.date)
  }
  // дні по колу від першого дня
  const days = turns
    ? [...Array.from({ length: turns[0] }, () => shifts), ...Array.from({ length: turns[1] }, () => [])]
    : Array.from({ length: 7 }, (_, i) => {
        const wd = (weekdayOfKey(from) + i) % 7
        return tpl === 'week' ? week[wd] : chosen.week[wd] ? shifts : []
      })

  const save = async () => {
    const hours = tpl === 'week' ? (week.some((x) => x.length) ? week.map(shiftsError).find(Boolean) : 'Увімкніть хоч один робочий день') : shiftsError(shifts)
    const wrong = hours ?? (!endless && to < from ? 'Останній день раніше за перший' : null)
    setError(wrong ?? '')
    if (wrong) return
    setBusy(true)
    try {
      await setMemberPlan(network.id, userId, { from, to: endless ? null : to, tpl, days })
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      setBusy(false)
    }
  }

  // окремо змінені дні на час нового графіка — підуть за ним (відпустка й лікарняний лишаються)
  const replaced = Object.entries(network.staffAccess?.[userId]?.dates ?? {}).filter(([key, d]) => key >= from && (endless || key <= to) && d?.off !== 'vacation' && d?.off !== 'sick').length
  const summary = [
    turns ? `${turns[0]} ${plural(turns[0], 'робочий', 'робочі', 'робочих')}, ${turns[1]} ${plural(turns[1], 'вихідний', 'вихідні', 'вихідних')}.` : null,
    `Діє з ${dateYear(from)} ${endless ? 'і повторюється, доки не зміните' : `до ${dateYear(to)}`}.`,
    awayOn(network, userId, from) ? 'Почне діяти після «Тимчасово не працює».' : null,
    replaced ? `Окремо змінених днів: ${replaced} — вони підуть за новим графіком.` : null,
  ].filter(Boolean)

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader closeDisabled={busy}>
          <DialogTitle>Графік роботи</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <FormBox>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Як працює</span>
            <TemplateCards value={tpl} onChange={pickTpl} />
          </div>
          {tpl === 'custom' && (
            <SettingRow
              label="Скільки днів"
              control={
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  {[
                    [['робочий', 'робочі', 'робочих'], 'Робочих днів'],
                    [['вихідний', 'вихідні', 'вихідних'], 'Вихідних днів'],
                  ].map(([words, label], i) => (
                    <span key={label} className="flex items-center gap-3 text-sm">
                      <QuantityStepper
                        label={label}
                        text={cycle[i]}
                        onDec={() => setCycle(cycle.map((x, j) => (j === i ? x - 1 : x)))}
                        onInc={() => setCycle(cycle.map((x, j) => (j === i ? x + 1 : x)))}
                        decDisabled={cycle[i] <= 1}
                        incDisabled={cycle[i] >= 14}
                      />
                      {plural(cycle[i], ...words)}
                    </span>
                  ))}
                </div>
              }
            />
          )}
          {tpl === 'week' ? <WeekRows week={week} onChange={setWeek} mine={mine} places={places} spare={start.spare} /> : S ? <ShiftPick id="plan" value={shifts} onChange={setShifts} mine={mine} places={places} canAdd wide /> : <ShiftsFields id="plan" shifts={shifts} onChange={setShifts} mine={mine} places={places} />}
          <SettingRow label={turns ? 'Перший робочий день' : 'З якого дня'} control={<DateField id="plan-from" value={parseIso(from)} onChange={(d) => d && setFrom(isoOf(d))} title={turns ? 'Перший робочий день' : 'З якого дня'} />} />
          <SettingRow
            label="Доки діє"
            control={
              <PillRow label="Доки діє" wrap>
                <Pill selected={endless} onClick={() => setEndless(true)}>
                  Без кінця
                </Pill>
                <Pill selected={!endless} onClick={() => setEndless(false)}>
                  До дати
                </Pill>
              </PillRow>
            }
          />
          {!endless && <SettingRow label="Останній день" hint="Далі діє попередній графік" control={<DateField id="plan-to" value={parseIso(to)} onChange={(d) => d && setTo(isoOf(d))} min={parseIso(from)} title="Останній день" />} />}
        </FormBox>
        <DialogFooter>
          <Button type="button" onClick={save} disabled={busy}>
            Зберегти
          </Button>
          {/* що вийде й помилка — у нижній панелі, поза прокруткою; ПК — ліворуч від кнопок, телефон — над ними */}
          <div className="order-first flex min-w-0 flex-col gap-1 text-xs max-sm:basis-full sm:mr-auto sm:flex-1">
            <span className="text-muted-foreground">{summary.join(' ')}</span>
            {error && (
              <span role="alert" className="text-sm text-destructive">
                {error}
              </span>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
