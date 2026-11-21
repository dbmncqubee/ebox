import { Fragment, useId, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, ImagePlus, Minus, Pencil, Plus, Trash2, WandSparkles, X } from 'lucide-react'
import { optionsOf } from '@/lib/variants'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { Block } from '@/components/list-box'
import { Segmented } from '@/components/segmented'
import { ProductPhoto } from '@/components/product-photo'
import { ProductPhotos } from '@/components/products/product-photos-field'
import { Hint } from '@/components/ui/tooltip'
import { BASE_CURRENCY, currencyChoices, currencySymbol, decimalToField, parseDecimal, priceDecimals, kindOf } from '@/lib/currencies'
import { generateSku, MAX_PRODUCT_PHOTOS, stockAt } from '@/lib/products'
import { cn } from '@/lib/utils'

/*
 * Розділ «Варіанти» вікна товару (рішення власника 2026-11-20, макет 1А «список»): ознаки (до 3: Колір, Розмір…) →
 * таблиця всіх поєднань, згрупована за першою ознакою (групи згортаються). У КОЖНОГО варіанту свої фото, артикул, код,
 * ціна закупівлі й продажу (кожна у своїй валюті) і кількість; порожня ціна / валюта — з розділу «Ціни», немає своїх
 * фото — спільні з розділу «Фото». Кожен варіант зберігається окремим товаром (lib/products saveVariantGroup).
 * Стан розділу — не у формі (react-hook-form), а тут:
 *   { on, attributes: [{ name, values }], rows: { [ключ]: рядок }, groupBy, collapsed: [значення], error }
 *   рядок = { id?, sku, code, purchase, purchaseCurrency, price, saleCurrency, qty, photos (null — спільні), mainPhoto,
 *            create (false — нове поєднання прибрали), remove (true — збережений варіант буде видалено) }
 * ключ рядка — значення ознак через «·» («Чорний · M»).
 */

export const MAX_ATTRIBUTES = 3
const SEP = ' · '

export const emptyVariants = () => ({
  on: false,
  attributes: [
    { name: 'Колір', values: [] },
    { name: 'Розмір', values: [] },
  ],
  rows: {},
  groupBy: 0,
  collapsed: [],
  error: '',
})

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
const priceText = (n, currencies, code) => (Number(n) ? decimalToField(n, priceDecimals(kindOf(currencies, code))) : '')

/** Рядок варіанту з товару (збереженого варіанту або товару, який стає першим варіантом). */
function rowOf(p, storeId, currencies) {
  return {
    id: p.id,
    sku: p.sku ?? '',
    code: p.code ?? '',
    purchase: priceText(p.purchasePrice, currencies, p.purchaseCurrency),
    purchaseCurrency: p.purchaseCurrency || BASE_CURRENCY,
    price: priceText(p.salePrice, currencies, p.saleCurrency),
    saleCurrency: p.saleCurrency || BASE_CURRENCY,
    qty: qtyText(stockAt(p, storeId)),
    photos: p.variant?.ownPhotos ? (p.photos ?? []) : null,
    mainPhoto: p.mainPhoto ?? 0,
  }
}

/**
 * Ціни товару з варіантами «за замовчуванням» — найчастіші серед його варіантів (ціна продажу з валютою, закупівля з валютою).
 * Варіанти з такою ціною в таблиці «йдуть за» полем «Ціни за замовчуванням» (порожня клітинка з підказкою): змінили
 * ціну за замовчуванням — одразу змінилась у всіх них. Варіанти з іншою ціною лишаються зі своєю.
 */
export function variantDefaults(product, products) {
  const groupId = product?.variant?.groupId
  const siblings = groupId ? products.filter((p) => p.networkId === product.networkId && p.variant?.groupId === groupId) : [product]
  const mode = (price, currency) => {
    const counts = new Map()
    for (const p of siblings) {
      const key = JSON.stringify([Number(p[price]) || 0, p[currency] || BASE_CURRENCY])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [JSON.stringify([0, BASE_CURRENCY])]
    return JSON.parse(best)
  }
  const [salePrice, saleCurrency] = mode('salePrice', 'saleCurrency')
  const [purchasePrice, purchaseCurrency] = mode('purchasePrice', 'purchaseCurrency')
  return { salePrice, saleCurrency, purchasePrice, purchaseCurrency }
}

/** Стан розділу з уже збережених варіантів (сестри товару за variant.groupId): ознаки — у порядку першої появи. */
export function variantsOf(product, products, storeId, currencies = []) {
  const groupId = product?.variant?.groupId
  if (!groupId) return emptyVariants()
  const siblings = products.filter((p) => p.networkId === product.networkId && p.variant?.groupId === groupId)
  const defaults = variantDefaults(product, products)
  // порядок ознак і значень — збережений (variant.attributes), інакше — як трапляються
  const attributes = (product.variant.attributes ?? []).map((a) => ({ name: a.name, values: [...a.values] }))
  const rows = {}
  for (const p of siblings) {
    for (const o of optionsOf(p)) {
      let a = attributes.find((x) => x.name === o.name)
      if (!a) attributes.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
    const row = rowOf(p, storeId, currencies)
    // ціна як «за замовчуванням» — порожня клітинка: іде за полем «Ціни за замовчуванням»
    if ((Number(p.salePrice) || 0) === defaults.salePrice && (p.saleCurrency || BASE_CURRENCY) === defaults.saleCurrency) Object.assign(row, { price: '', saleCurrency: '' })
    if ((Number(p.purchasePrice) || 0) === defaults.purchasePrice && (p.purchaseCurrency || BASE_CURRENCY) === defaults.purchaseCurrency) Object.assign(row, { purchase: '', purchaseCurrency: '' })
    rows[keyOf(optionsOf(p))] = row
  }
  // поєднання, яких у товару немає (прибрали або видалили раніше), — «не створювати», а не знову як нові
  for (const options of combos(attributes)) {
    const key = keyOf(options)
    if (!rows[key]) rows[key] = { sku: '', code: '', purchase: '', purchaseCurrency: '', price: '', saleCurrency: '', qty: '', photos: null, mainPhoto: 0, create: false }
  }
  return { ...emptyVariants(), on: true, attributes: attributes.length ? attributes : emptyVariants().attributes, rows }
}

/** Спільні фото товару з варіантами — у першого варіанту без своїх фото (немає такого — без спільних). */
export function sharedPhotosOf(product, products) {
  const groupId = product?.variant?.groupId
  if (!groupId) return null
  const plain = products.find((p) => p.networkId === product.networkId && p.variant?.groupId === groupId && !p.variant.ownPhotos)
  return plain ? { photos: plain.photos ?? [], mainPhoto: plain.mainPhoto ?? 0 } : { photos: [], mainPhoto: 0 }
}

/**
 * Рядки таблиці: [{ options, key, row }]. self — товар, який редагуємо, але він ще не варіант: він стає ПЕРШИМ
 * варіантом (його id, артикул, ціни й кількість), щоб увімкнення варіантів не створювало дубль.
 */
export function variantRows(state, self, storeId, currencies = []) {
  const list = combos(state.attributes).map((options) => ({ options, key: keyOf(options), row: state.rows[keyOf(options)] }))
  const taken = list.some((x) => x.row?.id)
  return list.map((x, index) => {
    if (x.row) return x
    if (self && !self.variant && !taken && index === 0) return { ...x, row: rowOf(self, storeId, currencies) }
    return { ...x, row: { sku: '', code: '', purchase: '', purchaseCurrency: '', price: '', saleCurrency: '', qty: '', photos: null, mainPhoto: 0, create: true } }
  })
}

/** Рядок піде в збереження: новий і не прибраний, або збережений і не позначений на видалення. */
export const isKept = (row) => (row.id ? !row.remove : row.create !== false)

/** Галочка як у таблиці «Товари» (16px, зелена з білою галочкою; «частково» — рисочка), ціль — 40px. */
function Checkbox({ checked, indeterminate = false, onChange, label }) {
  return (
    <label className="relative flex size-10 cursor-pointer items-center justify-center rounded-md">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="peer size-4 cursor-pointer appearance-none rounded-[6px] bg-input outline-none transition-shadow dark:bg-input/30 checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
      />
      <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-indeterminate:block" aria-hidden="true" />
    </label>
  )
}

/** Значення ознаки: «пігулки» з × і поле «Додати…» (Enter / кома / вихід із поля — додає). */
/** Підказки «Швидко додати» для поширених ознак — значення, яких ще немає, одним натисканням. */
const VALUE_PRESETS = [
  { match: /розмір|size/i, values: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] },
  { match: /колір|колiр|color/i, values: ['Чорний', 'Білий', 'Сірий', 'Синій', 'Червоний', 'Зелений', 'Бежевий'] },
  { match: /об.?єм|об.?ем/i, values: ['250 мл', '330 мл', '500 мл', '1 л', '1,5 л'] },
  { match: /вага/i, values: ['100 г', '250 г', '500 г', '1 кг'] },
]
/** Назви ознак на вибір (поле назви — з підказками, можна ввести свою). */
const ATTRIBUTE_NAMES = ['Колір', 'Розмір', 'Об’єм', 'Вага', 'Матеріал', 'Смак', 'Довжина']

/**
 * Назва ознаки: поле + список підказок у стилі програми (як випадні списки: скло, пункти 40px, вибраний — об’ємний),
 * а не системний список браузера. Підказки — ще не використані назви, що містять уведене; ↑ ↓ — вибір, Enter — взяти.
 */
function AttributeNameInput({ value, onChange, taken = [], index }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listId = useId()
  const query = value.trim().toLocaleLowerCase('uk')
  const options = ATTRIBUTE_NAMES.filter(
    (name) => !taken.includes(name) && name !== value && (!query || name.toLocaleLowerCase('uk').includes(query))
  )
  const shown = open && options.length > 0
  const pick = (name) => {
    onChange(name)
    setOpen(false)
  }
  return (
    <Popover open={shown} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          ref={inputRef}
          value={value}
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          onFocus={() => {
            setOpen(true)
            setActive(0)
          }}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            onChange(event.target.value)
            setOpen(true)
            setActive(0)
          }}
          onKeyDown={(event) => {
            if (!shown) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setActive((i) => (i + step + options.length) % options.length)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              pick(options[Math.min(active, options.length - 1)])
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            }
          }}
          placeholder="Назва ознаки"
          aria-label={`Назва ознаки ${index + 1}`}
          className="w-36"
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={8}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target === inputRef.current) event.preventDefault()
        }}
        className="w-44 rounded-xl! p-1"
      >
        <div id={listId} role="listbox" aria-label="Назви ознак" className="flex flex-col">
          {options.map((name, i) => (
            <button
              key={name}
              type="button"
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(name)}
              className={cn(
                'flex min-h-10 w-full items-center rounded-sm px-3 text-left text-sm outline-none',
                i === active && 'bg-(--btn-bg-hover) shadow-(--lift)'
              )}
            >
              {name}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function AttributeValues({ attribute, onChange }) {
  const [draft, setDraft] = useState('')
  const preset = VALUE_PRESETS.find((p) => p.match.test(attribute.name))
  const quick = preset ? preset.values.filter((v) => !attribute.values.includes(v)) : []
  const add = () => {
    const values = draft
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v && !attribute.values.includes(v))
    if (values.length) onChange({ ...attribute, values: [...attribute.values, ...values] })
    setDraft('')
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-1 rounded-2xl bg-input/50 px-1 py-0.5">
      {attribute.values.map((value) => (
        <span key={value} className="inline-flex h-6 items-center gap-0.5 rounded-full bg-background pr-0.5 pl-2.5 text-sm font-medium shadow-sm dark:bg-input/60">
          {value}
          <Button
            type="button"
            variant="bare"
            size="icon-sm"
            className="size-5 rounded-full text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
            aria-label={`Прибрати «${value}»`}
            onClick={() => onChange({ ...attribute, values: attribute.values.filter((v) => v !== value) })}
          >
            <X aria-hidden="true" />
          </Button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            add()
          }
        }}
        onBlur={add}
        placeholder={attribute.values.length ? 'Ще…' : 'Значення через кому'}
        aria-label={`Нове значення «${attribute.name || 'ознаки'}»`}
        className="h-7 min-w-32 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
      {quick.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pl-1">
          <span className="mr-1 text-xs text-muted-foreground">Швидко додати:</span>
          {quick.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onChange({ ...attribute, values: [...attribute.values, value] })}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-(--btn-bg) px-2.5 text-xs font-medium text-muted-foreground shadow-(--lift) outline-none hover:bg-(--btn-bg-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-3" aria-hidden="true" />
              {value}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Ціна + валюта в одному полі (валюта вбудована справа; одна гривня — знак «₴»). */
function PriceInput({ label, value, currency, placeholder, onValue, onCurrency, currencies, className }) {
  const choices = currencyChoices(currencies)
  return (
    <AddonField className={cn('w-44', className)}>
      <AddonInput aria-label={label} value={value} inputMode="decimal" autoComplete="off" placeholder={placeholder} onChange={(e) => onValue(e.target.value)} className={cn("text-center", placeholder && placeholder !== "0,00" && "placeholder:text-foreground/70")} />
      {choices.length > 1 ? (
        <AddonSelect
          value={currency}
          onValueChange={onCurrency}
          label={`Валюта: ${label}`}
          mono
          options={choices.map((c) => ({ value: c.code, label: c.code, symbol: currencySymbol(c.code, c.kind) }))}
        />
      ) : (
        <AddonText>₴</AddonText>
      )}
    </AddonField>
  )
}

/**
 * Вікно фото: одного варіанту або одразу всіх варіантів значення (рядок групи «Чорний» — однакові фото для всіх
 * його розмірів). Свої фото (до 8) або спільні з розділу «Фото».
 */
function VariantPhotosDialog({ open, onOpenChange, title, heading, note, row, onChange }) {
  const own = row?.photos != null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
        </DialogHeader>
        <Block as="div">
          <label className="flex min-h-10 cursor-pointer items-center gap-2">
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium">Свої фото</span>
              <span className="text-xs text-muted-foreground">Вимкнено — спільні фото товару (розділ «Фото»)</span>
            </span>
            <Switch checked={own} onCheckedChange={(on) => onChange(on ? { photos: [], mainPhoto: 0 } : { photos: null, mainPhoto: 0 })} aria-label="Свої фото варіанту" />
          </label>
          {own && (
            <ProductPhotos
              fieldProps={{ 'aria-label': `Додати фото варіанту «${title}»` }}
              value={row.photos}
              onChange={(photos) => onChange({ photos })}
              main={row.mainPhoto ?? 0}
              onMain={(mainPhoto) => onChange({ mainPhoto })}
            />
          )}
          {own && <p className="text-xs text-muted-foreground">До {MAX_PRODUCT_PHOTOS} фото: JPG, PNG, WebP або GIF, до 10 МБ</p>}
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </Block>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Готово
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Вікно «Змінити вибрані»: ціна продажу й закупівлі (з валютою) — одразу для всіх вибраних варіантів. */
function BulkDialog({ open, onOpenChange, count, currencies, showPurchase, defaults, onApply }) {
  const [price, setPrice] = useState('')
  const [saleCurrency, setSaleCurrency] = useState(defaults.saleCurrency || BASE_CURRENCY)
  const [purchase, setPurchase] = useState('')
  const [purchaseCurrency, setPurchaseCurrency] = useState(defaults.purchaseCurrency || BASE_CURRENCY)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setPrice('')
          setPurchase('')
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Змінити вибрані · {count}</DialogTitle>
        </DialogHeader>
        <Block as="div">
          <FormField id="bulk-price" label="Ціна продажу" description="Порожньо — не змінювати">
            {() => <PriceInput label="ціна продажу" value={price} currency={saleCurrency} placeholder="0,00" onValue={setPrice} onCurrency={setSaleCurrency} currencies={currencies} className="w-full" />}
          </FormField>
          {showPurchase && (
            <FormField id="bulk-purchase" label="Ціна закупівлі" description="Порожньо — не змінювати">
              {() => <PriceInput label="ціна закупівлі" value={purchase} currency={purchaseCurrency} placeholder="0,00" onValue={setPurchase} onCurrency={setPurchaseCurrency} currencies={currencies} className="w-full" />}
            </FormField>
          )}
        </Block>
        <DialogFooter>
          <Button
            type="button"
            disabled={!price.trim() && !purchase.trim()}
            onClick={() => {
              const patch = {}
              if (price.trim()) Object.assign(patch, { price: price.trim(), saleCurrency })
              if (purchase.trim()) Object.assign(patch, { purchase: purchase.trim(), purchaseCurrency })
              onApply(patch)
              onOpenChange(false)
            }}
          >
            Застосувати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Розділ «Варіанти»: «Товар має варіанти» (перемикач) → «Ознаки» (назва → значення «пігулками»; до 3) →
 * «Варіанти · N»: «Групувати» (перша / друга ознака / без груп) · «Згенерувати артикули» · «Змінити вибрані» →
 * таблиця: ☐ · фото · варіант · артикул · код · закупівля · ціна · кількість · ×. Прибрані поєднання — рядком під таблицею
 * («повернути»). locked — варіанти вже збережені: вимкнути режим не можна (прибрати варіант — × у рядку).
 */
export function VariantsPanel({ state, onChange, self, storeId, defaults, sharedPhoto, currencies = [], showPurchase = true, canQuantity = true, canDelete = true, fixed = false }) {
  const set = (patch) => onChange({ ...state, ...patch, error: '' })
  const [checked, setChecked] = useState(() => new Set())
  const [photosFor, setPhotosFor] = useState(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const locked = Boolean(self?.variant)
  const rows = variantRows(state, self, storeId, currencies)
  const kept = rows.filter((r) => isKept(r.row))
  const dropped = rows.filter((r) => !isKept(r.row))
  const setRows = (keys, patch) => {
    const next = { ...state.rows }
    for (const key of keys) next[key] = { ...(rows.find((r) => r.key === key)?.row ?? {}), ...patch }
    set({ rows: next })
  }
  const setAttribute = (index, next) => set({ attributes: state.attributes.map((a, i) => (i === index ? next : a)) })
  const generate = () => {
    const taken = rows.flatMap((r) => [r.row.sku, r.row.code])
    const next = { ...state.rows }
    for (const r of kept) {
      if (r.row.sku) continue
      const sku = generateSku(taken)
      taken.push(sku)
      next[r.key] = { ...r.row, sku }
    }
    set({ rows: next })
  }
  const used = state.attributes.filter((a) => a.name.trim() && a.values.length)
  const groupBy = used.length > 1 && state.groupBy >= 0 && state.groupBy < used.length ? state.groupBy : -1
  const groups =
    groupBy < 0
      ? [{ value: null, items: kept }]
      : used[groupBy].values.map((value) => ({ value, items: kept.filter((r) => r.options[groupBy]?.value === value) })).filter((g) => g.items.length)
  const isCollapsed = (value) => value != null && state.collapsed.includes(value)
  const toggleGroup = (value) => set({ collapsed: isCollapsed(value) ? state.collapsed.filter((v) => v !== value) : [...state.collapsed, value] })
  const check = (keys, on) =>
    setChecked((cur) => {
      const next = new Set(cur)
      for (const k of keys) {
        if (on) next.add(k)
        else next.delete(k)
      }
      return next
    })
  const checkedKeys = kept.filter((r) => checked.has(r.key)).map((r) => r.key)
  // фото: { key } — одного варіанту; { group } — усіх варіантів групи («Чорний» — однакові для всіх розмірів)
  const photoTarget = (() => {
    if (!photosFor) return null
    if (photosFor.group != null) {
      const g = groups.find((x) => x.value === photosFor.group)
      if (!g) return null
      const first = g.items.find((r) => r.row.photos != null) ?? g.items[0]
      const names = g.items.map((r) => r.options.filter((_, i) => i !== groupBy).map((o) => o.value).join(SEP)).join(', ')
      return {
        keys: g.items.map((r) => r.key),
        row: first?.row,
        title: g.value,
        heading: `Фото для всіх «${g.value}»`,
        note: `Однакові для всіх варіантів «${g.value}» (${names}). Інше фото для одного з них — квадрат у його рядку.`,
      }
    }
    const r = rows.find((x) => x.key === photosFor.key)
    return r ? { keys: [r.key], row: r.row, title: r.key, heading: `Фото варіанту «${r.key}»` } : null
  })()
  const num = (text) => parseDecimal(text)
  const priceRange = (items) => {
    const list = items
      .map((r) => String(r.row.price || defaults.salePrice || '').trim())
      .filter(Boolean)
      .map(num)
      .filter(Number.isFinite)
    if (!list.length) return '—'
    const min = Math.min(...list)
    const max = Math.max(...list)
    const fmt = (n) => decimalToField(n, 2)
    return min === max ? fmt(min) : `${fmt(min)}–${fmt(max)}`
  }

  return (
    <div className="flex flex-col gap-2">
      {/* окреме вікно «Товар з варіантами» (fixed) — без перемикача: вид товару вибрали в «Додати товар» */}
      {!fixed && (
      <Block as="div">
        <label className="flex min-h-10 cursor-pointer items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Товар має варіанти</span>
            <span className="text-xs text-muted-foreground">
              Колір, розмір, об’єм — у кожного варіанту свої фото, артикул, код, ціни й залишок; у таблиці «Товари» — одним рядком, що розгортається
            </span>
          </span>
          <Switch checked={state.on} disabled={locked} onCheckedChange={(on) => set({ on })} aria-label="Товар має варіанти" />
        </label>
      </Block>
      )}

      {state.on && (
        <>
          <div className="flex items-baseline gap-2">
            <h3 className="flex-1 text-sm font-medium">Ознаки</h3>
            <span className="text-xs text-muted-foreground">до {MAX_ATTRIBUTES} · з усіх поєднань значень складаються варіанти</span>
          </div>
          <Block as="div">
            {state.attributes.map((attribute, index) => (
              <div key={index} className="flex flex-wrap items-start gap-2">
                <AttributeNameInput
                  index={index}
                  value={attribute.name}
                  taken={state.attributes.filter((_, i) => i !== index).map((a) => a.name.trim())}
                  onChange={(name) => setAttribute(index, { ...attribute, name })}
                />
                <AttributeValues attribute={attribute} onChange={(next) => setAttribute(index, next)} />
                {state.attributes.length > 1 && (
                  <Hint label="Прибрати ознаку">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={`Прибрати ознаку «${attribute.name}»`}
                      onClick={() => set({ attributes: state.attributes.filter((_, i) => i !== index) })}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </Hint>
                )}
              </div>
            ))}
            {state.attributes.length < MAX_ATTRIBUTES && (
              <Button type="button" variant="secondary" className="self-start" onClick={() => set({ attributes: [...state.attributes, { name: '', values: [] }] })}>
                <Plus aria-hidden="true" />
                Ознака
              </Button>
            )}
          </Block>

          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">
              Варіанти · {kept.length}
              {dropped.length > 0 && <span className="font-normal text-muted-foreground"> з {rows.length}</span>}
            </h3>
            <span className="flex-1" />
            {used.length > 1 && (
              <Segmented
                label="Групувати"
                stretch={false}
                value={groupBy}
                onChange={(value) => set({ groupBy: value, collapsed: [] })}
                options={[...used.map((a, i) => ({ value: i, label: a.name })), { value: -1, label: 'Без груп' }]}
              />
            )}
            {kept.length > 0 && (
              <Button type="button" variant="secondary" onClick={generate}>
                <WandSparkles aria-hidden="true" />
                Згенерувати артикули
              </Button>
            )}
            {checkedKeys.length > 0 && (
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setBulkOpen(true)}>
                <Pencil aria-hidden="true" />
                Змінити вибрані · {checkedKeys.length}
              </Button>
            )}
          </div>

          {rows.length === 0 ? (
            <Block as="div">
              <p className="py-4 text-center text-sm text-muted-foreground">
                Додайте значення ознак — наприклад, кольори й розміри.
                <br />
                Усі поєднання («Чорний · M», «Білий · L»…) з’являться тут — кожне зі своїм артикулом, ціною й залишком.
              </p>
            </Block>
          ) : (
            <div className="surface overflow-x-auto rounded-[24px]">
              <table className="w-full border-collapse text-center text-sm tabular-nums [&_td]:align-middle [&_th]:text-center">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="w-12 py-0 pr-0 pl-2 [&>label]:mx-auto">
                      <Checkbox
                        label="Вибрати всі варіанти"
                        checked={kept.length > 0 && checkedKeys.length === kept.length}
                        indeterminate={checkedKeys.length > 0 && checkedKeys.length < kept.length}
                        onChange={(on) => check(kept.map((r) => r.key), on)}
                      />
                    </th>
                    <th className="w-12 p-2"><span className="sr-only">Фото</span></th>
                    <th className="p-2 font-medium">Варіант</th>
                    <th className="p-2 font-medium">Артикул</th>
                    <th className="p-2 font-medium">Код</th>
                    {showPurchase && <th className="p-2 font-medium">Закупівля</th>}
                    <th className="p-2 font-medium">Ціна</th>
                    <th className="p-2 font-medium">Кількість</th>
                    <th className="w-12 p-2"><span className="sr-only">Прибрати</span></th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => {
                    const keys = g.items.map((r) => r.key)
                    const on = keys.filter((k) => checked.has(k)).length
                    const closed = isCollapsed(g.value)
                    const qty = g.items.reduce((acc, r) => acc + (num(r.row.qty) || 0), 0)
                    return (
                      <Fragment key={g.value ?? '__all'}>
                      {g.value != null && (
                        <tr className="border-t border-border bg-(--btn-bg)">
                          <td className="py-0 pr-0 pl-2 [&>label]:mx-auto">
                            <Checkbox label={`Вибрати «${g.value}»`} checked={on === keys.length} indeterminate={on > 0 && on < keys.length} onChange={(v) => check(keys, v)} />
                          </td>
                          <td className="p-1">
                            {(() => {
                              const first = g.items.find((r) => r.row.photos != null)
                              const photo = first ? first.row.photos[first.row.mainPhoto ?? 0] : sharedPhoto
                              return (
                                <Hint label={`Фото для всіх «${g.value}»`}>
                                  <button
                                    type="button"
                                    aria-haspopup="dialog"
                                    aria-label={`Фото для всіх «${g.value}»`}
                                    onClick={() => setPhotosFor({ group: g.value })}
                                    className={cn(
                                      'mx-auto flex size-10 items-center justify-center overflow-hidden rounded-md bg-(--btn-bg) text-muted-foreground shadow-(--lift) outline-none hover:bg-(--btn-bg-hover) focus-visible:ring-2 focus-visible:ring-ring',
                                      !first && photo && 'opacity-60'
                                    )}
                                  >
                                    {photo ? <ProductPhoto src={photo} className="size-full object-cover" /> : <ImagePlus className="size-4" aria-hidden="true" />}
                                  </button>
                                </Hint>
                              )
                            })()}
                          </td>
                          <td className="p-1">
                            <button
                              type="button"
                              aria-expanded={!closed}
                              onClick={() => toggleGroup(g.value)}
                              className="flex h-9 w-full items-center gap-2 rounded-md px-1 font-medium whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              {closed ? <ChevronRight className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
                              {g.value}
                              <span className="font-normal text-muted-foreground">· {g.items.length}</span>
                            </button>
                          </td>
                          <td />
                          <td />
                          {showPurchase && <td />}
                          <td className="p-2 font-semibold">{priceRange(g.items)}</td>
                          <td className="p-2 font-semibold">{qty ? String(qty).replace('.', ',') : '—'}</td>
                          <td />
                        </tr>
                      )}
                      {!closed &&
                        g.items.map(({ key, row, options }) => {
                            const label = groupBy < 0 ? key : options.filter((_, i) => i !== groupBy).map((o) => o.value).join(SEP) || key
                            const photo = row.photos != null ? row.photos[row.mainPhoto ?? 0] : sharedPhoto
                            return (
                              <tr key={key} className="border-t border-border">
                                <td className="py-0 pr-0 pl-2 [&>label]:mx-auto">
                                  <Checkbox label={`Вибрати «${key}»`} checked={checked.has(key)} onChange={(v) => check([key], v)} />
                                </td>
                                <td className="p-1">
                                  <Hint label={row.photos != null ? 'Свої фото варіанту' : 'Спільні фото — натисніть, щоб додати свої'}>
                                    <button
                                      type="button"
                                      aria-haspopup="dialog"
                                      aria-label={`Фото варіанту «${key}»`}
                                      onClick={() => setPhotosFor({ key })}
                                      className={cn(
                                        'mx-auto flex size-10 items-center justify-center overflow-hidden rounded-md bg-(--btn-bg) text-muted-foreground shadow-(--lift) outline-none hover:bg-(--btn-bg-hover) focus-visible:ring-2 focus-visible:ring-ring',
                                        row.photos == null && photo && 'opacity-60'
                                      )}
                                    >
                                      {photo ? <ProductPhoto src={photo} className="size-full object-cover" /> : <ImagePlus className="size-4" aria-hidden="true" />}
                                    </button>
                                  </Hint>
                                </td>
                                <td className="p-2 font-medium whitespace-nowrap">{label}</td>
                                <td className="p-1">
                                  <Input aria-label={`Артикул «${key}»`} value={row.sku} maxLength={50} spellCheck={false} onChange={(e) => setRows([key], { sku: e.target.value })} className="mx-auto w-40 text-center font-mono" />
                                </td>
                                <td className="p-1">
                                  <Input aria-label={`Код «${key}»`} value={row.code} maxLength={50} spellCheck={false} inputMode="numeric" onChange={(e) => setRows([key], { code: e.target.value })} className="mx-auto w-28 text-center font-mono" />
                                </td>
                                {showPurchase && (
                                  <td className="p-1">
                                    <PriceInput
                                      label={`закупівля «${key}»`}
                                      value={row.purchase}
                                      currency={row.purchaseCurrency || defaults.purchaseCurrency || BASE_CURRENCY}
                                      placeholder={defaults.purchasePrice || '0,00'}
                                      onValue={(purchase) => setRows([key], { purchase })}
                                      onCurrency={(purchaseCurrency) => setRows([key], { purchaseCurrency })}
                                      currencies={currencies}
                                      className="mx-auto"
                                    />
                                  </td>
                                )}
                                <td className="p-1">
                                  <PriceInput
                                    label={`ціна «${key}»`}
                                    value={row.price}
                                    currency={row.saleCurrency || defaults.saleCurrency || BASE_CURRENCY}
                                    placeholder={defaults.salePrice || '0,00'}
                                    onValue={(price) => setRows([key], { price })}
                                    onCurrency={(saleCurrency) => setRows([key], { saleCurrency })}
                                    currencies={currencies}
                                    className="ml-auto"
                                  />
                                </td>
                                <td className="p-1">
                                  <Input
                                    aria-label={`Кількість «${key}»`}
                                    value={row.qty}
                                    disabled={Boolean(row.id) && !canQuantity}
                                    inputMode="decimal"
                                    placeholder="0"
                                    onChange={(e) => setRows([key], { qty: e.target.value })}
                                    className="mx-auto w-20 text-center"
                                  />
                                </td>
                                <td className="p-1">
                                  {(!row.id || canDelete) && (
                                    <Hint label={row.id ? 'Видалити варіант' : 'Не створювати цей варіант'}>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        size="icon"
                                        aria-label={`${row.id ? 'Видалити' : 'Прибрати'} варіант «${key}»`}
                                        onClick={() => {
                                          setRows([key], row.id ? { remove: true } : { create: false })
                                          check([key], false)
                                        }}
                                      >
                                        {row.id ? <Trash2 aria-hidden="true" /> : <X aria-hidden="true" />}
                                      </Button>
                                    </Hint>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {dropped.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              {dropped.some((r) => r.row.id) ? 'Буде видалено або не створено:' : 'Не створювати:'}
              {dropped.map(({ key, row }) => (
                <span key={key} className="inline-flex items-center gap-1">
                  <span className={cn(row.id && 'text-destructive')}>{key}</span>
                  <Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={() => setRows([key], row.id ? { remove: false } : { create: true })}>
                    повернути
                  </Button>
                </span>
              ))}
            </p>
          )}
          {rows.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Порожня ціна чи валюта — з «Ціни за замовчуванням» нижче; без своїх фото — «Спільні фото». Фото одного кольору — квадрат у його рядку.
            </p>
          )}
        </>
      )}
      {state.error && (
        <p role="alert" className="text-sm whitespace-pre-line text-destructive">
          {state.error}
        </p>
      )}

      <VariantPhotosDialog
        open={Boolean(photoTarget)}
        onOpenChange={(open) => !open && setPhotosFor(null)}
        title={photoTarget?.title ?? ''}
        heading={photoTarget?.heading ?? ''}
        note={photoTarget?.note}
        row={photoTarget?.row}
        onChange={(patch) => photoTarget && setRows(photoTarget.keys, photoTarget.keys.length > 1 ? { photos: photoTarget.row?.photos ?? null, mainPhoto: photoTarget.row?.mainPhoto ?? 0, ...patch } : patch)}
      />
      <BulkDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        count={checkedKeys.length}
        currencies={currencies}
        showPurchase={showPurchase}
        defaults={defaults}
        onApply={(patch) => setRows(checkedKeys, patch)}
      />
    </div>
  )
}
