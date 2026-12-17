/*
 * «Підміна» (власник 2026-12-17: «попросить кого-то подменить выбираем дни и нам показываются сотрудники которые работают с нами но у
 * них выходной … именно выходной только не отпуск и болезно»; варіант A — своя плитка в «Редагуванні»). Працівник вибирає дні й колег →
 * колега погоджується → власник підтверджує → обидва графіки змінює сервер (server/shift-swaps.js). Хто вільний, теж каже сервер:
 * чужого графіка працівник не бачить.
 */
import { useEffect, useState } from 'react'
import { ArrowDown, Check, CircleCheck, CircleX, Hourglass, Loader2, TriangleAlert, Undo2, X } from 'lucide-react'

import { fullName, namesOf, Problem, RequestCard, whenText } from '@/components/schedule/day-requests'
import { PersonTile } from '@/components/schedule/shift-templates'
import { SidePanel } from '@/components/store/side-panel'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { daysText, rangeText, shiftDayGroups, shiftDaysText } from '@/lib/day-request-text'
import { answerSwap, freeColleagues } from '@/lib/day-requests'
import { getNetworkPeople, workPlacesOf } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { addDays, staffDayOf } from '@/lib/work-hours'

/** Людина для аватарки й імені: з мережі, а немає — лише ім’я від сервера. */
const personOf = (network, id, name) => {
  const { owner, members } = getNetworkPeople(network)
  return [owner, ...members].find((p) => p?.id === id) ?? { id, firstName: name }
}

const Warning = ({ children, className }) => (
  <p className={cn('flex items-center gap-3 text-sm text-gs-amber-fg', className)}>
    <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
    <span>{children}</span>
  </p>
)

/* ───────────── хто просить: вибрати колег ───────────── */

/** Хто вільний у вибрані дні: { days, people } | null — ще питаємо; error — не вдалося. again() — спитати ще раз. */
export function useFreeColleagues(networkId, sel, active) {
  const [state, setState] = useState({ key: null, data: null, error: '' })
  const [turn, setTurn] = useState(0)
  const key = active && sel ? `${networkId} ${sel.from} ${sel.to} ${turn}` : null
  const { from, to } = sel ?? {}
  useEffect(() => {
    if (!key) return undefined
    let live = true
    freeColleagues(networkId, { from, to }).then(
      (data) => live && setState({ key, data, error: '' }),
      (err) => live && setState({ key, data: null, error: err?.message || 'Не вдалося дізнатись, хто вільний' })
    )
    return () => {
      live = false
    }
  }, [key, networkId, from, to])
  const fresh = state.key === key
  return { data: fresh ? state.data : null, error: fresh ? state.error : '', again: () => setTurn((n) => n + 1) }
}

/** Колеги з вихідним у вибрані дні; можна кількох — вийде той, хто погодиться першим. onPlain — «Попросити вихідний» замість цього. */
export function SwapPick({ network, sel, free, value, onChange, onPlain }) {
  const { data, error, again } = free
  const shell = (children) => (
    <div className="flex flex-col gap-2">
      <span className="flex min-h-6 items-center text-sm font-medium">Кого попросити</span>
      {children}
    </div>
  )
  const line = (text) => <p className="text-sm text-muted-foreground">{text}</p>
  const button = (label, onClick) => (
    <div className="mt-1 flex justify-end">
      <Button type="button" variant="secondary" onClick={onClick}>
        {label}
      </Button>
    </div>
  )
  if (!sel) return shell(line('Виберіть дні — покажемо, у кого вихідний.'))
  if (error)
    return shell(
      <>
        <Problem>{error}</Problem>
        {button('Спробувати ще раз', again)}
      </>
    )
  if (!data)
    return shell(
      <p role="status" className="flex min-h-16 items-center gap-3 text-sm text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
        Дивимось, у кого вихідний
      </p>
    )
  if (!data.days.length) return shell(line(sel.from === sel.to ? 'Цього дня ви не працюєте — підміна не потрібна.' : 'У ці дні ви не працюєте — підміна не потрібна.'))
  if (!data.people.length)
    return shell(
      <>
        {line(sel.from === sel.to ? 'Цього дня вільних колег немає.' : 'У ці дні вільних колег немає.')}
        {button('Попросити вихідний', onPlain)}
      </>
    )
  const has = (people, key) => people.some((p) => p.days.includes(key))
  const chosen = data.people.filter((p) => value.includes(p.id))
  // дні, на які вільних немає взагалі, і дні, на які ще нікого не вибрали
  const nobody = data.days.filter((key) => !has(data.people, key))
  const missed = chosen.length ? data.days.filter((key) => !nobody.includes(key) && !has(chosen, key)) : []
  const hints = [
    nobody.length && `${daysText(nobody)} вільних немає — ${nobody.length > 1 ? 'ці зміни лишаються' : 'ця зміна лишається'} за вами`,
    missed.length && `На ${daysText(missed)} ще нікого не вибрано`,
  ].filter(Boolean)
  return shell(
    <>
      <div role="group" aria-label="Кого попросити" className="flex flex-col gap-3">
        {data.people.map((p) => (
          <PersonTile
            key={p.id}
            user={{ ...personOf(network, p.id, p.name), name: p.name }}
            hint={`Вихідний ${p.days.length < data.days.length ? 'лише ' : ''}${daysText(p.days)}`}
            on={value.includes(p.id)}
            onChange={(on) => onChange(on ? [...value, p.id] : value.filter((id) => id !== p.id))}
          />
        ))}
      </div>
      {hints.map((text) => (
        <Warning key={text} className="gap-2 text-xs">
          {text}
        </Warning>
      ))}
      {!hints.length && data.people.length > 1 && <p className="text-xs text-muted-foreground">Можна вибрати кількох: вийде той, хто погодиться першим</p>}
    </>
  )
}

/* ───────────── картка «чекає вашої відповіді» ───────────── */

const takers = (swap) => swap.people.filter((p) => Object.values(swap.cover).includes(p.id))
const coverOf = (swap) => Object.fromEntries(Object.entries(swap.days).filter(([key]) => swap.cover[key]))

/** Колезі — «Лисенко Ольга просить підмінити»; власнику — «Підміна: Лисенко Ольга → Бондар Ірина». */
export function SwapCard({ swap, places, ...action }) {
  const owner = swap.role === 'owner'
  return (
    <RequestCard
      offer
      title={owner ? `Підміна: ${swap.name} → ${takers(swap).map((p) => p.name).join(', ')}` : `${swap.name} просить підмінити`}
      hint={`${shiftDaysText(owner ? coverOf(swap) : swap.days, namesOf(places))} · чекає ${owner ? 'вашого підтвердження' : 'вашої відповіді'}`}
      {...action}
    />
  )
}

/* ───────────── прохання ───────────── */

const LONG_RUN = 6

/** Найдовша черга робочих днів, якщо людина вийде ще й у дні extra: { days, from, to } або null — коли менше 6 поспіль. */
function longRun(network, userId, extra) {
  const placeIds = workPlacesOf(network, userId)
  const works = (key) => extra.includes(key) || staffDayOf(network, userId, placeIds, key).kind === 'work'
  let best = null
  for (const key of extra) {
    if (best && best.from <= key && key <= best.to) continue
    const end = (step) => {
      let at = key
      for (let i = 0; i < 31 && works(addDays(at, step)); i += 1) at = addDays(at, step)
      return at
    }
    const from = end(-1)
    const to = end(1)
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
    if (!best || days > best.days) best = { days, from, to }
  }
  return best && best.days >= LONG_RUN ? best : null
}
function RunWarning({ network, userId, days, who }) {
  const run = longRun(network, userId, days)
  if (!run) return null
  return (
    <Warning>
      {`${who} ${plural(run.days, ['день', 'дні', 'днів'])} поспіль, `}
      <span className="whitespace-nowrap">{rangeText(run.from, run.to)}</span>
    </Warning>
  )
}

function Person({ user, name, children }) {
  return (
    <div className="flex items-center gap-3">
      <UserAvatar user={user} className="size-10" fallbackClassName="text-sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium break-words">{name}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
    </div>
  )
}

/** Дні й години змін — однакові разом. */
const Days = ({ days, places }) => (
  <div className="flex flex-col gap-3">
    {shiftDayGroups(days, namesOf(places)).map(([when, line]) => (
      <div key={when} className="flex flex-col gap-1">
        <p className="text-base font-semibold">{when}</p>
        <p className="text-sm text-muted-foreground tabular-nums">{line}</p>
      </div>
    ))}
  </div>
)

const TONES = { yes: ['bg-gs-green/12 text-gs-green-fg', CircleCheck], wait: ['bg-gs-amber/15 text-gs-amber-fg', Hourglass], no: ['bg-gs-a200 text-muted-foreground', CircleX], later: ['bg-gs-a200 text-muted-foreground', Hourglass] }
function Step({ tone, title, children }) {
  const [look, Icon] = TONES[tone]
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', look)}>
        <Icon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium break-words">{title}</span>
        <span className="text-xs text-muted-foreground">{children}</span>
      </span>
    </li>
  )
}

/** Хто вже відповів тому, хто просив: [вигляд, текст]. */
function replyOf(swap, p) {
  const all = Object.keys(swap.days)
  const took = all.filter((key) => swap.cover[key] === p.id).sort()
  if (took.length) return ['yes', `Погоджується вийти замість вас${took.length < all.length ? ` ${daysText(took)}` : ''}`]
  if (p.answer === 'no') return ['no', 'Не зможе']
  return swap.status === 'peers' && p.days.some((key) => !swap.cover[key]) ? ['wait', `Чекаємо відповіді${p.days.length < all.length ? ` про ${daysText(p.days)}` : ''}`] : ['no', 'Уже не потрібно']
}

/** Прохання очима того, хто дивиться: колега відповідає, хто просив — бачить відповіді, власник — підтверджує. */
export function SwapPanel({ network, swap, places, onClose, onDone }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (action) => {
    setError('')
    setBusy(true)
    try {
      await answerSwap(swap, action)
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося відповісти')
      setBusy(false)
    }
  }
  const button = (label, action, Icon, variant = 'secondary') => (
    <Button type="button" variant={variant} disabled={busy} onClick={() => act(action)}>
      <Icon aria-hidden="true" />
      {label}
    </Button>
  )
  const shell = (title, note, buttons, children) => (
    <SidePanel
      open
      onOpenChange={(next) => !next && onClose()}
      title={title}
      footer={
        <>
          <p className="text-xs text-muted-foreground">{note}</p>
          <Problem>{error}</Problem>
          <div className="flex flex-wrap justify-end gap-3">{buttons}</div>
        </>
      }
    >
      <div className="flex flex-col gap-6">{children}</div>
    </SidePanel>
  )
  const why = swap.comment && <p className="rounded-md bg-gs-field px-4 py-2.5 text-sm break-words whitespace-pre-line">{swap.comment}</p>
  const asker = personOf(network, swap.userId, swap.name)
  const left = Object.keys(swap.days).filter((key) => !swap.cover[key]).sort()

  if (swap.role === 'owner') {
    return shell(
      'Підміна',
      'Погодите — графіки зміняться самі, і всім прийде сповіщення',
      <>
        {button('Відхилити', 'decline', X, 'danger')}
        {button('Погодити', 'agree', Check, 'default')}
      </>,
      <>
        <Days days={coverOf(swap)} places={places} />
        <div className="flex flex-col gap-3">
          <Person user={asker} name={swap.name}>
            Просить підмінити, матиме вихідний
          </Person>
          <span aria-hidden="true" className="flex size-10 items-center justify-center text-muted-foreground">
            <ArrowDown className="size-4" />
          </span>
          {takers(swap).map((p) => (
            <Person key={p.id} user={personOf(network, p.id, p.name)} name={p.name}>
              {`Погоджується вийти${takers(swap).length > 1 ? ` ${daysText(Object.keys(swap.cover).filter((key) => swap.cover[key] === p.id).sort())}` : ''}`}
            </Person>
          ))}
        </div>
        {takers(swap).map((p) => (
          <RunWarning key={p.id} network={network} userId={p.id} days={Object.keys(swap.cover).filter((key) => swap.cover[key] === p.id).sort()} who={`${fullName(personOf(network, p.id, p.name))} працюватиме`} />
        ))}
        {why}
      </>
    )
  }
  if (swap.role === 'peer') {
    const body = (
      <>
        <Person user={asker} name={swap.name}>
          {whenText(swap.createdAt)}
        </Person>
        <Days days={swap.days} places={places} />
        {why}
        {swap.people[0] && <RunWarning network={network} userId={swap.people[0].id} days={Object.keys(swap.days).sort()} who="Ви працюватимете" />}
      </>
    )
    if (!swap.wait)
      return shell(
        'Підміна',
        'Доки власник не підтвердив, ваш графік не змінюється',
        button('Уже не зможу', 'cant', Undo2),
        <>
          {body}
          <ul className="flex flex-col gap-3">
            <Step tone="yes" title="Ви погодились вийти">
              {daysText(Object.keys(swap.days).sort())}
            </Step>
            <Step tone={swap.status === 'owner' ? 'wait' : 'later'} title="Власник">
              {swap.status === 'owner' ? 'Чекаємо підтвердження' : 'Підтвердить, коли відповідять усі, кого попросили'}
            </Step>
          </ul>
        </>
      )
    return shell(
      'Прохання підмінити',
      'Погодитесь — власник підтвердить, і графік зміниться сам',
      <>
        {button('Не можу', 'cant', X)}
        {button('Погоджуюсь', 'cover', Check, 'default')}
      </>,
      <>
        {body}
        <p className="text-sm text-muted-foreground">Якщо раніше погодиться хтось інший, прохання зникне.</p>
      </>
    )
  }
  return shell(
    'Підміна',
    'Доки власник не підтвердив, зміна лишається за вами',
    button('Забрати прохання', 'withdraw', Undo2),
    <>
      <Days days={swap.days} places={places} />
      <ul aria-label="Хто відповів" className="flex flex-col gap-3">
        {swap.people.map((p) => {
          const [tone, text] = replyOf(swap, p)
          return (
            <Step key={p.id} tone={tone} title={p.name}>
              {text}
            </Step>
          )
        })}
        <Step tone={swap.status === 'owner' ? 'wait' : 'later'} title="Власник">
          {swap.status === 'owner' ? 'Чекаємо підтвердження' : 'Підтвердить після відповіді колег'}
        </Step>
      </ul>
      {swap.status === 'owner' && left.length > 0 && <Warning>{`На ${daysText(left)} нікого немає — ${left.length > 1 ? 'ці зміни лишаються' : 'ця зміна лишається'} за вами`}</Warning>}
      {why}
    </>
  )
}
