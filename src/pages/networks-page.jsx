import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Archive, BarChart3, Building2, Store, Warehouse } from 'lucide-react'


import { isStaff } from '@/lib/staff'
import { AddTile, EditTileButton, FolderGrid, FolderSection, FolderTile } from '@/components/folder-tile'
import { Page, PageHeader } from '@/components/page'
import { NetworkSettingsDialog } from '@/components/networks/network-settings-dialog'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { NETWORK_SETTINGS_RULES } from '@/lib/place-settings-context'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countAt, countInNetwork } from '@/lib/notifications'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { can, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, locationPath, networkPath, reportsPagePath } from '@/lib/routes'
import { useArchive } from '@/hooks/use-archive'
import { SetupChecklist, StepsBlock } from '@/components/setup-checklist'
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
 * Олівець «Редагувати»: у магазину без мережі — «Налаштування магазину» (з вкладками мережі),
 * у мережі — «Налаштування мережі».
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
  // Мережа (чи магазин без мережі), відкрита у вікні налаштувань. Після видалення її немає в списку — вікно закриється саме.
  const [editingId, setEditingId] = useState(null)
  const editingNetwork = networks.find((n) => n.id === editingId)
  const title = 'Головна'
  const archive = useArchive()
  const canReports = networks.some((n) => n.stores.some((s) => can(n, s.id, 'reportsView')))
  // «Почнімо» — для першого власного магазину, поки не пройдено шлях до першого чека
  const firstOwn = networks.find((n) => n.access?.isOwner && n.stores.length > 0)

  useEffect(() => {
    document.title = `${title} — EBox`
  }, [title])

  // мережі окремо, магазини й склади без мережі — кожні у своєму розділі
  const groups = { networks: [], stores: [], warehouses: [] }
  for (const network of networks) groups[soloOf(network)?.kind ?? 'networks'].push(network)

  const canSettingsOf = (network) =>
    network.ownerId === currentUser?.id || NETWORK_SETTINGS_RULES.some((rule) => canNetwork(network, rule))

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
        action={
          (canSettingsOf(network) || canEditLocationIn(network, kind, item.id)) && (
            <EditTileButton label={`Редагувати ${what} «${item.name}»`} onClick={() => setEditingId(network.id)} />
          )
        }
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
      action={
        canSettingsOf(network) && (
          <EditTileButton label={`Редагувати мережу «${network.name}»`} onClick={() => setEditingId(network.id)} />
        )
      }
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

      {/* Розділ → розділ 32px (gap-8): сторінка легша, розділи видно одразу */}
      <div className="flex flex-col gap-8">
        {!staff && firstOwn && <SetupChecklist network={firstOwn} store={firstOwn.stores[0]} />}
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

      <NetworkSettingsDialog
        network={editingNetwork}
        open={Boolean(editingNetwork)}
        onOpenChange={(open) => !open && setEditingId(null)}
      />
    </Page>
  )
}

/**
 * Перші кроки (ще немає жодного місця), по центру до 512px: «Почнімо» → три кроки рядками в блоці (номер у колі 32px →
 * назва й пояснення → дія лише в першого) → «Потрібен склад? Створити склад». Працівник — «Власник ще не дав доступ».
 */
function FirstSteps({ staff, onCreateStore, onCreateWarehouse }) {
  if (staff) {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-2 py-16 text-center">
        <h2 className="text-section">Доступу ще немає</h2>
        <p className="text-sm text-muted-foreground">Власник ще не дав вам доступ до магазину. Щойно дасть — магазин з’явиться тут.</p>
      </div>
    )
  }
  // ті самі п’ять кроків, що й у SetupChecklist; доступний лише перший
  const steps = [
    { key: 'store', title: 'Створіть магазин', text: 'Назва й адреса — і можна працювати', action: { label: 'Створити', icon: Store, onClick: onCreateStore } },
    { key: 'products', title: 'Додайте товари', text: 'Вручну, сканером або з Excel' },
    { key: 'kep', title: 'Завантажте ключ КЕП', text: 'Електронний підпис ФОП — для чеків у податковій' },
    { key: 'cash', title: 'Підключіть касу', text: 'Програмна каса (ПРРО) з податкової для цього магазину' },
    { key: 'sale', title: 'Проведіть перший продаж', text: 'Зміна відкриється сама з першим чеком' },
  ]
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-8">
      <StepsBlock title="Почнімо" progress={`0 з ${steps.length}`} steps={steps} current="store" />
      <p className="text-sm text-muted-foreground">
        Потрібен окремий склад?{' '}
        <Button variant="link" type="button" onClick={onCreateWarehouse}>
          Створити склад
        </Button>
      </p>
    </div>
  )
}
