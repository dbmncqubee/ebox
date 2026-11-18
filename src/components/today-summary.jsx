import { useMemo, useSyncExternalStore } from 'react'
import { Store, TriangleAlert } from 'lucide-react'

import { FolderSection, FolderTile } from '@/components/folder-tile'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import { can } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { getProductsSnapshot, minStockAt, stockAt, subscribe as subscribeProducts } from '@/lib/products'
import { locationStockPath, receiptsPath } from '@/lib/routes'
import { receiptParts } from '@/lib/shifts'

const PRODUCT_FORMS = ['товар', 'товари', 'товарів']
const RECEIPT_FORMS = ['чек', 'чеки', 'чеків']

/**
 * «Сьогодні» (рішення власника 2026-11-17) — тими самими плитками, що й місця нижче (розділ з назвою → плитки
 * в сітці): плитка магазину (право «Бачити виручку») — значок магазину → назва (на сторінці магазину — «Виручка») і
 * «N чеків · зміна відкрита / закрита» → виручка за сьогодні праворуч; веде в «Чеки». Плитка тривоги — жовтий знак →
 * «Закінчуються N товарів» і магазин; веде в «Облік» (там «Створити прихід»). Нічого показати — розділу немає.
 * places: [{ network, store }]; showName — назва магазину в плитці (на сторінці магазину — ні).
 */
export function TodaySummary({ places, showName = true }) {
  const openShifts = useShifts()
  const history = useShiftHistory()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)

  const rows = useMemo(() => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const from = start.getTime()
    const shifts = [...Object.values(openShifts ?? {}), ...(history ?? [])]
    return places
      .filter(({ network, store }) => can(network, store.id, 'revenue'))
      .map(({ network, store }) => {
        let net = 0
        let count = 0
        for (const shift of shifts) {
          if (shift.storeId !== store.id) continue
          for (const r of shift.receipts ?? []) {
            if (new Date(r.createdAt).getTime() < from) continue
            const parts = receiptParts(r)
            const sum = parts.cash + parts.card
            if (r.type === 'return') net -= sum
            else {
              net += sum
              count += 1
            }
          }
        }
        const open = Object.values(openShifts ?? {}).some((s) => s?.storeId === store.id && !s.closedAt)
        return { network, store, net: Math.round(net * 100) / 100, count, open }
      })
  }, [places, openShifts, history])

  const alerts = useMemo(
    () =>
      places
        .filter(({ network, store }) => can(network, store.id, 'productsView'))
        .map(({ network, store }) => ({
          network,
          store,
          low: products.filter((p) => p.networkId === network.id && minStockAt(p, store.id) > 0 && stockAt(p, store.id) < minStockAt(p, store.id)).length,
        }))
        .filter((a) => a.low > 0),
    [places, products]
  )

  if (rows.length === 0 && alerts.length === 0) return null

  return (
    <FolderSection title="Сьогодні">
      {rows.map(({ network, store, net, count, open }) => (
        <FolderTile
          key={`day-${store.id}`}
          to={receiptsPath(network.id, store.id)}
          icon={Store}
          title={showName ? store.name : 'Виручка'}
          // виручка й чеки — описом (не обрізається поруч із сумою); відкрита зміна — словами в кінці
          description={`${formatUah(net)} · ${plural(count, RECEIPT_FORMS)}${open ? ' · зміна відкрита' : ''}`}
        />
      ))}
      {alerts.map(({ network, store, low }) => (
        <FolderTile
          key={`low-${store.id}`}
          to={locationStockPath(network.id, 'stores', store.id)}
          icon={TriangleAlert}
          tone="warning"
          title={`${low === 1 ? 'Закінчується' : 'Закінчуються'} ${plural(low, PRODUCT_FORMS)}`}
          description={showName ? store.name : 'Нижче мінімального залишку'}
        />
      ))}
    </FolderSection>
  )
}
