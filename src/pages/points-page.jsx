import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Building2, ChevronRight, MapPin, Plus, Store, Warehouse } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { PointActionsMenu, pointActionsOf } from '@/components/networks/network-actions'
import { useWorkers } from '@/components/networks/point-work'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { Segmented } from '@/components/segmented'
import { StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetwork } from '@/hooks/use-networks'
import { canSeePoints } from '@/lib/menu'
import { canCreateIn, locationTotal, setNetworkMode, soloOf } from '@/lib/networks'
import { networkPath, pointSettingsPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { registrarsOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/**
 * «Магазини й склади» (ліва панель, група «Мережа»): таблиця — точка, адреса, каси, хто сьогодні працює, «⋯» (змінити назву чи адресу,
 * видалити). Натиснули рядок — сторінка точки з усім (pages/settings-page). Бачать власник і ті, хто налаштовує точки чи каси мережі.
 * Точка одна — власник може повернути «Один магазин / склад» (меню одразу про неї).
 */
export function PointsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const openCreate = useCreatePlace()
  const workersOf = useWorkers(network)

  useEffect(() => {
    if (network) document.title = `Магазини й склади · ${network.name} — EBox`
  }, [network])

  const points = useMemo(
    () => (network ? ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: `${kind}:${item.id}`, kind, item, registrars: kind === 'stores' ? registrarsOf(network, item.id) : [] }))) : []),
    [network]
  )
  if (!network) return <NotFound title="Мережу не знайдено" />
  if (soloOf(network) || !canSeePoints(network)) return <Navigate to={networkPath(network.id)} replace />

  const trimmed = query.trim()
  const shown = trimmed ? points.filter((p) => smartMatch(trimmed, [p.item.name, p.item.address, p.kind === 'stores' ? 'магазин' : 'склад', p.registrars.map((r) => r.name)])) : points
  const creatable = ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind))
  const only = network.access?.isOwner && locationTotal(network) === 1 ? (network.stores.length ? 'stores' : 'warehouses') : null
  const withActions = points.some((p) => pointActionsOf(network, p.item).rename || pointActionsOf(network, p.item).remove)

  return (
    <StoreLayout>
      <SettingsHeader title="Магазини й склади" text="Натисніть магазин чи склад, щоб побачити все про нього. Змінити назву чи видалити — «⋯» у рядку." />
      {only && <OnePoint network={network} only={only} />}
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="Назва або адреса" label="Пошук магазинів і складів" className="flex min-w-64 flex-1 items-center gap-2" />
        {creatable.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button">
                <Plus aria-hidden="true" />
                Додати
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

      <div className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Назва</TableHead>
              <TableHead className="@max-[44rem]:hidden">Адреса</TableHead>
              <TableHead>Каси</TableHead>
              <TableHead className="@max-[34rem]:hidden">Сьогодні працюють</TableHead>
              <TableHead className={withActions ? 'w-20' : 'w-10'}>
                <span className="sr-only">Дії</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={5} icon={MapPin} title={points.length === 0 ? 'Магазинів і складів поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((p) => {
                const Icon = p.kind === 'stores' ? Store : Warehouse
                const names = [...new Set(workersOf(p.item.id).map((w) => w.name))]
                const open = () => navigate(pointSettingsPath(network.id, p.kind, p.item.id))
                return (
                  <TableRow
                    key={p.key}
                    tabIndex={0}
                    aria-label={`${p.item.name} — відкрити`}
                    onClick={open}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        open()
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
                    <TableCell className={cn('whitespace-normal @max-[34rem]:hidden', !names.length && 'text-muted-foreground')}>{names.join(', ') || '—'}</TableCell>
                    <TableCell className={withActions ? 'w-20' : 'w-10'}>
                      <span className="flex items-center justify-end gap-1">
                        <PointActionsMenu network={network} kind={p.kind} item={p.item} className="size-8" />
                        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      </span>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </StoreLayout>
  )
}

/** Точка в мережі одна: «Один магазин» (меню одразу про нього, вибирати нічого) чи «Кілька точок». */
function OnePoint({ network, only }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = async (value) => {
    if (value === 'many') return
    setBusy(true)
    setError('')
    try {
      await setNetworkMode(network.id, false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Segmented
        showLabel
        label="Скільки у вас точок"
        disabled={busy}
        options={[
          { value: 'one', label: only === 'stores' ? 'Один магазин' : 'Один склад', icon: only === 'stores' ? Store : Warehouse },
          { value: 'many', label: 'Кілька точок', icon: Building2 },
        ]}
        value="many"
        onChange={change}
      />
      <p className="text-xs text-muted-foreground">Поки точка одна, можна вибрати «{only === 'stores' ? 'Один магазин' : 'Один склад'}»: меню буде одразу про неї, а цей список зникне.</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
