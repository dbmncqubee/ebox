import { useState } from 'react'
import { Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { QuantityStepper } from '@/components/quantity-stepper'
import { formatUah } from '@/lib/currencies'
import { stockAt, UNITS } from '@/lib/products'
import { findVariant, optionsOf, valueOf } from '@/lib/variants'
import { cn } from '@/lib/utils'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * Опис значень товару з характеристиками для рядка каси: «S, M, L, XL · 3 кольори»-подібно — до 4 значень списком,
 * більше — «Колір: 7».
 */
export function attributesSummary(group) {
  return group.attributes.map((a) => (a.values.length <= 4 ? a.values.join(', ') : `${a.name}: ${a.values.length}`)).join(' · ')
}

/**
 * Вибір варіанту на касі (рішення власника 2026-11-22, макет А3): розкривається ПРЯМО під товаром у списку, без вікна.
 * Кожна характеристика — кнопки значень; біля значення — скільки є тут (з урахуванням уже вибраних інших значень і
 * того, що вже в кошику); немає в наявності — закреслене й недоступне. Вибрано все — ціна, артикул, «− N +» і «Додати».
 * Скан штрихкода варіанту цей вибір обходить — варіант одразу в кошику (сторінка каси).
 */
export function VariantPicker({ group, storeId, priceUah, inCart, onAdd, canAdd = true }) {
  const left = (p) => stockAt(p, storeId) - inCart(p.id)
  // спершу — перші значення, де щось є
  const [picked, setPicked] = useState(() => {
    const start = group.variants.find((p) => left(p) > 0) ?? group.variants[0]
    return Object.fromEntries(optionsOf(start).map((o) => [o.name, o.value]))
  })
  const [qty, setQty] = useState(1)
  const variant = findVariant(group, picked)
  const max = variant ? left(variant) : 0
  const unit = UNITS[group.variants[0]?.unit]?.short ?? ''
  const price = variant ? priceUah(variant) : null

  /**
   * Скільки є тут для значення value характеристики з номером index — каскадом (колір → розмір): перша характеристика —
   * разом по всіх варіантах цього значення; наступні — з урахуванням значень, вибраних ВИЩЕ. null — такого поєднання немає.
   */
  const countFor = (index, value) => {
    const name = group.attributes[index].name
    const fit = group.variants.filter(
      (p) => valueOf(p, name) === value && group.attributes.slice(0, index).every((a) => !picked[a.name] || valueOf(p, a.name) === picked[a.name])
    )
    if (!fit.length) return null
    return fit.reduce((acc, p) => acc + Math.max(0, left(p)), 0)
  }

  const choose = (name, value) => {
    const next = { ...picked, [name]: value }
    // такого поєднання немає — решту значень беремо з першого варіанту з цим значенням (і в наявності, якщо є)
    if (!findVariant(group, next)) {
      const fit = group.variants.filter((p) => valueOf(p, name) === value)
      const best = fit.find((p) => left(p) > 0) ?? fit[0]
      if (best) for (const o of optionsOf(best)) next[o.name] = o.value
    }
    setPicked(next)
    setQty(1)
  }

  return (
    <div className="surface flex flex-col items-stretch gap-3 rounded-xl p-3 text-left" role="group" aria-label={`Вибір варіанту «${group.base}»`}>
      {group.attributes.map((a, index) => (
        <div key={a.name} className="flex flex-col items-start gap-2">
          <span className="text-xs font-medium text-gs-900">{a.name}</span>
          <div className="flex flex-wrap justify-start gap-2" role="radiogroup" aria-label={a.name}>
            {a.values.map((value) => {
              const n = countFor(index, value)
              const on = picked[a.name] === value
              const none = !n
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={`${value}${n == null ? ' — такого варіанту немає' : none ? ' — закінчився' : `, є ${amount.format(n)} ${unit}`}`}
                  disabled={none && !on}
                  onClick={() => choose(a.name, value)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                    on ? 'bg-gs-1000 text-gs-bg' : none ? 'text-gs-500 line-through shadow-[inset_0_0_0_1px_var(--gs-alpha-400)]' : 'bg-gs-bg shadow-gs-border hover:bg-gs-100'
                  )}
                >
                  {value}
                  {!none && <span className={cn('text-xs tabular-nums', on ? 'text-gs-500' : 'text-gs-700')}>{amount.format(n)}</span>}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-lg leading-tight font-semibold tabular-nums">{price == null ? '—' : formatUah(price)}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {variant ? [variant.sku, `тут ${amount.format(stockAt(variant, storeId))} ${unit}`, inCart(variant.id) ? `у кошику ${amount.format(inCart(variant.id))}` : ''].filter(Boolean).join(' · ') : 'Такого варіанту немає'}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <QuantityStepper
            label={group.base}
            text={amount.format(Math.min(qty, Math.max(max, 1)))}
            onDec={() => setQty((q) => Math.max(1, q - 1))}
            onInc={() => setQty((q) => Math.min(max, q + 1))}
            decDisabled={qty <= 1}
            incDisabled={qty >= max}
          />
          <Button
            type="button"
            disabled={!canAdd || !variant || max <= 0}
            onClick={() => {
              onAdd(variant.id, Math.min(qty, max))
              setQty(1)
            }}
          >
            <Plus aria-hidden="true" />
            Додати
          </Button>
        </div>
      </div>
    </div>
  )
}
