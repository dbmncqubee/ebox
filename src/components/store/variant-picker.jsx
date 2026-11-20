import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ProductPhoto } from '@/components/product-photo'
import { QuantityStepper } from '@/components/quantity-stepper'
import { PILL_OFF, PILL_ON } from '@/components/pill'
import { formatUah } from '@/lib/currencies'
import { stockAt, UNITS } from '@/lib/products'
import { findVariant, optionLabel } from '@/lib/variants'
import { cn } from '@/lib/utils'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/** Перший варіант, який ще можна додати (є залишок понад кошик), — вибраний одразу. */
function firstPick(group, storeId, inCart) {
  const ok = group.variants.find((p) => stockAt(p, storeId) - inCart(p.id) > 0) ?? group.variants[0]
  return Object.fromEntries((ok?.variant.options ?? []).map((o) => [o.name, o.value]))
}

/**
 * Каса: вибір варіанту товару (рішення власника 2026-11-20, макет 3А). Фото й назва → для кожної ознаки кнопки значень
 * (під значенням — скільки є тут з урахуванням вибраного в інших ознаках; поєднання, якого немає, — недоступне) →
 * вибраний варіант (артикул, ціна) → кількість і «Додати в кошик». Сканер і пошук за артикулом варіанту додають його
 * одразу — це вікно не відкривається.
 */
export function VariantPicker({ group, open, onOpenChange, storeId, priceUah, inCart, canAdd, onAdd }) {
  const [picked, setPicked] = useState({})
  const [qty, setQty] = useState(1)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && group) {
      setPicked(firstPick(group, storeId, inCart))
      setQty(1)
    }
  }
  if (!group) return null

  const left = (p) => Math.max(0, stockAt(p, storeId) - inCart(p.id))
  const variant = findVariant(group, picked)
  const can = Boolean(variant) && canAdd && left(variant) > 0
  const max = variant ? left(variant) : 0
  const count = Math.min(qty, Math.max(max, 1))
  const total = group.variants.reduce((acc, p) => acc + stockAt(p, storeId), 0)
  const unit = UNITS[group.variants[0]?.unit]?.short ?? ''
  const photoOf = (p) => (p?.photos?.length ? (p.photos[p.mainPhoto ?? 0] ?? p.photos[0]) : null)
  const photo = photoOf(variant)
  /** Фото значення ознаки (колір): з варіанту з цим значенням, з урахуванням решти вибраного. */
  const photoFor = (name, value) => {
    const list = group.variants.filter((p) => p.variant.options.some((o) => o.name === name && o.value === value))
    const best = list.find((p) => p.variant.options.every((o) => o.name === name || picked[o.name] === o.value)) ?? list[0]
    return photoOf(best) ?? photoOf(list.find((p) => p.photos?.length))
  }
  // фото — на кнопках тієї ознаки, де фото у значень різні (колір), а не на кожній (розміри одного кольору — те саме фото)
  const photoAttr = group.attributes.find((a) => new Set(a.values.map((v) => photoFor(a.name, v)).filter(Boolean)).size > 1)?.name
  const uah = variant ? priceUah(variant) : null

  /** Варіанти з цим значенням ознаки, якщо решту вибраного не змінювати. */
  const withValue = (name, value) => group.variants.filter((p) => p.variant.options.every((o) => (o.name === name ? o.value === value : !picked[o.name] || picked[o.name] === o.value)))
  const choose = (name, value) => {
    const next = { ...picked, [name]: value }
    // такого поєднання немає — решту ознак підібрати з першого варіанту з цим значенням
    if (!findVariant(group, next)) {
      const fallback = group.variants.find((p) => p.variant.options.some((o) => o.name === name && o.value === value))
      if (fallback) Object.assign(next, Object.fromEntries(fallback.variant.options.map((o) => [o.name, o.value])))
    }
    setPicked(next)
    setQty(1)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle>{group.base}</DialogTitle>
            <span className="text-sm text-muted-foreground tabular-nums">
              {group.variants.length} варіантів · {amount.format(total)} {unit} у цій точці
            </span>
          </div>
        </DialogHeader>

        <div className="surface flex flex-col gap-3 rounded-[24px] px-5 py-4">
          {group.attributes.map((a) => (
            <div key={a.name} role="radiogroup" aria-label={a.name} className="flex flex-col gap-2">
              <span className="text-sm font-medium">{a.name}</span>
              <div className={cn('grid gap-2', a.name === photoAttr ? 'grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))]')}>
                {a.values.map((value) => {
                  const list = withValue(a.name, value)
                  const exists = group.variants.some((p) => p.variant.options.some((o) => o.name === a.name && o.value === value))
                  const here = list.reduce((acc, p) => acc + left(p), 0)
                  const on = picked[a.name] === value
                  const valuePhoto = a.name === photoAttr ? photoFor(a.name, value) : null
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!exists}
                      onClick={() => choose(a.name, value)}
                      className={cn(
                        'flex min-h-13 flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40',
                        on ? PILL_ON : PILL_OFF
                      )}
                    >
                      {a.name === photoAttr && (
                        <span aria-hidden="true" className="mb-1 flex aspect-square w-full max-w-24 items-center justify-center overflow-hidden rounded-md bg-white">
                          {valuePhoto ? <ProductPhoto src={valuePhoto} className="size-full object-contain" /> : null}
                        </span>
                      )}
                      <span className="text-center leading-tight">{value}</span>
                      <span className={cn('text-xs font-normal tabular-nums', on ? 'opacity-75' : 'text-muted-foreground')}>
                        {list.length ? (here > 0 ? `${amount.format(here)} ${unit}` : 'немає') : '—'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="surface flex items-center gap-3 rounded-[24px] px-5 py-4 tabular-nums">
          {photo && (
            <span aria-hidden="true" className="flex size-14 shrink-0 overflow-hidden rounded-lg bg-white">
              <ProductPhoto src={photo} className="size-full object-contain" />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-medium">{variant ? optionLabel(variant) : 'Такого варіанту немає'}</span>
            {variant && (
              <span className="truncate font-mono text-xs text-muted-foreground">
                {[variant.sku, variant.code && `код ${variant.code}`, `${amount.format(stockAt(variant, storeId))} ${unit}`].filter(Boolean).join(' · ')}
              </span>
            )}
          </span>
          <span className="text-2xl font-bold tracking-tight">{uah == null ? '—' : formatUah(uah)}</span>
        </div>

        <DialogFooter className="items-center">
          {can && (
            <QuantityStepper
              label={variant.name}
              text={amount.format(count)}
              unit={unit}
              onDec={() => setQty(Math.max(1, count - 1))}
              onInc={() => setQty(Math.min(max, count + 1))}
              decDisabled={count <= 1}
              incDisabled={count >= max}
            />
          )}
          <Button
            type="button"
            disabled={!can}
            onClick={() => {
              onAdd(variant.id, count)
              onOpenChange(false)
            }}
          >
            {!canAdd ? 'Зміну не відкрито' : variant && left(variant) <= 0 ? 'Немає в наявності' : 'Додати в кошик'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
