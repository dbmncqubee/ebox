import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Store, Users, Warehouse } from 'lucide-react'

import { AddTile, EditTileButton, FolderSection, FolderTile } from '@/components/folder-tile'
import { NotFound } from '@/components/not-found'
import { Page, PageHeader } from '@/components/page'
import {
  CreateStoreDialog,
  CreateWarehouseDialog,
  StoreSettingsDialog,
  WarehouseSettingsDialog,
} from '@/components/networks/location-dialogs'
import { useNetwork } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countAt } from '@/lib/notifications'
import { canCreateIn, canEditLocationIn, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { customersPath, locationPath, storePath, warehousePath } from '@/lib/routes'
import { canSeeCustomers } from '@/lib/customers'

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
  // Окно настроек: { kind, id } | null
  const [editing, setEditing] = useState(null)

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

  // После удаления элемента его нет в списке — окно настроек закроется само.
  const editingStore =
    editing?.kind === 'stores' ? network.stores.find((s) => s.id === editing.id) : undefined
  const editingWarehouse =
    editing?.kind === 'warehouses' ? network.warehouses.find((w) => w.id === editing.id) : undefined
  const closeSettings = (open) => !open && setEditing(null)
  const closeCreate = (open) => !open && setCreating(null)

  return (
    <Page className="max-w-none">
      {/* Перейменування та видалення мережі — у вікні налаштувань на сторінці «Торгові мережі» */}
      <PageHeader title={network.name} />

      {/* Розділ → розділ 32px (gap-4) */}
      <div className="flex flex-col gap-4">
        {/* база покупців — своя в кожної мережі (спільна для всіх її магазинів) */}
        {canSeeCustomers(network) && (
          <FolderSection title="Мережа">
            <FolderTile to={customersPath(network.id)} title="Покупці" description="Бонуси, знижки й покупки" icon={Users} />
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
                    onClick={() => setEditing({ kind: 'stores', id: store.id })}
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
                    onClick={() => setEditing({ kind: 'warehouses', id: warehouse.id })}
                  />
                )
              }
            />
          ))}
        </FolderSection>
        )}
      </div>

      {/* Окна создания и настроек — у владельца и у участников с нужными правами */}
      {(isOwner ||
        canCreateStores ||
        canCreateWarehouses ||
        network.stores.some((s) => canEdit('stores', s.id)) ||
        network.warehouses.some((w) => canEdit('warehouses', w.id))) && (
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
          <StoreSettingsDialog
            network={network}
            item={editingStore}
            open={Boolean(editingStore)}
            onOpenChange={closeSettings}
          />
          <WarehouseSettingsDialog
            network={network}
            item={editingWarehouse}
            open={Boolean(editingWarehouse)}
            onOpenChange={closeSettings}
          />
        </>
      )}
    </Page>
  )
}
