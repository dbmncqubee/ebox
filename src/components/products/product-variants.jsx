import { useState } from 'react'
import { Plus, Trash2, WandSparkles, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Block, ListBox } from '@/components/list-box'
import { Hint } from '@/components/ui/tooltip'
import { decimalToField } from '@/lib/currencies'
import { generateSku, stockAt } from '@/lib/products'
import { cn } from '@/lib/utils'

/*
 * Вкладка «Варіанти» вікна товару (рішення власника 2026-11-19). Кожен варіант — окремий товар (lib/products
 * saveVariantGroup): свій артикул, код, ціна, кількість; спільне (назва без ознак, ціна закупівлі, група, знижка,
 * фото) — з інших вкладок. Стан вкладки — НЕ у формі (react-hook-form), а тут:
 *   { on, attributes: [{ name, values: [] }], rows: { [ключ]: { id?, sku, code, price, qty, create } }, error }
 * ключ рядка — значення ознак через «·» («M · Чорний»).
 */

export const MAX_ATTRIBUTES = 3
const SEP = ' · '

export const emptyVariants = () => ({ on: false, attributes: [{ name: 'Розмір', values: [] }], rows: {}, error: '' })

/** Усі поєднання значень ознак: [[{ name, value }, …], …] (ознака без назви чи значень — пропускається). */
export function combos(attributes) {
  const used = attributes.filter((a) => a.name.trim() && a.values.length)
  if (!used.length) return []
  return used.reduce(
    (acc, a) => acc.flatMap((prefix) => a.values.map((value) => [...prefix, { name: a.name.trim(), value }])),
    [[]]
  )
}
export const keyOf = (options) => options.map((o) => o.value).join(SEP)

const qtyText = (n) => (Number(n) ? String(n).replace('.', ',') : '')
const priceText = (n) => (Number(n) ? decimalToField(n, 2) : '')

/** Стан вкладки з уже збережених варіантів (сестри товару за variant.groupId): ознаки — у порядку першої появи. */
export function variantsOf(product, products, storeId) {
  const groupId = product?.variant?.groupId
  if (!groupId) return emptyVariants()
  const siblings = products.filter((p) => p.networkId === product.networkId && p.variant?.groupId === groupId)
  const attributes = []
  const rows = {}
  for (const p of siblings) {
    for (const o of p.variant.options) {
      let a = attributes.find((x) => x.name === o.name)
      if (!a) attributes.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
    rows[keyOf(p.variant.options)] = { id: p.id, sku: p.sku ?? '', code: p.code ?? '', price: priceText(p.salePrice), qty: qtyText(stockAt(p, storeId)) }
  }
  return { on: true, attributes: attributes.length ? attributes : emptyVariants().attributes, rows, error: '' }
}

/**
 * Рядки таблиці: [{ options, key, row }]. self — товар, який редагуємо, але він ще не варіант: він стає ПЕРШИМ
 * варіантом (його id, артикул, ціна й кількість), щоб увімкнення варіантів не створювало дубль.
 */
export function variantRows(state, self, storeId) {
  const list = combos(state.attributes).map((options) => ({ options, key: keyOf(options), row: state.rows[keyOf(options)] }))
  const taken = list.some((x) => x.row?.id)
  return list.map((x, index) => {
    if (x.row) return x
    if (self && !self.variant && !taken && index === 0) {
      return { ...x, row: { id: self.id, sku: self.sku ?? '', code: self.code ?? '', price: priceText(self.salePrice), qty: qtyText(stockAt(self, storeId)) } }
    }
    return { ...x, row: { sku: '', code: '', price: '', qty: '', create: true } }
  })
}

/** Значення ознаки: «пігулка» з × і поле «Додати…» (Enter / кома / вихід із поля — додає). */
function AttributeValues({ attribute, onChange, disabled }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const values = draft
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v && !attribute.values.includes(v))
    if (values.length) onChange({ ...attribute, values: [...attribute.values, ...values] })
    setDraft('')
  }
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      {attribute.values.map((value) => (
        <span key={value} className="inline-flex h-10 items-center gap-1 rounded-lg bg-control pr-1 pl-3 text-sm font-medium">
          {value}
          <Hint label={`Прибрати «${value}»`}>
            <Button
              type="button"
              variant="bare"
              size="icon-sm"
              className="size-8 text-muted-foreground hover:text-foreground"
              aria-label={`Прибрати «${value}»`}
              disabled={disabled}
              onClick={() => onChange({ ...attribute, values: attribute.values.filter((v) => v !== value) })}
            >
              <X aria-hidden="true" />
            </Button>
          </Hint>
        </span>
      ))}
      <Input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            add()
          }
        }}
        onBlur={add}
        disabled={disabled}
        placeholder={attribute.values.length ? 'Ще…' : 'S, M, L…'}
        aria-label={`Нове значення «${attribute.name || 'ознаки'}»`}
        className="w-32"
      />
    </div>
  )
}

/**
 * Вкладка «Варіанти»: «Товар має варіанти» (перемикач) → «Ознаки» (назва ознаки → значення «пігулками» → прибрати
 * ознаку; «Додати ознаку», до 3) → «Варіанти (N)»: «Згенерувати артикули» → таблиця (варіант · артикул · код · ціна ·
 * кількість · «Створити» — лише для нових поєднань). Ціна порожня — ціна продажу з вкладки «Ціни».
 * locked — варіанти вже збережені (вимкнути не можна: прибрати варіант — видалити його товар у таблиці).
 */
export function VariantsPanel({ state, onChange, self, storeId, salePrice, canQuantity = true }) {
  const set = (patch) => onChange({ ...state, ...patch, error: '' })
  const locked = Boolean(self?.variant)
  const rows = variantRows(state, self, storeId)
  const setRow = (key, patch) => {
    const current = rows.find((r) => r.key === key)?.row ?? {}
    set({ rows: { ...state.rows, [key]: { ...current, ...patch } } })
  }
  const setAttribute = (index, next) => set({ attributes: state.attributes.map((a, i) => (i === index ? next : a)) })
  const generate = () => {
    const taken = rows.flatMap((r) => [r.row.sku, r.row.code])
    const next = { ...state.rows }
    for (const r of rows) {
      if (r.row.sku || r.row.create === false) continue
      const sku = generateSku(taken)
      taken.push(sku)
      next[r.key] = { ...r.row, sku }
    }
    set({ rows: next })
  }
  const toCreate = rows.filter((r) => !r.row.id && r.row.create !== false).length
  const existing = rows.filter((r) => r.row.id).length

  return (
    <div className="flex flex-col gap-2">
      <ListBox>
        <label className="flex cursor-pointer items-center gap-2 p-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Товар має варіанти</span>
            <span className="text-xs text-muted-foreground">
              Розмір, колір, об’єм — у кожного варіанту свій артикул, код, ціна й залишок; у таблиці й на касі — окремим рядком
            </span>
          </span>
          <Switch checked={state.on} disabled={locked} onCheckedChange={(on) => set({ on })} aria-label="Товар має варіанти" />
        </label>
      </ListBox>

      {state.on && (
        <>
          <h3 className="text-sm font-medium">Ознаки</h3>
          <Block as="div">
            {state.attributes.map((attribute, index) => (
              <div key={index} className="flex flex-wrap items-start gap-2">
                <Input
                  value={attribute.name}
                  onChange={(event) => setAttribute(index, { ...attribute, name: event.target.value })}
                  placeholder="Назва ознаки"
                  aria-label={`Назва ознаки ${index + 1}`}
                  className="w-36"
                />
                <AttributeValues attribute={attribute} onChange={(next) => setAttribute(index, next)} />
                {state.attributes.length > 1 && (
                  <Hint label="Прибрати ознаку">
                    <Button
                      type="button"
                      variant="bare"
                      size="icon"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={`Прибрати ознаку «${attribute.name}»`}
                      onClick={() => set({ attributes: state.attributes.filter((_, i) => i !== index) })}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </Hint>
                )}
              </div>
            ))}
            {state.attributes.length < MAX_ATTRIBUTES && (
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                onClick={() => set({ attributes: [...state.attributes, { name: state.attributes.length === 1 ? 'Колір' : '', values: [] }] })}
              >
                <Plus aria-hidden="true" />
                Додати ознаку
              </Button>
            )}
          </Block>

          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-sm font-medium">
              Варіанти ({rows.length}){existing > 0 && toCreate > 0 && <span className="font-normal text-muted-foreground"> · нових {toCreate}</span>}
            </h3>
            {rows.length > 0 && (
              <Button type="button" variant="secondary" onClick={generate}>
                <WandSparkles aria-hidden="true" />
                Згенерувати артикули
              </Button>
            )}
          </div>
          {rows.length === 0 ? (
            <Block as="div">
              <p className="text-sm text-muted-foreground">Додайте значення ознак — варіанти з’являться тут.</p>
            </Block>
          ) : (
            <div className="surface overflow-x-auto rounded-2xl">
              <table className="w-full border-collapse text-center text-sm tabular-nums">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="p-2 text-left font-medium">Варіант</th>
                    <th className="p-2 font-medium">Артикул</th>
                    <th className="p-2 font-medium">Код</th>
                    <th className="p-2 font-medium">Ціна</th>
                    <th className="p-2 font-medium">Кількість</th>
                    <th className="p-2 font-medium">Створити</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ key, row }) => {
                    const off = !row.id && row.create === false
                    const cell = 'h-9 text-center'
                    return (
                      <tr key={key} className={cn('border-t border-border', off && 'text-muted-foreground')}>
                        <td className="p-2 text-left font-medium whitespace-nowrap">{key}</td>
                        <td className="p-1">
                          <Input aria-label={`Артикул «${key}»`} value={row.sku} disabled={off} onChange={(e) => setRow(key, { sku: e.target.value })} className={cn(cell, 'w-36 font-mono')} />
                        </td>
                        <td className="p-1">
                          <Input aria-label={`Код «${key}»`} value={row.code} disabled={off} inputMode="numeric" onChange={(e) => setRow(key, { code: e.target.value })} className={cn(cell, 'w-36 font-mono')} />
                        </td>
                        <td className="p-1">
                          <Input aria-label={`Ціна «${key}»`} value={row.price} disabled={off} inputMode="decimal" placeholder={salePrice || '0,00'} onChange={(e) => setRow(key, { price: e.target.value })} className={cn(cell, 'w-24')} />
                        </td>
                        <td className="p-1">
                          <Input
                            aria-label={`Кількість «${key}»`}
                            value={row.qty}
                            disabled={off || (row.id && !canQuantity)}
                            inputMode="decimal"
                            placeholder="0"
                            onChange={(e) => setRow(key, { qty: e.target.value })}
                            className={cn(cell, 'w-20')}
                          />
                        </td>
                        <td className="p-2">
                          {row.id ? (
                            <span className="text-xs text-muted-foreground">є</span>
                          ) : (
                            <Switch checked={!off} onCheckedChange={(on) => setRow(key, { create: on })} aria-label={`Створити «${key}»`} />
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {state.error && (
        <p role="alert" className="text-sm whitespace-pre-line text-destructive">
          {state.error}
        </p>
      )}
    </div>
  )
}
