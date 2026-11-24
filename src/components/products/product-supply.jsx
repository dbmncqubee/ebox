import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { PackagePlus, Truck } from 'lucide-react'

import { IconBox, ListBox } from '@/components/list-box'
import { PANEL_HEADING } from '@/components/panel-styles'
import { dateFormat } from '@/components/store/receipt-details'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { formatAmount, kindOf } from '@/lib/currencies'
import { can, kindOfLocation, soloOf } from '@/lib/networks'
import { UNITS } from '@/lib/products'
import { locationStockPath } from '@/lib/routes'
import { orderRest } from '@/lib/stock-docs'
import { optionLabel } from '@/lib/variants'

const SHOWN = 6
const qty = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * «Закупівлі» товару (рішення власника 2026-11-24 — де стежити за постачальниками): що замовлено й ще їде, і останні
 * приходи — коли, у кого, у яку точку, скільки й почому. products — товар або всі варіанти; рядок відкриває документ.
 * Лише точки, де людина бачить документи; ціна — з правилом «Бачити ціну закупівлі».
 */
export function ProductSupply({ network, products, showPurchase = true }) {
  const docs = useStockDocs()
  const navigate = useNavigate()
  const solo = Boolean(soloOf(network))
  const rows = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]))
    const places = new Map([...network.stores, ...network.warehouses].map((x) => [x.id, x.name]))
    const out = []
    for (const doc of docs) {
      const order = doc.type === 'order' && doc.status === 'ordered'
      const receipt = doc.type === 'receipt' && doc.status === 'posted' && doc.supplier !== 'Початковий залишок'
      if (doc.networkId !== network.id || (!order && !receipt) || !places.has(doc.storeId) || !can(network, doc.storeId, 'stockView')) continue
      for (const line of doc.lines) {
        const product = byId.get(line.productId)
        if (!product) continue
        const quantity = order ? orderRest(line) : line.quantity
        if (!(quantity > 0)) continue
        out.push({ key: `${doc.id}:${line.productId}`, doc, line, order, quantity, at: order ? doc.orderedAt : doc.postedAt, place: places.get(doc.storeId), variant: products.length > 1 ? optionLabel(product) : '' })
      }
    }
    // спершу те, що ще їде, далі приходи — нові зверху
    return out.sort((a, b) => Number(b.order) - Number(a.order) || String(b.at).localeCompare(String(a.at))).slice(0, SHOWN)
  }, [docs, network, products])

  if (rows.length === 0) return null
  const currencies = network.currencies ?? []
  const open = (doc) => {
    const kind = kindOfLocation(network, doc.storeId)
    if (kind) navigate(`${locationStockPath(network.id, kind, doc.storeId)}?doc=${doc.id}`)
  }
  return (
    <section className="flex flex-col gap-3">
      <h3 className={PANEL_HEADING}>Закупівлі</h3>
      <ListBox as="ul">
        {rows.map(({ key, doc, line, order, quantity, at, place, variant }) => (
          <li key={key}>
            <button type="button" className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100" onClick={() => open(doc)}>
              <IconBox icon={order ? Truck : PackagePlus} tone={order ? 'warning' : 'default'} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm">{order ? `Замовлено · ${doc.supplier || 'без постачальника'}` : doc.supplier || 'Без постачальника'}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {[at ? dateFormat.format(new Date(at)) : '', doc.number, variant, solo ? '' : place].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1 text-sm tabular-nums">
                <span className="font-medium">
                  {order ? '' : '+'}
                  {qty.format(quantity)} {UNITS[line.unit]?.short ?? ''}
                </span>
                {showPurchase && line.price != null && (
                  <span className="text-xs text-muted-foreground">по {formatAmount(line.price, line.currency || 'UAH', kindOf(currencies, line.currency || 'UAH'))}</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ListBox>
    </section>
  )
}
