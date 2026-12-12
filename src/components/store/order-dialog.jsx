import { useMemo, useState } from 'react'
import { Truck } from 'lucide-react'

import { EmptyState } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSuppliers } from '@/hooks/use-suppliers'
import { minStockAt, stockAt, UNITS } from '@/lib/products'
import { createDraft, lineFromProduct } from '@/lib/stock-docs'
import { suppliersOfProducts } from '@/lib/suppliers'
import { fitQty, wholeUnit } from '@/lib/units'
import { qtyFormat as qty } from '@/lib/format'

const NONE = '__none'
const text = (n) => String(n).replace('.', ',')

/**
 * «Замовити»: товари нижче мінімального залишку (з урахуванням уже замовленого) → по одному замовленню-чернетці на
 * постачальника. Постачальник товару — у кого його брали востаннє (lib/suppliers suppliersOfProducts); його можна змінити
 * для всієї групи. «Замовити до» — 1×, 2× чи 3× мінімуму; кількість кожного — своя, 0 — не замовляти.
 */
export function OrderDialog({ network, store, products, onOrder, open, onOpenChange, onCreated }) {
  const suppliers = useSuppliers()
  const docs = useStockDocs()
  const [factor, setFactor] = useState('1')
  const [own, setOwn] = useState({}) // productId → текст кількості, яку ввели самі
  const [moved, setMoved] = useState({}) // група (id постачальника) → інший постачальник
  const [error, setError] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setFactor('1')
      setOwn({})
      setMoved({})
      setError('')
    }
  }

  const cards = useMemo(() => suppliers.filter((s) => s.networkId === network.id).sort((a, b) => a.name.localeCompare(b.name, 'uk')), [suppliers, network.id])
  const last = useMemo(() => suppliersOfProducts(network.id, suppliers, docs), [network.id, suppliers, docs])

  const suggested = (p) => {
    const need = minStockAt(p, store.id) * Number(factor) - stockAt(p, store.id) - (onOrder.get(p.id) ?? 0)
    // штуки, упаковки… — до цілого вгору; кг — до 3 знаків (lib/units)
    return wholeUnit(p.unit) ? Math.max(0, Math.ceil(need - 1e-9)) : Math.max(0, fitQty(need, p.unit))
  }
  const textOf = (p) => own[p.id] ?? text(suggested(p))
  const numberOf = (p) => {
    const n = Number(textOf(p).trim().replace(',', '.'))
    return Number.isFinite(n) && n > 0 ? fitQty(n, p.unit) : 0
  }

  // групи за постачальником останнього приходу; без нього — остання
  const groups = useMemo(() => {
    const map = new Map()
    for (const p of products) {
      const id = last.get(p.id) ?? NONE
      if (!map.has(id)) map.set(id, [])
      map.get(id).push(p)
    }
    return [...map].sort(([a], [b]) => (a === NONE ? 1 : b === NONE ? -1 : 0))
  }, [products, last])
  const supplierOf = (groupId) => moved[groupId] ?? groupId
  // дві групи з тим самим постачальником — одне замовлення
  const orders = new Map()
  for (const [groupId, list] of groups) {
    const lines = list.filter((p) => numberOf(p) > 0).map((p) => lineFromProduct(p, numberOf(p)))
    if (!lines.length) continue
    const key = supplierOf(groupId)
    orders.set(key, [...(orders.get(key) ?? []), ...lines])
  }

  const create = () => {
    setError('')
    try {
      const made = [...orders].map(([supplierId, lines]) => {
        const card = cards.find((s) => s.id === supplierId)
        return createDraft(network.id, store.id, 'order', { supplierId: card?.id ?? null, supplier: card?.name ?? '', lines })
      })
      onOpenChange(false)
      onCreated(made)
    } catch (err) {
      setError(err?.message || 'Не вдалося створити замовлення. Спробуйте ще раз.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Замовлення постачальникам</DialogTitle>
          <DialogDescription className="sr-only">Товари нижче мінімального залишку за постачальниками</DialogDescription>
        </DialogHeader>
        {products.length === 0 ? (
          <EmptyState icon={Truck} title="Замовляти нічого" plain />
        ) : (
          <>
            <Segmented
              label="Замовити до"
              showLabel
              options={[
                { value: '1', label: 'Мінімуму' },
                { value: '2', label: '2 × мінімум' },
                { value: '3', label: '3 × мінімум' },
              ]}
              value={factor}
              onChange={(value) => {
                setFactor(value)
                setOwn({})
              }}
            />
            {groups.map(([groupId, list]) => (
              <section key={groupId} className="flex flex-col gap-3">
                <Select value={supplierOf(groupId)} onValueChange={(value) => setMoved((m) => ({ ...m, [groupId]: value }))}>
                  <SelectTrigger className="w-full font-medium" aria-label="Постачальник">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {cards.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                    <SelectItem value={NONE}>Без постачальника</SelectItem>
                  </SelectContent>
                </Select>
                <ListBox as="ul">
                  {list.map((p) => {
                    const unit = UNITS[p.unit]?.short ?? ''
                    const ordered = onOrder.get(p.id)
                    return (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                        <span className="flex min-w-40 flex-1 flex-col gap-1">
                          <span className="text-sm font-medium break-words">{p.name}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            є {qty.format(stockAt(p, store.id))} · мінімум {qty.format(minStockAt(p, store.id))}
                            {ordered ? ` · замовлено ${qty.format(ordered)}` : ''} {unit}
                          </span>
                        </span>
                        <QuantityStepper
                          label={p.name}
                          unit={unit}
                          measure={p.unit}
                          input={{
                            value: textOf(p),
                            onChange: (event) => setOwn((o) => ({ ...o, [p.id]: event.target.value })),
                            'aria-label': `Замовити «${p.name}»`,
                          }}
                          decDisabled={numberOf(p) <= 0}
                          onDec={() => setOwn((o) => ({ ...o, [p.id]: text(fitQty(Math.max(0, numberOf(p) - 1), p.unit)) }))}
                          onInc={() => setOwn((o) => ({ ...o, [p.id]: text(fitQty(numberOf(p) + 1, p.unit)) }))}
                        />
                      </li>
                    )
                  })}
                </ListBox>
              </section>
            ))}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" disabled={orders.size === 0} onClick={create}>
            <Truck aria-hidden="true" />
            {orders.size > 1 ? `Створити замовлення (${orders.size})` : 'Створити замовлення'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
