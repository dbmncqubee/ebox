import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, Loader2, Lock, MapPinOff, Store, TriangleAlert, Wifi } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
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
  'flex min-h-14 w-full items-center gap-3 rounded-xl bg-gs-bg px-3 py-2 text-left text-sm shadow-gs-border outline-none transition-[box-shadow,background-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default [&_svg]:size-4.5 [&_svg]:shrink-0'
const ROW_ON = 'shadow-[0_0_0_2px_var(--gs-gray-1000)]'

function StoreChoice({ store, selected, inside, note, locked, onClick }) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={locked} onClick={onClick} className={cn(ROW, selected ? ROW_ON : !locked && 'hover:bg-gs-a100')}>
      <Store aria-hidden="true" className="text-muted-foreground" />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-1', locked && 'text-muted-foreground')}>
        <span className="truncate font-medium">{store.name}</span>
        {note ? (
          <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">{note}</span>
        ) : inside === true ? (
          <span className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 [&_svg]:size-3.5">
            <Wifi aria-hidden="true" />
            Ви в мережі цього магазину
          </span>
        ) : (
          store.address && <span className="truncate text-xs text-muted-foreground">{store.address}</span>
        )}
      </span>
      {locked ? <Lock aria-label="Змінити не можна" className="text-muted-foreground" /> : selected && <Check aria-hidden="true" />}
    </button>
  )
}

/**
 * Почати роботу в магазині: сервер перевіряє права й мережу магазину; не в ній — вікно «Ви не в мережі магазину».
 * → { start(storeId), busy, error, dialog }
 */
function useStartWork(network, onDone) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outside, setOutside] = useState(null) // магазин, про який питаємо
  const start = async (storeId, { confirmed = false } = {}) => {
    setBusy(true)
    setError('')
    try {
      await startWork(network.id, storeId, { confirmed })
      setOutside(null)
      onDone?.(storeId)
    } catch (err) {
      if (err?.code === 'CONFIRM_OUTSIDE') setOutside(network.stores.find((s) => s.id === storeId) ?? null)
      else {
        setOutside(null)
        setError(err?.message || 'Не вдалося вибрати магазин. Спробуйте ще раз.')
      }
    } finally {
      setBusy(false)
    }
  }
  const dialog = (
    <Dialog open={Boolean(outside)} onOpenChange={(open) => !open && !busy && setOutside(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ви не в мережі магазину «{outside?.name}»</DialogTitle>
        </DialogHeader>
        <div className="flex gap-3">
          <TriangleAlert aria-hidden="true" className="size-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="text-sm text-muted-foreground">Чеки підуть з адресою «{outside?.name}», товар спишеться з його залишків. Власник отримає сповіщення.</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" className="max-sm:flex-1" disabled={busy} onClick={() => setOutside(null)}>
            Інший магазин
          </Button>
          <Button type="button" className="max-sm:flex-1" disabled={busy} onClick={() => start(outside.id, { confirmed: true })}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Так, працюю тут
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { start, busy, error, setError, dialog }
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
 * Сторінка «Каса», коли місця ще не вибрано: «Де ви сьогодні працюєте?» → магазини, де людина продає (першим — той, у мережі
 * якого вона зараз) → «Почати роботу» → працівнику «Мого магазину немає у списку».
 */
export function WorkplacePicker({ network }) {
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  const workplace = useWorkplace(network)
  const { search } = useLocation() // «Повернути» з «Чеків» (?return=…) — лишається після вибору
  const [picked, setPicked] = useState(null)
  const [asking, setAsking] = useState(false)
  const { start, busy, error, dialog } = useStartWork(network, (storeId) => navigate(`${salePath(network.id, storeId)}${search}`, { replace: true }))
  const stores = [...workplace.stores].sort((a, b) => Number(workplace.inside(b.id) === true) - Number(workplace.inside(a.id) === true))
  const chosen = stores.find((s) => s.id === picked) ?? stores.find((s) => workplace.inside(s.id) === true) ?? null

  if (workplace.bound && !workplace.storeId) {
    return (
      <Center icon={MapPinOff} title={`Цей комп’ютер — лише для «${workplace.bound.store?.name ?? 'іншого магазину'}»`} text="У цьому магазині ви не продаєте. Попросіть власника дати правило «Продавати» або прив’язати комп’ютер до іншого магазину." />
    )
  }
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
          <StoreChoice key={s.id} store={s} selected={s.id === chosen?.id} inside={workplace.inside(s.id)} onClick={() => setPicked(s.id)} />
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
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={() => setAsking(true)}>
          Мого магазину немає у списку
        </Button>
      )}
      {dialog}
      <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />
    </div>
  )
}

function Center({ icon: Icon, title, text }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 py-8 text-center">
      <Icon aria-hidden="true" className="size-8 text-muted-foreground" />
      <h1 className="text-xl leading-tight font-semibold tracking-tight">{title}</h1>
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  )
}

/** Стан місця під назвою: «● Зміна відкрита» / «Зміну не відкрито» / «Немає каси». */
export function workplaceStatus(workplace) {
  if (!workplace.store) return 'Виберіть магазин'
  if (!workplace.hasCash) return 'Немає каси'
  return workplace.shiftOpen ? 'Зміна відкрита' : 'Зміну не відкрито'
}

const LOCK_TEXT = {
  bound: (w) => `Цей комп’ютер — лише для «${w.bound?.store?.name ?? ''}»`,
  shift: () => 'Спершу закрийте зміну — тоді можна змінити магазин',
}

/**
 * Картка «Моє робоче місце» в лівій панелі (під перемикачем бізнесу): магазин · каса й стан зміни; натиснули — інші магазини,
 * де людина продає. Прив’язаний комп’ютер чи відкрита зміна — замок замість стрілок, вибору немає.
 */
export function WorkplaceCard({ network, onNavigate }) {
  const workplace = useWorkplace(network)
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const { start, error, setError, dialog } = useStartWork(network, (storeId) => {
    onNavigate?.()
    navigate(salePath(network.id, storeId))
  })
  const solo = workplace.stores.length < 2
  // єдиний магазин працівника: вибирати нічого, але попросити доступ в інший — можна
  const menu = !workplace.locked && (!solo || !workplace.owner)
  const content = (
    <>
      <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{workplaceLabel(workplace) || 'Робоче місце'}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {workplace.shiftOpen && <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />}
          <span className="truncate">{workplaceStatus(workplace)}</span>
        </span>
      </span>
      {workplace.locked ? <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : menu && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const box = 'flex min-h-12 w-full items-center gap-3 rounded-md bg-gs-bg px-3 py-1.5 text-left shadow-gs-border outline-none'
  return (
    <div className="flex flex-col gap-2">
      {menu ? (
        <DropdownMenu onOpenChange={() => setError('')}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`Моє робоче місце: ${workplaceLabel(workplace) || 'не вибрано'}`} className={cn(box, 'transition-colors hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-100')}>
              {content}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="start" className="w-(--radix-dropdown-menu-trigger-width)">
            {workplace.stores.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => s.id !== workplace.storeId && start(s.id)}>
                <Store aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {workplace.inside(s.id) === true && <Wifi aria-label="Ви в мережі цього магазину" />}
                {s.id === workplace.storeId && <Check aria-label="Зараз тут" />}
              </DropdownMenuItem>
            ))}
            {!workplace.owner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setAsking(true)}>
                  <MapPinOff aria-hidden="true" />
                  Мого магазину немає у списку
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : workplace.locked ? (
        <Hint label={LOCK_TEXT[workplace.locked](workplace)} side="right">
          <div tabIndex={0} className={cn(box, 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue')}>
            {content}
          </div>
        </Hint>
      ) : (
        <div className={box}>{content}</div>
      )}
      {error && (
        <p role="alert" className="px-1 text-xs text-destructive">
          {error}
        </p>
      )}
      {dialog}
      {!workplace.owner && <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />}
    </div>
  )
}

/** «Моє робоче місце» в шторці телефона: магазини рядками; відкрита зміна — решта з замком. */
export function WorkplaceList({ network, onNavigate }) {
  const workplace = useWorkplace(network)
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const { start, error, dialog } = useStartWork(network, (storeId) => {
    onNavigate?.()
    navigate(salePath(network.id, storeId))
  })
  const shown = workplace.locked === 'bound' ? workplace.stores.filter((s) => s.id === workplace.storeId) : workplace.stores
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
              inside={workplace.inside(s.id)}
              note={
                note && (
                  <>
                    {current && workplace.shiftOpen && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />}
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
      {workplace.locked === 'bound' && <p className="px-1 text-xs text-muted-foreground">{LOCK_TEXT.bound(workplace)}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!workplace.owner && workplace.locked !== 'bound' && (
        <Button type="button" variant="quiet" aria-haspopup="dialog" onClick={() => setAsking(true)}>
          Мого магазину немає у списку
        </Button>
      )}
      {dialog}
      <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />
    </div>
  )
}
