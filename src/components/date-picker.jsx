import { useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useWideScreen } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

/**
 * Календар у стилі EBox замість вбудованого в браузер (власник 2026-12-12: «поля очень серые … при нажатие на календарное
 * поле должен открыватся календарь … в стиле сайта а не стандартные»). Дні — 40px, як усі кнопки; вибраний — акцентний;
 * сьогодні — обведений; дні поза межами (min/max) — бліді й не натискаються. Тиждень — з понеділка.
 */

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
const monthName = new Intl.DateTimeFormat('uk-UA', { month: 'long' })
const MONTHS = Array.from({ length: 12 }, (_, i) => { const n = monthName.format(new Date(2026, i, 1)); return n.charAt(0).toUpperCase() + n.slice(1) })
const monthTitle = new Intl.DateTimeFormat('uk-UA', { month: 'long', year: 'numeric' })
const longDate = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })
const shortDate = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' })

export const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const sameDay = (a, b) => Boolean(a && b) && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)
/** «1 грудня 2026» (без «р.»). */
export const dateText = (d) => (d ? longDate.format(d).replace(/\s*р\.$/, '') : '')
/** «1 груд.» */
export const shortDateText = (d) => (d ? shortDate.format(d) : '')
/** Date ↔ «2026-12-01» (так дати зберігаються в даних). */
export const isoOf = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '')
export const parseIso = (s) => {
  const [y, m, d] = String(s ?? '').split('-').map(Number)
  return y && m && d ? new Date(y, m - 1, d) : null
}
const titleOf = (month) => cap(monthTitle.format(month).replace(/\s*р\.$/, ''))

/** Клітинки місяця: null — порожньо (дні сусідніх місяців не показуємо, щоб не плутали). */
function cellsOf(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const lead = (first.getDay() + 6) % 7
  return [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))]
}

/**
 * Місяць. value — вибраний день; range { from, to } — період (кінці акцентні, між ними — світле тло);
 * hover-кінець періоду показуємо, поки обирають другий день. onPick(date).
 * Назва місяця натискається — список місяців року (рік стрілками), щоб перейти одразу, без гортання
 * (власник 2026-12-12: «быстрой выбор месяца без пролистываний прямо на месяц нужно нажать и будет список»).
 */
export function Calendar({ month, onMonthChange, value, range, min, max, today = new Date(), onPick, hideNav = {}, className }) {
  const [hover, setHover] = useState(null)
  const [picking, setPicking] = useState(false)
  const [year, setYear] = useState(month.getFullYear())
  const cells = cellsOf(month)
  const lo = min ? dayStart(min) : null
  const hi = max ? dayStart(max) : null
  const from = range?.from ?? null
  const to = range?.to ?? (from && hover && hover >= from ? hover : null)
  const shift = (n) => onMonthChange(new Date(month.getFullYear(), month.getMonth() + n, 1))
  if (picking) {
    // список місяців: рік — стрілками, місяць — одним натиском; місяці поза межами (min/max) бліді
    const outside = (m) => (hi && new Date(year, m, 1) > hi) || (lo && new Date(year, m + 1, 0) < lo)
    return (
      <div className={cn('flex w-full min-w-[21rem] flex-col gap-3', className)}>
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="secondary" size="icon" aria-label="Попередній рік" disabled={Boolean(lo) && year <= lo.getFullYear()} onClick={() => setYear(year - 1)}>
            <ChevronLeft />
          </Button>
          <button type="button" onClick={() => setPicking(false)} className="flex h-10 items-center gap-1 rounded-ctl px-3 text-base font-semibold tabular-nums outline-none hover:bg-gs-a200 active:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue" aria-label={`${year} — назад до днів`}>
            {year}
            <ChevronDown className="size-4 rotate-180 text-gs-900" aria-hidden="true" />
          </button>
          <Button type="button" variant="secondary" size="icon" aria-label="Наступний рік" disabled={Boolean(hi) && year >= hi.getFullYear()} onClick={() => setYear(year + 1)}>
            <ChevronRight />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2" role="listbox" aria-label={`Місяці ${year}`}>
          {MONTHS.map((name, m) => {
            const current = year === month.getFullYear() && m === month.getMonth()
            return (
              <button
                key={name}
                type="button"
                role="option"
                aria-selected={current}
                disabled={outside(m)}
                onClick={() => {
                  onMonthChange(new Date(year, m, 1))
                  setPicking(false)
                }}
                className={cn(
                  'flex h-10 w-full items-center justify-center rounded-ctl text-sm outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-35',
                  current ? 'accent-fill font-semibold' : 'text-gs-1000 hover:bg-gs-a200'
                )}
              >
                {name}
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div className={cn('flex w-full min-w-[21rem] flex-col gap-3', className)}>
      <div className="flex items-center justify-between gap-2">
        {hideNav.prev ? <span className="size-10" /> : (
          <Button type="button" variant="secondary" size="icon" aria-label="Попередній місяць" onClick={() => shift(-1)}>
            <ChevronLeft />
          </Button>
        )}
        <button
          type="button"
          onClick={() => {
            setYear(month.getFullYear())
            setPicking(true)
          }}
          aria-label={`${titleOf(month)} — обрати місяць`}
          className="flex h-10 items-center gap-1 rounded-ctl px-3 text-base font-semibold outline-none hover:bg-gs-a200 active:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-gs-blue"
        >
          {titleOf(month)}
          <ChevronDown className="size-4 text-gs-900" aria-hidden="true" />
        </button>
        {hideNav.next ? <span className="size-10" /> : (
          <Button type="button" variant="secondary" size="icon" aria-label="Наступний місяць" onClick={() => shift(1)}>
            <ChevronRight />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-7 gap-2" role="grid" aria-label={titleOf(month)}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="flex h-6 items-center justify-center text-xs text-muted-foreground">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />
          const off = (lo && d < lo) || (hi && d > hi)
          const picked = sameDay(d, value) || sameDay(d, from) || sameDay(d, to)
          const inside = from && to && d > from && d < to
          return (
            <button
              key={d.getDate()}
              type="button"
              disabled={off}
              aria-pressed={picked}
              aria-label={dateText(d)}
              onClick={() => onPick(d)}
              onMouseEnter={() => setHover(d)}
              onMouseLeave={() => setHover(null)}
              className={cn(
                'flex h-10 w-full items-center justify-center rounded-ctl text-sm tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-35',
                picked ? 'accent-fill font-semibold' : inside ? 'bg-gs-blue/15 text-gs-1000' : 'text-gs-1000 hover:bg-gs-a200',
                !picked && sameDay(d, today) && 'font-semibold ring-1 ring-gs-400 ring-inset'
              )}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Поле дати: вигляд — як інші поля (тло поля, 40px), уся ширина натискається й відкриває календар.
 * ПК — календар випадає під полем; телефон — вікно на весь екран з назвою поля (власник 2026-12-12: «на пк так на телефоне так»).
 * value — Date | null; onChange(Date); title — назва вікна на телефоні (як підпис поля).
 */
export function DateField({ id, value, onChange, min, max, title = 'Дата', placeholder = 'Оберіть дату', today = new Date(), ...rest }) {
  const wide = useWideScreen()
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => value ?? today)
  const toggle = (next) => {
    if (next) setMonth(value ?? today)
    setOpen(next)
  }
  const field = (
    <button
      {...rest}
      id={id}
      type="button"
      data-state={open ? 'open' : 'closed'}
      onClick={wide ? rest.onClick : () => toggle(true)}
      className={cn(
        'flex h-10 w-full items-center justify-between gap-2 rounded-ctl bg-gs-field px-4 text-left text-sm text-gs-1000 tabular-nums transition-colors outline-none hover:bg-gs-field-hover focus-visible:bg-gs-field-hover data-[state=open]:bg-gs-field-hover aria-invalid:bg-destructive/10',
        !value && 'text-gs-700'
      )}
    >
      <span className="truncate">{value ? dateText(value) : placeholder}</span>
      <CalendarDays className="size-4 shrink-0 text-gs-900" aria-hidden="true" />
    </button>
  )
  const calendar = (
    <Calendar
      month={month}
      onMonthChange={setMonth}
      value={value}
      min={min}
      max={max}
      today={today}
      onPick={(d) => {
        onChange(d)
        setOpen(false)
      }}
    />
  )
  if (!wide) {
    return (
      <>
        {field}
        <Dialog open={open} onOpenChange={toggle}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="sr-only">Оберіть день на календарі</DialogDescription>
            </DialogHeader>
            {calendar}
          </DialogContent>
        </Dialog>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>{field}</PopoverTrigger>
      <PopoverContent className="w-[max(var(--radix-popover-trigger-width),21rem)] max-w-[calc(100vw-24px)] p-2" align="start">
        {calendar}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Період на календарі: перший день — початок, другий — кінець (раніший за початок — стає початком). months — 1 чи 2 поруч.
 * value { from, to }; onChange({ from, to }) — to може бути null, поки обирають другий день.
 */
export function RangeCalendar({ value, onChange, max, today = new Date(), months = 1 }) {
  const [month, setMonth] = useState(() => {
    const base = value?.to ?? value?.from ?? today
    return months === 2 ? new Date(base.getFullYear(), base.getMonth() - 1, 1) : new Date(base.getFullYear(), base.getMonth(), 1)
  })
  const pick = (d) => {
    const { from, to } = value ?? {}
    if (!from || to) return onChange({ from: d, to: null })
    if (d < from) return onChange({ from: d, to: from })
    onChange({ from, to: d })
  }
  const second = new Date(month.getFullYear(), month.getMonth() + 1, 1)
  return (
    <div className="flex flex-col gap-6 lg:flex-row [&>*]:flex-1">
      <Calendar month={month} onMonthChange={setMonth} range={value} max={max} today={today} onPick={pick} hideNav={months === 2 ? { next: true } : {}} />
      {months === 2 && (
        <Calendar month={second} onMonthChange={(m) => setMonth(new Date(m.getFullYear(), m.getMonth() - 1, 1))} range={value} max={max} today={today} onPick={pick} hideNav={{ prev: true }} />
      )}
    </div>
  )
}
