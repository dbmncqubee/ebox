import { useMemo, useSyncExternalStore } from 'react'
import { TriangleAlert } from 'lucide-react'

import { FolderSection, FolderTile } from '@/components/folder-tile'
import { can, ownStockSight } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { getProductsSnapshot, minStockAt, stockAt, subscribe as subscribeProducts } from '@/lib/products'
import { locationStockPath } from '@/lib/routes'

const PRODUCT_FORMS = ['товар', 'товари', 'товарів']

/**
 * «Сьогодні» — лише те, що потребує дії: плитка тривоги (жовтий знак) → «Закінчуються N товарів» і магазин;
 * веде в «Облік» (там «Створити прихід»). Плиток виручки НЕМАЄ (рішення власника 2026-11-18: «бесполезно» —
 * виручка в «Чеках» і «Звітах»). Нічого показати — розділу немає.
 * places: [{ network, store }]; showName — назва магазину в плитці (на сторінці магазину — ні).
 */
export function TodaySummary({ places, showName = true }) {
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)

  const alerts = useMemo(
    () =>
      places
        // де видно лише «є / немає» (lib/rules stockMode) — мінімум не порахувати
        .filter(({ network, store }) => can(network, store.id, 'productsView') && ownStockSight(network, store.id) === 'qty')
        .map(({ network, store }) => ({
          network,
          store,
          low: products.filter((p) => p.networkId === network.id && minStockAt(p, store.id) > 0 && stockAt(p, store.id) < minStockAt(p, store.id)).length,
        }))
        .filter((a) => a.low > 0),
    [places, products]
  )

  if (alerts.length === 0) return null

  return (
    <FolderSection title="Сьогодні">
      {alerts.map(({ network, store, low }) => (
        <FolderTile
          key={`low-${store.id}`}
          to={locationStockPath(network.id, 'stores', store.id)}
          icon={TriangleAlert}
          tone="warning"
          title={`${low === 1 ? 'Закінчується' : 'Закінчуються'} ${plural(low, PRODUCT_FORMS)}`}
          description={showName ? store.name : 'Нижче мінімального залишку'}
          showDescription
        />
      ))}
    </FolderSection>
  )
}
