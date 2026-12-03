import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, Loader2, Lock, Store } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'
import { networkLocationsBrief } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { salePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { requestAccess, startWork, useWorkplace, workplaceLabel } from '@/lib/workplace'
import { cn } from '@/lib/utils'

const dayFormat = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })
const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })

/** Рядок магазину у виборі місця: значок → назва й підпис → галочка / замок. */
const ROW =
  'flex min-h-14 w-full items-center gap-3 rounded-md px-3.5 py-2 text-left text-sm outline-none hover:bg-gs-100 transition-[box-shadow,background-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default [&_svg]:size-4.5 [&_svg]:shrink-0'
const ROW_ON = 'shadow-[0_0_0_2px_var(--gs-gray-1000)]'

function StoreChoice({ store, selected, note, locked, onClick }) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={locked} onClick={onClick} className={cn(ROW, selected ? ROW_ON : !locked && 'hover:bg-gs-a100')}>
      <Store aria-hidden="true" className="text-muted-foreground" />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-1', locked && 'text-muted-foreground')}>
        <span className="truncate font-medium">{store.name}</span>
        {note ? (
          <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">{note}</span>
        ) : (
          store.address && <span className="truncate text-xs text-muted-foreground">{store.address}</span>
        )}
      </span>
      {locked ? <Lock aria-label="Змінити не можна" className="text-muted-foreground" /> : selected && <Check aria-hidden="true" />}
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

/** Вікно «Попросити доступ на сьогодні»: магазини мережі, де людина не продає → причина → «Надіслати власнику». */
export function RequestAccessDialog({ network, open, onOpenChange }) {
  const { currentUser } = useAuth()
  const workplace = useWorkplace(network)
  const [storeId, setStoreId] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const options = networkLocationsBrief(network.id, null).filter((l) => l.kind === 'stores' && !workplace.stores.some((s) => s.id === l.id))
  const chosen = options.find((s) => s.id === storeId) ?? (options.length === 1 ? options[0] : null)
  const pendingAt = new Set(workplace.requests.filter((r) => r.status === 'pending').map((r) => r.storeId))
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await requestAccess(network.id, chosen.id, reason)
      onOpenChange(false)
      setReason('')
      showNotice({ title: 'Запит надіслано власнику', text: `Щойно він дозволить — «${chosen.name}» з’явиться у «Моє робоче місце».` })
    } catch (err) {
      setError(err?.message || 'Не вдалося надіслати запит. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Попросити доступ на сьогодні</DialogTitle>
        </DialogHeader>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ви можете працювати в усіх магазинах мережі.</p>
        ) : (
          <>
            <div role="radiogroup" aria-label="Магазин" className="flex flex-col gap-3">
              {options.map((s) => (
                <StoreChoice key={s.id} store={s} selected={s.id === chosen?.id} note={pendingAt.has(s.id) ? 'Запит уже надіслано' : null} onClick={() => setStoreId(s.id)} />
              ))}
            </div>
            <FormField id={`workplace-reason-${currentUser?.id}`} label="Причина" optional>
              {(p) => <Input {...p} value={reason} maxLength={200} autoComplete="off" placeholder="Заміняю Андрія" onChange={(e) => setReason(e.target.value)} />}
            </FormField>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" className="max-sm:flex-1" disabled={!chosen || busy} onClick={submit}>
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                Надіслати власнику
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Сторінка «Каса», коли місця ще не вибрано: «Де ви сьогодні працюєте?» → магазини, де людина продає → «Почати роботу» →
 * працівнику «Мого магазину немає у списку».
 */
export function WorkplacePicker({ network }) {
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  const workplace = useWorkplace(network)
  const { search } = useLocation() // «Повернути» з «Чеків» (?return=…) — лишається після вибору
  const [picked, setPicked] = useState(null)
  const [asking, setAsking] = useState(false)
  const { start, busy, error } = useStartWork(network, (storeId) => navigate(`${salePath(network.id, storeId)}${search}`, { replace: true }))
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
      <div role="radiogroup" aria-label="Магазин" className="flex flex-col gap-3">
        {stores.map((s) => (
          <StoreChoice key={s.id} store={s} selected={s.id === chosen?.id} onClick={() => setPicked(s.id)} />
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="button" disabled={!chosen || busy} onClick={() => start(chosen.id)}>
        {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
        Почати роботу
      </Button>
      {!workplace.owner && (
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setAsking(true)}>
          Мого магазину немає у списку
        </Button>
      )}
      <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />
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
  shift: () => 'Спершу закрийте зміну — тоді можна змінити магазин',
}

/** «Моє робоче місце» в шторці телефона: магазини рядками; відкрита зміна — решта з замком. */
export function WorkplaceList({ network, onNavigate }) {
  const workplace = useWorkplace(network)
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const { start, error } = useStartWork(network, (storeId) => {
    onNavigate?.()
    navigate(salePath(network.id, storeId))
  })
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
              ? `Спершу закрийте зміну в «${workplace.store?.name ?? ''}»`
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
              onClick={() => (current ? (onNavigate?.(), navigate(salePath(network.id, s.id))) : start(s.id))}
            />
          )
        })}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!workplace.owner && (
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setAsking(true)}>
          Мого магазину немає у списку
        </Button>
      )}
      <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />
    </div>
  )
}
