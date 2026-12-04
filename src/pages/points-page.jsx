import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, MapPin, Pencil, Plus, Store, Warehouse } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { DeleteNetwork, networkEdit, TitleForm } from '@/components/networks/network-actions'
import { useWorkers } from '@/components/networks/point-work'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NetworkHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetwork } from '@/hooks/use-networks'
import { canCreateIn } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networkPath, pointSettingsPath } from '@/lib/routes'
import { canSeeNetworkPage } from '@/lib/settings-menu'
import { smartMatch } from '@/lib/smart-search'
import { registrarsOf } from '@/lib/workplace'
import { ListBox, SettingRow } from '@/components/list-box'
import { cn } from '@/lib/utils'

/**
 * «Магазини й склади» (ліва панель, група «Мережа»; рішення власника 2026-11-26): ЗАВЖДИ таблиця всіх точок, навіть коли магазин один,
 * без вибору «Один магазин / Кілька точок» → «Назва мережі» (власник, «Змінити» — поле тут же) → червоний блок «Видалення».
 * Рядок таблиці — сторінка точки: її назва, адреса й видалення.
 */
export function PointsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)

  useEffect(() => {
    if (network) document.title = `${network.name} — EBox`
  }, [network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeeNetworkPage(network)) return <Navigate to={networkPath(network.id)} replace />

  const owner = Boolean(network.access?.isOwner)
  const counts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS)].filter(Boolean).join(', ')
  return (
    <div className={PAGE}>
      <SettingsHeader
        title="Магазини й склади"
        text={`Мережа «${network.name}» · ${counts || 'ще без магазинів і складів'}. Натисніть рядок, щоб побачити все про точку.`}
        actions={<AddPointButton network={network} />}
      />
      <Blocks
        key={network.id}
        blocks={[
          { title: 'Точки', untitled: true, content: <PointsTable network={network} /> },
          // робочий час (рішення власника 2026-12-01, 2026-12-04): мережі — тут, свій — на сторінці точки; працівники — за графіком
          // свого магазину, інакше — свій у цьому магазині («Працівники» → «Що бачить і може» → «Робочий час»)
          owner && {
            title: 'Робочий час мережі',
            text: 'Коли працюють усі магазини й склади мережі. Магазину з іншим часом — свій графік на його сторінці. Працівники працюють за графіком свого магазину (± 30 хв); кому інакше — «Працівники» → «Що бачить і може» → «Робочий час».',
            content: <NetworkHoursSection network={network} />,
          },
          owner && { title: 'Назва мережі', text: 'Так ваш бізнес називається в меню — для вас і працівників.', content: <NetworkName key={network.id} network={network} /> },
          owner && { title: 'Видалення', danger: true, content: <DeleteNetwork network={network} /> },
        ]}
      />
    </div>
  )
}

/**
 * «Додати магазин чи склад» — головна дія сторінки: помаранчева, у самому верху праворуч від назви (як «Додати товар» у «Товарах»;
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

/** Таблиця точок: пошук (коли їх багато) → назва, адреса, каси, хто сьогодні працює; рядок — сторінка точки. */
function PointsTable({ network }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const workersOf = useWorkers(network)
  const points = useMemo(
    () => ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: `${kind}:${item.id}`, kind, item, registrars: kind === 'stores' ? registrarsOf(network, item.id) : [] }))),
    [network]
  )
  const trimmed = query.trim()
  const shown = trimmed ? points.filter((p) => smartMatch(trimmed, [p.item.name, p.item.address, p.kind === 'stores' ? 'магазин' : 'склад', p.registrars.map((r) => r.name)])) : points
  const searchable = points.length > 6
  return (
    <div className="flex flex-col gap-3">
      {searchable && <SearchField value={query} onChange={setQuery} placeholder="Назва або адреса" label="Пошук магазинів і складів" className="flex items-center gap-2" />}
      {/* таблиця — як усі таблиці програми: пласка, без рамки-картки (власник 2026-12-03: «чому ця таблиця не як скрізь?») */}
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
                    <TableCell className="max-w-80 text-sm whitespace-normal text-muted-foreground @max-[44rem]:hidden">{p.item.address || '—'}</TableCell>
                    <TableCell className="whitespace-normal">
                      {p.kind !== 'stores' ? <span className="text-muted-foreground">—</span> : p.registrars.length ? p.registrars.map((r) => r.name).join(', ') : <Badge variant="outline" className="border-gs-amber text-gs-amber-fg">Немає каси</Badge>}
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

/** Назва мережі рядком і «Змінити»: поле з «Зберегти» / «Скасувати» з’являється тут же. */
function NetworkName({ network }) {
  const [editing, setEditing] = useState(false)
  const edit = networkEdit(network)
  // рядок у рамці (будова «Рядки», 2026-12-03): назва → «Змінити» праворуч; поле з «Зберегти» / «Скасувати» — у тій самій рамці
  return (
    <ListBox>
      {editing ? (
        <div className="p-3">
          <TitleForm edit={edit} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <SettingRow
          label={network.name}
          inline
          control={
            <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Змінити
            </Button>
          }
        />
      )}
    </ListBox>
  )
}
