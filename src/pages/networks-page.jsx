import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { NoAccess } from '@/components/app/app-menu'
import { Button } from '@/components/ui/button'
import { Building2, Plus, Store, Warehouse } from 'lucide-react'


import { isStaff } from '@/lib/staff'
import { AddTile, FolderSection, FolderTile } from '@/components/folder-tile'
import { Page, PageHeader } from '@/components/page'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countInNetwork } from '@/lib/notifications'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { workplaceOf } from '@/lib/workplace'
import { soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { networkPath } from '@/lib/routes'
import { homeOf } from '@/lib/settings-menu'
import { TodaySummary } from '@/components/today-summary'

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

/**
 * «Головна» — усі мережі людини, коли їх кілька (одна — одразу її перший розділ): «Сьогодні» і плитки мереж, останньою — «Створити
 * мережу». Мережа є завжди, а що в ній — один магазин, один склад чи кілька точок — вирішує власник (рішення 2026-11-25).
 */
export function NetworksPage() {
  const networks = useNetworks()
  const notes = useNotifications()
  const { currentUser } = useAuth()
  // працівник власника не створює своїх мереж і точок
  const staff = isStaff(useAuth().currentUser)
  const navigate = useNavigate()
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  const title = 'Головна'

  useEffect(() => {
    document.title = `${title} — EBox`
  }, [title])

  // один-єдиний бізнес — одразу його перший розділ (рішення власника 2026-11-25); розділів немає — «Доступу ще немає»
  if (networks.length === 1) {
    const to = homeOf(networks[0], workplaceOf(networks[0]).storeId)
    return to ? <Navigate to={to} replace /> : <NoAccess />
  }

  const networkTile = (network) => {
    const solo = soloOf(network)
    const isOwner = network.ownerId === currentUser?.id
    return (
      <FolderTile
        key={network.id}
        to={networkPath(network.id)}
        icon={!solo ? Building2 : solo.kind === 'stores' ? Store : Warehouse}
        title={network.name}
        count={countInNetwork(notes, network.id)}
        warning={solo?.kind === 'stores' && storeCashState(network, solo.item.id) === 'none' ? 'Немає каси' : null}
        description={solo ? [!isOwner && 'Ви учасник', solo.kind === 'stores' ? 'Один магазин' : 'Один склад', solo.item.address].filter(Boolean).join(' · ') : summary(network, isOwner)}
      />
    )
  }
  const createDialog = <CreateNetworkDialog open={creatingNetwork} onOpenChange={setCreatingNetwork} onCreated={({ network }) => navigate(networkPath(network.id))} />

  // ще немає жодного місця — лише перші кроки (власник) або пояснення (працівник)
  if (networks.length === 0) {
    return (
      <Page>
        <PageHeader title={title} />
        <FirstSteps staff={staff} onCreate={() => setCreatingNetwork(true)} />
        {createDialog}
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

        <FolderSection title="Мережі">
          {networks.map(networkTile)}
          {!staff && <AddTile key="add-network" title="Створити мережу" onClick={() => setCreatingNetwork(true)} />}
        </FolderSection>
      </div>
      {createDialog}
    </Page>
  )
}

/**
 * Ще немає жодної мережі: «Створіть мережу» (покрокових підказок «Почнімо» немає — рішення власника 2026-11-23).
 * Працівник — «Власник ще не дав доступ».
 */
function FirstSteps({ staff, onCreate }) {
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
      <h2 className="text-xl leading-tight font-semibold tracking-tight">Створіть мережу</h2>
      <p className="text-sm text-muted-foreground">Назва — і можна працювати. Що в ній — один магазин, один склад чи кілька точок — вирішуєте ви.</p>
      <Button type="button" onClick={onCreate}>
        <Plus aria-hidden="true" />
        Створити мережу
      </Button>
    </div>
  )
}
