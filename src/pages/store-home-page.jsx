import { useEffect, useState } from 'react'
import { ClipboardList, Package, Receipt, Settings2, ShoppingCart, Users } from 'lucide-react'
import { useParams } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { FolderGrid, FolderTile } from '@/components/folder-tile'
import { NotFound } from '@/components/not-found'
import { Page, PageHeader } from '@/components/page'
import { SetupChecklist } from '@/components/setup-checklist'
import { TodaySummary } from '@/components/today-summary'
import { StoreSettingsDialog, WarehouseSettingsDialog } from '@/components/networks/location-dialogs'
import { usePlaceSettings } from '@/components/networks/place-settings-provider'
import { useNetwork } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { countAt } from '@/lib/notifications'
import { can, canAny, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import { NETWORK_SETTINGS_RULES } from '@/lib/place-settings-context'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { customersPath, locationProductsPath, locationStockPath, receiptsPath, salePath } from '@/lib/routes'
import { canSeeCustomers } from '@/lib/customers'

/**
 * Сторінка точки — її розділи папками в ТОМУ Ж порядку, що й у лівій панелі: Каса, Чеки, (Покупці — окремий магазин), Товари, Облік.
 * Угорі праворуч — «Налаштування магазину» (складу): точка без мережі — вікно з вкладками мережі (каси, команда…),
 * точка мережі — назва, адреса, пов’язані точки. Власнику — «Почнімо», поки не пройдено шлях до першого чека.
 * Склад (kind 'warehouses') — «Товари» і «Облік».
 */
export function StoreHomePage({ kind = 'stores' }) {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const item = network?.[kind].find((s) => s.id === itemId)
  const notes = useNotifications()
  const openPlace = usePlaceSettings()
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (item) document.title = `${item.name} — EBox`
  }, [item])

  if (!network || !item) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />

  const isStore = kind === 'stores'
  // папки — лише ті, на які в учасника є правила в цій точці
  const canProducts = can(network, item.id, 'productsView')
  const canSell = isStore && can(network, item.id, 'sell')
  const canStock = canAny(network, item.id, STOCK_RULES)
  const canReceipts = isStore && canAny(network, item.id, RECEIPT_RULES)
  // налаштування: точка без мережі — вікно мережі (як олівець на «Головній»), точка мережі — її власне вікно
  const solo = Boolean(soloOf(network))
  const canSettings = solo
    ? network.access?.isOwner || NETWORK_SETTINGS_RULES.some((rule) => canNetwork(network, rule)) || canEditLocationIn(network, kind, item.id)
    : canEditLocationIn(network, kind, item.id)
  const SettingsDialog = isStore ? StoreSettingsDialog : WarehouseSettingsDialog

  return (
    <Page className="max-w-none">
      <PageHeader title={item.name} />
      <div className="flex flex-col gap-8">
        {canSettings && (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => (solo ? openPlace(network.id) : setEditing(true))}>
              <Settings2 aria-hidden="true" />
              {isStore ? 'Налаштування магазину' : 'Налаштування складу'}
            </Button>
          </div>
        )}
        {isStore && <SetupChecklist network={network} store={item} />}
        {/* виручка за сьогодні й тривоги цього магазину */}
        {isStore && <TodaySummary places={[{ network, store: item }]} showName={false} />}
        <FolderGrid>
          {canSell && <FolderTile key="sale" to={salePath(network.id, item.id)} title="Каса" icon={ShoppingCart} />}
          {canReceipts && <FolderTile key="receipts" to={receiptsPath(network.id, item.id)} title="Чеки" icon={Receipt} />}
          {/* окремий магазин — його власна база покупців (у магазині мережі — на сторінці мережі) */}
          {isStore && solo && canSeeCustomers(network) && <FolderTile key="customers" to={customersPath(network.id)} title="Покупці" icon={Users} />}
          {canProducts && <FolderTile key="products" to={locationProductsPath(network.id, kind, item.id)} title="Товари" icon={Package} />}
          {canStock && (
            <FolderTile key="stock" to={locationStockPath(network.id, kind, item.id)} title="Облік" icon={ClipboardList} count={countAt(notes, item.id)} />
          )}
        </FolderGrid>
      </div>
      {!solo && canSettings && <SettingsDialog network={network} item={item} open={editing} onOpenChange={setEditing} />}
    </Page>
  )
}
