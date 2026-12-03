import { useEffect, useState } from 'react'
import { Laptop, Monitor, Plus, Smartphone, Tablet, UsersRound, X } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { ListBox, NoteRow } from '@/components/list-box'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Hint } from '@/components/ui/tooltip'
import { useShifts } from '@/hooks/use-shifts'
import { thisDevice } from '@/lib/auth'
import { canNetwork, kindOfLocation } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { bindThisDevice, fetchWorkingNow, registrarsOf, unbindDevice } from '@/lib/workplace'
import { HeaderAction } from '@/components/networks/settings-header'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const DEVICE_ICONS = { phone: Smartphone, mobile: Smartphone, tablet: Tablet, desktop: Laptop }
const ANY = 'any'

/**
 * Хто де працює сьогодні (відкрита зміна або робоче місце) — із сервера: одразу, раз на хвилину і коли повернулися до вікна
 * (немає зв’язку — порожньо). Повертає workersOf(storeId): [{ userId, name, device, startedAt, inside, registrar }].
 */
export function useWorkers(network) {
  const networkId = network?.id
  const shifts = useShifts()
  const [people, setPeople] = useState([])
  useEffect(() => {
    if (!networkId) return undefined
    let alive = true
    const load = () =>
      !document.hidden &&
      fetchWorkingNow(networkId).then(
        (list) => alive && setPeople(list),
        () => {}
      )
    load()
    const timer = setInterval(load, 60_000)
    window.addEventListener('focus', load)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [networkId])
  return (storeId) =>
    people
      .filter((p) => p.storeId === storeId)
      .map((p) => {
        const shift = Object.values(shifts ?? {}).find((s) => s?.storeId === storeId && s.openedBy === p.userId)
        return { ...p, registrar: registrarsOf(network, storeId).find((r) => r.id === shift?.registrarId)?.name ?? '' }
      })
}

/** «Сьогодні працюють» магазину: людина, каса, з якого пристрою, з котрої. */
export function PointWorkers({ network, store }) {
  const workers = useWorkers(network)(store.id)
  if (!workers.length)
    return (
      <ListBox>
        <NoteRow icon={UsersRound}>Ще ніхто не почав роботу.</NoteRow>
      </ListBox>
    )
  return (
    <ListBox as="ul">
      {workers.map((w) => {
        const Icon = DEVICE_ICONS[w.device.type] ?? Monitor
        return (
          <li key={`${w.userId}:${w.device.name}:${w.startedAt}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
            <Icon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm font-medium">{w.name}</span>
              <span className="text-xs text-muted-foreground">{[w.registrar, w.device.name, w.inside === false ? 'не в мережі магазину' : ''].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">з {timeFormat.format(new Date(w.startedAt))}</span>
          </li>
        )
      })}
    </ListBox>
  )
}

/**
 * «Прив’язані комп’ютери» магазину: з такого комп’ютера продають лише тут, а його мережа стає «мережею магазину» для телефонів
 * (lib/workplace). Прив’язує й відв’язує правило мережі «Каси».
 */
export function PointComputers({ network, store }) {
  const [binding, setBinding] = useState(false)
  const [removing, setRemoving] = useState(null) // прив’язка, яку знімаємо
  const canBind = canNetwork(network, 'cash')
  const devices = (network.devices ?? []).filter((d) => d.storeId === store.id)
  const here = (network.devices ?? []).find((d) => d.deviceId === thisDevice().id) ?? null
  const registrars = registrarsOf(network, store.id)
  const bindButton = (
    <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setBinding(true)}>
      <Plus aria-hidden="true" />
      Прив’язати цей комп’ютер
    </Button>
  )
  return (
    <>
      {devices.length > 0 ? (
        <ListBox as="ul">
          {devices.map((d) => {
            const registrar = registrars.find((r) => r.id === d.registrarId)
            return (
              <li key={d.deviceId} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <Laptop aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-sm font-medium">
                    {d.name || 'Комп’ютер'}
                    {d.deviceId === here?.deviceId && <span className="font-normal text-muted-foreground"> · цей комп’ютер</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">{registrar ? `Лише ${registrar.name}` : 'Будь-яка каса магазину'}</span>
                </span>
                {canBind && (
                  <Hint label="Відв’язати">
                    <Button type="button" variant="secondary" size="icon" aria-haspopup="dialog" aria-label={`Відв’язати «${d.name || 'Комп’ютер'}»`} onClick={() => setRemoving(d)}>
                      <X aria-hidden="true" />
                    </Button>
                  </Hint>
                )}
              </li>
            )
          })}
        </ListBox>
      ) : (
        // порожньо — дія в тому ж рядку праворуч (варіант «А · Рядки — точно», 2026-12-03)
        <ListBox>
          <NoteRow icon={Laptop} action={canBind && here?.storeId !== store.id ? bindButton : null}>
            Комп’ютерів ще не прив’язано.
          </NoteRow>
        </ListBox>
      )}
      {/* є прив’язані — кнопка розділу праворуч від його назви (рішення власника 2026-12-01) */}
      {devices.length > 0 && canBind && here?.storeId !== store.id && (
        <HeaderAction>{bindButton}</HeaderAction>
      )}
      <BindDialog network={network} store={store} registrars={registrars} open={binding} onClose={() => setBinding(false)} current={here} />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Відв’язати «${removing?.name || 'Комп’ютер'}»?`}
        description="З нього можна буде вибирати будь-який магазин, де людина продає."
        confirmLabel="Відв’язати"
        onConfirm={async () => {
          await unbindDevice(network.id, removing.deviceId)
        }}
      />
    </>
  )
}

/** Вікно «Прив’язати цей комп’ютер»: каса — будь-яка або одна. */
function BindDialog({ network, store, registrars, open, onClose, current }) {
  const [registrarId, setRegistrarId] = useState(ANY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setRegistrarId(ANY)
      setError('')
    }
  }
  const from = current ? network[kindOfLocation(network, current.storeId) ?? 'stores'].find((x) => x.id === current.storeId) : null
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await bindThisDevice(network.id, store.id, registrarId === ANY ? null : registrarId)
      onClose()
      showNotice({ title: `Комп’ютер прив’язано до «${store.name}»`, text: 'З нього продають лише в цьому магазині.' })
    } catch (err) {
      setError(err?.message || 'Не вдалося прив’язати. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Прив’язати до «{store.name}»</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {thisDevice().name}: хто б не увійшов, продавати можна буде лише в цьому магазині.
          {from ? ` Зараз він прив’язаний до «${from.name}».` : ''}
        </p>
        {registrars.length > 1 && (
          <FormField id="bind-registrar" label="Каса">
            {(p) => (
              <Select value={registrarId} onValueChange={setRegistrarId}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Будь-яка каса магазину</SelectItem>
                  {registrars.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" className="max-sm:flex-1" disabled={busy} onClick={submit}>
            Прив’язати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
