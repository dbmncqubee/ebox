import { useState } from 'react'
import { Check, Loader2, Send, Store, Warehouse } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { ListBox } from '@/components/list-box'
import { PANEL_HEADING, PANEL_LIST } from '@/components/panel-styles'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useElsewhere } from '@/hooks/use-elsewhere'
import { can, kindOfLocation } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { stockAt, UNITS } from '@/lib/products'
import { requestStock } from '@/lib/stock-docs'
import { cn, round3 } from '@/lib/utils'
import { useWorkplace } from '@/lib/workplace'
import { qtyFormat as amount } from '@/lib/format'
import { fitQty, qtyFits } from '@/lib/units'

const parse = (text) => {
  const n = Number(String(text).trim().replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? round3(n) : null
}

/**
 * Залишки товару по точках у правій панелі. Власник і «Уся мережа» — «Залишки»: усі точки з кількістю.
 * Працівник — «В інших точках»: кількість або лише «є / немає» (правило «Бачити залишки в інших точках») і «Попросити», якщо там є
 * товар і людина просить товар для цієї точки; уже попросили — «Запит надіслано». Не видно нічого — блоку немає.
 * На «Уся мережа» працівник просить для своєї точки (де має «Просити товар в інших точок»): робоче місце, інакше перша, де ще
 * не просили; їх кілька — «Куди» у вікні (власник 2026-12-16: «видет от куда может попросить взять товар если у нас такого нету»).
 */
export function StockPlaces({ network, store, places = null, products, unit }) {
  const workplace = useWorkplace(network)
  // для якої точки просити: тут — для неї, на «Уся мережа» — для своїх (спершу робоче місце)
  const mine = !places
    ? [store]
    : network.access?.isOwner
      ? []
      : [...network.stores, ...network.warehouses]
          .filter((x) => can(network, x.id, 'transferRequest'))
          .sort((a, b) => Number(b.id === workplace.storeId) - Number(a.id === workplace.storeId))
  const elsewhere = useElsewhere(network, places ? null : store.id)
  const [asking, setAsking] = useState(null) // { point — у якої просимо, targets — для яких своїх }
  const total = (id) => round3(products.reduce((acc, p) => acc + stockAt(p, id), 0))
  const owner = Boolean(network.access?.isOwner) || Boolean(places)
  const hereKind = kindOfLocation(network, store.id) ?? 'stores'
  const rows = [...(owner && !places ? [{ id: store.id, name: store.name, kind: hereKind, sight: 'qty', here: true }] : []), ...elsewhere.points]
  if (rows.length === 0) return null
  return (
    <section className="flex flex-col gap-3">
      <h3 className={PANEL_HEADING}>{owner ? 'Залишки' : 'В інших точках'}</h3>
      <ListBox as="ul" className={PANEL_LIST}>
        {rows.map((point) => {
          const Icon = point.kind === 'stores' ? Store : Warehouse
          const available = point.here ? [] : products.filter((p) => elsewhere.has(p, point))
          const wanting = mine.filter((x) => x.id !== point.id)
          const asked = wanting.length > 0 && available.length > 0 && wanting.every((x) => available.every((p) => elsewhere.asked(p, point, x.id)))
          // свої точки, для яких тут ще є що просити
          const targets = wanting.filter((x) => elsewhere.canAsk(point, x.id) && available.some((p) => !elsewhere.asked(p, point, x.id)))
          return (
            <li key={point.id} className="flex min-h-11 items-center gap-2 px-3 py-0.5">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm">
                {point.name}
                {point.here && <span className="text-muted-foreground"> · тут</span>}
                {!places && point.linked && <span className="text-muted-foreground">{hereKind === 'stores' ? ' · склад магазину' : ' · постачаємо'}</span>}
              </span>
              {point.sight === 'qty' ? (
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {amount.format(total(point.id))} {unit}
                </span>
              ) : (
                <span className={cn('shrink-0 text-sm font-medium', available.length ? 'text-gs-green-fg' : 'text-muted-foreground')}>{available.length ? 'є' : 'немає'}</span>
              )}
              {asked ? (
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  <Check aria-hidden="true" className="size-3.5" />
                  Запит надіслано
                </span>
              ) : (
                targets.length > 0 && (
                  <Button type="button" variant="secondary" className="-mr-2 shrink-0" aria-haspopup="dialog" aria-label={`Попросити в «${point.name}»`} onClick={() => setAsking({ point, targets })}>
                    Попросити
                  </Button>
                )
              )}
            </li>
          )
        })}
      </ListBox>
      <RequestStockDialog
        network={network}
        targets={asking?.targets ?? []}
        points={asking ? [asking.point] : []}
        products={asking ? products.filter((p) => elsewhere.has(p, asking.point)) : []}
        asked={elsewhere.asked}
        open={Boolean(asking)}
        onClose={() => setAsking(null)}
      />
    </section>
  )
}

/**
 * Вікно «Попросити товар»: у кого (кілька точок — вибір) → скільки → «Надіслати запит».
 * Запит — переміщення в «Обліку» обох точок: там його схвалять, а тут приймуть. targets — для яких своїх точок
 * (кілька — «Куди»); asked(product, point, toId) — що вже просили: удруге те саме не пропонуємо.
 */
export function RequestStockDialog({ network, targets, points, products, asked = () => false, open, onClose }) {
  const [shown, setShown] = useState({ targets, points, products })
  const [toId, setToId] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  const [pointId, setPointId] = useState('')
  const [productId, setProductId] = useState('')
  const [text, setText] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setShown({ targets, points, products })
      setToId(targets[0]?.id ?? '')
      setPointId(points[0]?.id ?? '')
      setProductId(products[0]?.id ?? '')
      setText('1')
      setError('')
    }
  }
  const point = shown.points.find((p) => p.id === pointId) ?? null
  const store = shown.targets.find((x) => x.id === toId) ?? null
  // поки вікно закривається, щойно надісланий запит уже в списку — назву товару не прибираємо
  const choices = open && point ? shown.products.filter((p) => !asked(p, point, toId)) : shown.products
  const product = choices.find((p) => p.id === productId) ?? choices[0] ?? null
  const unit = UNITS[product?.unit]?.short ?? ''
  const quantity = parse(text)
  // точність — за одиницею (lib/units): штуки лише цілі, кг — до 3 знаків
  const bad = quantity == null || !qtyFits(quantity, product?.unit)
  const step = (n) => setText(String(Math.max(1, fitQty((quantity ?? 0) + n, product?.unit))).replace('.', ','))
  const submit = () => {
    setBusy(true)
    setError('')
    try {
      requestStock(network.id, store.id, point.id, product, quantity)
      onClose()
      showNotice({ title: `Запит надіслано в «${point.name}»`, text: `${product.name} — ${amount.format(quantity)} ${unit}. Відправлять — прийміть товар в «Обліку».` })
    } catch (err) {
      setError(err?.message || 'Не вдалося надіслати запит. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !value && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{shown.points.length === 1 ? `Попросити в «${shown.points[0].name}»` : 'Попросити товар'}</DialogTitle>
        </DialogHeader>
        {choices.length > 1 ? (
          <FormField id="ask-product" label="Товар">
            {(p) => (
              <Select value={product?.id ?? ''} onValueChange={setProductId}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        ) : (
          product && <p className="text-sm font-medium">{product.name}</p>
        )}
        {shown.points.length > 1 && (
          <FormField id="ask-point" label="У кого">
            {(p) => (
              <Select value={pointId} onValueChange={setPointId}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {shown.points.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.kind === 'stores' ? <Store aria-hidden="true" /> : <Warehouse aria-hidden="true" />}
                      {x.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        )}
        {shown.targets.length > 1 && (
          <FormField id="ask-to" label="Куди">
            {(p) => (
              <Select value={toId} onValueChange={setToId}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {shown.targets.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {kindOfLocation(network, x.id) === 'warehouses' ? <Warehouse aria-hidden="true" /> : <Store aria-hidden="true" />}
                      {x.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">Скільки</span>
          <QuantityStepper
            label={product?.name ?? ''}
            unit={unit}
            measure={product?.unit ?? 'pcs'}
            input={{ value: text, 'aria-label': 'Скільки', 'aria-invalid': bad || undefined, onChange: (e) => setText(e.target.value), onFocus: (e) => e.target.select() }}
            onDec={() => step(-1)}
            onInc={() => step(1)}
            decDisabled={quantity != null && quantity <= 1}
          />
        </div>
        <p className="text-xs text-muted-foreground">Товар надійде в «{store?.name}». Запит видно в «Обліку» обох точок.</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" className="max-sm:flex-1" disabled={busy || bad || !point || !product || !store} onClick={submit}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
            Надіслати запит
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
