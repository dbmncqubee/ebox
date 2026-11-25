import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { Laptop, MapPin, Monitor, Plus, Settings, Smartphone, Store, Tablet, Warehouse, X } from 'lucide-react'

import { ConfirmDialog } from '@/components/networks/cash-registers'
import { EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { NotFound } from '@/components/not-found'
import { PageHeader } from '@/components/page'
import { PANEL_HEADING } from '@/components/panel-styles'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FormField } from '@/components/form-field'
import { Hint } from '@/components/ui/tooltip'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetwork } from '@/hooks/use-networks'
import { useShifts } from '@/hooks/use-shifts'
import { thisDevice } from '@/lib/auth'
import { canSeePoints } from '@/lib/menu'
import { canCreateIn, canNetwork, kindOfLocation, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { canOpenPlaceSettings, openSettingsOf, usePlaceSettings, usePointSettings } from '@/lib/place-settings-context'
import { networkPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { bindThisDevice, fetchWorkingNow, registrarsOf, unbindDevice } from '@/lib/workplace'
import { cn } from '@/lib/utils'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const DEVICE_ICONS = { phone: Smartphone, mobile: Smartphone, tablet: Tablet, desktop: Laptop }
const ANY = 'any'

/**
 * «Точки» мережі (рішення власника 2026-11-25): магазини й склади таблицею — адреса, каси, хто зараз працює. Натиснули — праворуч
 * адреса, каси, «Зараз працюють» (людина, каса, з якого пристрою) і «Прив’язані комп’ютери»: такий комп’ютер продає лише в цьому
 * магазині, а його мережа стає «мережею магазину» для телефонів (lib/workplace). Шестерня — налаштування точки.
 * Бачать: власник і ті, хто налаштовує точки, людей чи каси мережі (lib/menu canSeePoints).
 */
export function PointsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const [search, setSearch] = useSearchParams()
  const [query, setQuery] = useState('')
  const shifts = useShifts()
  const openCreate = useCreatePlace()
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()
  const [people, setPeople] = useState([])
  const [binding, setBinding] = useState(null) // магазин, до якого прив’язуємо цей комп’ютер
  const [removing, setRemoving] = useState(null) // прив’язка, яку знімаємо

  useEffect(() => {
    if (network) document.title = `Точки · ${network.name} — EBox`
  }, [network])

  // хто де працює — із сервера: одразу, раз на хвилину і коли повернулися до вікна (немає зв’язку — без цього)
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

  const points = useMemo(
    () => (network ? ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: `${kind}:${item.id}`, kind, item, registrars: kind === 'stores' ? registrarsOf(network, item.id) : [] }))) : []),
    [network]
  )
  // з відкритою зміною чи на робочому місці сьогодні: людина → каса її зміни, якщо відкрила сама
  const workersOf = (storeId) =>
    people
      .filter((p) => p.storeId === storeId)
      .map((p) => {
        const shift = Object.values(shifts).find((s) => s?.storeId === storeId && s.openedBy === p.userId)
        return { ...p, registrar: points.flatMap((x) => x.registrars).find((r) => r.id === shift?.registrarId)?.name ?? '' }
      })

  const selectedKey = search.get('at') ?? ''
  const selected = points.find((p) => p.key === selectedKey) ?? null
  const select = (key) => setSearch(key ? { at: key } : {}, { replace: true })
  const trimmed = query.trim()
  const shown = trimmed ? points.filter((p) => smartMatch(trimmed, [p.item.name, p.item.address, p.kind === 'stores' ? 'магазин' : 'склад', p.registrars.map((r) => r.name)])) : points
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((p) => p.key), selectedId: selectedKey, onSelect: select, frameRef })

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (soloOf(network) || !canSeePoints(network)) return <Navigate to={networkPath(network.id)} replace />

  const creatable = ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind))
  const canBind = canNetwork(network, 'cash')
  const devicesOf = (storeId) => (network.devices ?? []).filter((d) => d.storeId === storeId)
  const here = (network.devices ?? []).find((d) => d.deviceId === thisDevice().id) ?? null
  const settings = selected && canOpenPlaceSettings(network, selected.kind, selected.item.id)
  const workers = selected ? workersOf(selected.item.id) : []
  const devices = selected ? devicesOf(selected.item.id) : []

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && select(null)}
          title={selected?.item.name ?? ''}
          actions={
            settings && (
              <Hint label={selected.kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу'}>
                <Button type="button" variant="secondary" size="icon" aria-haspopup="dialog" aria-label={selected.kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу'} onClick={() => openSettingsOf(openPlace, openPoint, network, selected.kind, selected.item.id)}>
                  <Settings aria-hidden="true" />
                </Button>
              </Hint>
            )
          }
        >
          {selected && (
            <>
              <ListBox as="dl">
                <Info label="Адреса" value={selected.item.address || '—'} />
                {selected.kind === 'stores' && <Info label="Каси" value={selected.registrars.map((r) => r.name).join(', ') || 'Немає'} />}
              </ListBox>
              {selected.kind === 'stores' && (
                <>
                  <section className="flex flex-col gap-3">
                    <h3 className={PANEL_HEADING}>Сьогодні працюють</h3>
                    {workers.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Ще ніхто не почав роботу.</p>
                    ) : (
                      <ListBox as="ul">
                        {workers.map((w) => {
                          const Icon = DEVICE_ICONS[w.device.type] ?? Monitor
                          return (
                            <li key={`${w.userId}:${w.device.name}:${w.startedAt}`} className="flex items-center gap-3 px-3 py-3">
                              <Icon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
                              <span className="flex min-w-0 flex-1 flex-col gap-1">
                                <span className="truncate text-sm font-medium">{w.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  {[w.registrar, w.device.name, w.inside === false ? 'не в мережі магазину' : ''].filter(Boolean).join(' · ')}
                                </span>
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">з {timeFormat.format(new Date(w.startedAt))}</span>
                            </li>
                          )
                        })}
                      </ListBox>
                    )}
                  </section>
                  <section className="flex flex-col gap-3">
                    <h3 className={PANEL_HEADING}>Прив’язані комп’ютери</h3>
                    <p className="text-xs text-muted-foreground">З такого комп’ютера продають лише в цьому магазині. А телефони продавців за ним бачать, чи вони в мережі магазину.</p>
                    {devices.length > 0 && (
                      <ListBox as="ul">
                        {devices.map((d) => {
                          const registrar = selected.registrars.find((r) => r.id === d.registrarId)
                          return (
                            <li key={d.deviceId} className="flex items-center gap-3 px-3 py-3">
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
                                  <Button type="button" variant="quiet" size="icon" aria-haspopup="dialog" aria-label={`Відв’язати «${d.name || 'Комп’ютер'}»`} onClick={() => setRemoving(d)}>
                                    <X aria-hidden="true" />
                                  </Button>
                                </Hint>
                              )}
                            </li>
                          )
                        })}
                      </ListBox>
                    )}
                    {canBind && here?.storeId !== selected.item.id && (
                      <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setBinding(selected)}>
                        <Plus aria-hidden="true" />
                        Прив’язати цей комп’ютер
                      </Button>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </SidePanel>
      }
    >
      <PageHeader title="Точки" />
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="Назва або адреса" label="Пошук точок" className="flex min-w-64 flex-1 items-center gap-2" />
        {creatable.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button">
                <Plus aria-hidden="true" />
                Додати точку
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="bottom" align="end" className="w-52">
              {creatable.includes('stores') && (
                <DropdownMenuItem onSelect={() => openCreate('stores', network.id)}>
                  <Store aria-hidden="true" />
                  Магазин
                </DropdownMenuItem>
              )}
              {creatable.includes('warehouses') && (
                <DropdownMenuItem onSelect={() => openCreate('warehouses', network.id)}>
                  <Warehouse aria-hidden="true" />
                  Склад
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div ref={frameRef} className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Точка</TableHead>
              <TableHead className="@max-[44rem]:hidden">Адреса</TableHead>
              <TableHead>Каси</TableHead>
              <TableHead>Сьогодні працюють</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={4} icon={MapPin} title={points.length === 0 ? 'Точок поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((p) => {
                const Icon = p.kind === 'stores' ? Store : Warehouse
                const names = [...new Set(workersOf(p.item.id).map((w) => w.name))]
                return (
                  <TableRow
                    key={p.key}
                    data-row-id={p.key}
                    tabIndex={0}
                    aria-label={`${p.item.name} — показати`}
                    data-state={p.key === selected?.key ? 'selected' : undefined}
                    onClick={() => select(p.key)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        select(p.key)
                      }
                    }}
                    className="cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <TableCell>
                      <span className="flex items-center gap-2 font-medium">
                        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                        {p.item.name}
                      </span>
                    </TableCell>
                    <TableCell className={cn('whitespace-normal @max-[44rem]:hidden', !p.item.address && 'text-muted-foreground')}>{p.item.address || '—'}</TableCell>
                    <TableCell className="whitespace-normal">
                      {p.kind !== 'stores' ? <span className="text-muted-foreground">—</span> : p.registrars.length ? p.registrars.map((r) => r.name).join(', ') : <Badge variant="outline" className="border-amber-500/50 text-amber-600 dark:text-amber-400">Немає каси</Badge>}
                    </TableCell>
                    <TableCell className={cn('whitespace-normal', !names.length && 'text-muted-foreground')}>{names.join(', ') || '—'}</TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      <BindDialog network={network} point={binding} onClose={() => setBinding(null)} current={here} />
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
    </StoreLayout>
  )
}

function Info({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{value}</dd>
    </div>
  )
}

/** Вікно «Прив’язати цей комп’ютер»: магазин уже вибрано, каса — будь-яка або одна. */
function BindDialog({ network, point, onClose, current }) {
  const [registrarId, setRegistrarId] = useState(ANY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [shown, setShown] = useState(point)
  if (point && point !== shown) {
    setShown(point)
    setRegistrarId(ANY)
    setError('')
  }
  const from = current ? network[kindOfLocation(network, current.storeId) ?? 'stores'].find((x) => x.id === current.storeId) : null
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await bindThisDevice(network.id, shown.item.id, registrarId === ANY ? null : registrarId)
      onClose()
      showNotice({ title: `Комп’ютер прив’язано до «${shown.item.name}»`, text: 'З нього продають лише в цьому магазині.' })
    } catch (err) {
      setError(err?.message || 'Не вдалося прив’язати. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={Boolean(point)} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Прив’язати до «{shown?.item.name}»</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {thisDevice().name}: хто б не увійшов, продавати можна буде лише в цьому магазині.
          {from ? ` Зараз він прив’язаний до «${from.name}».` : ''}
        </p>
        {shown?.registrars.length > 1 && (
          <FormField id="bind-registrar" label="Каса">
            {(p) => (
              <Select value={registrarId} onValueChange={setRegistrarId}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Будь-яка каса магазину</SelectItem>
                  {shown.registrars.map((r) => (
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
