import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Package, Settings2, Store, Truck, Users, Wallet, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { AddTile, EditTileButton, FolderSection, FolderTile } from '@/components/folder-tile'
import { NotFound } from '@/components/not-found'
import { Page, PageHeader } from '@/components/page'
import {
  CreateStoreDialog,
  CreateWarehouseDialog,
} from '@/components/networks/location-dialogs'
import { canOpenNetworkSettings, usePlaceSettings, usePointSettings } from '@/lib/place-settings-context'
import { useNetwork } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countAt } from '@/lib/notifications'
import { can, canCreateIn, canEditLocationIn, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { customersPath, financePath, locationPath, networkProductsPath, storePath, suppliersPath, warehousePath } from '@/lib/routes'
import { canSeeCustomers } from '@/lib/customers'
import { canFinance } from '@/lib/finance'
import { canSuppliers } from '@/lib/suppliers'

/**
 * Страница торговой сети: магазины и склады в виде папок.
 * Плитка «Додати…» — если можно создавать (владелец или право участника),
 * карандаш «Редагувати» — у папок, которые можно настраивать (владелец или доступ edit).
 * Участник видит только магазины и склады, к которым ему дали доступ.
 */
export function NetworkPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const notes = useNotifications()
  // Окно создания: 'stores' | 'warehouses' | null
  const [creating, setCreating] = useState(null)
  // налаштування мережі й точок — одне вікно на всю програму (PlaceSettingsProvider)
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()

  useEffect(() => {
    if (network) document.title = `${network.name} — EBox`
  }, [network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  // мережа з однієї точки — це просто магазин / склад: одразу його сторінка
  const solo = soloOf(network)
  if (solo) return <Navigate to={locationPath(network.id, solo.kind, solo.item.id)} replace />

  // Владелец может всё; участник — то, что разрешено в «Права учасника»:
  // создавать магазины / склады и настраивать лишь выбранные (доступ edit).
  const isOwner = network.access.isOwner
  const canCreateStores = canCreateIn(network, 'stores')
  const canCreateWarehouses = canCreateIn(network, 'warehouses')
  const canEdit = (kind, id) => canEditLocationIn(network, kind, id)

  const closeCreate = (open) => !open && setCreating(null)

  // «Товари» мережі — якщо хоч в одній точці можна бачити товари
  const canNetworkProducts = ['stores', 'warehouses'].some((k) => network[k].some((x) => can(network, x.id, 'productsView')))
  return (
    <Page className="max-w-none">
      <PageHeader title={network.name} />

      {/* Розділ → розділ 32px (gap-2) */}
      <div className="flex flex-col gap-8">
        {/* як «Налаштування магазину» на сторінці точки: спільне для всіх точок мережі */}
        {canOpenNetworkSettings(network) && (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => openPlace(network.id)}>
              <Settings2 aria-hidden="true" />
              Налаштування мережі
            </Button>
          </div>
        )}
        {/* спільне для всієї мережі: «Товари» (товар один на мережу, рішення власника 2026-11-20) і база покупців */}
        {(canNetworkProducts || canSeeCustomers(network) || canSuppliers(network) || canFinance(network)) && (
          <FolderSection title="Мережа">
            {canNetworkProducts && <FolderTile to={networkProductsPath(network.id)} title="Товари" description="Каталог мережі й залишки в точках" icon={Package} />}
            {canSeeCustomers(network) && <FolderTile to={customersPath(network.id)} title="Покупці" description="Бонуси, знижки й покупки" icon={Users} />}
            {canSuppliers(network) && <FolderTile to={suppliersPath(network.id)} title="Постачальники" description="Борги, оплати й приходи" icon={Truck} />}
            {canFinance(network) && <FolderTile to={financePath(network.id)} title="Фінанси" description="Витрати й чистий прибуток" icon={Wallet} />}
          </FolderSection>
        )}
        {/* розділ без точок і без права створювати — не показуємо */}
        {(canCreateStores || network.stores.length > 0) && (
        <FolderSection title="Магазини">
          {canCreateStores && (
            <AddTile
              key="add"
              title="Додати магазин"
              onClick={() => setCreating('stores')}
            />
          )}
          {network.stores.map((store) => (
            <FolderTile
              key={store.id}
              to={storePath(network.id, store.id)}
              icon={Store}
              title={store.name}
              description={store.address}
              warning={storeCashState(network, store.id) === 'none' ? 'Немає каси' : null}
              count={countAt(notes, store.id)}
              action={
                canEdit('stores', store.id) && (
                  <EditTileButton
                    label={`Редагувати магазин «${store.name}»`}
                    onClick={() => openPoint(network.id, 'stores', store.id)}
                  />
                )
              }
            />
          ))}
        </FolderSection>
        )}

        {(canCreateWarehouses || network.warehouses.length > 0) && (
        <FolderSection title="Склади">
          {canCreateWarehouses && (
            <AddTile
              key="add"
              title="Додати склад"
              onClick={() => setCreating('warehouses')}
            />
          )}
          {network.warehouses.map((warehouse) => (
            <FolderTile
              key={warehouse.id}
              to={warehousePath(network.id, warehouse.id)}
              icon={Warehouse}
              title={warehouse.name}
              description={warehouse.address}
              count={countAt(notes, warehouse.id)}
              action={
                canEdit('warehouses', warehouse.id) && (
                  <EditTileButton
                    label={`Редагувати склад «${warehouse.name}»`}
                    onClick={() => openPoint(network.id, 'warehouses', warehouse.id)}
                  />
                )
              }
            />
          ))}
        </FolderSection>
        )}
      </div>

      {/* Окна создания и настроек — у владельца и у участников с нужными правами */}
      {(isOwner || canCreateStores || canCreateWarehouses) && (
        <>
          <CreateStoreDialog
            network={network}
            open={creating === 'stores'}
            onOpenChange={closeCreate}
          />
          <CreateWarehouseDialog
            network={network}
            open={creating === 'warehouses'}
            onOpenChange={closeCreate}
          />
        </>
      )}
    </Page>
  )
}
