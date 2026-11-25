import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { NoAccess } from '@/components/app/app-menu'
import { Button } from '@/components/ui/button'
import { Archive, BarChart3, Building2, Store, Warehouse } from 'lucide-react'


import { isStaff } from '@/lib/staff'
import { AddTile, FolderGrid, FolderSection, FolderTile } from '@/components/folder-tile'
import { Page, PageHeader } from '@/components/page'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countAt, countInNetwork } from '@/lib/notifications'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { landingOf } from '@/lib/menu'
import { workplaceOf } from '@/lib/workplace'
import { soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, locationPath, networkPath } from '@/lib/routes'
import { useArchive } from '@/hooks/use-archive'
import { TodaySummary } from '@/components/today-summary'

/** Правила мережі, з якими учасник бачить налаштування мережі (лише свої вкладки). */

function summary(network, isOwner) {
  const stores = network.stores.length
  const warehouses = network.warehouses.length
  return [
    !isOwner && 'Ви учасник',
    stores > 0 ? plural(stores, STORE_FORMS) : 'без магазинів',
    warehouses > 0 ? plural(warehouses, WAREHOUSE_FORMS) : 'без складів',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** «1 магазин · 2 склади» — що лежить в архіві. */
function archiveSummary(archive) {
  const stores = archive.filter((e) => e.kind === 'stores').length
  const warehouses = archive.length - stores
  return [stores > 0 && plural(stores, STORE_FORMS), warehouses > 0 && plural(warehouses, WAREHOUSE_FORMS)]
    .filter(Boolean)
    .join(' · ') || 'Порожньо'
}

/**
 * «Головна» (відкривається при запуску) — усі точки й мережі:
 * далі розділи через 16px: «Мережі» («Створити мережу» —
 * порожня мережа з назвою, одразу її сторінка — і мережі),
 * «Магазини» («Створити магазин» і магазини без мережі), «Склади» («Створити склад» і склади без мережі).
 * Магазин чи склад без мережі веде одразу на сторінку точки. Вгорі — папки «Звіти» (усі бізнеси, декларація ФОП)
 * і «Архів» (магазини й склади, перенесені в архів).
 * Налаштування місць — лише шестернею в лівій панелі (олівців на плитках немає — рішення власника 2026-11-21).
 */
export function NetworksPage() {
  const networks = useNetworks()
  const notes = useNotifications()
  const { currentUser } = useAuth()
  const openCreate = useCreatePlace()
  // працівник власника не створює своїх мереж і точок
  const staff = isStaff(useAuth().currentUser)
  const navigate = useNavigate()
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  const title = 'Головна'
  const archive = useArchive()

  useEffect(() => {
    document.title = `${title} — EBox`
  }, [title])

  // один-єдиний бізнес — одразу його перший розділ (рішення власника 2026-11-25); розділів немає — «Доступу ще немає»
  if (networks.length === 1) {
    const to = landingOf(networks[0], workplaceOf(networks[0]).storeId)
    return to ? <Navigate to={to} replace /> : <NoAccess />
  }

  // мережі окремо, магазини й склади без мережі — кожні у своєму розділі
  const groups = { networks: [], stores: [], warehouses: [] }
  for (const network of networks) groups[soloOf(network)?.kind ?? 'networks'].push(network)

  const placeTile = (network) => {
    const isOwner = network.ownerId === currentUser?.id
    const { kind, item } = soloOf(network)
    const what = kind === 'stores' ? 'магазин' : 'склад'
    return (
      <FolderTile
        key={network.id}
        to={locationPath(network.id, kind, item.id)}
        icon={kind === 'stores' ? Store : Warehouse}
        title={item.name}
        description={[!isOwner && 'Ви учасник', item.address].filter(Boolean).join(' · ')}
        warning={kind === 'stores' && storeCashState(network, item.id) === 'none' ? 'Немає каси' : null}
        count={countAt(notes, item.id)}
      />
    )
  }

  const networkTile = (network) => (
    <FolderTile
      key={network.id}
      to={networkPath(network.id)}
      icon={Building2}
      title={network.name}
      count={countInNetwork(notes, network.id)}
      description={summary(network, network.ownerId === currentUser?.id)}
    />
  )

  // ще немає жодного місця — лише перші кроки (власник) або пояснення (працівник)
  if (networks.length === 0) {
    return (
      <Page>
        <PageHeader title={title} />
        <FirstSteps staff={staff} onCreateStore={() => openCreate('stores')} onCreateWarehouse={() => openCreate('warehouses')} />
      </Page>
    )
  }

  return (
    <Page className="max-w-none">
      <PageHeader title={title} />

      {/* Розділ → розділ 32px (gap-2): сторінка легша, розділи видно одразу */}
      <div className="flex flex-col gap-8">
        {/* «Сьогодні»: виручка кожного магазину і тривоги (рішення власника 2026-11-17: замість плиток «Звіти» й «Архів» —
            вони є в лівій панелі) */}
        <TodaySummary places={networks.flatMap((network) => network.stores.map((store) => ({ network, store })))} />

        {/* спершу свої місця, «Створити…» — останньою плиткою; розділу «Мережі» немає, поки мереж немає (створити — «+» у лівій панелі) */}
        {groups.networks.length > 0 && (
        <FolderSection title="Мережі">
          {groups.networks.map(networkTile)}
          {!staff && <AddTile key="add-network" title="Створити мережу" onClick={() => setCreatingNetwork(true)} />}
        </FolderSection>
        )}
        {(!staff || groups.stores.length > 0) && (
        <FolderSection title="Магазини">
          {groups.stores.map(placeTile)}
          {!staff && <AddTile key="add-store" title="Створити магазин" onClick={() => openCreate('stores')} />}
        </FolderSection>
        )}
        {(!staff || groups.warehouses.length > 0) && (
        <FolderSection title="Склади">
          {groups.warehouses.map(placeTile)}
          {!staff && <AddTile key="add-warehouse" title="Створити склад" onClick={() => openCreate('warehouses')} />}
        </FolderSection>
        )}
      </div>

      <CreateNetworkDialog
        open={creatingNetwork}
        onOpenChange={setCreatingNetwork}
        onCreated={({ network }) => navigate(networkPath(network.id))}
      />
    </Page>
  )
}

/**
 * Ще немає жодного місця: «Створіть перший магазин» і дві кнопки — магазин або склад (покрокових підказок «Почнімо» немає —
 * рішення власника 2026-11-23). Працівник — «Власник ще не дав доступ».
 */
function FirstSteps({ staff, onCreateStore, onCreateWarehouse }) {
  if (staff) {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-2 py-16 text-center">
        <h2 className="text-xl leading-tight font-semibold tracking-tight">Доступу ще немає</h2>
        <p className="text-sm text-muted-foreground">Власник ще не дав вам доступ до магазину. Щойно дасть — магазин з’явиться тут.</p>
      </div>
    )
  }
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-3 py-16 text-center">
      <h2 className="text-xl leading-tight font-semibold tracking-tight">Створіть перший магазин</h2>
      <p className="text-sm text-muted-foreground">Назва й адреса — і можна працювати. Окремий склад теж можна створити.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button type="button" onClick={onCreateStore}>
          <Store aria-hidden="true" />
          Створити магазин
        </Button>
        <Button type="button" variant="secondary" onClick={onCreateWarehouse}>
          <Warehouse aria-hidden="true" />
          Створити склад
        </Button>
      </div>
    </div>
  )
}
