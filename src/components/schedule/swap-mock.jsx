/*
 * МАКЕТ, лише локально: «Підміна» (власник 2026-12-17: «попросить кого-то подменить выбираем дни и нам показываются сотрудники которые
 * работают с нами но у них выходной … именно выходной только не отпуск и болезно»). Працює в режимі «Редагування» (?v=d). Де її вибирають —
 * ?p=a (своя плитка) | b (під «Вихідний»); ?scene=ask|wait|own|none — готовий запит у колеги, у того, хто просив, у власника, вільних немає.
 * Люди й відповіді тут вигадані: на сайті вільних рахуватиме сервер — чужого графіка працівник не бачить.
 */
import { useState } from 'react'
import { ArrowLeftRight, Check, CircleCheck, Hourglass, TriangleAlert, Undo2, X } from 'lucide-react'

import { SidePanel } from '@/components/store/side-panel'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { rangeText } from '@/lib/day-request-text'
import { cn } from '@/lib/utils'

const query = new URLSearchParams(window.location.search)
export const P = query.get('p')
export const X_SCENE = query.get('scene')

const OLGA = { lastName: 'Лисенко', firstName: 'Ольга' }
const IRYNA = { lastName: 'Бондар', firstName: 'Ірина' }
const FREE = [
  { id: 'b', user: IRYNA, days: 'Вихідний 25 і 26 грудня', all: true },
  { id: 'g', user: { lastName: 'Гнатюк', firstName: 'Марія' }, days: 'Вихідний лише 25 грудня' },
  { id: 's', user: { lastName: 'Савчук', firstName: 'Павло' }, days: 'Вихідний лише 26 грудня' },
]
const full = (u) => `${u.lastName} ${u.firstName}`

/** Готовий запит для календаря: 25–26 грудня; колезі — як пропозиція, решті — як запит. */
export function mockSwap(userId) {
  if (!['ask', 'wait', 'own'].includes(X_SCENE)) return []
  const days = { from: '2026-12-25', to: '2026-12-26' }
  const ask = { kind: 'off', ...days }
  return [{ id: 'swap', rev: 1, swap: true, userId, status: X_SCENE === 'ask' ? 'staff' : 'owner', ask, offer: { kind: 'work', ...days } }]
}

function Person({ user, children, end }) {
  return (
    <>
      <UserAvatar user={user} className="size-10" fallbackClassName="text-sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium break-words">{full(user)}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
      {end}
    </>
  )
}

/* ───────────── хто просить: вибрати колег ───────────── */

/** Колеги з вихідним у вибрані дні; можна кількох — вийде той, хто погодиться першим. */
export function SwapPick({ sel, value, onChange, optional = false, onPlain }) {
  const title = (
    <span className="text-sm font-medium">
      {optional ? 'Хто вас підмінить' : 'Кого попросити'}
      {optional && <span className="font-normal text-muted-foreground"> · необов’язково</span>}
    </span>
  )
  if (!sel)
    return (
      <div className="flex flex-col gap-2">
        {title}
        <p className="text-sm text-muted-foreground">Виберіть дні — покажемо, у кого вихідний.</p>
      </div>
    )
  if (X_SCENE === 'none')
    return (
      <div className="flex flex-col gap-2">
        {title}
        <p className="text-sm text-muted-foreground">У ці дні вільних колег немає.</p>
        {onPlain && (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={onPlain}>
              Попросити вихідний
            </Button>
          </div>
        )}
      </div>
    )
  const chosen = FREE.filter((f) => value.includes(f.id))
  const covered = chosen.some((f) => f.all) || chosen.length >= 2
  return (
    <div className="flex flex-col gap-2">
      {title}
      <div role="group" aria-label="Кого попросити" className="flex flex-col gap-3">
        {FREE.map((f) => {
          const on = value.includes(f.id)
          return (
            <button
              key={f.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => onChange(on ? value.filter((id) => id !== f.id) : [...value, f.id])}
              className={cn('flex min-w-0 items-center gap-3 rounded-md text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue', on ? 'border-2 border-gs-accent p-[11px]' : 'border border-gs-line p-3')}
            >
              <Person
                user={f.user}
                end={
                  on && (
                    <span aria-hidden="true" className="accent-fill flex size-5 shrink-0 items-center justify-center rounded-full">
                      <Check className="size-3" />
                    </span>
                  )
                }
              >
                {f.days}
              </Person>
            </button>
          )
        })}
      </div>
      {chosen.length > 0 && !covered ? (
        <p className="flex items-center gap-2 text-xs text-gs-amber-fg">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          {`На ${chosen[0].id === 'g' ? 26 : 25} грудня ще нікого не вибрано`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Можна вибрати кількох: вийде той, хто погодиться першим</p>
      )}
    </div>
  )
}

/* ───────────── готовий запит ───────────── */

const Shell = ({ title, onClose, footer, children }) => (
  <SidePanel open onOpenChange={(next) => !next && onClose()} title={title} footer={footer}>
    <div className="flex flex-col gap-6">{children}</div>
  </SidePanel>
)
const Why = () => <p className="rounded-md bg-gs-field px-4 py-2.5 text-sm">Їдемо до батьків на Різдво</p>
const Days = () => (
  <div className="flex flex-col gap-1">
    <p className="text-base font-semibold">{rangeText('2026-12-25', '2026-12-26')}</p>
    <p className="text-sm text-muted-foreground tabular-nums">09:00–21:00 · Центр, обидва дні</p>
  </div>
)

/** Колега: погодитись чи відмовитись. */
function AskedPanel({ onClose }) {
  return (
    <Shell
      title="Прохання підмінити"
      onClose={onClose}
      footer={
        <>
          <p className="text-xs text-muted-foreground">Погодитесь — власник підтвердить, і графік зміниться сам</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary">
              <X aria-hidden="true" />
              Не можу
            </Button>
            <Button type="button">
              <Check aria-hidden="true" />
              Погоджуюсь
            </Button>
          </div>
        </>
      }
    >
      <div className="flex items-center gap-3">
        <Person user={OLGA}>сьогодні о 14:20</Person>
      </div>
      <Days />
      <Why />
      <p className="flex items-center gap-3 text-sm text-gs-amber-fg">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        <span>
          Ви працюватимете 6 днів поспіль, <span className="whitespace-nowrap">23–28 грудня</span>
        </span>
      </p>
      <p className="text-sm text-muted-foreground">Якщо раніше погодиться хтось інший, прохання зникне.</p>
    </Shell>
  )
}

/** Той, хто просив: хто вже відповів і що лишилось. */
function WaitPanel({ onClose }) {
  const step = (Icon, tone, title, text) => (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', tone)}>
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </div>
  )
  return (
    <Shell
      title="Підміна"
      onClose={onClose}
      footer={
        <>
          <p className="text-xs text-muted-foreground">Доки власник не підтвердив, зміна лишається за вами</p>
          <div className="flex justify-end">
            <Button type="button" variant="secondary">
              <Undo2 aria-hidden="true" />
              Забрати прохання
            </Button>
          </div>
        </>
      }
    >
      <Days />
      <div className="flex flex-col gap-3">
        {step(CircleCheck, 'bg-gs-green/12 text-gs-green-fg', full(IRYNA), 'Погоджується вийти замість вас')}
        {step(Hourglass, 'bg-gs-amber/15 text-gs-amber-fg', 'Власник', 'Чекаємо підтвердження')}
      </div>
    </Shell>
  )
}

/** Власник: хто замість кого, на що зважити. */
function OwnerPanel({ onClose }) {
  return (
    <Shell
      title="Підміна"
      onClose={onClose}
      footer={
        <>
          <p className="text-xs text-muted-foreground">Погодите — обидва графіки зміняться самі, обом прийде сповіщення</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="danger">
              <X aria-hidden="true" />
              Відхилити
            </Button>
            <Button type="button">
              <Check aria-hidden="true" />
              Погодити
            </Button>
          </div>
        </>
      }
    >
      <Days />
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Person user={OLGA}>Просить підмінити, матиме вихідний</Person>
        </div>
        <span aria-hidden="true" className="flex size-10 items-center justify-center text-muted-foreground">
          <ArrowLeftRight className="size-4 rotate-90" />
        </span>
        <div className="flex items-center gap-3">
          <Person user={IRYNA}>Погоджується вийти</Person>
        </div>
      </div>
      <p className="flex items-center gap-3 text-sm text-gs-amber-fg">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        <span>
          Бондар Ірина працюватиме 6 днів поспіль, <span className="whitespace-nowrap">23–28 грудня</span>
        </span>
      </p>
      <Why />
    </Shell>
  )
}

export function SwapPanel({ onClose }) {
  if (X_SCENE === 'ask') return <AskedPanel onClose={onClose} />
  return X_SCENE === 'own' ? <OwnerPanel onClose={onClose} /> : <WaitPanel onClose={onClose} />
}

/** Стан вибору в режимі «Редагування». */
export const useSwapPick = () => useState(() => (query.get('who') ? query.get('who').split(',') : []))
