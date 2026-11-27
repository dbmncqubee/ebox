import { CalendarClock, CircleAlert, CircleCheck, Clock } from 'lucide-react'

import { DECLARATION_PERIODS } from '@/lib/declaration'
import { cn } from '@/lib/utils'

const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Стан поданої декларації за даними ДПС (текст статусу з кабінету — у підказці). */
export const REJECTED = /не\s*прийн|відмов|помилк|не\s*зареєстр/i
export const isRejected = (r) => Boolean(r?.dps && REJECTED.test(r.dps.status ?? ''))

/**
 * Що з декларацією за період (рік, q): подана й не відхилена ДПС; якщо є лише відхилені — так і показуємо;
 * інакше — ще рано, час подавати (40 днів після кінця періоду) чи строк минув.
 * → { period, state: 'filed' | 'rejected' | 'future' | 'open' | 'late', note, shown (запис історії або null) }.
 */
export function declarationState(reports, year, period, now = new Date()) {
  const of = reports.filter((r) => r.declaration?.year === year && r.declaration?.q === period.q && (r.dps || r.filedAt || r.submission?.status === 'OK'))
  const filed = of.find((r) => !isRejected(r)) ?? null
  const rejected = of.find(isRejected) ?? null
  const opens = new Date(year, period.month, 1)
  const due = new Date(year, period.month, period.dueDays ?? 40) // 40 днів після кінця кварталу (1–2 група — 60 після року)
  // строк у суботу чи неділю — переноситься на понеділок (ст. 49.20 ПКУ; святкові дні тут не враховано)
  while (due.getDay() === 0 || due.getDay() === 6) due.setDate(due.getDate() + 1)
  // прострочено — з наступного дня після строку (у сам день строку ще можна подати)
  const afterDue = new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1)
  const state = filed ? 'filed' : rejected ? 'rejected' : now < opens ? 'future' : now >= afterDue ? 'late' : 'open'
  const note = {
    filed: `подано ${dayFmt.format(new Date(filed?.filedAt ?? filed?.createdAt ?? now))}`,
    rejected: 'ДПС не прийняла — подайте знову',
    future: `з ${dayFmt.format(opens)}`,
    open: `подати до ${dayFmt.format(due)}`,
    late: `не подано · строк ${dayFmt.format(due)}`,
  }[state]
  return { period, state, note, shown: filed ?? rejected }
}

/** Значок і колір стану: подано — зелена галочка, час подавати — жовтий годинник, прострочено чи не прийнято — червоний знак, ще рано — сірий календар. */
const STATE = {
  filed: { icon: CircleCheck, tone: 'text-primary' },
  open: { icon: Clock, tone: 'text-amber-600 dark:text-amber-400' },
  late: { icon: CircleAlert, tone: 'text-destructive' },
  rejected: { icon: CircleAlert, tone: 'text-destructive' },
  future: { icon: CalendarClock, tone: 'text-muted-foreground' },
}

/**
 * Чотири декларації року плитками (I квартал, півріччя, 9 місяців, рік) — порівну на всю ширину блока:
 * у ряд по чотири (від 1024px), по дві (від 640px), на телефоні — стовпчиком. Плитка 60px (заокруглення 16px,
 * поля 12px, через 8px): квадрат 36px зі значком стану → назва 15px → стан 13px тим самим кольором.
 * Один вигляд у «Історії декларацій» (подана — натиснути, щоб відкрити) і у вікні декларації (вибір періоду:
 * вибрана — у зеленій рамці; там compact — завжди по дві, на телефоні без значка). Наведення — тон світліше.
 * canPick(info) — чи плитка натискається; onPick(info); selectedQ — вибраний період (вікно декларації).
 * periods — періоди типу платника (lib/tax-regime.js): ФОП 3 групи / юрособа — чотири, ФОП 1–2 групи — одна «Рік» (строк 60 днів).
 */
export function DeclarationTiles({ year, reports, periods = DECLARATION_PERIODS, selectedQ, canPick = () => true, onPick, compact = false, className }) {
  const now = new Date()
  return (
    <div
      role={selectedQ ? 'radiogroup' : undefined}
      aria-label={selectedQ ? `Період декларації, ${year} рік` : undefined}
      className={cn('grid gap-3', compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4', className)}
    >
      {periods.map((period) => {
        const info = declarationState(reports, year, period, now)
        const on = selectedQ === period.q
        const { icon: Icon, tone } = STATE[info.state]
        const body = (
          <>
            <span aria-hidden="true" className={cn('icon-tile flex size-5 shrink-0 items-center justify-center', tone, compact && 'max-sm:hidden')}>
              <Icon className="size-4.5" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm leading-tight font-semibold">{period.label}</span>
              {/* у вузькій плитці стан переноситься на другий рядок, а не обрізається */}
              <span className={cn('text-xs leading-tight text-pretty tabular-nums', tone)}>{info.note}</span>
            </span>
          </>
        )
        const box = 'surface flex min-h-15 min-w-0 items-center gap-2 rounded-xl p-3 text-left'
        return canPick(info) ? (
          <button
            key={period.q}
            type="button"
            role={selectedQ ? 'radio' : undefined}
            aria-checked={selectedQ ? on : undefined}
            onClick={() => onPick(info)}
            className={cn(box, 'outline-none transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue', on && 'ring-2 ring-primary')}
          >
            {body}
          </button>
        ) : (
          <div key={period.q} className={cn(box, info.state === 'future' && 'opacity-60')}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
