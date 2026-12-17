import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BedDouble, CalendarClock, CalendarSync, Check, ChevronRight, Clock, Cross, Send, Sun, TriangleAlert, Undo2, X } from 'lucide-react'

import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { FieldRow, FormBox, SettingRow } from '@/components/list-box'
import { ShiftsFields, shiftsError } from '@/components/schedule/shifts-fields'
import { SidePanel } from '@/components/store/side-panel'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { MAX_COMMENT, MAX_REQUEST_AHEAD, MAX_REQUEST_DAYS, rangeText, REQUEST_KINDS, REQUEST_LABEL, REQUEST_WANT, shiftsLine, wantText } from '@/lib/day-request-text'
import { answerDayRequest, proposalOf, sendDayRequest, waitsForMe } from '@/lib/day-requests'
import { getNetworkPeople, schedulePlacesOf, workPlacesOf } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { addDays, clockIn, DAY_SHORT, hasOwnSchedule, staffDayOf, weekdayOfKey } from '@/lib/work-hours'

/*
 * «Попросити вихідний» (власник 2026-12-17, варіант A «В календарі»): працівник натискає день → просить; власник бачить запит угорі
 * «Працівників» і дні жовтим у місяці людини → погодити, відхилити чи запропонувати інше; працівник погоджується чи ні. Графік
 * змінюється лише коли згодні обоє (server/day-requests.js), доти дні — жовті.
 */

const ICONS = { off: BedDouble, vacation: Sun, sick: Cross, work: Clock }
const TZ = 'Europe/Kyiv'

const namesOf = (places) => new Map([...places].map(([id, p]) => [id, p.name]))
const fullName = (p) => [p?.lastName, p?.firstName].filter(Boolean).join(' ') || 'Працівник'
const plainShifts = (list) => list.filter((s) => !s.allDay).map(({ at, from, to }) => ({ at, from, to }))
const keysOf = (p) => {
  const keys = [p.from]
  while (keys[keys.length - 1] < p.to && keys.length < MAX_REQUEST_DAYS) keys.push(addDays(keys[keys.length - 1], 1))
  return keys
}

/** «сьогодні о 14:20» / «16 грудня о 09:10» — за Києвом. */
function whenText(iso) {
  const at = clockIn(TZ, new Date(iso))
  const time = `${String(Math.floor(at.minutes / 60)).padStart(2, '0')}:${String(at.minutes % 60).padStart(2, '0')}`
  return `${at.date === clockIn(TZ).date ? 'сьогодні' : rangeText(at.date)} о ${time}`
}

/* ───────────── картка «чекає вашої відповіді» ───────────── */

/** Жовта картка угорі сторінки: посилання (to) чи кнопка. offer — пропозиція власника. */
export function RequestCard({ title, hint, offer = false, to, onClick }) {
  const Icon = offer ? CalendarSync : CalendarClock
  const body = (
    <>
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gs-amber/15 text-gs-amber-fg">
        <Icon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-semibold [overflow-wrap:anywhere]">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </>
  )
  const look = 'flex w-full items-center gap-3 rounded-md border border-gs-amber p-3 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  return to ? (
    <Link to={to} className={look}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={look}>
      {body}
    </button>
  )
}

/** Працівник: «Власник пропонує вихідний 26 грудня». */
export function OfferCard({ request, places, onClick }) {
  return <RequestCard offer title={`Власник пропонує ${wantText(request.offer, namesOf(places))}`} hint={`Замість ${rangeText(request.ask.from, request.ask.to)} · чекає вашої відповіді`} onClick={onClick} />
}

/* ───────────── форма: що просять чи пропонують ───────────── */

/** Помилка над кнопками панелі. */
const Problem = ({ children }) =>
  children ? (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  ) : null

/** Вид → дні → години (для «Інших годин») → коментар → «Або». withFrom — і перший день полем. */
function ProposalFields({ value, onChange, mine, places, today, withFrom, className }) {
  const set = (patch) => onChange({ ...value, ...patch })
  const Icon = ICONS[value.kind]
  const farthest = addDays(today, MAX_REQUEST_AHEAD)
  const last = [addDays(value.from, MAX_REQUEST_DAYS - 1), farthest].sort()[0]
  const setFrom = (d) => {
    if (!d) return
    const from = isoOf(d)
    const longest = addDays(from, MAX_REQUEST_DAYS - 1)
    set({ from, to: value.to < from || value.from === value.to ? from : value.to > longest ? longest : value.to })
  }
  return (
    <>
      <p className={cn('flex min-h-10 items-center gap-3 text-base font-semibold', className)}>
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {REQUEST_LABEL[value.kind]}
      </p>
      {withFrom && <SettingRow label="З якого дня" control={<DateField id="request-from" value={parseIso(value.from)} onChange={setFrom} min={parseIso(today)} max={parseIso(farthest)} title="З якого дня" />} />}
      <SettingRow label="По який день" hint="Включно" control={<DateField id="request-to" value={parseIso(value.to)} onChange={(d) => d && set({ to: isoOf(d) })} min={parseIso(value.from)} max={parseIso(last)} title="По який день" />} />
      {value.kind === 'work' && <ShiftsFields id="day" shifts={value.shifts} onChange={(shifts) => set({ shifts })} mine={mine} places={places} />}
      <FieldRow id="request-comment" label="Коментар" optional>
        {(props) => (
          <textarea
            {...props}
            rows={2}
            maxLength={MAX_COMMENT}
            value={value.comment}
            onChange={(e) => set({ comment: e.target.value })}
            className="min-h-20 w-full resize-none rounded-md border-0 bg-gs-field px-4 py-2.5 text-sm text-gs-1000 transition-colors outline-none hover:bg-gs-field-hover focus-visible:bg-gs-field-hover"
          />
        )}
      </FieldRow>
      <div className="flex flex-col gap-2" role="group" aria-label="Або">
        <span className="text-sm font-medium">Або</span>
        <div className="flex flex-col gap-3">
          {REQUEST_KINDS.filter((k) => k !== value.kind).map((k) => {
            const Item = ICONS[k]
            return (
              <button
                key={k}
                type="button"
                onClick={() => set({ kind: k })}
                className="flex h-10 w-full items-center gap-3 rounded-ctl px-3 text-left text-sm font-semibold outline-none transition-colors hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
              >
                <Item aria-hidden="true" className="size-4 shrink-0" />
                {REQUEST_LABEL[k]}
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

/** Чернетка → те, що йде на сервер; години — лише для «Інших годин». */
const bodyOf = (v) => ({ kind: v.kind, from: v.from, to: v.to, comment: v.comment.trim(), ...(v.kind === 'work' ? { shifts: v.shifts } : {}) })
const wrongOf = (v) => (v.to < v.from ? 'Останній день раніше за перший' : v.kind === 'work' ? shiftsError(v.shifts) : null)

/** Години для «Інших годин»: ті, що вже в графіку на цей день, інакше — звичайний день у першій точці. */
function startShifts(network, userId, placeIds, key, mine) {
  const now = plainShifts(staffDayOf(network, userId, placeIds, key).shifts)
  return now.length ? now : [{ at: mine[0]?.id ?? '', from: '09:00', to: '18:00' }]
}

/** Панель з формою: start — з чого починається, send — що зробити з готовим. Дні, які обирають, видно в календарі (onRange). */
function ProposalPanel({ title, intro, start, send, action, withFrom, mine, places, today, onRange, onBack, onClose, onDone }) {
  const [value, setValue] = useState(start)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { from, to } = value
  useEffect(() => {
    onRange({ from, to })
    return () => onRange(null)
  }, [onRange, from, to])
  const submit = async () => {
    const wrong = wrongOf(value)
    setError(wrong ?? '')
    if (wrong) return
    setBusy(true)
    try {
      await send(bodyOf(value))
      onDone(value.from)
    } catch (err) {
      setError(err?.message || 'Не вдалося надіслати')
      setBusy(false)
    }
  }
  return (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      onBack={onBack}
      title={title}
      footer={
        <>
          <Problem>{error}</Problem>
          <div className="flex justify-end">
            <Button type="button" onClick={submit} disabled={busy}>
              <Send aria-hidden="true" />
              {action}
            </Button>
          </div>
        </>
      }
    >
      <FormBox>
        {intro && <p className="text-sm text-muted-foreground">{intro}</p>}
        <ProposalFields
          className={intro && '-mt-3'}
          value={value}
          onChange={(next) => {
            setError('')
            setValue(next)
          }}
          mine={mine}
          places={places}
          today={today}
          withFrom={withFrom}
        />
      </FormBox>
    </SidePanel>
  )
}

/** Працівник просить. dayKey — день, який натиснули; free — відкрито кнопкою «Попросити вихідний»: перший день — теж полем. */
export function AskPanel({ network, userId, placeIds, places, dayKey, heading, free = false, today, onRange, onBack, onClose, onSent }) {
  const mine = schedulePlacesOf(network, userId)
  const day = staffDayOf(network, userId, placeIds, dayKey)
  const shifts = plainShifts(day.shifts)
  const planned = shifts.length ? `За графіком ${shiftsLine(shifts, namesOf(places))}` : day.kind === 'work' ? 'За графіком робочий день' : 'За графіком не працюєте'
  return (
    <ProposalPanel
      title={free ? 'Попросити вихідний' : heading}
      intro={free ? null : planned}
      start={() => ({ kind: day.kind === 'work' || free ? 'off' : 'work', from: dayKey, to: dayKey, comment: '', shifts: startShifts(network, userId, placeIds, dayKey, mine) })}
      send={(body) => sendDayRequest(network.id, body)}
      action="Надіслати запит"
      withFrom={free}
      mine={mine}
      places={places}
      today={today}
      onRange={onRange}
      onBack={onBack}
      onClose={onClose}
      onDone={onSent}
    />
  )
}

/** Власник змінює дні й надсилає назад. */
function OfferPanel({ network, request, person, places, today, ...rest }) {
  const mine = schedulePlacesOf(network, request.userId)
  const was = request.offer ?? request.ask
  const from = was.from < today ? today : was.from
  return (
    <ProposalPanel
      title="Ваша пропозиція"
      intro={`${person.firstName || fullName(person)} просить ${wantText(request.ask, namesOf(places))}`}
      start={() => ({
        kind: was.kind,
        from,
        to: was.to < from ? from : was.to,
        comment: request.offer?.comment ?? '',
        shifts: was.shifts ?? startShifts(network, request.userId, workPlacesOf(network, request.userId), from, mine),
      })}
      send={(body) => answerDayRequest(request, 'offer', body)}
      action="Надіслати"
      withFrom
      mine={mine}
      places={places}
      today={today}
      {...rest}
    />
  )
}

/* ───────────── хто лишається ───────────── */

/** Хто ще працює в ці дні там, де за графіком мала б працювати людина: [{ key, empty, text, place }]. */
function coverOf(network, userId, proposal, places) {
  const { owner, members } = getNetworkPeople(network)
  const others = [owner, ...members].filter((x) => x && x.id !== userId && !network.staffAccess?.[x.id]?.paused && (x.id !== network.ownerId || hasOwnSchedule(network, x.id)))
  const on = (id, key) => staffDayOf(network, id, workPlacesOf(network, id), key)
  return keysOf(proposal).flatMap((key) => {
    const day = on(userId, key)
    if (day.kind !== 'work') return []
    const at = [...new Set(day.shifts.map((s) => s.at))]
    const rows = at.map((id) => {
      const people = others.flatMap((x) => {
        const list = on(x.id, key).shifts.filter((s) => s.at === id)
        if (!list.length) return []
        // цілодобова точка без свого графіка — годин не знаємо
        return [list.some((s) => s.allDay) ? fullName(x) : `${fullName(x)}, ${list.map((s) => `${s.from}–${s.to}`).join(', ')}`]
      })
      return { place: places.get(id)?.name ?? '', people }
    })
    const text = at.length === 1 ? rows[0].people.join('; ') || 'Нікого' : rows.map((r) => `${r.place} — ${r.people.join('; ') || 'нікого'}`).join('\n')
    return [{ key, empty: rows.some((r) => !r.people.length), text, place: at.length === 1 ? rows[0].place : '' }]
  })
}

const SHOWN = 7
const byDay = (a, b) => (a.key < b.key ? -1 : 1)

export function Cover({ network, userId, proposal, places }) {
  const all = coverOf(network, userId, proposal, places)
  if (!all.length) return <p className="text-sm text-muted-foreground">За графіком у ці дні не працює</p>
  // довга відпустка — спершу дні, коли нікого
  const shown = all.length > SHOWN ? [...all].sort((a, b) => b.empty - a.empty || byDay(a, b)).slice(0, SHOWN).sort(byDay) : all
  const place = all.every((d) => d.place === all[0].place) ? all[0].place : ''
  const rest = all.length - shown.length
  return (
    <section aria-label="Хто лишається" className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{['Хто лишається', place].filter(Boolean).join(' · ')}</h3>
      {shown.map((d) => (
        <div key={d.key} className="flex items-center gap-3">
          <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', d.empty ? 'bg-gs-red-fg/12 text-gs-red-fg' : 'bg-gs-green/12 text-gs-green-fg')}>
            {d.empty ? <TriangleAlert className="size-4" /> : <Check className="size-4" />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">{`${DAY_SHORT[weekdayOfKey(d.key)]}, ${rangeText(d.key)}`}</span>
            <span className={cn('text-xs break-words whitespace-pre-line', d.empty ? 'text-gs-red-fg' : 'text-muted-foreground')}>{d.text}</span>
          </span>
        </div>
      ))}
      {rest > 0 && <p className="text-xs text-muted-foreground">{`Ще ${rest} ${plural(rest, ['день', 'дні', 'днів'])}`}</p>}
    </section>
  )
}

/* ───────────── запит на розгляді ───────────── */

/** Що просять чи пропонують: «Вихідний, 25–26 грудня», години, коментар. struck — уже не діє (натомість пропозиція). */
function Wanted({ proposal, places, struck = false }) {
  const hours = proposal.kind === 'work' ? shiftsLine(proposal.shifts, namesOf(places)) : ''
  const faded = struck && 'text-sm text-muted-foreground line-through'
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className={cn('text-base font-semibold', struck && 'font-normal', faded)}>{`${REQUEST_LABEL[proposal.kind]}, ${rangeText(proposal.from, proposal.to)}`}</p>
        {hours && <p className={cn('text-sm', faded)}>{hours}</p>}
      </div>
      {!struck && proposal.comment && <p className="rounded-md bg-gs-field px-4 py-2.5 text-sm break-words whitespace-pre-line">{proposal.comment}</p>}
    </>
  )
}

/** Власнику — вирішити (person), працівнику — відповісти на пропозицію чи забрати свій запит. */
export function RequestPanel({ network, request, person = null, places, today, onRange, onClose, onDone }) {
  const [offering, setOffering] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const mine = waitsForMe(request)
  if (person && offering) {
    return <OfferPanel network={network} request={request} person={person} places={places} today={today} onRange={onRange} onBack={() => setOffering(false)} onClose={onClose} onDone={onDone} />
  }

  const act = async (action) => {
    setError('')
    setBusy(true)
    try {
      await answerDayRequest(request, action)
      onDone(null)
    } catch (err) {
      setError(err?.message || 'Не вдалося відповісти')
      setBusy(false)
    }
  }
  const button = (label, onClick, { icon: Icon, variant = 'secondary' } = {}) => (
    <Button type="button" variant={variant} disabled={busy} onClick={onClick}>
      {Icon && <Icon aria-hidden="true" />}
      {label}
    </Button>
  )
  const asked = `Запит на ${REQUEST_WANT[request.ask.kind]}`
  const shell = (title, buttons, children) => (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      title={title}
      footer={
        <>
          <Problem>{error}</Problem>
          <div className="flex flex-wrap justify-end gap-3">{buttons}</div>
        </>
      }
    >
      {children}
    </SidePanel>
  )

  if (person) {
    return shell(
      asked,
      <>
        {/* окремим рядком: поруч із «Відхилити» й «Погодити» не вміщається ні в панель, ні на телефон */}
        <span className="flex basis-full justify-end">{button(mine ? 'Запропонувати інше' : 'Змінити пропозицію', () => setOffering(true), { icon: CalendarSync })}</span>
        {button('Відхилити', () => act('decline'), { icon: X, variant: 'danger' })}
        {mine && button('Погодити', () => act('agree'), { icon: Check, variant: 'default' })}
      </>,
      <>
        <div className="flex items-center gap-3">
          <UserAvatar user={person} className="size-10" fallbackClassName="text-sm" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium break-words">{fullName(person)}</span>
            <span className="text-xs text-muted-foreground">{whenText(request.createdAt)}</span>
          </span>
        </div>
        <Wanted proposal={request.ask} places={places} struck={!mine} />
        {!mine && (
          <>
            <p className="text-sm text-muted-foreground">Ви запропонували</p>
            <Wanted proposal={request.offer} places={places} />
            <p className="text-xs text-muted-foreground">Чекає відповіді працівника. Доти графік не змінюється.</p>
          </>
        )}
        <Cover network={network} userId={request.userId} proposal={proposalOf(request)} places={places} />
      </>
    )
  }
  if (mine) {
    return shell(
      'Інша пропозиція',
      <>
        {button('Не потрібно', () => act('refuse'))}
        {button('Погоджуюсь', () => act('agree'), { icon: Check, variant: 'default' })}
      </>,
      <>
        <p className="text-sm text-muted-foreground">Ви просили</p>
        <Wanted proposal={request.ask} places={places} struck />
        <p className="text-sm text-muted-foreground">Власник пропонує</p>
        <Wanted proposal={request.offer} places={places} />
        <p className="text-xs text-muted-foreground">Погодитесь — графік зміниться сам. Ні — лишиться, як був.</p>
      </>
    )
  }
  return shell(
    asked,
    button('Забрати запит', () => act('withdraw'), { icon: Undo2 }),
    <>
      <p className="text-sm text-muted-foreground">{`Надіслано ${whenText(request.createdAt)}`}</p>
      <Wanted proposal={request.ask} places={places} />
      <p className="text-xs text-muted-foreground">Чекає відповіді власника. Доти діє графік, як був.</p>
    </>
  )
}
