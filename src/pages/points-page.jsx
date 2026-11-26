import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Building2, ChevronRight, MapPin, Plus, Store, Warehouse } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { DeleteNetwork, networkEdit } from '@/components/networks/network-actions'
import { useWorkers } from '@/components/networks/point-work'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { Segmented } from '@/components/segmented'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetwork } from '@/hooks/use-networks'
import { canCreateIn, locationTotal, setNetworkMode, soloOf } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networkPath, pointSettingsPath } from '@/lib/routes'
import { canSeeNetworkPage } from '@/lib/settings-menu'
import { smartMatch } from '@/lib/smart-search'
import { registrarsOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/**
 * Сторінка мережі (ліва панель, група «Мережа», перший пункт — назва мережі; рішення власника 2026-11-26, варіант «В»): назва й «✎» →
 * «Магазини й склади» (таблиця: адреса, каси, хто сьогодні працює; натиснули — сторінка точки) → «Скільки у вас точок» (поки точка одна)
 * → червоний блок «Видалення». Окремий магазин чи склад — та сама сторінка: «✎» міняє ще його назву й адресу.
 */
export function PointsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)

  useEffect(() => {
    if (network) document.title = `${network.name} — EBox`
  }, [network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeeNetworkPage(network)) return <Navigate to={networkPath(network.id)} replace />

  const solo = soloOf(network)
  const owner = Boolean(network.access?.isOwner)
  const counts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS)].filter(Boolean).join(', ')
  const text = solo ? [solo.kind === 'stores' ? 'Магазин' : 'Склад', solo.item.address || 'адресу не вказано'].join(' · ') : `Мережа · ${counts || 'ще без магазинів і складів'}`
  return (
    <div className={PAGE}>
      <SettingsHeader key={`head:${network.id}`} title={network.name} text={text} edit={networkEdit(network)} />
      <Blocks
        key={network.id}
        blocks={[
          !solo && { title: 'Магазини й склади', content: <PointsTable network={network} /> },
          owner && locationTotal(network) === 1 && { title: 'Скільки у вас точок', content: <PointsMode network={network} /> },
          owner && { title: 'Видалення', danger: true, content: <DeleteNetwork network={network} /> },
        ]}
      />
    </div>
  )
}

/** Таблиця точок: пошук (коли їх багато) і «Додати» → назва, адреса, каси, хто сьогодні працює; рядок — сторінка точки. */
function PointsTable({ network }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const openCreate = useCreatePlace()
  const workersOf = useWorkers(network)
  const points = useMemo(
    () => ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: `${kind}:${item.id}`, kind, item, registrars: kind === 'stores' ? registrarsOf(network, item.id) : [] }))),
    [network]
  )
  const trimmed = query.trim()
  const shown = trimmed ? points.filter((p) => smartMatch(trimmed, [p.item.name, p.item.address, p.kind === 'stores' ? 'магазин' : 'склад', p.registrars.map((r) => r.name)])) : points
  const creatable = ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind))
  const searchable = points.length > 6
  return (
    <div className="flex flex-col gap-3">
      {(searchable || creatable.length > 0) && (
        <div className="flex flex-wrap items-center gap-3">
          {searchable && <SearchField value={query} onChange={setQuery} placeholder="Назва або адреса" label="Пошук магазинів і складів" className="flex min-w-64 flex-1 items-center gap-2" />}
          {creatable.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant={searchable ? 'default' : 'secondary'}>
                  <Plus aria-hidden="true" />
                  Додати магазин чи склад
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" align="start" className="w-52">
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
      )}
      <div className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Назва</TableHead>
              <TableHead className="@max-[44rem]:hidden">Адреса</TableHead>
              <TableHead>Каси</TableHead>
              <TableHead className="@max-[34rem]:hidden">Сьогодні працюють</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Відкрити</span>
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
                    <TableCell className="w-10">
                      <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

/** Точка одна: «Один магазин» (меню одразу про нього, вибирати нічого) чи «Кілька точок» (можна додати ще). */
function PointsMode({ network }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const solo = soloOf(network)
  const only = network.stores.length ? 'stores' : 'warehouses'
  const one = only === 'stores' ? 'Один магазин' : 'Один склад'
  const change = async (value) => {
    setBusy(true)
    setError('')
    try {
      await setNetworkMode(network.id, value === 'many')
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Segmented
        label="Скільки у вас точок"
        disabled={busy}
        className="max-w-md"
        options={[
          { value: 'one', label: one, icon: only === 'stores' ? Store : Warehouse },
          { value: 'many', label: 'Кілька точок', icon: Building2 },
        ]}
        value={solo ? 'one' : 'many'}
        onChange={change}
      />
      <p className="text-xs text-muted-foreground">{solo ? 'Меню одразу про цю точку, вибирати нічого не треба. «Кілька точок» — щоб додати ще магазин чи склад.' : `«${one}» — меню буде одразу про цю точку, без вибору.`}</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
