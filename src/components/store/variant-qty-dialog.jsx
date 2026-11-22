import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { parseDecimal } from '@/lib/currencies'
import { stockAt, UNITS } from '@/lib/products'
import { findVariant, optionLabel } from '@/lib/variants'
import { cn } from '@/lib/utils'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const text = (n) => (Number(n) ? String(n).replace('.', ',') : '')
const round3 = (n) => Math.round(n * 1000) / 1000

/**
 * «Облік»: кількість усіх варіантів товару одразу (рішення власника 2026-11-22, макет А4). Дві характеристики — сітка
 * (рядки — перша, стовпці — друга, разом по рядку й стовпцю); одна чи три — список. У клітинці — поле кількості
 * в документі й «є N» тут; поєднання, якого немає, — заштрихована клітинка. «Готово» — позиції документа: більше нуля —
 * додати / змінити, нуль — прибрати.
 * current — Map productId → кількість у документі; onApply(Map productId → кількість).
 */
export function VariantQtyDialog({ group, open, onOpenChange, storeId, current, label = 'Кількість', onApply }) {
  const [values, setValues] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && group) setValues(Object.fromEntries(group.variants.map((p) => [p.id, text(current.get(p.id))])))
  }
  if (!group) return null

  const unit = UNITS[group.variants[0]?.unit]?.short ?? ''
  const num = (id) => {
    const n = parseDecimal(values[id] ?? '')
    return Number.isFinite(n) && n > 0 ? round3(n) : 0
  }
  const bad = group.variants.some((p) => {
    const raw = String(values[p.id] ?? '').trim()
    return raw !== '' && !/^\d{1,9}([.,]\d{1,3})?$/.test(raw)
  })
  const total = round3(group.variants.reduce((acc, p) => acc + num(p.id), 0))
  const grid = group.attributes.length === 2
  const [rowsA, colsA] = group.attributes
  const cellOf = (rv, cv) => findVariant(group, { [rowsA.name]: rv, [colsA.name]: cv })

  const field = (p) => (
    <span className="flex flex-col items-center gap-1">
      <Input
        aria-label={`${label} «${optionLabel(p)}»`}
        value={values[p.id] ?? ''}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))}
        className="w-16 text-center tabular-nums"
      />
      <span className="text-xs text-muted-foreground tabular-nums">є {amount.format(stockAt(p, storeId))}</span>
    </span>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{group.base}</DialogTitle>
        </DialogHeader>
        <div className="overflow-x-auto">
          {grid ? (
            <table className="border-separate border-spacing-1 text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-gs-900">
                  <th className="px-1 text-left font-medium">
                    {rowsA.name} \ {colsA.name}
                  </th>
                  {colsA.values.map((v) => (
                    <th key={v} className="px-1 font-medium">
                      {v}
                    </th>
                  ))}
                  <th className="px-1 font-medium">Разом</th>
                </tr>
              </thead>
              <tbody>
                {rowsA.values.map((rv) => {
                  const rowSum = round3(colsA.values.reduce((acc, cv) => acc + num(cellOf(rv, cv)?.id), 0))
                  return (
                    <tr key={rv}>
                      <th className="h-9 pr-3 text-left align-top leading-9 font-medium whitespace-nowrap">{rv}</th>
                      {colsA.values.map((cv) => {
                        const p = cellOf(rv, cv)
                        return (
                          <td key={cv} className="align-top">
                            {p ? (
                              field(p)
                            ) : (
                              <span
                                aria-label={`${rv} ${cv}: такого варіанту немає`}
                                className="block h-9 w-16 rounded-md bg-[repeating-linear-gradient(-45deg,transparent_0_5px,var(--gs-alpha-200)_5px_6px)] shadow-[inset_0_0_0_1px_var(--gs-alpha-400)]"
                              />
                            )}
                          </td>
                        )
                      })}
                      <td className={cn('h-9 px-2 text-center align-top leading-9 font-medium', !rowSum && 'text-muted-foreground')}>{amount.format(rowSum)}</td>
                    </tr>
                  )
                })}
                <tr>
                  <th className="pr-3 text-left font-medium text-muted-foreground">Разом</th>
                  {colsA.values.map((cv) => {
                    const colSum = round3(rowsA.values.reduce((acc, rv) => acc + num(cellOf(rv, cv)?.id), 0))
                    return (
                      <td key={cv} className={cn('text-center font-medium', !colSum && 'text-muted-foreground')}>
                        {amount.format(colSum)}
                      </td>
                    )
                  })}
                  <td className="text-center font-semibold">{amount.format(total)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <ul className="flex flex-col">
              {group.variants.map((p) => (
                <li key={p.id} className="flex items-center gap-3 border-t border-gs-a400 px-1 py-2 first:border-t-0">
                  <span className="min-w-0 flex-1 text-sm font-medium">{optionLabel(p)}</span>
                  {field(p)}
                </li>
              ))}
            </ul>
          )}
        </div>
        {bad && (
          <p role="alert" className="text-sm text-destructive">
            Кількість — число, наприклад 2 або 1,5
          </p>
        )}
        <DialogFooter className="items-center">
          <span className="mr-auto text-sm text-muted-foreground tabular-nums">
            Разом {amount.format(total)} {unit}
          </span>
          <Button
            type="button"
            disabled={bad}
            onClick={() => {
              onApply(new Map(group.variants.map((p) => [p.id, num(p.id)])))
              onOpenChange(false)
            }}
          >
            Готово
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
