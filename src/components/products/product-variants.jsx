import { useId, useRef, useState } from 'react'
import { ImagePlus, Plus, RotateCcw, Trash2, WandSparkles, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { AddonButton, AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { ProductPhoto } from '@/components/product-photo'
import { ProductPhotos } from '@/components/products/product-photos-field'
import { Hint } from '@/components/ui/tooltip'
import { BASE_CURRENCY, currencyChoices, currencySymbol, decimalToField, kindOf, priceDecimals } from '@/lib/currencies'
import { generateSku, MAX_PRODUCT_PHOTOS, stockAt } from '@/lib/products'
import { optionsOf } from '@/lib/variants'
import { cn } from '@/lib/utils'

/*
 * Вкладка «Варіанти» вікна товару (рішення власника 2026-11-22, варіант «А» з макетів): характеристики (до 3: Колір,
 * Розмір…) тегами → таблиця всіх поєднань: фото · варіант · артикул · штрихкод · закупівля · ціна · кількість · ×.
 * Варіант зберігає лише відмінності: порожня ціна (сірий текст — ціна товару з вкладки «Основне») — «як у товару»;
 * впишете свою — лише в цього варіанту. Фото так само: немає своїх — фото товару; можна дати фото цілому кольору.
 * Кожен варіант зберігається окремим товаром (lib/products saveVariantGroup).
 * Стан вкладки — не у формі (react-hook-form), а тут:
 *   { attributes: [{ name, values }], rows: { [ключ]: рядок }, error }
 *   рядок = { id?, sku, code, purchase, purchaseCurrency, price, saleCurrency, qty, photos (null — як у товару),
 *            mainPhoto, create (false — нове поєднання прибрали), remove (true — збережений варіант буде видалено) }
 * ключ рядка — значення характеристик через «·» («Синій · M»).
 */

export const MAX_ATTRIBUTES = 3
const SEP = ' · '

export const emptyVariants = () => ({ attributes: [], rows: {}, error: '' })

/** Усі поєднання значень характеристик: [[{ name, value }, …], …] (без назви чи значень — пропускається). */
export function combos(attributes) {
  const used = attributes.filter((a) => a.name.trim() && a.values.length)
  if (!used.length) return []
  return used.reduce((acc, a) => acc.flatMap((prefix) => a.values.map((value) => [...prefix, { name: a.name.trim(), value }])), [[]])
}
export const keyOf = (options) => options.map((o) => o.value).join(SEP)
/** Товар має варіанти: є хоч одне поєднання. */
export const hasVariants = (state) => combos(state.attributes).length > 0

const qtyText = (n) => (Number(n) ? String(n).replace('.', ',') : '')
const priceText = (n, currencies, code) => (Number(n) ? decimalToField(n, priceDecimals(kindOf(currencies, code))) : '')
const blankRow = (create = true) => ({ sku: '', code: '', purchase: '', purchaseCurrency: '', price: '', saleCurrency: '', qty: '', photos: null, mainPhoto: 0, create })

/** Варіанти товару (сестри за variant.groupId). */
const siblingsOf = (product, products) => {
  const groupId = product?.variant?.groupId
  return groupId ? products.filter((p) => p.networkId === product.networkId && p.variant?.groupId === groupId) : [product]
}

/**
 * Ціни товару (вкладка «Основне») — найчастіші серед варіантів без своєї ціни (усі мають свою — серед усіх).
 * Варіанти з такою ціною в таблиці «як у товару»: змінили ціну товару — змінилась у всіх них.
 */
export function variantDefaults(product, products) {
  const siblings = siblingsOf(product, products)
  const mode = (price, currency, ownKey) => {
    const pool = siblings.filter((p) => !p.variant?.own?.[ownKey])
    const counts = new Map()
    for (const p of pool.length ? pool : siblings) {
      const key = JSON.stringify([Number(p[price]) || 0, p[currency] || BASE_CURRENCY])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [JSON.stringify([0, BASE_CURRENCY])]
    return JSON.parse(best)
  }
  const [salePrice, saleCurrency] = mode('salePrice', 'saleCurrency', 'sale')
  const [purchasePrice, purchaseCurrency] = mode('purchasePrice', 'purchaseCurrency', 'purchase')
  return { salePrice, saleCurrency, purchasePrice, purchaseCurrency }
}

/** Фото товару (для варіантів без своїх) — у першого варіанту без своїх фото (немає такого — без фото). */
export function sharedPhotosOf(product, products) {
  if (!product?.variant?.groupId) return null
  const plain = siblingsOf(product, products).find((p) => !(p.variant.own?.photos ?? p.variant.ownPhotos))
  return plain ? { photos: plain.photos ?? [], mainPhoto: plain.mainPhoto ?? 0 } : { photos: [], mainPhoto: 0 }
}

/** Рядок варіанту з товару (збереженого варіанту або товару, який стає першим варіантом). */
function rowOf(p, storeId, currencies, defaults = null) {
  const own = p.variant?.own ?? {}
  const sameSale = defaults && (Number(p.salePrice) || 0) === defaults.salePrice && (p.saleCurrency || BASE_CURRENCY) === defaults.saleCurrency
  const samePurchase = defaults && (Number(p.purchasePrice) || 0) === defaults.purchasePrice && (p.purchaseCurrency || BASE_CURRENCY) === defaults.purchaseCurrency
  // своя ціна — позначена своєю або відрізняється від ціни товару (змінили в приході чи через «Змінити ціну»)
  const ownSale = !defaults || own.sale || !sameSale
  const ownPurchase = !defaults || own.purchase || !samePurchase
  return {
    id: p.id,
    sku: p.sku ?? '',
    code: p.code ?? '',
    purchase: ownPurchase ? priceText(p.purchasePrice, currencies, p.purchaseCurrency) : '',
    purchaseCurrency: ownPurchase ? p.purchaseCurrency || BASE_CURRENCY : '',
    price: ownSale ? priceText(p.salePrice, currencies, p.saleCurrency) : '',
    saleCurrency: ownSale ? p.saleCurrency || BASE_CURRENCY : '',
    qty: qtyText(stockAt(p, storeId)),
    photos: (own.photos ?? p.variant?.ownPhotos) ? (p.photos ?? []) : null,
    mainPhoto: p.mainPhoto ?? 0,
  }
}

/** Стан вкладки з уже збережених варіантів: характеристики — у збереженому порядку. */
export function variantsOf(product, products, storeId, currencies = []) {
  if (!product?.variant?.groupId) return emptyVariants()
  const siblings = siblingsOf(product, products)
  const defaults = variantDefaults(product, products)
  const attributes = (product.variant.attributes ?? []).map((a) => ({ name: a.name, values: [...a.values] }))
  const rows = {}
  for (const p of siblings) {
    for (const o of optionsOf(p)) {
      let a = attributes.find((x) => x.name === o.name)
      if (!a) attributes.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
    rows[keyOf(optionsOf(p))] = rowOf(p, storeId, currencies, defaults)
  }
  // поєднання, яких у товару немає (прибрали раніше), — «не створювати», а не знову як нові
  for (const options of combos(attributes)) {
    const key = keyOf(options)
    if (!rows[key]) rows[key] = blankRow(false)
  }
  return { ...emptyVariants(), attributes, rows }
}

/**
 * Рядки таблиці: [{ options, key, row }]. self — товар, який редагуємо, але він ще без характеристик: він стає ПЕРШИМ
 * варіантом (його id, артикул, код, ціни й кількість), щоб поява характеристик не створювала дубль.
 */
export function variantRows(state, self, storeId, currencies = []) {
  const list = combos(state.attributes).map((options) => ({ options, key: keyOf(options), row: state.rows[keyOf(options)] }))
  const taken = list.some((x) => x.row?.id)
  return list.map((x, index) => {
    if (x.row) return x
    if (self && !self.variant && !taken && index === 0) {
      // ціни — «як у товару» (вони в «Основне»), фото — товару
      return { ...x, row: { ...rowOf(self, storeId, currencies), price: '', saleCurrency: '', purchase: '', purchaseCurrency: '', photos: null } }
    }
    return { ...x, row: blankRow() }
  })
}

/** Рядок піде в збереження: новий і не прибраний, або збережений і не позначений на видалення. */
export const isKept = (row) => (row.id ? !row.remove : row.create !== false)

/** Підказки «Швидко додати» для поширених характеристик — значення, яких ще немає, одним натисканням. */
const VALUE_PRESETS = [
  { match: /розмір|size/i, values: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] },
  { match: /колір|колiр|color/i, values: ['Чорний', 'Білий', 'Сірий', 'Синій', 'Червоний', 'Зелений', 'Бежевий'] },
  { match: /об.?єм|об.?ем/i, values: ['250 мл', '330 мл', '500 мл', '1 л', '1,5 л', '4 л'] },
  { match: /вага/i, values: ['100 г', '250 г', '500 г', '1 кг'] },
]
/** Назви характеристик на вибір (можна ввести свою). */
const ATTRIBUTE_NAMES = ['Колір', 'Розмір', 'Об’єм', 'Вага', 'Матеріал', 'Смак', 'Довжина']

/** Назва характеристики: поле + підказки (ще не використані назви, що містять уведене); ↑ ↓ — вибір, Enter — взяти. */
function AttributeNameInput({ value, onChange, taken = [], index }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listId = useId()
  const query = value.trim().toLocaleLowerCase('uk')
  const options = ATTRIBUTE_NAMES.filter((name) => !taken.includes(name) && name !== value && (!query || name.toLocaleLowerCase('uk').includes(query)))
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
          placeholder="Назва"
          aria-label={`Назва характеристики ${index + 1}`}
          className="w-full sm:w-32"
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target === inputRef.current) event.preventDefault()
        }}
        className="w-44 p-2"
      >
        <div id={listId} role="listbox" aria-label="Назви характеристик" className="flex flex-col">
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
              className={cn('flex h-9 w-full items-center rounded-md px-2 text-left text-sm outline-none', i === active && 'bg-gs-100')}
            >
              {name}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Значення характеристики — теги з × і поле для нового (Enter / кома / вихід із поля — додає); під ним «Швидко додати». */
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
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-1 rounded-md bg-gs-bg px-1 py-1 shadow-gs-border focus-within:shadow-gs-input-focus">
        {attribute.values.map((value) => (
          <span key={value} className="inline-flex h-6 items-center gap-0.5 rounded-sm bg-gs-100 pr-0.5 pl-2 text-xs font-medium">
            {value}
            <button
              type="button"
              className="flex size-5 items-center justify-center rounded-sm text-gs-900 outline-none hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-gs-blue"
              aria-label={`Прибрати «${value}»`}
              onClick={() => onChange({ ...attribute, values: attribute.values.filter((v) => v !== value) })}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault()
              add()
            } else if (event.key === 'Backspace' && !draft && attribute.values.length) {
              onChange({ ...attribute, values: attribute.values.slice(0, -1) })
            }
          }}
          onBlur={add}
          placeholder={attribute.values.length ? `+ ${attribute.name ? attribute.name.toLocaleLowerCase('uk') : 'значення'}` : 'Значення через кому'}
          aria-label={`Нове значення «${attribute.name || 'характеристики'}»`}
          className="h-7 min-w-28 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-gs-700"
        />
      </div>
      {quick.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-muted-foreground">Швидко:</span>
          {quick.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => onChange({ ...attribute, values: [...attribute.values, value] })}
              className="inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs font-medium text-gs-900 outline-none hover:bg-gs-a200 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-gs-blue"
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

/** Ціна + валюта в одному полі; порожньо — сірим ціна товару («як у товару»). */
function PriceInput({ label, value, currency, placeholder, onValue, onCurrency, currencies }) {
  const choices = currencyChoices(currencies)
  return (
    <AddonField className="w-32">
      <AddonInput
        aria-label={label}
        value={value}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        onChange={(e) => onValue(e.target.value)}
        className="pr-1 text-right font-medium tabular-nums placeholder:font-normal placeholder:text-gs-700"
      />
      {choices.length > 1 ? (
        <AddonSelect
          value={currency}
          onValueChange={onCurrency}
          label={`Валюта: ${label}`}
          mono
          options={choices.map((c) => ({ value: c.code, label: c.code, symbol: currencySymbol(c.code, c.kind) }))}
        />
      ) : (
        <AddonText className="pl-1">₴</AddonText>
      )}
    </AddonField>
  )
}

/**
 * Фото варіанту: свої (до 8) або як у товару. Коли характеристик кілька — «Для всіх «Синій»»: однакові фото всім
 * варіантам цього значення першої характеристики (одне фото на колір для всіх розмірів).
 */
function VariantPhotosDialog({ target, onOpenChange, onApply }) {
  const [draft, setDraft] = useState(null)
  const [wasTarget, setWasTarget] = useState(null)
  if (target !== wasTarget) {
    setWasTarget(target)
    if (target) setDraft({ own: target.row.photos != null, photos: target.row.photos ?? [], mainPhoto: target.row.mainPhoto ?? 0, all: Boolean(target.groupValue) })
  }
  const open = Boolean(target && draft)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Фото · {target?.label}</DialogTitle>
        </DialogHeader>
        {draft && (
          <div className="flex flex-col gap-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium">Свої фото</span>
                <span className="text-xs text-muted-foreground">Вимкнено — фото товару (вкладка «Основне»)</span>
              </span>
              <Switch checked={draft.own} onCheckedChange={(own) => setDraft((d) => ({ ...d, own }))} aria-label="Свої фото варіанту" />
            </label>
            {draft.own && (
              <>
                <ProductPhotos
                  fieldProps={{ 'aria-label': `Додати фото «${target.label}»` }}
                  value={draft.photos}
                  onChange={(photos) => setDraft((d) => ({ ...d, photos }))}
                  main={draft.mainPhoto}
                  onMain={(mainPhoto) => setDraft((d) => ({ ...d, mainPhoto }))}
                />
                <p className="text-xs text-muted-foreground">До {MAX_PRODUCT_PHOTOS} фото: JPG, PNG, WebP або GIF, до 10 МБ</p>
              </>
            )}
            {target.groupValue && (
              <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm">
                <Switch checked={draft.all} onCheckedChange={(all) => setDraft((d) => ({ ...d, all }))} aria-label={`Для всіх «${target.groupValue}»`} />
                Для всіх «{target.groupValue}» ({target.groupCount})
              </label>
            )}
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              onApply(draft.own ? { photos: draft.photos, mainPhoto: draft.mainPhoto } : { photos: null, mainPhoto: 0 }, draft.all)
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

/**
 * Вкладка «Варіанти»: «Характеристики» (назва → значення тегами; до 3) → «Варіанти · N» + «Штрихкоди всім без коду» →
 * таблиця. Прибрані поєднання — рядком під таблицею («Повернути»). defaults — ціни й фото товару з вкладки «Основне»
 * (для сірих підказок).
 */
export function VariantsTab({ state, onChange, self, storeId, defaults, currencies = [], showPurchase = true, canQuantity = true, canDelete = true }) {
  const set = (patch) => onChange({ ...state, ...patch, error: '' })
  const [photosFor, setPhotosFor] = useState(null)
  const rows = variantRows(state, self, storeId, currencies)
  const kept = rows.filter((x) => isKept(x.row))
  const dropped = rows.filter((x) => !isKept(x.row))
  const setRow = (key, patch) => {
    const current = rows.find((x) => x.key === key)?.row ?? blankRow()
    set({ rows: { ...state.rows, [key]: { ...current, ...patch } } })
  }
  const setAttribute = (index, next) => set({ attributes: state.attributes.map((a, i) => (i === index ? next : a)) })
  const removeAttribute = (index) => set({ attributes: state.attributes.filter((_, i) => i !== index) })
  const addAttribute = () => {
    const used = state.attributes.map((a) => a.name)
    const name = ATTRIBUTE_NAMES.find((n) => !used.includes(n)) ?? ''
    set({ attributes: [...state.attributes, { name, values: [] }] })
  }
  const groupName = state.attributes.filter((a) => a.name.trim() && a.values.length).length > 1 ? state.attributes.find((a) => a.name.trim() && a.values.length)?.name.trim() : null
  const codesMissing = kept.filter((x) => !x.row.code.trim()).length
  const fillCodes = () => {
    const taken = kept.flatMap((x) => [x.row.code, x.row.sku]).filter(Boolean)
    const next = { ...state.rows }
    for (const x of kept) {
      if (x.row.code.trim()) continue
      const code = generateSku(taken)
      taken.push(code)
      next[x.key] = { ...x.row, code }
    }
    set({ rows: next })
  }
  const sharedPhoto = defaults.photos?.[defaults.mainPhoto ?? 0] ?? defaults.photos?.[0]
  const salePlaceholder = defaults.salePrice ? priceText(defaults.salePrice, currencies, defaults.saleCurrency) || defaults.salePrice : '0,00'
  const purchasePlaceholder = defaults.purchasePrice ? priceText(defaults.purchasePrice, currencies, defaults.purchaseCurrency) || defaults.purchasePrice : '0,00'

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="variants-attributes" className="flex flex-col gap-2">
        <h3 id="variants-attributes" className="text-sm font-medium">
          Характеристики
        </h3>
        {state.attributes.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Колір, розмір, об’єм… Додайте характеристику і її значення — варіанти з’являться самі, у кожного свій артикул, штрихкод і залишок.
          </p>
        )}
        {state.attributes.map((attribute, index) => (
          <div key={index} className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="flex items-center gap-2">
              <AttributeNameInput
                index={index}
                value={attribute.name}
                taken={state.attributes.filter((_, i) => i !== index).map((a) => a.name)}
                onChange={(name) => setAttribute(index, { ...attribute, name })}
              />
              <Hint label="Прибрати характеристику">
                <Button type="button" variant="quiet" size="icon" className="sm:hidden" aria-label={`Прибрати «${attribute.name || 'характеристику'}»`} onClick={() => removeAttribute(index)}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </Hint>
            </div>
            <AttributeValues attribute={attribute} onChange={(next) => setAttribute(index, next)} />
            <Hint label="Прибрати характеристику">
              <Button type="button" variant="quiet" size="icon" className="max-sm:hidden" aria-label={`Прибрати «${attribute.name || 'характеристику'}»`} onClick={() => removeAttribute(index)}>
                <Trash2 aria-hidden="true" />
              </Button>
            </Hint>
          </div>
        ))}
        {state.attributes.length < MAX_ATTRIBUTES && (
          <div>
            <Button type="button" variant={state.attributes.length ? 'ghost' : 'secondary'} onClick={addAttribute}>
              <Plus aria-hidden="true" />
              Характеристика
            </Button>
          </div>
        )}
      </section>

      {rows.length > 0 && (
        <section aria-labelledby="variants-list" className="flex flex-col gap-2">
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <h3 id="variants-list" className="mr-auto text-sm font-medium tabular-nums">
              Варіанти · {kept.length}
            </h3>
            {codesMissing > 0 && (
              <Button type="button" variant="secondary" onClick={fillCodes}>
                <WandSparkles aria-hidden="true" />
                Штрихкоди всім без коду · {codesMissing}
              </Button>
            )}
          </div>
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <table className="w-full min-w-[46rem] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs text-gs-900">
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Фото</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Варіант</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Артикул</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Штрихкод</th>
                  {showPurchase && <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Закупівля</th>}
                  <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Ціна</th>
                  <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Кількість</th>
                  <th className="h-8 border-b border-gs-a400 px-1">
                    <span className="sr-only">Прибрати</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {kept.map(({ key, options, row }) => {
                  const photo = row.photos ? (row.photos[row.mainPhoto ?? 0] ?? row.photos[0]) : sharedPhoto
                  const first = options[0]?.value
                  const label = options.map((o) => o.value).join(SEP)
                  return (
                    <tr key={key}>
                      <td className="px-1 py-1">
                        <Hint label={row.photos ? 'Свої фото' : 'Фото товару — натисніть, щоб дати свої'}>
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            aria-label={`Фото «${label}»`}
                            onClick={() =>
                              setPhotosFor({
                                key,
                                row,
                                label,
                                groupValue: groupName ? first : null,
                                groupCount: kept.filter((x) => x.options[0]?.value === first).length,
                              })
                            }
                            className={cn(
                              'flex size-9 items-center justify-center overflow-hidden rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                              photo ? 'bg-white shadow-gs-border' : 'text-gs-700 shadow-[inset_0_0_0_1px_var(--gs-alpha-400)] hover:text-gs-1000'
                            )}
                          >
                            {photo ? (
                              <ProductPhoto src={photo} className={cn('size-full object-contain', !row.photos && 'opacity-60')} fallback={<ImagePlus className="size-4 text-gs-700" aria-hidden="true" />} />
                            ) : (
                              <ImagePlus className="size-4" aria-hidden="true" />
                            )}
                          </button>
                        </Hint>
                      </td>
                      <td className="px-1 py-1 font-medium whitespace-nowrap">
                        {label}
                        {row.id && self?.id === row.id && !self.variant && <span className="block text-xs font-normal text-muted-foreground">цей товар</span>}
                      </td>
                      <td className="px-1 py-1">
                        <Input value={row.sku} onChange={(e) => setRow(key, { sku: e.target.value })} maxLength={50} spellCheck={false} autoComplete="off" aria-label={`Артикул «${label}»`} className="w-32 font-mono text-xs" />
                      </td>
                      <td className="px-1 py-1">
                        <AddonField className="w-40">
                          <AddonInput
                            value={row.code}
                            onChange={(e) => setRow(key, { code: e.target.value })}
                            maxLength={50}
                            spellCheck={false}
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="Сканувати"
                            aria-label={`Штрихкод «${label}»`}
                            className="font-mono text-xs"
                          />
                          {!row.code.trim() && (
                            <Hint label="Згенерувати штрихкод">
                              <AddonButton
                                aria-label={`Згенерувати штрихкод «${label}»`}
                                className="px-2"
                                onClick={() => setRow(key, { code: generateSku(kept.flatMap((x) => [x.row.code, x.row.sku]).filter(Boolean)) })}
                              >
                                <WandSparkles aria-hidden="true" />
                              </AddonButton>
                            </Hint>
                          )}
                        </AddonField>
                      </td>
                      {showPurchase && (
                        <td className="px-1 py-1">
                          <div className="flex justify-end">
                            <PriceInput
                              label={`закупівля «${label}»`}
                              value={row.purchase}
                              currency={row.purchaseCurrency || defaults.purchaseCurrency || BASE_CURRENCY}
                              placeholder={purchasePlaceholder}
                              onValue={(purchase) => setRow(key, { purchase, purchaseCurrency: row.purchaseCurrency || defaults.purchaseCurrency || BASE_CURRENCY })}
                              onCurrency={(purchaseCurrency) => setRow(key, { purchaseCurrency })}
                              currencies={currencies}
                            />
                          </div>
                        </td>
                      )}
                      <td className="px-1 py-1">
                        <div className="flex justify-end">
                          <PriceInput
                            label={`ціна «${label}»`}
                            value={row.price}
                            currency={row.saleCurrency || defaults.saleCurrency || BASE_CURRENCY}
                            placeholder={salePlaceholder}
                            onValue={(price) => setRow(key, { price, saleCurrency: row.saleCurrency || defaults.saleCurrency || BASE_CURRENCY })}
                            onCurrency={(saleCurrency) => setRow(key, { saleCurrency })}
                            currencies={currencies}
                          />
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        <div className="flex justify-end">
                          <Input
                            value={row.qty}
                            onChange={(e) => setRow(key, { qty: e.target.value })}
                            disabled={!canQuantity}
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="0"
                            aria-label={`Кількість «${label}»`}
                            className="w-20 text-right tabular-nums"
                          />
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        {(!row.id || canDelete) && (
                          <Hint label={row.id ? 'Видалити варіант (після «Зберегти»)' : 'Прибрати'}>
                            <Button
                              type="button"
                              variant="quiet"
                              size="icon"
                              aria-label={`Прибрати «${label}»`}
                              onClick={() => setRow(key, row.id ? { remove: true } : { create: false })}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </Hint>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {dropped.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="min-w-0">
                Прибрані: {dropped.slice(0, 4).map((x) => x.key).join(', ')}
                {dropped.length > 4 && ` і ще ${dropped.length - 4}`}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  const next = { ...state.rows }
                  for (const x of dropped) next[x.key] = x.row.id ? { ...x.row, remove: false } : { ...x.row, create: true }
                  set({ rows: next })
                }}
              >
                <RotateCcw aria-hidden="true" />
                Повернути · {dropped.length}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Сірим — як у товару (вкладка «Основне»): змінили там — змінилось у всіх. Впишіть своє, щоб змінити лише цей варіант.
          </p>
        </section>
      )}

      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}

      <VariantPhotosDialog
        target={photosFor}
        onOpenChange={(open) => !open && setPhotosFor(null)}
        onApply={(patch, all) => {
          if (!photosFor) return
          const first = rows.find((x) => x.key === photosFor.key)?.options[0]?.value
          const targets = all && photosFor.groupValue ? kept.filter((x) => x.options[0]?.value === first) : kept.filter((x) => x.key === photosFor.key)
          const next = { ...state.rows }
          for (const x of targets) next[x.key] = { ...x.row, ...patch }
          set({ rows: next })
        }}
      />
    </div>
  )
}
