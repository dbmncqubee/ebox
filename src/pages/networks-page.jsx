import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { NoAccess } from '@/components/app/app-menu'
import { Button } from '@/components/ui/button'
import { Building2, Plus, Store, Warehouse } from 'lucide-react'


import { AddTile, FolderSection, FolderTile } from '@/components/folder-tile'
import { MessagePage, Page, PageHeader } from '@/components/page'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countInNetwork } from '@/lib/notifications'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { workplaceOf } from '@/lib/workplace'
import { isStaffAccount } from '@/lib/members'
import { soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { networkPath } from '@/lib/routes'
import { homeOf } from '@/lib/settings-menu'
import { TodaySummary } from '@/components/today-summary'
import { shortcutPath } from '@/lib/app-shortcuts'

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

/** Ярлик значка (lib/app-shortcuts.js): одразу на його сторінку; не зрозуміло куди — звичайна «Головна». */
function ShortcutRedirect({ networks, go }) {
  const navigate = useNavigate()
  // уже відкрили (у розробці StrictMode запускає ефект двічі — «Прихід» не має створити дві чернетки)
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    navigate(shortcutPath(networks, go) ?? '/', { replace: true })
  }, [go, networks, navigate])
  return null
}

/**
 * «Головна» — усі мережі людини, коли їх кілька (одна — одразу її перший розділ): «Сьогодні» і плитки мереж, останньою — «Створити
 * мережу». Мережа є завжди, а що в ній — один магазин, один склад чи кілька точок — вирішує власник (рішення 2026-11-25).
 */
export function NetworksPage() {
  const networks = useNetworks()
  const notes = useNotifications()
  const { currentUser } = useAuth()
  const navigate = useNavigate()
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  const go = useSearchParams()[0].get('go')
  const title = 'Головна'

  useEffect(() => {
    document.title = `${title} — EBox`
  }, [title])

  // ярлик значка EBox («Продаж», «Прихід», «Борги» — public/site.webmanifest)
  if (go && networks.length > 0) return <ShortcutRedirect networks={networks} go={go} />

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

  // акаунт працівника (створив власник): свого бізнесу не створює — його мережа приходить із сервера
  const staff = isStaffAccount(currentUser)

  // ще немає жодного місця — лише перші кроки (власник) або пояснення (працівник)
  if (networks.length === 0 && staff) {
    return (
      <MessagePage heading="h2" title="Завантажуємо вашу роботу" description="Мережа, у якій ви працюєте, з’явиться за мить. Не з’являється — перевірте інтернет.">
        <PageHeader title={title} />
      </MessagePage>
    )
  }
  if (networks.length === 0) {
    return (
      // «Створіть мережу» — сторінка-повідомлення: на всю центральну панель, рівно посередині (рішення власника 2026-11-29)
      <MessagePage
        heading="h2"
        title="Створіть мережу"
        description="Назва — і можна працювати. Що в ній — один магазин, один склад чи кілька точок — вирішуєте ви. Працюєте в чужому магазині — відкрийте посилання від власника й створіть пароль."
        actions={
          <Button type="button" onClick={() => setCreatingNetwork(true)}>
            <Plus aria-hidden="true" />
            Створити мережу
          </Button>
        }
      >
        <PageHeader title={title} />
        {createDialog}
      </MessagePage>
    )
  }

  return (
    <Page className="max-w-none">
      <PageHeader title={title} />

      {/* Розділ → розділ 32px (gap-2): сторінка легша, розділи видно одразу */}
      <div className="flex flex-col gap-8">
        {/* «Сьогодні»: виручка кожного магазину і тривоги (рішення власника 2026-11-17: замість плитки «Архів» —
            він є в лівій панелі) */}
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
