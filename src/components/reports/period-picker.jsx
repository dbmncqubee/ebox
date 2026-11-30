import { useEffect, useId, useRef, useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useMediaQuery } from '@/hooks/use-media-query'
import { fromInputDate, periodRange, toInputDate } from '@/lib/reports'
import { cn } from '@/lib/utils'
import { PILL, PILL_OFF, PILL_ON } from '@/components/pill'

const KINDS = [
  { value: 'day', label: 'День' },
  { value: 'week', label: 'Тиждень' },
  { value: 'month', label: 'Місяць' },
  { value: 'quarter', label: 'Квартал' },
  { value: 'year', label: 'Рік' },
  { value: 'custom', label: 'Свій період' },
]
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень']
const MONTHS_SHORT = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру']
const QUARTERS = ['I', 'II', 'III', 'IV']
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const ENDS = [
  { key: 'from', label: 'Від', title: 'Перший день періоду' },
  { key: 'to', label: 'До', title: 'Останній день періоду' },
]

const day0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const sameDay = (a, b) => Boolean(a && b) && a.getTime() === b.getTime()
const monday = (d) => addDays(d, -((d.getDay() + 6) % 7))
const capital = (text) => text.charAt(0).toLocaleUpperCase('uk') + text.slice(1)
const two = (n) => String(n).padStart(2, '0')
/** Дата в полі «Від» / «До»: 03.11.2026. */
const fieldText = (d) => (d ? `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}` : '')
/** З поля «Від» / «До» (дд.мм.рррр; крапка, коса риска або дефіс) — день або null, якщо такого дня немає. */
function fieldDate(text) {
  const m = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})\s*$/.exec(text)
  if (!m) return null
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? d : null
}
/** 1 день, 2 дні, 5 днів. */
function daysLabel(n) {
  const one = n % 10
  const tens = n % 100
  const word = one === 1 && tens !== 11 ? 'день' : one >= 2 && one <= 4 && (tens < 12 || tens > 14) ? 'дні' : 'днів'
  return `${n} ${word}`
}

/** «Пігулка» виду періоду (32px; на сенсорному екрані — 40px): вибрана — колір тексту на тлі сторінки навпаки. */
const KIND = cn(PILL, PILL_OFF)
const KIND_ON = PILL_ON
/** Плитка періоду в стрічці (40px, як кнопки; на сенсорному екрані — 44px, заокруглення 12px): вибрана — зелена, майбутня — приглушена. */
const CHIP =
  'flex h-9 shrink-0 items-center justify-center rounded-md text-sm font-medium whitespace-nowrap tabular-nums outline-none transition-[filter,background-color] hover:bg-gs-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-35'
const CHIP_ON = 'bg-gs-1000 font-medium text-gs-bg shadow-none hover:bg-gs-primary-hover'
/** Кнопка гортання (40px, як кнопки-іконки; на сенсорному екрані — 44px). */
const ROUND =
  'flex size-9 shrink-0 items-center justify-center rounded-md outline-none transition-[background-color] hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4'
/** «Закрити» (×) — як усі кнопки (secondary, рішення власника 2026-11-20). */
const CLOSE = buttonVariants({ variant: 'secondary', size: 'icon' })
/** День календаря. */
const CELL =
  'flex items-center justify-center rounded-md text-sm font-medium tabular-nums outline-none transition-[filter,background-color] hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-35'

/**
 * Гортання «‹ назва ›»: круглі кнопки 32px (сенсорний екран — 40px), між ними назва 15px напівжирним.
 * Один вигляд для року чи місяця в стрічці періодів, у календарі свого періоду і в декларації.
 */
export function PeriodStepper({ label, what, onPrev, onNext, nextDisabled = false, className, labelClassName }) {
  return (
    <div className={cn('flex shrink-0 items-center gap-3', className)}>
      <button type="button" aria-label={`Попередній ${what}`} onClick={onPrev} className={ROUND}>
        <ChevronLeft aria-hidden="true" />
      </button>
      <span aria-live="polite" className={cn('text-center text-sm font-semibold tabular-nums', labelClassName)}>
        {label}
      </span>
      <button type="button" aria-label={`Наступний ${what}`} disabled={nextDisabled} onClick={onNext} className={ROUND}>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  )
}

/** Що показує стрічка для виду періоду: день і тиждень — місяць, місяць і квартал — рік. */
const viewOf = (kind, d) => (kind === 'day' || kind === 'week' ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(d.getFullYear(), 0, 1))

/** Плитки стрічки: [{ key, label, aria, anchor, disabled, gap }] — усі періоди виду в межах показаного місяця / року. */
function stripItems(kind, view, today) {
  const year = view.getFullYear()
  if (kind === 'year') {
    return Array.from({ length: 6 }, (_, i) => today.getFullYear() - 5 + i).map((y) => ({ key: y, label: String(y), aria: `${y} рік`, anchor: new Date(y, 0, 1) }))
  }
  if (kind === 'quarter') {
    return QUARTERS.map((q, i) => {
      const anchor = new Date(year, i * 3, 1)
      return { key: q, label: `${q} квартал`, aria: `${q} квартал ${year}`, anchor, disabled: anchor > today }
    })
  }
  if (kind === 'month') {
    return MONTHS.map((name, m) => {
      const anchor = new Date(year, m, 1)
      return { key: name, label: capital(MONTHS_SHORT[m]), aria: `${name} ${year}`, anchor, disabled: anchor > today }
    })
  }
  const month = view.getMonth()
  const last = new Date(year, month + 1, 0)
  if (kind === 'week') {
    const out = []
    for (let from = monday(view); from <= last; from = addDays(from, 7)) {
      const to = addDays(from, 6)
      const same = from.getMonth() === to.getMonth()
      out.push({
        key: from.getTime(),
        label: same ? `${from.getDate()}–${to.getDate()}` : `${from.getDate()} ${MONTHS_SHORT[from.getMonth()]} – ${to.getDate()} ${MONTHS_SHORT[to.getMonth()]}`,
        aria: `Тиждень ${fieldText(from)} — ${fieldText(to)}`,
        anchor: from,
        disabled: from > today,
      })
    }
    return out
  }
  return Array.from({ length: last.getDate() }, (_, i) => {
    const anchor = new Date(year, month, i + 1)
    const weekday = (anchor.getDay() + 6) % 7
    return {
      key: i + 1,
      label: String(i + 1),
      aria: anchor.toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      anchor,
      disabled: anchor > today,
      // тижні видно без підписів: перед понеділком відступ більший, вихідні — сірим
      gap: weekday === 0 && i > 0,
      weekend: weekday > 4,
    }
  })
}

/** Вибране — посередині свого рядка, якщо рядок прокручується вбік. */
function centerSelected(row) {
  const on = row?.querySelector('[data-on]')
  if (on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2
}

/**
 * Вид періоду (Звіти) — рядок «пігулок»: День · Тиждень · Місяць · Квартал · Рік · Свій період. На сторінці стоїть
 * у верхньому рядку ліворуч, навпроти кнопок «Декларація» і «Документ»; сам період вибирають нижче (PeriodStrip).
 * Не вмістились — рядок прокручується вбік, вибрана «пігулка» сама в полі зору.
 * value — { kind, anchor, custom: { from, to } } (дати 'YYYY-MM-DD'); onChange(next).
 */
export function PeriodKinds({ value, onChange, className }) {
  const { kind, anchor, custom } = value
  const today = day0(new Date())
  const range = periodRange(kind, anchor, kind === 'custom' ? { from: fromInputDate(custom.from), to: fromInputDate(custom.to) } : null)
  const lastDay = addDays(range.to, -1)
  const rowRef = useRef(null)
  useEffect(() => centerSelected(rowRef.current), [kind])

  const pick = (next) => {
    if (next === kind) return
    // свій період починається з того, що вибрано зараз
    if (next === 'custom') return onChange({ kind: next, anchor, custom: { from: toInputDate(range.from), to: toInputDate(lastDay > today ? today : lastDay) } })
    // з довшого періоду на коротший — до сьогодні, якщо воно в ньому, інакше до його кінця
    const inside = today >= range.from && today < range.to
    onChange({ kind: next, anchor: inside ? today : lastDay > today ? today : lastDay, custom })
  }

  return (
    <div ref={rowRef} role="radiogroup" aria-label="Вид періоду" className={cn('no-scrollbar flex min-w-0 gap-3 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] pr-6', className)}>
      {KINDS.map((k) => (
        <button key={k.value} type="button" role="radio" aria-checked={k.value === kind} data-on={k.value === kind ? '' : undefined} onClick={() => pick(k.value)} className={k.value === kind ? cn(PILL, KIND_ON) : KIND}>
          {k.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Сам період (Звіти) — стрічка на сторінці, без спливного вікна: ‹ рік або місяць › і плитки (місяці року,
 * квартали, роки, дні місяця, тижні місяця) — натиснули плитку, і період вибрано; вибрана — зелена,
 * майбутні — приглушені. Вид періоду — окремим рядком вище (PeriodKinds).
 * Стрілки гортають, що показано в стрічці (рік або місяць), вибране не міняють. Плитки, що не вмістились,
 * прокручуються вбік (вибрана сама виїжджає в поле зору). На телефоні назва року / місяця — рядком над стрічкою,
 * стрілки — по її краях; усе натискне — 40px.
 * Свій період: поля «Від» і «До» → біля них календар (на телефоні — шторка знизу); дату можна ввести з клавіатури.
 * Майбутнє недоступне (даних ще немає).
 * value — { kind, anchor, custom: { from, to } } (дати 'YYYY-MM-DD'); onChange(next).
 */
export function PeriodStrip({ value, onChange, className }) {
  const { kind, anchor, custom } = value
  const today = day0(new Date())
  const customRange = { from: fromInputDate(custom.from), to: fromInputDate(custom.to) }
  const range = periodRange(kind, anchor, kind === 'custom' ? customRange : null)
  const lastDay = addDays(range.to, -1)

  // що показує стрічка; вибрали інший вид чи період — стрічка повертається до вибраного
  const sig = `${kind}:${toInputDate(range.from)}`
  const [seen, setSeen] = useState(sig)
  const [view, setView] = useState(() => viewOf(kind, range.from))
  if (seen !== sig) {
    setSeen(sig)
    setView(viewOf(kind, range.from))
  }

  const byMonth = kind === 'day' || kind === 'week'
  const stepper = kind === 'year' || kind === 'custom' ? null : byMonth ? { what: 'місяць', label: `${MONTHS[view.getMonth()]} ${view.getFullYear()}` } : { what: 'рік', label: String(view.getFullYear()) }
  const flip = (dir) => setView((v) => (byMonth ? new Date(v.getFullYear(), v.getMonth() + dir, 1) : new Date(v.getFullYear() + dir, 0, 1)))
  const nextDisabled = byMonth ? new Date(view.getFullYear(), view.getMonth() + 1, 1) > today : view.getFullYear() >= today.getFullYear()
  const items = kind === 'custom' ? [] : stripItems(kind, view, today)

  // вибрана плитка — у полі зору стрічки (на вузькому екрані стрічка прокручується)
  const stripRef = useRef(null)
  useEffect(() => centerSelected(stripRef.current), [sig, view])

  const prev = stepper && (
    <button type="button" aria-label={`Попередній ${stepper.what}`} onClick={() => flip(-1)} className={ROUND}>
      <ChevronLeft aria-hidden="true" />
    </button>
  )
  const next = stepper && (
    <button type="button" aria-label={`Наступний ${stepper.what}`} disabled={nextDisabled} onClick={() => flip(1)} className={ROUND}>
      <ChevronRight aria-hidden="true" />
    </button>
  )

  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      {kind === 'custom' ? (
        <CustomRange from={range.from} to={lastDay} today={today} onChange={(from, to) => onChange({ kind, anchor, custom: { from: toInputDate(from), to: toInputDate(to) } })} />
      ) : (
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-3">
          {stepper && (
            <>
              {/* телефон: назва — рядком над стрічкою, стрілки — по її краях */}
              <span aria-hidden="true" className="text-xs leading-5 font-semibold text-muted-foreground tabular-nums sm:hidden">
                {stepper.label}
              </span>
              <PeriodStepper
                className="max-sm:hidden"
                labelClassName={byMonth ? 'w-34' : 'w-12'}
                label={stepper.label}
                what={stepper.what}
                onPrev={() => flip(-1)}
                onNext={() => flip(1)}
                nextDisabled={nextDisabled}
              />
            </>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {stepper && <span className="flex sm:hidden">{prev}</span>}
            <div ref={stripRef} role="radiogroup" aria-label={`Період: ${range.label}`} className="no-scrollbar -my-1 flex min-w-0 flex-1 gap-3 overflow-x-auto py-1 [mask-image:linear-gradient(to_right,transparent,black_1rem,black_calc(100%-1rem),transparent)] px-3">
              {items.map((item) => {
                const on = sameDay(periodRange(kind, item.anchor).from, range.from)
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={item.aria}
                    data-on={on ? '' : undefined}
                    disabled={item.disabled}
                    onClick={() => onChange({ kind, anchor: item.anchor, custom })}
                    className={cn(
                      CHIP,
                      kind === 'day' ? 'w-9 pointer-coarse:w-10' : cn('flex-1 px-2', kind === 'month' ? 'min-w-12' : kind === 'week' ? 'min-w-24' : 'min-w-20'),
                      item.gap && 'ml-2',
                      item.weekend && !on && 'text-muted-foreground',
                      sameDay(periodRange(kind, today).from, item.anchor) && !on && 'font-semibold',
                      on && CHIP_ON
                    )}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
            {stepper && <span className="flex sm:hidden">{next}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Свій період: «Від» [дата] «До» [дата] і скільки днів. Натиснули поле — біля полів календар (на телефоні —
 * шторка знизу), активне поле — у зеленій рамці; день у календарі ставить активну дату: після «Від» активним
 * стає «До», після «До» календар закривається. Дату можна ввести з клавіатури (дд.мм.рррр); на сенсорному
 * екрані клавіатура не виїжджає. Проміжок завжди цілий: кінець раніше за початок — стає тим самим днем.
 */
function CustomRange({ from, to, today, onChange }) {
  const id = useId()
  const phone = !useMediaQuery('(min-width: 640px)')
  const touch = useMediaQuery('(pointer: coarse)')
  const rowRef = useRef(null)
  const [active, setActive] = useState(null) // яке поле ставить календар (він відкритий) або null
  const [lastKey, setLastKey] = useState('from') // назва шторки не міняється, поки вона закривається
  const [view, setView] = useState(() => new Date(from.getFullYear(), from.getMonth(), 1))
  const [typing, setTyping] = useState(null) // { key, text } — поки дату вводять з клавіатури
  const [hover, setHover] = useState(null)
  const ends = { from, to }

  const open = (key) => {
    setActive(key)
    setLastKey(key)
    setView(new Date(ends[key].getFullYear(), ends[key].getMonth(), 1))
  }
  const setEnd = (key, d) => {
    if (key === 'from') onChange(d, to < d ? d : to)
    else onChange(from > d ? d : from, d)
  }
  const pickDay = (d) => {
    setEnd(active, d)
    setTyping(null)
    setHover(null)
    setActive(active === 'from' ? 'to' : null)
    if (active === 'from') setLastKey('to')
  }
  const typeDate = (key, text) => {
    setTyping({ key, text })
    const d = fieldDate(text)
    if (d && d <= today) {
      setEnd(key, d)
      setView(new Date(d.getFullYear(), d.getMonth(), 1))
    }
  }
  const invalid = (key) => typing?.key === key && Boolean(typing.text) && !(fieldDate(typing.text) && fieldDate(typing.text) <= today)

  // у календарі: проміжок; поки ставлять дату — попередній вигляд до дня під курсором
  const shown = !hover || !active ? { from, last: to } : active === 'from' ? { from: hover, last: to < hover ? hover : to } : { from: from > hover ? hover : from, last: hover }
  const calendar = (
    <>
      <PeriodStepper
        className="justify-between"
        label={`${MONTHS[view.getMonth()]} ${view.getFullYear()}`}
        what="місяць"
        onPrev={() => setView((v) => new Date(v.getFullYear(), v.getMonth() - 1, 1))}
        onNext={() => setView((v) => new Date(v.getFullYear(), v.getMonth() + 1, 1))}
        nextDisabled={new Date(view.getFullYear(), view.getMonth() + 1, 1) > today}
      />
      <Calendar month={view} today={today} selected={shown} onHover={setHover} onPick={pickDay} />
    </>
  )
  const days = Math.round((to - from) / 86400000) + 1

  return (
    <Popover open={!phone && active !== null} onOpenChange={(next) => !next && setActive(null)}>
      <PopoverAnchor asChild>
        <div ref={rowRef} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2">
          {ENDS.map(({ key, label }) => (
            <div key={key} className="flex items-center gap-3">
              <label htmlFor={`${id}-${key}`} className="text-xs font-medium text-muted-foreground">
                {label}
              </label>
              <Input
                id={`${id}-${key}`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="дд.мм.рррр"
                // сенсорний екран: клавіатура не виїжджає — дату ставлять у календарі
                readOnly={touch}
                aria-haspopup="dialog"
                aria-invalid={invalid(key) || undefined}
                value={typing?.key === key ? typing.text : fieldText(ends[key])}
                onFocus={() => open(key)}
                onClick={() => active !== key && open(key)}
                onBlur={() => setTyping((t) => (t?.key === key ? null : t))}
                onChange={(event) => typeDate(key, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === 'Escape') {
                    setActive(null)
                    event.currentTarget.blur()
                  }
                }}
                className={cn('h-9 w-30 tabular-nums', active === key && 'ring-2 ring-primary')}
              />
            </div>
          ))}
          <span role="status" className="text-xs text-muted-foreground tabular-nums max-sm:hidden">
            {daysLabel(days)}
          </span>
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        // курсор лишається в полі дати; клац по самих полях вікно не закриває
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => rowRef.current?.contains(event.target) && event.preventDefault()}
        // кнопки календаря в кутах — за 8px від краю: кут 20 = кнопка 12 + 8 (спільний центр)
        className="flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 p-2"
      >
        {calendar}
      </PopoverContent>
      {phone && (
        <Sheet open={active !== null} onOpenChange={(next) => !next && setActive(null)}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            className="surface-host max-h-[calc(100dvh-3rem-env(safe-area-inset-top))] gap-2 overflow-y-auto rounded-t-window bg-surface px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
          >
            <span aria-hidden="true" className="mx-auto h-1 w-10 shrink-0 rounded-full bg-gs-200" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-1">
                <SheetTitle className="text-lg font-semibold">{ENDS.find((e) => e.key === (active ?? lastKey)).title}</SheetTitle>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {fieldText(from)} — {fieldText(to)} · {daysLabel(days)}
                </span>
              </div>
              <SheetClose asChild>
                <button type="button" aria-label="Закрити" className={CLOSE}>
                  <X aria-hidden="true" />
                </button>
              </SheetClose>
            </div>
            {calendar}
          </SheetContent>
        </Sheet>
      )}
    </Popover>
  )
}

/**
 * Календар місяця: дні тижня → 6 рядків по 7 днів (дні сусідніх місяців — сірим). Краї проміжку — зелені, між
 * ними — тон світліше. Сьогодні — жирним із підкресленням. Майбутні дні недоступні. На телефоні день — 40px.
 * selected — { from, last } (обидва включно).
 */
function Calendar({ month, today, selected, onHover, onPick }) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const start = monday(first)
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)))
  const { from, last } = selected
  return (
    <div className="flex flex-col gap-3" onMouseLeave={() => onHover(null)}>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((w) => (
          <span key={w} className="flex h-8 items-center justify-center text-xs font-medium text-muted-foreground">
            {w}
          </span>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0].getTime()} className="grid grid-cols-7 gap-3">
          {week.map((d) => {
            const inRange = d >= from && d <= last
            const edge = sameDay(d, from) || sameDay(d, last)
            return (
              <button
                key={d.getTime()}
                type="button"
                disabled={d > today}
                aria-pressed={edge}
                aria-label={d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })}
                onMouseEnter={() => onHover(d)}
                onClick={() => onPick(d)}
                className={cn(
                  CELL,
                  'h-9',
                  d.getMonth() !== month.getMonth() && 'text-muted-foreground',
                  sameDay(d, today) && 'font-semibold underline decoration-2 underline-offset-4',
                  inRange && !edge && 'bg-gs-100',
                  edge && 'bg-primary font-semibold text-primary-foreground hover:bg-primary hover:brightness-110'
                )}
              >
                {d.getDate()}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/**
 * ОДИН вибір періоду (рішення власника 2026-11-30: «один вибір періоду замість двох рядків»): «‹ [Листопад 2026 ⌄] ›».
 * Стрілки — попередній / наступний період того ж виду (майбутнє недоступне). Назва — спливне вікно: вид періоду «пігулками»
 * (kinds — які дозволені; один — пігулок немає) → місяці / квартали / роки сіткою, день і тиждень — календарем, свій період —
 * календарем у два натискання (початок → кінець). Вибрали — вікно закривається.
 * value — { kind, anchor, custom: { from, to } } (дати 'YYYY-MM-DD'); onChange(next).
 */
export function PeriodPicker({ value, onChange, kinds = KINDS.map((k) => k.value), className }) {
  const { kind, anchor, custom } = value
  const today = day0(new Date())
  const customRange = { from: fromInputDate(custom.from), to: fromInputDate(custom.to) }
  const range = periodRange(kind, anchor, kind === 'custom' ? customRange : null)
  const lastDay = addDays(range.to, -1)
  const [open, setOpen] = useState(false)
  const [draftKind, setDraftKind] = useState(kind)
  const [view, setView] = useState(() => viewOf(kind, range.from))
  const [pending, setPending] = useState(null) // свій період: вибрано початок, чекаємо кінець
  const [hover, setHover] = useState(null)

  const openWith = (next) => {
    setOpen(next)
    if (next) {
      setDraftKind(kind)
      setView(kind === 'custom' ? new Date(range.from.getFullYear(), range.from.getMonth(), 1) : viewOf(kind, range.from))
      setPending(null)
    }
  }
  // ‹ › — сусідній період того ж виду
  const shift = (dir) => {
    if (kind === 'custom') {
      const len = Math.round((range.to - range.from) / 86400000)
      const from = addDays(range.from, dir * len)
      const to = addDays(from, len - 1)
      return onChange({ kind, anchor, custom: { from: toInputDate(from), to: toInputDate(to > today ? today : to) } })
    }
    const a = range.from
    const next =
      kind === 'day' ? addDays(a, dir)
        : kind === 'week' ? addDays(a, dir * 7)
          : kind === 'month' ? new Date(a.getFullYear(), a.getMonth() + dir, 1)
            : kind === 'quarter' ? new Date(a.getFullYear(), a.getMonth() + dir * 3, 1)
              : new Date(a.getFullYear() + dir, 0, 1)
    onChange({ kind, anchor: next, custom })
  }
  const nextDisabled = range.to > today
  const pick = (k, a) => {
    onChange({ kind: k, anchor: a, custom })
    setOpen(false)
  }
  const chooseKind = (k) => {
    setDraftKind(k)
    setPending(null)
    setView(k === 'custom' || k === 'day' || k === 'week' ? new Date(range.from.getFullYear(), range.from.getMonth(), 1) : viewOf(k, range.from))
  }

  const byMonth = draftKind === 'day' || draftKind === 'week' || draftKind === 'custom'
  const flip = (dir) => setView((v) => (byMonth ? new Date(v.getFullYear(), v.getMonth() + dir, 1) : new Date(v.getFullYear() + dir, 0, 1)))
  const viewNextDisabled = byMonth ? new Date(view.getFullYear(), view.getMonth() + 1, 1) > today : view.getFullYear() >= today.getFullYear()
  // що підсвічено в календарі: вибраний період (якщо той самий вид), поки вибирають — попередній вигляд
  const calSelected = (() => {
    if (draftKind === 'custom') {
      if (pending) {
        const end = hover ?? pending
        return end < pending ? { from: end, last: pending } : { from: pending, last: end }
      }
      return kind === 'custom' ? { from: range.from, last: lastDay } : { from: null, last: null }
    }
    if (draftKind === 'week' && hover) {
      const r = periodRange('week', hover)
      return { from: r.from, last: addDays(r.to, -1) }
    }
    if (hover && draftKind === 'day') return { from: hover, last: hover }
    return kind === draftKind ? { from: range.from, last: lastDay } : { from: null, last: null }
  })()
  const pickDay = (d) => {
    if (draftKind === 'day' || draftKind === 'week') return pick(draftKind, d)
    if (!pending) return setPending(d)
    const [from, to] = d < pending ? [d, pending] : [pending, d]
    onChange({ kind: 'custom', anchor, custom: { from: toInputDate(from), to: toInputDate(to) } })
    setPending(null)
    setOpen(false)
  }
  const label = kind === 'custom' ? (sameDay(range.from, lastDay) ? fieldText(range.from) : `${fieldText(range.from)} — ${fieldText(lastDay)}`) : capital(range.label)
  const shownKinds = KINDS.filter((k) => kinds.includes(k.value))

  return (
    <div className={cn('flex shrink-0 items-center gap-1', className)}>
      <button type="button" aria-label="Попередній період" onClick={() => shift(-1)} className={ROUND}>
        <ChevronLeft aria-hidden="true" />
      </button>
      <Popover open={open} onOpenChange={openWith}>
        <PopoverAnchor asChild>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => openWith(!open)}
            className="flex h-9 min-w-0 items-center gap-2 rounded-md px-3 text-sm font-semibold tabular-nums outline-none transition-colors hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-100"
          >
            <span className="truncate">{label}</span>
            <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          </button>
        </PopoverAnchor>
        <PopoverContent align="start" className="flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 p-3" aria-label="Вибір періоду">
          {shownKinds.length > 1 && (
            <div role="radiogroup" aria-label="Вид періоду" className="flex flex-wrap gap-2">
              {shownKinds.map((k) => (
                <button key={k.value} type="button" role="radio" aria-checked={k.value === draftKind} onClick={() => chooseKind(k.value)} className={k.value === draftKind ? cn(PILL, KIND_ON) : KIND}>
                  {k.label}
                </button>
              ))}
            </div>
          )}
          {draftKind !== 'year' && (
            <PeriodStepper
              className="justify-between"
              label={byMonth ? `${MONTHS[view.getMonth()]} ${view.getFullYear()}` : String(view.getFullYear())}
              what={byMonth ? 'місяць' : 'рік'}
              onPrev={() => flip(-1)}
              onNext={() => flip(1)}
              nextDisabled={viewNextDisabled}
            />
          )}
          {byMonth ? (
            <>
              {draftKind === 'custom' && <p className="text-xs text-muted-foreground">{pending ? 'Тепер — останній день' : 'Натисніть перший день періоду'}</p>}
              <Calendar month={view} today={today} selected={calSelected} onHover={setHover} onPick={pickDay} />
            </>
          ) : (
            <div role="radiogroup" aria-label="Період" className={cn('grid gap-2', draftKind === 'month' ? 'grid-cols-4' : draftKind === 'quarter' ? 'grid-cols-2' : 'grid-cols-3')}>
              {stripItems(draftKind, view, today).map((item) => {
                const on = kind === draftKind && sameDay(periodRange(draftKind, item.anchor).from, range.from)
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={item.aria}
                    disabled={item.disabled}
                    onClick={() => pick(draftKind, item.anchor)}
                    className={cn(CHIP, 'px-2', sameDay(periodRange(draftKind, today).from, item.anchor) && !on && 'font-semibold underline decoration-2 underline-offset-4', on && CHIP_ON)}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>
      <button type="button" aria-label="Наступний період" disabled={nextDisabled} onClick={() => shift(1)} className={ROUND}>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  )
}

/**
 * Період, спільний для вкладок «Фінансів» (Огляд, Продажі, Для податкової) і «Зарплати»: перейшли на іншу вкладку — той самий
 * період (рішення власника 2026-11-30, «Фінанси» й «Звіти» — в одному місці). Живе до перезавантаження сторінки.
 */
let sharedPeriod = null
const defaultPeriod = () => {
  const today = new Date()
  return { kind: 'month', anchor: today, custom: { from: toInputDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: toInputDate(today) } }
}
export function useSharedPeriod() {
  const [period, setPeriod] = useState(() => sharedPeriod ?? defaultPeriod())
  const set = (next) => {
    sharedPeriod = next
    setPeriod(next)
  }
  return [period, set]
}
