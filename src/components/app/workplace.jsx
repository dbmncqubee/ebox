import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Loader2, Lock } from 'lucide-react'

import { ChoiceCards } from '@/components/choice-cards'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { salePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { followWorkplace, startWork, useWorkplace, workplaceLabel } from '@/lib/workplace'
import { cn } from '@/lib/utils'

const dayFormat = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })
const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })

/**
 * Магазин у меню телефона — картка, як вибір термінала (ChoiceCards; власник 2026-12-15: «сделай выбор магазина в котором
 * работаем как выбор терминала в стиле»): кружок ліворуч, вибрана — акцентна рамка й легке тло; відкрита зміна — замок праворуч.
 * Не ChoiceCards: у зафіксованих — замок праворуч.
 */
function StoreChoice({ store, selected, note, locked, onClick }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={locked}
      onClick={onClick}
      className={cn(
        'flex min-h-10 w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default',
        selected ? 'border-gs-accent bg-gs-a100' : 'border-gs-line',
        !selected && !locked && 'hover:bg-gs-100'
      )}
    >
      <span aria-hidden="true" className={cn('grid size-4 shrink-0 place-items-center rounded-full border', selected ? 'border-gs-accent bg-gs-accent' : 'border-gs-900', locked && 'opacity-50')}>
        {selected && <span className="size-1.5 rounded-full bg-white" />}
      </span>
      <span className={cn('flex min-w-0 flex-1 flex-col gap-1', locked && 'text-muted-foreground')}>
        <span className="truncate text-sm font-medium">{store.name}</span>
        {note ? (
          <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">{note}</span>
        ) : (
          store.address && <span className="truncate text-xs text-muted-foreground">{store.address}</span>
        )}
      </span>
      {locked && <Lock aria-label="Змінити не можна" className="size-4 shrink-0 text-muted-foreground" />}
    </button>
  )
}

/**
 * Почати роботу в магазині: сервер перевіряє права. → { start(storeId), busy, error, setError }
 */
export function useStartWork(network, onDone) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async (storeId) => {
    setBusy(true)
    setError('')
    try {
      await startWork(network.id, storeId)
      onDone?.(storeId)
    } catch (err) {
      setError(err?.message || 'Не вдалося вибрати магазин. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return { start, busy, error, setError }
}

/**
 * Сторінка «Каса», коли місця ще не вибрано: «Де ви сьогодні працюєте?» → магазини, де людина продає → «Почати роботу».
 * «Мого магазину немає у списку» (запит доступу на сьогодні) прибрано — рішення власника 2026-12-03; магазин додає власник у правилах.
 */
export function WorkplacePicker({ network }) {
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  const workplace = useWorkplace(network)
  const { search, state } = useLocation() // «Повернути» з «Чеків» (?return=…) — лишається після вибору; без нього далі — каса, якщо їх кілька
  const [picked, setPicked] = useState(null)
  const { start, busy, error } = useStartWork(network, (storeId) => navigate(`${salePath(network.id, storeId)}${search}`, { replace: true, state: search ? state : { askTill: true } }))
  const stores = workplace.stores
  const chosen = stores.find((s) => s.id === picked) ?? null
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 py-8">
      <div className="flex flex-col items-center gap-1 pb-3 text-center">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">Де ви сьогодні працюєте?</h1>
        <p className="text-sm text-muted-foreground">
          {currentUser ? `${formatShortName(currentUser)} · ` : ''}
          {dayFormat.format(new Date())}
        </p>
      </div>
      <ChoiceCards
        label="Магазин"
        options={stores.map((s) => ({
          value: s.id,
          label: <span className="block truncate">{s.name}</span>,
          description: s.address && <span className="block truncate">{s.address}</span>,
        }))}
        value={chosen?.id ?? null}
        onChange={setPicked}
        disabled={busy}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="button" disabled={!chosen || busy} onClick={() => start(chosen.id)}>
        {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
        Почати роботу
      </Button>
    </div>
  )
}

/** Стан місця під назвою: «● Зміна відкрита» / «Зміну не відкрито» / «Немає каси». */
export function workplaceStatus(workplace) {
  if (!workplace.store) return 'Виберіть магазин'
  if (!workplace.hasCash) return 'Немає каси'
  return workplace.shiftOpen ? 'Зміна відкрита' : 'Зміну не відкрито'
}

/** Чому магазин не змінити (замок). */
export const LOCK_TEXT = {
  shift: ({ lockedTill }) => `Спершу закрийте зміну${lockedTill ? ` на касі «${lockedTill}»` : ''} — тоді можна змінити магазин`,
}

/** «Моє робоче місце» в шторці телефона: магазини картками; відкрита зміна — решта з замком. */
export function WorkplaceList({ network, onNavigate }) {
  const workplace = useWorkplace(network)
  const navigate = useNavigate()
  const open = (storeId) => {
    onNavigate?.()
    // вибрали магазин — далі каса, якщо їх у ньому кілька (store/till-picker.jsx)
    navigate(salePath(network.id, storeId), { state: { askTill: true } })
  }
  const { start, error } = useStartWork(network, open)
  const shown = workplace.stores
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Моє робоче місце" className="flex flex-col gap-3">
        {shown.map((s) => {
          const current = s.id === workplace.storeId
          const locked = !current && Boolean(workplace.locked)
          const note = current
            ? [workplaceStatus(workplace), workplace.shiftOpen && workplace.shiftAt ? `з ${timeFormat.format(new Date(workplace.shiftAt))}` : ''].filter(Boolean).join(' ')
            : locked
              ? `Спершу закрийте зміну ${workplace.lockedTill ? `на касі «${workplace.lockedTill}»` : `в «${workplace.store?.name ?? ''}»`}`
              : null
          return (
            <StoreChoice
              key={s.id}
              store={current && workplace.registrarName ? { ...s, name: workplaceLabel(workplace) } : s}
              selected={current}
              note={
                note && (
                  <>
                    {current && workplace.shiftOpen && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-gs-green" />}
                    <span className="truncate">{note}</span>
                  </>
                )
              }
              locked={locked}
              onClick={() => (current ? (followWorkplace(network.id), open(s.id)) : start(s.id))}
            />
          )
        })}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
