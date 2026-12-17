/*
 * «Редагування» (власник 2026-12-17: «сделать кнопку где-то вверху возле сменить график редактировать … в этом режиме правая панель
 * всегда открыта и сдвигает календарь … чтобы из него выйти просто крестик с правой панели»): дні вибирають просто в календарі —
 * перший і останній, у панелі — що з ними. Працівник просить (вихідний, відпустка, лікарняний, інша зміна, підміна), власник змінює
 * одразу. Після «Надіслати» чи «Зберегти» режим лишається — можна вибрати наступні дні. ПК — колонка праворуч, телефон — увесь екран:
 * календар угорі, під ним те саме.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, BedDouble, CircleCheck, CirclePause, Clock, Cross, MousePointerClick, Repeat, Send, Sun, X } from 'lucide-react'

import { FieldRow, FormBox, SwitchRow } from '@/components/list-box'
import { Cover, plainShifts, Problem, startShifts } from '@/components/schedule/day-requests'
import { onRadioKeys, ShiftPick, Tick, TILE, tileOn } from '@/components/schedule/shift-templates'
import { shiftsError } from '@/components/schedule/shifts-fields'
import { SwapPick, useFreeColleagues } from '@/components/schedule/swap'
import { SidePanel } from '@/components/store/side-panel'
import { Button } from '@/components/ui/button'
import { daysText, MAX_COMMENT, MAX_REQUEST_DAYS, rangeText, shiftsLine } from '@/lib/day-request-text'
import { proposalOf, requestInside, sendDayRequest, sendSwap } from '@/lib/day-requests'
import { endMemberAway, schedulePlacesOf, setMemberAway, setMemberDates } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { addDays, awayOn, DAY_FULL, staffDayOf, weekdayOfKey } from '@/lib/work-hours'

const MAX_DAYS = 366
const keysOf = ({ from, to }) => {
  const keys = [from]
  while (keys[keys.length - 1] < to && keys.length < MAX_DAYS) keys.push(addDays(keys[keys.length - 1], 1))
  return keys
}

/** Перший день → останній → третій натиск починає заново; той самий день ще раз — знімає вибір. */
export function nextRange(sel, key) {
  if (!sel || sel.from !== sel.to) return { from: key, to: key }
  if (sel.from === key) return null
  return sel.from < key ? { from: sel.from, to: key } : { from: key, to: sel.from }
}

/** День за постійним графіком — без окремих записів на дати й «Тимчасово не працює». */
const plannedDay = (network, userId, placeIds, key) =>
  staffDayOf({ ...network, staffAccess: { ...network.staffAccess, [userId]: { ...network.staffAccess?.[userId], dates: undefined, away: undefined } } }, userId, placeIds, key)

const DAY_TEXT = { off: 'Вихідний', vacation: 'Відпустка', sick: 'Лікарняний', away: 'Тимчасово не працює' }

/** «П’ятниця, 25 грудня» чи «25–27 грудня» і що там зараз. */
function aboutRange(sel, days, places) {
  if (days.length === 1) {
    const [day] = days
    const names = new Map([...places].map(([id, p]) => [id, p.name]))
    return {
      title: `${DAY_FULL[weekdayOfKey(sel.from)]}, ${rangeText(sel.from)}`,
      text: day.kind !== 'work' ? DAY_TEXT[day.kind] : day.shifts.some((s) => s.allDay) ? 'Робочий день' : shiftsLine(day.shifts, names),
    }
  }
  const work = days.filter((d) => d.kind === 'work').length
  const rest = !work ? 'усі неробочі' : work === days.length ? 'усі робочі' : `з них ${plural(work, ['робочий', 'робочі', 'робочих'])}`
  return { title: rangeText(sel.from, sel.to), text: `${plural(days.length, ['день', 'дні', 'днів'])}, ${rest}` }
}

const KINDS = {
  off: { label: 'Вихідний', icon: BedDouble },
  vacation: { label: 'Відпустка', icon: Sun },
  sick: { label: 'Лікарняний', icon: Cross },
  work: { label: 'Інша зміна', icon: Clock },
  // на всю ширину
  swap: { label: 'Підміна', hint: 'Попросити колегу вийти замість вас', icon: ArrowLeftRight },
  plan: { label: 'Повернути за графіком', hint: 'Прибрати окремі зміни цих днів', icon: Repeat },
  back: { label: 'Знову працює', own: 'Знову працюю', hint: 'Від першого вибраного дня діє постійний графік', icon: Repeat },
  away: { label: 'Тимчасово не працює', own: 'Тимчасово не працюю', hint: 'Графік не зникне — запрацює після повернення', icon: CirclePause },
}

/** «Що потрібно»: вибір одного. */
function KindTiles({ ref, title, kinds, self, value, onChange }) {
  return (
    <div ref={ref} className="flex flex-col gap-2">
      <span className="flex min-h-6 items-center text-sm font-medium">{title}</span>
      <div role="radiogroup" aria-label={title} onKeyDown={onRadioKeys} className="grid grid-cols-2 gap-3">
        {kinds.map((kind) => {
          const { label, own, hint, icon: Icon } = KINDS[kind]
          const on = kind === value
          return (
            <button key={kind} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(kind)} className={cn(TILE, 'min-h-16 items-center gap-2 max-lg:min-h-12', hint && 'col-span-2', tileOn(on))}>
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-semibold">{(self && own) || label}</span>
                {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
              </span>
              {on && <Tick />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * sel — вибрані дні { from, to } | null, onSel — змінити їх (після «Надіслати» — null); owner — змінює сам власник, self — свій графік;
 * requests — запити, що чекають відповіді; calendar — телефону: той самий календар усередині режиму.
 */
export function EditMode({ network, userId, placeIds, places, sel, onSel, wide, owner, self, requests, calendar, onClose }) {
  const mine = schedulePlacesOf(network, userId)
  // null — людина ще не вибирала: підказуємо з вибраних днів
  const [picked, setPicked] = useState(null)
  const [ownShifts, setShifts] = useState(null)
  const [who, setWho] = useState([])
  const [why, setWhy] = useState('')
  const [ownEndless, setEndless] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)
  const tiles = useRef(null)

  // вибрали інші дні — помилка й «надіслано» вже не про них, а колеги можуть бути інші
  const at = sel ? `${sel.from} ${sel.to}` : ''
  const [seen, setSeen] = useState(at)
  if (at !== seen) {
    setSeen(at)
    setError('')
    setWho([])
    if (sel) setDone('')
  }

  const keys = sel ? keysOf(sel) : []
  const days = keys.map((key) => staffDayOf(network, userId, placeIds, key))
  const info = sel && aboutRange(sel, days, places)
  const works = days.some((d) => d.kind === 'work')
  const away = owner && sel ? awayOn(network, userId, sel.from) : null
  const kinds = [
    'off',
    'vacation',
    'sick',
    'work',
    ...(!owner ? ['swap'] : []),
    ...(owner && days.some((d) => d.dated && d.kind !== 'away') ? ['plan'] : []),
    ...(away ? ['back'] : []),
    ...(owner ? ['away'] : []),
  ]
  const kind = picked && kinds.includes(picked) ? picked : sel && !works ? 'work' : 'off'
  const off = kind === 'off' || kind === 'vacation' || kind === 'sick'
  const swap = kind === 'swap'
  const shifts = ownShifts ?? (sel ? startShifts(network, userId, placeIds, sel.from, mine) : [{ at: mine[0]?.id ?? '', from: '09:00', to: '18:00' }])
  const endless = ownEndless ?? (!sel || sel.from === sel.to)
  const free = useFreeColleagues(network.id, sel, swap)
  const chosen = who.filter((id) => free.data?.people.some((p) => p.id === id))

  const choose = (next) => {
    setPicked(next)
    setError('')
    // телефон: поля вибраного — нижче за екран, тож плитки їдуть угору й поля стають видні
    if (!wide && ['work', 'swap', 'away'].includes(next)) requestAnimationFrame(() => tiles.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }
  const inside = sel && !owner ? requestInside(requests, sel) : null
  const insideDays = inside && (inside.swap ? daysText(Object.keys(inside.days).sort()) : rangeText(proposalOf(inside).from, proposalOf(inside).to))
  // чому надіслати ще не можна — одразу, а не після натиску
  const stop = !sel
    ? null
    : inside
      ? inside.swap && inside.role === 'peer'
        ? `${insideDays} ви погодились підмінити колегу — виберіть інші дні`
        : `На ${insideDays} запит уже надіслано — виберіть інші дні`
      : !owner && keys.length > MAX_REQUEST_DAYS
        ? `Одне прохання — не більше ${MAX_REQUEST_DAYS} днів`
        : off && kind === 'off' && !works && days.every((d) => d.kind === 'off')
          ? keys.length > 1
            ? 'У ці дні й так вихідний'
            : 'Цього дня й так вихідний'
          : null

  const save = () => {
    if (kind === 'back') return endMemberAway(network.id, userId, sel.from)
    if (kind === 'away') return setMemberAway(network.id, userId, { from: away?.from ?? sel.from, to: endless ? null : sel.to, instead: away?.from })
    const value = (key) => {
      if (kind === 'plan') return null
      // те саме, що й за графіком, — окремий запис не потрібен (у «Тимчасово не працює» — потрібен: інакше день лишиться неробочим)
      const planned = awayOn(network, userId, key) ? null : plannedDay(network, userId, placeIds, key)
      if (kind === 'work') return planned?.kind === 'work' && JSON.stringify(plainShifts(planned.shifts)) === JSON.stringify(shifts) ? null : { shifts }
      return kind === 'off' && planned?.kind === 'off' ? null : { off: kind }
    }
    const touched = kind === 'plan' ? keys.filter((_, i) => days[i].dated && days[i].kind !== 'away') : keys
    return setMemberDates(network.id, userId, Object.fromEntries(touched.map((key) => [key, value(key)])))
  }
  const send = () => {
    const comment = why.trim()
    if (swap) return sendSwap(network.id, { ...sel, people: chosen, comment })
    return sendDayRequest(network.id, { kind, ...sel, comment, ...(kind === 'work' ? { shifts } : {}) })
  }
  const submit = async () => {
    const wrong = kind === 'work' ? shiftsError(shifts) : null
    setError(wrong ?? '')
    if (wrong) return
    setBusy(true)
    try {
      await (owner ? save() : send())
      setDone(`${owner ? 'Збережено' : 'Надіслано'}: ${rangeText(sel.from, sel.to)}`)
      setPicked(null)
      setShifts(null)
      setEndless(null)
      setWhy('')
      onSel(null)
    } catch (err) {
      setError(err?.message || (owner ? 'Не вдалося зберегти' : 'Не вдалося надіслати'))
      if (err?.code === 'NOT_FREE') free.again()
    } finally {
      setBusy(false)
    }
  }

  const body = (
    <FormBox>
      <div role="status" className="flex min-h-10 flex-col justify-center gap-0.5">
        {info ? (
          <>
            <span className="text-base font-semibold">{info.title}</span>
            <span className="text-sm text-muted-foreground tabular-nums">{info.text}</span>
          </>
        ) : (
          <>
            {done && (
              <span className="flex items-center gap-3 pb-1 text-sm font-medium text-gs-green-fg">
                <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
                {done}
              </span>
            )}
            <span className="flex items-center gap-3 text-sm text-muted-foreground">
              <MousePointerClick aria-hidden="true" className="size-4 shrink-0" />
              Натисніть один день або перший і останній
            </span>
          </>
        )}
      </div>
      <KindTiles ref={tiles} title={!owner ? 'Що потрібно' : sel && sel.from !== sel.to ? 'Що буде в ці дні' : 'Що буде цього дня'} kinds={kinds} self={self} value={kind} onChange={choose} />
      {kind === 'work' && (
        <ShiftPick
          id="day"
          network={network}
          value={shifts}
          onChange={(next) => {
            setError('')
            setShifts(next)
          }}
          places={places}
          mine={mine}
        />
      )}
      {swap && <SwapPick network={network} sel={sel} free={free} value={chosen} onChange={setWho} onPlain={() => choose('off')} />}
      {kind === 'away' && (
        <SwitchRow
          id="edit-endless"
          label="Без дати повернення"
          description={endless ? `Доки не натиснете «${(self && KINDS.back.own) || KINDS.back.label}»` : sel ? `До ${rangeText(sel.to)} включно` : 'Останній день виберіть у календарі'}
          checked={endless}
          onChange={setEndless}
        />
      )}
      {!owner && (
        <FieldRow id="edit-why" label="Чому" optional hint={swap ? 'Побачать власник і ті, кого просите' : 'Побачить лише власник'}>
          {(props) => (
            <textarea
              {...props}
              rows={2}
              maxLength={MAX_COMMENT}
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              className="min-h-20 w-full resize-none rounded-md border-0 bg-gs-field px-4 py-2.5 text-sm text-gs-1000 transition-colors outline-none hover:bg-gs-field-hover focus-visible:bg-gs-field-hover"
            />
          )}
        </FieldRow>
      )}
      {owner && off && works && <Cover network={network} userId={userId} proposal={{ kind, ...sel }} places={places} />}
    </FormBox>
  )
  const note = owner
    ? self
      ? 'Зміниться одразу, погоджувати не потрібно'
      : 'Зміниться одразу, працівник отримає сповіщення'
    : swap
      ? 'Спершу погодиться колега, потім підтвердить власник'
      : 'Графік зміниться, коли власник погодить'
  const footer = (
    <>
      {stop ? <p className="text-xs text-gs-amber-fg">{stop}</p> : <p className="text-xs text-muted-foreground">{note}</p>}
      <Problem>{error}</Problem>
      <div className="flex justify-end">
        <Button type="button" disabled={busy || !sel || Boolean(stop) || (swap && !chosen.length)} onClick={submit}>
          {!owner && <Send aria-hidden="true" />}
          {owner ? 'Зберегти' : swap ? 'Попросити підмінити' : 'Надіслати запит'}
        </Button>
      </div>
    </>
  )
  if (wide)
    return (
      <div data-schedule-edit="" className="contents">
        <SidePanel open onOpenChange={(next) => !next && onClose()} title="Редагування" footer={footer}>
          {body}
        </SidePanel>
      </div>
    )
  return (
    <FullScreen title="Редагування" footer={footer} onClose={onClose}>
      {calendar}
      {body}
    </FullScreen>
  )
}

/** Телефон і планшет: режим на весь екран. */
function FullScreen({ title, footer, onClose, children }) {
  const ref = useRef(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return createPortal(
    <section
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      data-side-panel=""
      data-schedule-edit=""
      onKeyDown={(event) => event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target) && onClose()}
      className="surface-host safe-top safe-bottom fixed inset-0 z-40 flex flex-col bg-gs-bg text-foreground outline-none"
    >
      <div className="flex shrink-0 items-center gap-3 p-3">
        <h2 className="min-w-0 flex-1 text-xl leading-snug font-bold tracking-tight">{title}</h2>
        <Button type="button" variant="secondary" size="icon" aria-label="Закрити" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3 [&>*]:shrink-0">{children}</div>
      <div className="flex shrink-0 flex-col gap-3 p-3">{footer}</div>
    </section>,
    document.body
  )
}
