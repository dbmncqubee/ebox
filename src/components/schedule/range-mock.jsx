/*
 * МАКЕТ, лише локально (власник 2026-12-17: «работник сам в колендаре выбирас с какого до какого дня … потом нужна какая-то кнопка …
 * правая панель открывается только тогда когда мы уже указываем именно причину и время», «создавать шаблоны смен»). Варіант — ?v=a|b|c
 * в адресі перед #, місце шаблонів змін — ?s=1|2. На сайт не йде: після вибору власника лишається один варіант без цього файлу.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, BedDouble, CalendarPlus, Check, ChevronRight, CirclePause, Clock, Cross, MousePointerClick, PencilLine, Plus, Send, Sun, X } from 'lucide-react'

import { FieldRow, FormBox, SettingRow } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'
import { Cover } from '@/components/schedule/day-requests'
import { P, SwapPick, useSwapPick } from '@/components/schedule/swap-mock'
import { Dot, ShiftsFields } from '@/components/schedule/shifts-fields'
import { SidePanel } from '@/components/store/side-panel'
import { SUMMARY_ROW } from '@/components/summary'
import { TimeField } from '@/components/time-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { UserAvatar } from '@/components/user-avatar'
import { rangeText } from '@/lib/day-request-text'
import { cn } from '@/lib/utils'
import { addDays, staffDayOf, weekdayOfKey } from '@/lib/work-hours'

const query = new URLSearchParams(window.location.search)
export const V = query.get('v') // a — одна кнопка, b — дії одразу, c — меню біля днів
export const S = query.get('s') // 1 — вкладка «Зміни», 2 — на сторінці магазину

const DAY_LONG = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя']
const days = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дні' : 'днів'}`

/* ───────────── шаблони змін ───────────── */

export const SHIFTS = [
  { id: 'c1', at: 's1', name: 'Перша', from: '09:00', to: '15:00', who: ['Мельник Андрій'] },
  { id: 'c2', at: 's1', name: 'Друга', from: '15:00', to: '21:00', who: [] },
  { id: 'c3', at: 's1', name: 'Повний день', from: '09:00', to: '21:00', who: ['Лисенко Ольга', 'Бондар Ірина'] },
  { id: 'g1', at: 's2', name: 'Перша', from: '08:00', to: '14:00', who: ['Гнатюк Марія'] },
  { id: 'g2', at: 's2', name: 'Друга', from: '14:00', to: '20:00', who: ['Савчук Павло'] },
]
export const shiftName = (s) => SHIFTS.find((t) => t.at === s.at && t.from === s.from && t.to === s.to)?.name

const TILE = 'flex min-w-0 rounded-md text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
const tileOn = (on) => (on ? 'border-2 border-gs-accent p-[11px]' : 'border border-gs-line p-3')
const Tick = () => (
  <span aria-hidden="true" className="accent-fill flex size-5 shrink-0 items-center justify-center rounded-full">
    <Check className="size-3" />
  </span>
)

/** Плитки змін магазину й «Свої години»; canAdd — власник одразу додає нову. */
export function ShiftPick({ id, value, onChange, places, mine, canAdd = false, wide = false }) {
  const allowed = SHIFTS.filter((s) => mine.some((p) => p.id === s.at))
  const found = allowed.find((t) => value.length === 1 && t.at === value[0].at && t.from === value[0].from && t.to === value[0].to)
  const [own, setOwn] = useState(!found)
  const picked = own ? 'own' : found?.id
  const many = new Set(allowed.map((t) => t.at)).size > 1
  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Зміна</span>
        <div role="radiogroup" aria-label="Зміна" className={cn('grid grid-cols-2 gap-3', wide && 'sm:grid-cols-4')}>
          {[...allowed, { id: 'own', name: 'Свої години' }].map((t) => {
            const on = picked === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setOwn(t.id === 'own')
                  if (t.id !== 'own') onChange([{ at: t.at, from: t.from, to: t.to }])
                }}
                className={cn(TILE, 'flex-col gap-1', tileOn(on))}
              >
                <span className="flex h-5 w-full min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.name}</span>
                  {on && <Tick />}
                </span>
                <span className="w-full truncate text-xs text-muted-foreground tabular-nums">{t.id === 'own' ? 'Вказати час' : `${t.from}–${t.to}`}</span>
                {many && t.at && <span className="w-full truncate text-xs text-muted-foreground">{places.get(t.at)?.name}</span>}
              </button>
            )
          })}
        </div>
      </div>
      {own && <ShiftsFields id={id} shifts={value} onChange={onChange} mine={mine} places={places} />}
      {canAdd && (
        <div className="-mt-3 flex justify-end">
          <Button type="button" variant="secondary">
            <Plus aria-hidden="true" />
            Нова зміна
          </Button>
        </div>
      )}
    </>
  )
}

/* ───────────── вибрані дні ───────────── */

const KINDS = {
  off: { label: 'Вихідний', icon: BedDouble },
  vacation: { label: 'Відпустка', icon: Sun },
  sick: { label: 'Лікарняний', icon: Cross },
  work: { label: 'Інша зміна', icon: Clock },
}
const spanOf = ({ from, to }) => {
  const keys = [from]
  while (keys[keys.length - 1] < to) keys.push(addDays(keys[keys.length - 1], 1))
  return keys
}

/** Перший день → останній → третій натиск починає заново; той самий день ще раз — знімає вибір. */
export function nextRange(sel, key) {
  if (!sel || sel.from !== sel.to) return { from: key, to: key }
  if (sel.from === key) return null
  return sel.from < key ? { from: sel.from, to: key } : { from: key, to: sel.from }
}

/** «П’ятниця, 25 грудня» чи «25–27 грудня» і що там за графіком. */
function aboutRange(sel, { network, userId, placeIds, places }) {
  const keys = spanOf(sel)
  const list = keys.map((k) => staffDayOf(network, userId, placeIds, k))
  if (keys.length === 1) {
    const [day] = list
    const text = day.kind === 'work' ? day.shifts.map((s) => [`${s.from}–${s.to}`, places.get(s.at)?.name].join(' · ')).join(', ') : 'За графіком вихідний'
    return { title: `${DAY_LONG[weekdayOfKey(sel.from)]}, ${rangeText(sel.from)}`, text }
  }
  const work = list.filter((d) => d.kind === 'work').length
  return { title: rangeText(sel.from, sel.to), text: `${days(keys.length)}, ${!work ? 'усі вихідні' : work === keys.length ? 'усі робочі' : `з них ${work} ${work === 1 ? 'робочий' : work < 5 ? 'робочі' : 'робочих'}`}` }
}

const HINT = V === 'd' ? 'Натисніть один день або перший і останній' : 'Натисніть день, а щоб вибрати кілька, — ще й останній'

function Actions({ onAct, className, button }) {
  return Object.entries(KINDS).map(([kind, { label, icon: Icon }]) => (
    <Button key={kind} type="button" variant="secondary" className={className} onClick={() => onAct(kind)} {...button}>
      <Icon aria-hidden="true" />
      {label}
    </Button>
  ))
}

/** Варіанти A і B: смуга під календарем. ПК — унизу сторінки, телефон — над вкладками. */
export function RangeBar({ sel, wide, owner, about, onAct, onClear }) {
  const info = sel && aboutRange(sel, about)
  const ask = owner ? (sel?.from === sel?.to ? 'Змінити цей день' : 'Змінити ці дні') : 'Попросити'
  const card = 'rounded-[1.75rem] border border-gs-line bg-surface p-3 shadow-gs-menu dark:bg-[#1c1c1f]'
  const text = info ? (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 pl-2">
      <span className="text-sm font-semibold">{info.title}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{info.text}</span>
    </span>
  ) : (
    <span className="flex min-h-10 min-w-0 flex-1 items-center gap-3 pl-2 text-sm text-muted-foreground">
      <MousePointerClick aria-hidden="true" className="size-4 shrink-0" />
      {HINT}
    </span>
  )
  const clear = info && (
    <Button type="button" variant="secondary" size="icon" aria-label="Зняти вибір" onClick={onClear}>
      <X aria-hidden="true" />
    </Button>
  )
  const main = info && V === 'a' && (
    <Button type="button" onClick={() => onAct('off')}>
      <CalendarPlus aria-hidden="true" />
      {ask}
    </Button>
  )
  if (wide)
    return (
      <div className="sticky bottom-0 z-10 mt-auto">
        <div data-mock-bar="" className={cn(card, 'flex items-center gap-3')}>
          {text}
          {info && V === 'b' && <Actions onAct={onAct} />}
          {main}
          {clear}
        </div>
      </div>
    )
  return (
    <>
      <div aria-hidden="true" className={info ? (V === 'b' ? 'h-44' : 'h-32') : 'h-20'} />
      <div data-phone-dock="" className="fixed inset-x-0 bottom-[calc(var(--phone-bar)+0.75rem+env(safe-area-inset-bottom))] z-20 px-3">
        <div className={cn(card, 'flex flex-col gap-3')}>
          <div className="flex items-center gap-3">
            {text}
            {clear}
          </div>
          {info && V === 'b' && (
            <div className="grid grid-cols-2 gap-3">
              <Actions onAct={onAct} className="justify-start" />
            </div>
          )}
          {main && <div className="flex justify-end">{main}</div>}
        </div>
      </div>
    </>
  )
}

/** Варіант C: меню просто біля вибраних днів. */
export function RangeMenu({ sel, about, onAct, onClear }) {
  const anchor = useRef(null)
  const [ready, setReady] = useState(null)
  const key = sel ? sel.to : null
  useLayoutEffect(() => {
    anchor.current = key ? document.querySelector(`[data-day="${key}"]`) : null
    setReady(anchor.current ? `${sel.from}${sel.to}` : null)
  }, [key, sel?.from, sel?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!sel || !ready) return <p className="text-sm text-muted-foreground">{HINT}</p>
  const info = aboutRange(sel, about)
  return (
    <>
      <p className="text-sm text-muted-foreground">{HINT}</p>
      <Popover open>
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent key={ready} side="bottom" align="end" sideOffset={8} onOpenAutoFocus={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={onClear} className="flex w-72 flex-col gap-2 p-2">
          <div className="flex items-center gap-2">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 pl-3">
              <span className="text-sm font-semibold">{info.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{info.text}</span>
            </span>
            <Button type="button" variant="secondary" size="icon" aria-label="Зняти вибір" onClick={onClear}>
              <X aria-hidden="true" />
            </Button>
          </div>
          <Actions onAct={onAct} className="w-full justify-start px-3!" />
        </PopoverContent>
      </Popover>
    </>
  )
}

/* ───────────── панель: причина й час ───────────── */

function KindTiles({ value, onChange, owner, one }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{owner ? (one ? 'Що буде цього дня' : 'Що буде в ці дні') : 'Що потрібно'}</span>
      <div role="radiogroup" aria-label="Що потрібно" className="grid grid-cols-2 gap-3">
        {Object.entries(KINDS).map(([kind, { label, icon: Icon }]) => (
          <button key={kind} type="button" role="radio" aria-checked={kind === value} onClick={() => onChange(kind)} className={cn(TILE, V === 'd' ? 'min-h-16 items-center gap-2 max-lg:min-h-12' : 'min-h-16 items-center gap-2', tileOn(kind === value))}>
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 text-sm font-semibold">{label}</span>
            {kind === value && <Tick />}
          </button>
        ))}
        {P === 'a' && !owner && (
          <button type="button" role="radio" aria-checked={value === 'swap'} onClick={() => onChange('swap')} className={cn(TILE, 'col-span-2 min-h-16 items-center gap-2 max-lg:min-h-12', tileOn(value === 'swap'))}>
            <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">Підміна</span>
              <span className="text-xs text-muted-foreground">Попросити колегу вийти замість вас</span>
            </span>
            {value === 'swap' && <Tick />}
          </button>
        )}
      </div>
    </div>
  )
}

export function RangePanel({ sel, kind, onKind, owner, self, about, mine, onBack, onClose }) {
  const { network, userId, placeIds, places } = about
  const info = aboutRange(sel, about)
  const now = staffDayOf(network, userId, placeIds, sel.from).shifts.filter((s) => !s.allDay)
  const [shifts, setShifts] = useState(() => {
    const first = SHIFTS.find((t) => mine.some((p) => p.id === t.at))
    return [{ at: first.at, from: first.from, to: first.to }, ...now.slice(1)]
  })
  const [why, setWhy] = useState(query.get('why') ?? '')
  const tiles = V === 'a'
  const { label, icon: Icon } = KINDS[kind]
  const off = kind !== 'work'
  return (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      onBack={onBack}
      backLabel="Змінити дні"
      title={info.title}
      footer={
        <>
          <p className="text-xs text-muted-foreground">{owner ? (self ? 'Зміниться одразу, погоджувати не потрібно' : 'Зміниться одразу, працівник отримає сповіщення') : 'Графік зміниться, коли власник погодить'}</p>
          <div className="flex justify-end">
            <Button type="button">
              {!owner && <Send aria-hidden="true" />}
              {owner ? 'Зберегти' : 'Надіслати запит'}
            </Button>
          </div>
        </>
      }
    >
      <FormBox>
        <p className="text-sm text-muted-foreground">{info.text}</p>
        {tiles ? (
          <KindTiles value={kind} onChange={onKind} owner={owner} one={sel.from === sel.to} />
        ) : (
          <p className="-mt-3 flex min-h-10 items-center gap-3 text-base font-semibold">
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            {label}
          </p>
        )}
        {!off && <ShiftPick id="day" value={shifts} onChange={setShifts} places={places} mine={mine} />}
        {!owner && (
          <FieldRow id="why" label="Чому" optional hint="Побачить лише власник">
            {(props) => <textarea {...props} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} className="min-h-20 w-full resize-none rounded-md border-0 bg-gs-field px-4 py-2.5 text-sm text-gs-1000 transition-colors outline-none hover:bg-gs-field-hover focus-visible:bg-gs-field-hover" />}
          </FieldRow>
        )}
        {owner && off && <Cover network={network} userId={userId} proposal={{ kind, ...sel }} places={places} />}
        {owner && !self && (
          <Button type="button" variant="secondary" className="justify-start px-3!">
            <CirclePause aria-hidden="true" />
            Тимчасово не працює, без дати
          </Button>
        )}
      </FormBox>
    </SidePanel>
  )
}

/* ───────────── варіант D: режим «Редагування» ───────────── */

/**
 * Власник 2026-12-17: «сделать кнопку где-то вверху возле сменить график редактировать … в этом режиме правая панель всегда открыта и
 * сдвигает календарь … чтобы из него выйти просто крестик с правой панели». ПК — колонка праворуч, календар вужчий; телефон — весь
 * екран: календар угорі, під ним те саме. Після «Надіслати» чи «Зберегти» режим лишається — можна вибрати наступні дні.
 * calendar — лише телефону: той самий календар усередині режиму.
 */
export function EditMode({ sel, wide, owner, self, about, mine, calendar, onDone, onClose }) {
  const { network, userId, places } = about
  const [kind, setKind] = useState('off')
  const [shifts, setShifts] = useState(() => {
    const first = SHIFTS.find((t) => mine.some((p) => p.id === t.at))
    return [{ at: first.at, from: first.from, to: first.to }]
  })
  const [why, setWhy] = useState(query.get('why') ?? '')
  const info = sel && aboutRange(sel, about)
  const off = kind !== 'work'
  const [who, setWho] = useSwapPick()
  const swap = !owner && (kind === 'swap' || (P === 'b' && kind === 'off' && who.length > 0))
  const body = (
    <FormBox>
      {info ? (
        <div className="flex min-h-10 flex-col justify-center gap-0.5">
          <span className="text-base font-semibold">{info.title}</span>
          <span className="text-sm text-muted-foreground tabular-nums">{info.text}</span>
        </div>
      ) : (
        <p className="flex min-h-10 items-center gap-3 text-sm text-muted-foreground">
          <MousePointerClick aria-hidden="true" className="size-4 shrink-0" />
          {HINT}
        </p>
      )}
      <KindTiles value={kind} onChange={setKind} owner={owner} one={Boolean(sel) && sel.from === sel.to} />
      {!off && <ShiftPick id="day" value={shifts} onChange={setShifts} places={places} mine={mine} />}
      {!owner && (kind === 'swap' || (P === 'b' && kind === 'off')) && <SwapPick sel={sel} value={who} onChange={setWho} optional={kind !== 'swap'} onPlain={kind === 'swap' ? () => setKind('off') : null} />}
      {!owner && (
        <FieldRow id="why" label="Чому" optional hint={swap ? 'Побачать власник і ті, кого просите' : 'Побачить лише власник'}>
          {(props) => <textarea {...props} rows={2} value={why} onChange={(e) => setWhy(e.target.value)} className="min-h-20 w-full resize-none rounded-md border-0 bg-gs-field px-4 py-2.5 text-sm text-gs-1000 transition-colors outline-none hover:bg-gs-field-hover focus-visible:bg-gs-field-hover" />}
        </FieldRow>
      )}
      {owner && off && sel && <Cover network={network} userId={userId} proposal={{ kind, ...sel }} places={places} />}
      {owner && !self && (
        <Button type="button" variant="secondary" className="justify-start px-3!">
          <CirclePause aria-hidden="true" />
          Тимчасово не працює, без дати
        </Button>
      )}
    </FormBox>
  )
  const footer = (
    <>
      <p className="text-xs text-muted-foreground">{owner ? (self ? 'Зміниться одразу, погоджувати не потрібно' : 'Зміниться одразу, працівник отримає сповіщення') : swap ? 'Спершу погодиться колега, потім підтвердить власник' : 'Графік зміниться, коли власник погодить'}</p>
      <div className="flex justify-end">
        <Button
          type="button"
          disabled={!sel || (kind === 'swap' && !who.length)}
          onClick={() => {
            onDone({ kind: kind === 'swap' ? 'off' : kind, ...sel })
            setWhy('')
          }}
        >
          {!owner && <Send aria-hidden="true" />}
          {owner ? 'Зберегти' : swap ? 'Попросити підмінити' : 'Надіслати запит'}
        </Button>
      </div>
    </>
  )
  if (wide)
    return (
      <SidePanel open onOpenChange={(next) => !next && onClose()} title="Редагування" footer={footer}>
        {body}
      </SidePanel>
    )
  return createPortal(
    <section aria-label="Редагування" data-side-panel="" className="surface-host safe-top safe-bottom fixed inset-0 z-40 flex flex-col bg-gs-bg text-foreground">
      <div className="flex shrink-0 items-center gap-3 p-3">
        <h2 className="min-w-0 flex-1 text-xl leading-snug font-bold tracking-tight">Редагування</h2>
        <Button type="button" variant="secondary" size="icon" aria-label="Закрити" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3 [&>*]:shrink-0">
        {calendar}
        {body}
      </div>
      <div className="flex shrink-0 flex-col gap-3 p-3">{footer}</div>
    </section>,
    document.body
  )
}

/* ───────────── «Зміни»: список, нова, сторінка зміни ───────────── */

/** Рядок зміни: колір точки · назва · години · хто працює · ›. */
function ShiftRow({ shift, places, onOpen }) {
  return (
    <button type="button" onClick={onOpen} className={cn(SUMMARY_ROW, 'text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue')}>
      <span className="flex size-5 shrink-0 items-center justify-center">
        <Dot place={places.get(shift.at)} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{shift.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{[`${shift.from}–${shift.to}`, shift.who.join(', ') || 'ще ні в кого'].join(' · ')}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

function ShiftList({ at, places, onOpen }) {
  return (
    <ul className="flex flex-col gap-3">
      {SHIFTS.filter((s) => s.at === at).map((s) => (
        <li key={s.id}>
          <ShiftRow shift={s} places={places} onOpen={() => onOpen?.(s)} />
        </li>
      ))}
    </ul>
  )
}

export const AddButton = ({ onClick }) => (
  <Button type="button" onClick={onClick}>
    <Plus aria-hidden="true" />
    Додати зміну
  </Button>
)

function ShiftFields({ places, value, onChange, fixed }) {
  const set = (patch) => onChange({ ...value, ...patch })
  return (
    <>
      <FieldRow id="shift-name" label="Назва">
        {(props) => <Input {...props} value={value.name} onChange={(e) => set({ name: e.target.value })} />}
      </FieldRow>
      {!fixed && (
        <SettingRow
          label="Магазин чи склад"
          control={
            <Select value={value.at} onValueChange={(at) => set({ at })}>
              <SelectTrigger className="w-full" aria-label="Магазин чи склад">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...places.values()].map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      )}
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Години</span>
        <div className="flex items-center gap-3">
          <TimeField id="shift-from" value={value.from} onChange={(from) => from && set({ from })} label="З" className="min-w-0 flex-1" />
          <span className="text-muted-foreground">–</span>
          <TimeField id="shift-to" value={value.to} onChange={(to) => to && set({ to })} label="До" className="min-w-0 flex-1" />
        </div>
      </div>
    </>
  )
}

function ShiftDialog({ places, at, fixed, onClose }) {
  const [value, setValue] = useState({ name: 'Вечірня', at, from: '17:00', to: '21:00' })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Нова зміна</DialogTitle>
          <DialogDescription>{fixed ? places.get(at)?.name : 'Далі її можна вибрати в графіку кожного, хто там працює'}</DialogDescription>
        </DialogHeader>
        <FormBox>
          <ShiftFields places={places} value={value} onChange={setValue} fixed={fixed} />
        </FormBox>
        <DialogFooter>
          <Button type="button">Додати</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Місце 1: своя вкладка — зміни всіх точок. */
export function ShiftsPage({ places, onOpen, adding, setAdding }) {
  return (
    <>
      <div className="flex flex-col gap-6">
        {[...places.values()].map((p) => (
          <section key={p.id} aria-label={p.name} className="flex flex-col gap-3">
            <h2 className="text-lg leading-6 font-semibold">{p.name}</h2>
            <ShiftList at={p.id} places={places} onOpen={onOpen} />
          </section>
        ))}
      </div>
      {adding && <ShiftDialog places={places} at="s1" onClose={() => setAdding(false)} />}
    </>
  )
}

/** Місце 2: на сторінці магазину, під годинами роботи. */
export function StoreShifts({ places, at }) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <HeaderAction>
        <AddButton onClick={() => setAdding(true)} />
      </HeaderAction>
      <ShiftList at={at} places={places} />
      {adding && <ShiftDialog places={places} at={at} fixed onClose={() => setAdding(false)} />}
    </>
  )
}

/** Сторінка однієї зміни: поля й хто в ній працює. */
export function ShiftPage({ id, places }) {
  const shift = SHIFTS.find((s) => s.id === id) ?? SHIFTS[2]
  const [value, setValue] = useState(shift)
  useEffect(() => setValue(shift), [shift])
  return (
    <FormBox>
      <ShiftFields places={places} value={value} onChange={setValue} />
      <p className="-mt-3 text-xs text-muted-foreground">Нові години діятимуть з завтрашнього дня в усіх, хто працює в цю зміну. Їм прийде сповіщення.</p>
      <div className="flex justify-end">
        <Button type="button">Зберегти</Button>
      </div>
      <section aria-label="Хто працює" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg leading-6 font-semibold">Хто працює в цю зміну</h2>
          <Button type="button" variant="secondary" className="ml-auto">
            <PencilLine aria-hidden="true" />
            Вибрати людей
          </Button>
        </div>
        {shift.who.map((name) => {
          const [lastName, firstName] = name.split(' ')
          return (
            <div key={name} className={SUMMARY_ROW}>
              <UserAvatar user={{ lastName, firstName }} className="size-10" fallbackClassName="text-sm" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">{name}</span>
                <span className="text-xs text-muted-foreground">2 через 2 · без кінця</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </div>
          )
        })}
      </section>
    </FormBox>
  )
}
