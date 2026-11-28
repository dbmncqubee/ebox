import { useId, useRef, useState } from 'react'
import { ImagePlus, Loader2, Plus, RotateCcw, ScanBarcode, Star, Trash2, WandSparkles, X } from 'lucide-react'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { AddonButton, AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { ProductPhoto } from '@/components/product-photo'
import { fileToProductPhoto, ImageError } from '@/lib/image'
import { Hint } from '@/components/ui/tooltip'
import { BASE_CURRENCY, currencyChoices, currencySymbol, decimalToField, kindOf, priceDecimals } from '@/lib/currencies'
import { generateSku, MAX_PRODUCT_PHOTOS, minStockAt, stockAt } from '@/lib/products'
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
const blankRow = (create = true) => ({ sku: '', code: '', purchase: '', purchaseCurrency: '', price: '', saleCurrency: '', qty: '', min: '', photos: null, mainPhoto: 0, create })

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

/**
 * Мінімальний залишок товару в точці (вкладка «Основне») — найчастіший серед варіантів (рішення власника 2026-11-23:
 * у кожного варіанту може бути свій — у XL і M зазвичай різний; порожньо в таблиці — як у товару).
 */
export function variantMinDefault(product, products, storeId) {
  const counts = new Map()
  for (const p of siblingsOf(product, products)) {
    const n = minStockAt(p, storeId)
    counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
}

/** Фото товару (для варіантів без своїх) — у першого варіанту без своїх фото (немає такого — без фото). */
export function sharedPhotosOf(product, products) {
  if (!product?.variant?.groupId) return null
  const plain = siblingsOf(product, products).find((p) => !(p.variant.own?.photos ?? p.variant.ownPhotos))
  return plain ? { photos: plain.photos ?? [], mainPhoto: plain.mainPhoto ?? 0 } : { photos: [], mainPhoto: 0 }
}

/** Рядок варіанту з товару (збереженого варіанту або товару, який стає першим варіантом). */
function rowOf(p, storeId, currencies, defaults = null, minDefault = null) {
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
    // свій мінімальний залишок — лише коли відрізняється від товару
    min: minDefault != null && minStockAt(p, storeId) !== minDefault ? qtyText(minStockAt(p, storeId)) || '0' : '',
    photos: (own.photos ?? p.variant?.ownPhotos) ? (p.photos ?? []) : null,
    mainPhoto: p.mainPhoto ?? 0,
  }
}

/** Стан вкладки з уже збережених варіантів: характеристики — у збереженому порядку. */
export function variantsOf(product, products, storeId, currencies = []) {
  if (!product?.variant?.groupId) return emptyVariants()
  const siblings = siblingsOf(product, products)
  const defaults = variantDefaults(product, products)
  const minDefault = variantMinDefault(product, products, storeId)
  const attributes = (product.variant.attributes ?? []).map((a) => ({ name: a.name, values: [...a.values] }))
  const rows = {}
  for (const p of siblings) {
    for (const o of optionsOf(p)) {
      let a = attributes.find((x) => x.name === o.name)
      if (!a) attributes.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
    rows[keyOf(optionsOf(p))] = rowOf(p, storeId, currencies, defaults, minDefault)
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
      return { ...x, row: { ...rowOf(self, storeId, currencies), price: '', saleCurrency: '', purchase: '', purchaseCurrency: '', min: '', photos: null } }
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
      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-1 rounded-md bg-gs-100 px-1 py-1">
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
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-gs-1000 outline-none hover:bg-gs-200 focus-visible:outline-2 focus-visible:outline-gs-blue"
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
    // валюта «₴ UAH» — повністю (без обмеження 45% ширини поля), сума — решта
    <AddonField className="w-44 [&_[data-slot=select-trigger]]:max-w-none">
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
 * Фото варіанту в рядку таблиці (рішення власника 2026-11-22: без вікон, видно скільки і які):
 *  • квадрат — головне фото; своїх кілька — «стос» і лічильник «3»; фото товару (своїх немає) — блідо, з позначкою «спільне»;
 *  • своїх немає — натискання одразу відкриває вибір файлів; є — під квадратом стрічка всіх фото: натиснули фото — головне (★),
 *    × — прибрати одне, «Ще» — додати, «Як у товару» — прибрати всі свої;
 *  • фото можна просто ПЕРЕТЯГНУТИ на квадрат (або на стрічку) з провідника — додадуться до фото цього варіанту.
 */
function VariantPhotoCell({ label, row, shared, busy, onPick, onFiles, onChange }) {
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const own = row.photos ?? null
  const count = own?.length ?? 0
  const main = Math.min(row.mainPhoto ?? 0, Math.max(count - 1, 0))
  const photo = own ? own[main] : shared
  const drop = {
    onDragOver: (e) => {
      if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return
      e.preventDefault()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (e) => {
      e.preventDefault()
      setOver(false)
      onFiles(e.dataTransfer.files)
    },
  }
  const remove = (i) => {
    const next = own.filter((_, j) => j !== i)
    if (!next.length) {
      onChange({ photos: null, mainPhoto: 0 })
      setOpen(false)
      return
    }
    onChange({ photos: next, mainPhoto: i === main ? 0 : i < main ? main - 1 : main })
  }
  const square = (
    <button
      type="button"
      aria-label={own ? `Фото «${label}»: ${count}` : `Фото «${label}»: як у товару — додати свої`}
      aria-haspopup={own ? 'dialog' : undefined}
      disabled={busy}
      onClick={() => (own ? setOpen((v) => !v) : onPick())}
      {...drop}
      className={cn(
        'relative flex size-9 items-center justify-center rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
        photo ? 'bg-white shadow-gs-border' : 'text-gs-700 hover:bg-gs-100 hover:text-gs-1000',
        // «стос»: своїх фото кілька — позаду ще дві картки
        count > 1 && 'shadow-[0_0_0_1px_var(--gs-alpha-400),3px_3px_0_-1px_var(--gs-bg),3px_3px_0_0_var(--gs-alpha-400),6px_6px_0_-1px_var(--gs-bg),6px_6px_0_0_var(--gs-alpha-400)]',
        over && 'outline-2 outline-offset-2 outline-gs-blue'
      )}
    >
      <span className="flex size-full items-center justify-center overflow-hidden rounded-md">
        {busy ? (
          <Loader2 className="size-4 animate-spin text-gs-700" aria-hidden="true" />
        ) : photo ? (
          <ProductPhoto src={photo} className={cn('size-full object-contain', !own && 'opacity-50')} fallback={<ImagePlus className="size-4 text-gs-700" aria-hidden="true" />} />
        ) : (
          <ImagePlus className="size-4" aria-hidden="true" />
        )}
      </span>
      {count > 1 && (
        <span className="absolute -right-1.5 -bottom-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gs-1000 px-1 text-[10px] leading-none font-semibold text-gs-bg tabular-nums">
          {count}
        </span>
      )}
      {!own && photo && (
        <span className="absolute inset-x-0 -bottom-1.5 mx-auto w-fit rounded-sm bg-gs-bg px-1 text-[9px] leading-3 text-gs-900 shadow-gs-border">спільне</span>
      )}
    </button>
  )
  if (!own) {
    return <Hint label={photo ? 'Фото товару (спільне). Натисніть або перетягніть файли — у варіанту будуть свої' : 'Додати фото варіанту — натисніть або перетягніть файли'}>{square}</Hint>
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={`Свої фото: ${count} — натисніть, щоб побачити`}>
        <PopoverAnchor asChild>{square}</PopoverAnchor>
      </Hint>
      <PopoverContent align="start" sideOffset={8} className="w-auto max-w-[22rem] p-3" {...drop}>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium">
              {label} · {count} з {MAX_PRODUCT_PHOTOS}
            </span>
            <span className="text-xs text-muted-foreground">натисніть фото — головне</span>
          </div>
          <ul className="grid grid-cols-4 gap-2">
            {own.map((src, i) => (
              <li key={`${i}-${src.length}`} className="group/ph relative">
                <button
                  type="button"
                  aria-label={i === main ? `Фото ${i + 1} — головне` : `Зробити фото ${i + 1} головним`}
                  onClick={() => onChange({ mainPhoto: i })}
                  className={cn(
                    'block size-16 overflow-hidden rounded-md bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                    i === main ? 'ring-2 ring-gs-1000' : 'shadow-gs-border'
                  )}
                >
                  <ProductPhoto src={src} className="size-full object-cover" />
                </button>
                {i === main && (
                  <span className="pointer-events-none absolute bottom-1 left-1 flex size-4 items-center justify-center rounded-full bg-gs-1000 text-gs-bg">
                    <Star className="size-2.5 fill-current" aria-hidden="true" />
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Прибрати фото ${i + 1}`}
                  onClick={() => remove(i)}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-gs-1000 text-gs-bg opacity-0 outline-none group-hover/ph:opacity-100 hover:bg-gs-red focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-gs-blue pointer-coarse:opacity-100"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </li>
            ))}
            {count < MAX_PRODUCT_PHOTOS && (
              <li>
                <button
                  type="button"
                  onClick={onPick}
                  disabled={busy}
                  aria-label="Додати фото"
                  className="flex size-16 flex-col items-center justify-center gap-1 rounded-md text-xs text-gs-900 shadow-[inset_0_0_0_1px_var(--gs-alpha-400)] outline-none hover:bg-gs-100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-gs-blue"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
                  Ще
                </button>
              </li>
            )}
          </ul>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">Можна перетягнути файли сюди</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                onChange({ photos: null, mainPhoto: 0 })
                setOpen(false)
              }}
            >
              <RotateCcw aria-hidden="true" />
              Як у товару
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Фото на все значення першої характеристики («Чорний» — для всіх розмірів): квадрат + назва значення. Натискання або
 * перетягнуті файли — однакові фото всім варіантам цього значення; × — знову фото товару. «різні» — у варіантів значення
 * свої фото не однакові (кожному дали окремо в таблиці).
 */
function ValuePhoto({ item, shared, busy, onPick, onFiles, onClear }) {
  const [over, setOver] = useState(false)
  const own = item.photos
  const photo = own ? own[Math.min(item.main, own.length - 1)] : shared
  return (
    <li className="flex flex-col items-center gap-1">
      <div className="relative">
        <Hint label={own ? `Фото для всіх «${item.value}» (${item.count}) — натисніть, щоб замінити` : `Дати одне фото всім «${item.value}» (${item.count})`}>
          <button
            type="button"
            aria-label={`Фото для всіх «${item.value}»`}
            disabled={busy}
            onClick={onPick}
            onDragOver={(e) => {
              if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              onFiles(e.dataTransfer.files)
            }}
            className={cn(
              'flex size-12 items-center justify-center overflow-hidden rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
              photo ? 'bg-white shadow-gs-border' : 'text-gs-700 hover:bg-gs-100 hover:text-gs-1000',
              over && 'outline-2 outline-offset-2 outline-gs-blue'
            )}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin text-gs-700" aria-hidden="true" />
            ) : photo ? (
              <ProductPhoto src={photo} className={cn('size-full object-contain', !own && 'opacity-50')} fallback={<ImagePlus className="size-4 text-gs-700" aria-hidden="true" />} />
            ) : (
              <ImagePlus className="size-4" aria-hidden="true" />
            )}
          </button>
        </Hint>
        {own && (
          <Hint label={`Прибрати фото всіх «${item.value}» — буде фото товару`}>
            <button
              type="button"
              aria-label={`Прибрати фото всіх «${item.value}»`}
              onClick={onClear}
              className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-gs-1000 text-gs-bg outline-none hover:bg-gs-red focus-visible:outline-2 focus-visible:outline-gs-blue"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </Hint>
        )}
      </div>
      <span className="max-w-20 truncate text-xs font-medium">{item.value}</span>
      {item.mixed && <span className="-mt-1 text-[10px] text-muted-foreground">різні</span>}
    </li>
  )
}

/**
 * Вкладка «Варіанти»: «Характеристики» (назва → значення тегами; до 3) → «Варіанти · N» + «Штрихкоди всім без коду» →
 * таблиця. Прибрані поєднання — рядком під таблицею («Повернути»). defaults — ціни й фото товару з вкладки «Основне»
 * (для сірих підказок). Фото варіанту — VariantPhotoCell (лічильник, стрічка фото, перетягування файлів).
 */
export function VariantsTab({ state, onChange, self, storeId, defaults, currencies = [], showPurchase = true, canQuantity = true, canDelete = true, serialCounts = null }) {
  const set = (patch) => onChange({ ...state, ...patch, error: '' })
  // фото варіанту (рішення власника 2026-11-22): без вікна — квадрат фото одразу відкриває вибір файлів; вибрані фото —
  // лише цього варіанту; × на квадраті — знову фото товару (вкладка «Основне», однакові для всіх варіантів)
  const fileRef = useRef(null)
  const photoKey = useRef(null)
  const [photoBusy, setPhotoBusy] = useState(null)
  const [photoError, setPhotoError] = useState('')
  // поки фото обробляються, стан вкладки міг змінитися — застосовуємо до найсвіжішого
  const latest = useRef(state)
  latest.current = state
  const applyRow = (key, patch) => {
    const cur = latest.current
    const row = variantRows(cur, self, storeId, currencies).find((x) => x.key === key)?.row ?? blankRow()
    onChange({ ...cur, rows: { ...cur.rows, [key]: { ...row, ...patch } }, error: '' })
  }
  // файли фото варіанту key: додати до його фото (до 8); у кого своїх ще немає — стають його фото
  const addPhotos = async (key, list) => {
    const cur = variantRows(latest.current, self, storeId, currencies).find((x) => x.key === key)?.row
    const have = cur?.photos ?? []
    const files = Array.from(list ?? []).filter((f) => /^image\//.test(f.type)).slice(0, Math.max(0, MAX_PRODUCT_PHOTOS - have.length))
    if (!files.length) {
      if (list?.length && have.length >= MAX_PRODUCT_PHOTOS) setPhotoError(`У варіанту вже ${MAX_PRODUCT_PHOTOS} фото — більше не можна.`)
      return
    }
    setPhotoError('')
    setPhotoBusy(key)
    const photos = []
    const problems = []
    for (const file of files) {
      try {
        photos.push(await fileToProductPhoto(file))
      } catch (err) {
        problems.push(err instanceof ImageError ? err.message : `«${file.name}»: не вдалося прочитати файл.`)
      }
    }
    if (photos.length) {
      const now = variantRows(latest.current, self, storeId, currencies).find((x) => x.key === key)?.row
      const before = now?.photos ?? []
      applyRow(key, { photos: [...before, ...photos].slice(0, MAX_PRODUCT_PHOTOS), mainPhoto: before.length ? (now.mainPhoto ?? 0) : 0 })
    }
    setPhotoError(problems.join(' '))
    setPhotoBusy(null)
  }
  // одне фото на весь колір (рішення власника 2026-11-22): файли — однаковими фото ВСІМ варіантам зі значенням value
  // першої характеристики (усім розмірам «Чорний»), замість їхніх своїх
  const setValuePhotos = async (value, list) => {
    const files = Array.from(list ?? []).filter((f) => /^image\//.test(f.type)).slice(0, MAX_PRODUCT_PHOTOS)
    if (!files.length) return
    setPhotoError('')
    setPhotoBusy(`v:${value}`)
    const photos = []
    const problems = []
    for (const file of files) {
      try {
        photos.push(await fileToProductPhoto(file))
      } catch (err) {
        problems.push(err instanceof ImageError ? err.message : `«${file.name}»: не вдалося прочитати файл.`)
      }
    }
    if (photos.length) applyValue(value, { photos, mainPhoto: 0 })
    setPhotoError(problems.join(' '))
    setPhotoBusy(null)
  }
  const applyValue = (value, patch) => {
    const cur = latest.current
    const next = { ...cur.rows }
    for (const x of variantRows(cur, self, storeId, currencies)) {
      if (isKept(x.row) && x.options[0]?.value === value) next[x.key] = { ...x.row, ...patch }
    }
    onChange({ ...cur, rows: next, error: '' })
  }
  const onPhotoFiles = (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    const target = photoKey.current
    if (target && typeof target === 'object') setValuePhotos(target.value, files)
    else if (target != null) addPhotos(target, files)
  }
  const pickValuePhotos = (value) => {
    photoKey.current = { value }
    fileRef.current?.click()
  }
  const pickPhotos = (key) => {
    photoKey.current = key
    fileRef.current?.click()
  }
  const rows = variantRows(state, self, storeId, currencies)
  const kept = rows.filter((x) => isKept(x.row))
  const dropped = rows.filter((x) => !isKept(x.row))
  // штрихкод варіанта камерою (телефон, планшет): ключ рядка, який заповнюємо
  const [scanRow, setScanRow] = useState(null)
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
  // фото за першою характеристикою — коли характеристик дві й більше (колір × розмір)
  const used = state.attributes.filter((a) => a.name.trim() && a.values.length)
  const byValue =
    used.length > 1
      ? used[0].values
          .map((value) => {
            const list = kept.filter((x) => x.options[0]?.value === value)
            if (!list.length) return null
            const first = list[0].row.photos
            const same = list.every((x) => JSON.stringify(x.row.photos ?? null) === JSON.stringify(first ?? null))
            return { value, count: list.length, photos: same ? first : null, mixed: !same, main: same ? (list[0].row.mainPhoto ?? 0) : 0 }
          })
          .filter(Boolean)
      : []
  const salePlaceholder = defaults.salePrice ? priceText(defaults.salePrice, currencies, defaults.saleCurrency) || defaults.salePrice : '0,00'
  const purchasePlaceholder = defaults.purchasePrice ? priceText(defaults.purchasePrice, currencies, defaults.purchaseCurrency) || defaults.purchasePrice : '0,00'

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="variants-attributes" className="flex flex-col gap-2">
        <h3 id="variants-attributes" className="text-sm font-medium">
          Чим відрізняються варіанти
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
                <Button type="button" variant="secondary" size="icon" className="sm:hidden" aria-label={`Прибрати «${attribute.name || 'характеристику'}»`} onClick={() => removeAttribute(index)}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </Hint>
            </div>
            <AttributeValues attribute={attribute} onChange={(next) => setAttribute(index, next)} />
            <Hint label="Прибрати характеристику">
              <Button type="button" variant="secondary" size="icon" className="max-sm:hidden" aria-label={`Прибрати «${attribute.name || 'характеристику'}»`} onClick={() => removeAttribute(index)}>
                <Trash2 aria-hidden="true" />
              </Button>
            </Hint>
          </div>
        ))}
        {state.attributes.length < MAX_ATTRIBUTES && (
          <div>
            <Button type="button" variant="secondary" onClick={addAttribute}>
              <Plus aria-hidden="true" />
              Характеристика
            </Button>
          </div>
        )}
      </section>

      <BarcodeScannerDialog
        open={scanRow != null}
        onOpenChange={(open) => !open && setScanRow(null)}
        onDetected={(code) => {
          setRow(scanRow, { code })
          setScanRow(null)
        }}
      />
      {rows.length > 0 && (
        <section aria-labelledby="variants-list" className="flex flex-col gap-2">
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <h3 id="variants-list" className="mr-auto text-sm font-medium tabular-nums">
              Варіанти · {kept.length}
            </h3>
            {codesMissing > 0 && (
              <Button type="button" variant="secondary" onClick={fillCodes}>
                <WandSparkles aria-hidden="true" />
                Згенерувати штрихкоди · {codesMissing}
              </Button>
            )}
          </div>
          {byValue.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">
                Фото за «{used[0].name.trim()}» — одне на всі варіанти цього значення. Натисніть або перетягніть файли.
              </span>
              <ul className="flex flex-wrap gap-3">
                {byValue.map((v) => (
                  <ValuePhoto
                    key={v.value}
                    item={v}
                    shared={sharedPhoto}
                    busy={photoBusy === `v:${v.value}`}
                    onPick={() => pickValuePhotos(v.value)}
                    onFiles={(files) => setValuePhotos(v.value, files)}
                    onClear={() => applyValue(v.value, { photos: null, mainPhoto: 0 })}
                  />
                ))}
              </ul>
            </div>
          )}
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <table className="w-full min-w-[60rem] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs text-gs-900">
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Фото</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Варіант</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Артикул</th>
                  <th className="h-8 border-b border-gs-a400 px-1 font-medium">Штрихкод</th>
                  {showPurchase && <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Закупівля</th>}
                  <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Ціна</th>
                  <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Кількість</th>
                  <th className="h-8 border-b border-gs-a400 px-1 text-right font-medium">Мін. залишок</th>
                  <th className="h-8 border-b border-gs-a400 px-1">
                    <span className="sr-only">Прибрати</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {kept.map(({ key, options, row }) => {
                  const label = options.map((o) => o.value).join(SEP)
                  return (
                    <tr key={key}>
                      <td className="px-1 py-1">
                        <VariantPhotoCell
                          label={label}
                          row={row}
                          shared={sharedPhoto}
                          busy={photoBusy === key}
                          onPick={() => pickPhotos(key)}
                          onFiles={(files) => addPhotos(key, files)}
                          onChange={(patch) => setRow(key, patch)}
                        />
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
                          {/* штрихкод варіанта камерою — лише на сенсорних пристроях */}
                          <AddonButton aria-label={`Сканувати штрихкод «${label}» камерою`} className="px-2 pointer-fine:hidden" onClick={() => setScanRow(key)}>
                            <ScanBarcode aria-hidden="true" />
                          </AddonButton>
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
                          {/* унікальні номери: кількість — скільки екземплярів (вписуються нижче, у кожного варіанту свої) */}
                          {serialCounts ? (
                            <span className="flex h-9 w-20 items-center justify-end text-sm tabular-nums text-gs-900">{serialCounts(key, row.id)}</span>
                          ) : (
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
                          )}
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        <div className="flex justify-end">
                          {/* свій мінімальний залишок варіанту; порожньо — сірим той, що в товару (вкладка «Основне») */}
                          <Input
                            value={row.min ?? ''}
                            onChange={(e) => setRow(key, { min: e.target.value })}
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder={defaults.minStock ? String(defaults.minStock) : '0'}
                            aria-label={`Мінімальний залишок «${label}»`}
                            className="w-20 text-right font-medium tabular-nums placeholder:font-normal placeholder:text-gs-700"
                          />
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        {(!row.id || canDelete) && (
                          <Hint label={row.id ? 'Видалити варіант (після «Зберегти»)' : 'Прибрати'}>
                            <Button
                              type="button"
                              variant="secondary"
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
                variant="secondary"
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
            Сірим — як у товару (поля вище): змінили там — змінилось у всіх. Впишіть своє чи дайте своє фото, щоб змінити лише цей варіант.
          </p>
        </section>
      )}

      {photoError && (
        <p role="alert" className="text-sm text-destructive">
          {photoError}
        </p>
      )}
      <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onPhotoFiles} />

      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}

    </div>
  )
}
