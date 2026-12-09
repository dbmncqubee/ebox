import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { Building2, ChevronDown, ChevronRight, MapPin, Plus, Store, Warehouse } from 'lucide-react'

import { EmptyState } from '@/components/empty-state'
import { DeleteNetwork, networkEdit } from '@/components/networks/network-actions'
import { kasaStatus, SummaryList, SummaryRow } from '@/components/networks/point-page'
import { useWorkers } from '@/components/networks/point-work'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NetworkHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { SearchField } from '@/components/store/store-header'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetwork } from '@/hooks/use-networks'
import { canCreateIn } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networkPath, networkSettingsPath, pointSettingsPath, pointsPath } from '@/lib/routes'
import { canSeeNetworkPage } from '@/lib/settings-menu'
import { smartMatch } from '@/lib/smart-search'
import { daysOf, hoursSummary } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

const ROOT = 'Магазини й склади'

/**
 * «Магазини й склади» (ліва панель, група «Мережа») — «Зведення → подробиці» (варіант B; власник 2026-12-09): точки рядками
 * (назва й адреса → стан каси й хто сьогодні працює → ›; натиск — сторінка точки), під ними — рядок «Мережа» (лише власник) →
 * сторінка мережі: назва ✎, робочий час мережі, видалення. Головна дія — «Додати магазин чи склад» угорі праворуч.
 */
export function PointsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)

  useEffect(() => {
    if (network) document.title = `${ROOT} · ${network.name} — EBox`
  }, [network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeeNetworkPage(network)) return <Navigate to={networkPath(network.id)} replace />

  const owner = Boolean(network.access?.isOwner)
  const counts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS)].filter(Boolean).join(', ')
  const days = daysOf(network.hours)
  return (
    <div className={PAGE}>
      <SettingsHeader title={ROOT} text={`${network.name} · ${counts || 'ще без магазинів і складів'}`} actions={<AddPointButton network={network} />} />
      <Blocks
        key={network.id}
        blocks={[
          { title: 'Точки', untitled: true, content: <PointsList network={network} /> },
          owner && {
            title: 'Мережа',
            content: (
              <SummaryList label="Мережа">
                <SummaryRow icon={Building2} title={network.name} status={`Робочий час: ${days ? hoursSummary(days) : 'цілодобово'}`} to={networkSettingsPath(network.id)} />
              </SummaryList>
            ),
          },
        ]}
      />
    </div>
  )
}

/**
 * «Додати магазин чи склад» — головна дія сторінки: акцентна, у самому верху праворуч від назви (як «Додати товар» у «Товарах»;
 * рішення власника 2026-11-29) → меню «Магазин» / «Склад» (лише те, що можна створити).
 */
function AddPointButton({ network }) {
  const openCreate = useCreatePlace()
  const creatable = ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind))
  if (!creatable.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button">
          <Plus aria-hidden="true" />
          {/* телефон — коротко, щоб назва сторінки поруч не обрізалась (як «Додати товар» → «Додати») */}
          <span className="sm:hidden">Додати</span>
          <span className="max-sm:hidden">Додати магазин чи склад</span>
          <ChevronDown aria-hidden="true" />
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
  )
}

/**
 * Точки рядками (пошук — коли їх більше 6): значок → назва й адреса → праворуч стан каси й хто сьогодні працює → ›.
 * Вузько (<34rem) — стан третім рядком під адресою. Жовтим — лише «Немає каси».
 */
function PointsList({ network }) {
  const [query, setQuery] = useState('')
  const workersOf = useWorkers(network)
  const points = useMemo(() => ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: `${kind}:${item.id}`, kind, item }))), [network])
  const trimmed = query.trim()
  const shown = trimmed ? points.filter((p) => smartMatch(trimmed, [p.item.name, p.item.address, p.kind === 'stores' ? 'магазин' : 'склад'])) : points
  return (
    <div className="flex flex-col gap-3">
      {points.length > 6 && <SearchField value={query} onChange={setQuery} placeholder="Назва або адреса" label="Пошук магазинів і складів" className="flex items-center gap-2" />}
      {shown.length === 0 ? (
        <EmptyState icon={MapPin} plain title={points.length === 0 ? 'Магазинів і складів поки немає' : 'Нічого не знайдено'} />
      ) : (
        <ul aria-label={ROOT} className="@container flex flex-col divide-y divide-gs-line border-y border-gs-line">
          {shown.map(({ key, kind, item }) => {
            const Icon = kind === 'stores' ? Store : Warehouse
            const kasa = kind === 'stores' ? kasaStatus(network, item) : null
            const names = [...new Set(workersOf(item.id).map((w) => w.name))]
            const today = names.length ? `Працюють: ${names.join(', ')}` : ''
            const kasaText = kasa ? (kasa.short ?? kasa.text) : ''
            const warn = Boolean(kasa) && !kasa.short
            const state = [kasaText, today].filter(Boolean).join(' · ')
            return (
              <li key={key}>
                <Link
                  to={pointSettingsPath(network.id, kind, item.id)}
                  className="flex min-h-16 w-full items-center gap-3 px-3 py-3 outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                >
                  <Icon aria-hidden="true" className="size-5 shrink-0 self-start text-muted-foreground @[34rem]:self-center" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-medium [overflow-wrap:anywhere]">{item.name}</span>
                    <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.address || 'Без адреси'}</span>
                    {state && <span className={cn('text-xs @[34rem]:hidden', warn ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{state}</span>}
                  </span>
                  <span className="hidden w-64 shrink-0 flex-col gap-0.5 text-right @[34rem]:flex">
                    {kasaText && <span className={cn('truncate text-xs', warn ? 'text-gs-amber-fg' : 'text-gs-1000')}>{kasaText}</span>}
                    {today && <span className="truncate text-xs text-muted-foreground">{today}</span>}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/**
 * Сторінка мережі (з рядка «Мережа»; лише власник): шлях «Магазини й склади › Квітка» → назва мережі ✎ → «Робочий час мережі» →
 * червоне «Видалення». Свій графік магазину — на його сторінці; працівники — за графіком свого магазину (рішення власника 2026-12-04).
 */
export function NetworkSettingsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)

  useEffect(() => {
    if (network) document.title = `${network.name} · ${ROOT} — EBox`
  }, [network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeeNetworkPage(network)) return <Navigate to={networkPath(network.id)} replace />
  if (!network.access?.isOwner) return <Navigate to={pointsPath(network.id)} replace />
  return (
    <div className={PAGE}>
      <SettingsHeader key={`head:${network.id}`} title={network.name} edit={networkEdit(network)} crumbs={[{ label: ROOT, to: pointsPath(network.id) }, { label: network.name }]} />
      <Blocks
        key={network.id}
        blocks={[
          { title: 'Робочий час мережі', content: <NetworkHoursSection network={network} /> },
          { title: 'Видалення', danger: true, content: <DeleteNetwork network={network} /> },
        ]}
      />
    </div>
  )
}
