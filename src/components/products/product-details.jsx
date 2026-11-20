import { Fragment, useMemo, useState } from 'react'
import { Store, Warehouse } from 'lucide-react'

import { ProductPhoto } from '@/components/product-photo'
import { ProductPhotosDialog } from '@/components/products/product-photos-dialog'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { minStockAt, stockAt, UNITS } from '@/lib/products'
import { storeEvents } from '@/lib/shifts'
import { DOC_TYPES, lineDelta } from '@/lib/stock-docs'
import { canSeeStockAt, kindOfLocation, linkedLocations } from '@/lib/networks'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { isVatPayerNetwork } from '@/lib/prro'
import { VAT_RATES, vatKey } from '@/lib/vat'
import { cn } from '@/lib/utils'
import { effectiveRule, groupPath, groupsOf } from '@/lib/discounts'
import { ListBox } from '@/components/list-box'

/** Знижка на касі для товару: «до 5%», «до 10,00 ₴ за од.», «заборонено», «без обмежень». */
function discountText(network, product) {
  const { rule } = effectiveRule(network, product)
  if (rule.mode === 'off') return 'Заборонено'
  if (rule.mode === 'percent') return `До ${String(rule.value).replace('.', ',')}%`
  if (rule.mode === 'amount') return `До ${rule.value.toFixed(2).replace('.', ',')} ₴ за од.`
  return 'Без обмежень'
}

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/** Ціна у валюті товару + (якщо не гривня) сума в гривнях під нею. */
function Price({ value, code, currencies, rates, big, rounding = null }) {
  const isBase = !code || code === BASE_CURRENCY
  const uah = isBase ? null : roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
  return (
    <div className="flex flex-col gap-1">
      <span className={cn('tabular-nums', big ? 'text-lg leading-tight font-semibold' : 'text-sm')}>
        {formatAmount(value, code || BASE_CURRENCY, kindOf(currencies, code))}
      </span>
      {!isBase && (
        <span className="text-xs text-muted-foreground tabular-nums">{uah == null ? 'курс недоступний' : `≈ ${formatUah(uah)}`}</span>
      )}
    </div>
  )
}

/**
 * Подробиці товару в правій панелі: фото (одразу, головне — велике, решта — мініатюри; немає фото —
 * блоку немає зовсім) → ціна продажу і кількість «Тут» → закупівля, артикул, код, одиниця → залишки
 * в усіх магазинах і складах мережі, які бачить користувач. Блоки через 24px (gap-4).
 */
export function ProductDetails({ network, store, product, showPurchase = true }) {
  const rates = useRates()
  const currencies = network.currencies ?? []
  const photos = product.photos ?? []
  const main = Math.min(product.mainPhoto ?? 0, Math.max(photos.length - 1, 0))
  const [shownIndex, setShownIndex] = useState(main)
  const [viewing, setViewing] = useState(false)
  const current = photos[shownIndex] ? shownIndex : main
  const unit = UNITS[product.unit]?.short ?? ''

  // Залишки: спершу ця точка, далі пов’язані з нею (склади магазину / магазини складу), потім інші
  const hereKind = kindOfLocation(network, store.id)
  const linked = new Set(hereKind ? linkedLocations(network, hereKind, store.id).map((l) => l.id) : [])
  const rank = (l) => (l.id === store.id ? 0 : linked.has(l.id) ? 1 : 2)
  const locations = [
    ...network.stores.map((s) => ({ ...s, kind: 'stores' })),
    ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' })),
  ]
    // чужі точки — лише ті, де учаснику можна бачити залишки (правило «Бачити залишки в інших точках мережі»)
    .filter((l) => l.id === store.id || canSeeStockAt(network, store.id, l.id))
    .sort((a, b) => rank(a) - rank(b))

  return (
    <>
      {/* Фото: велике 4:3 → 16px (як між усіма блоками панелі) → мініатюри 56px через 8px.
        Без фото — блоку немає зовсім (без заглушки) */}
      {photos.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setViewing(true)}
            aria-label="Відкрити фото на весь екран"
            className="cursor-pointer overflow-hidden surface rounded-2xl bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ProductPhoto src={photos[current]} alt={product.name} className="aspect-[4/3] w-full object-contain" />
          </button>
          {photos.length > 1 && (
            <ul className="flex flex-wrap gap-2" aria-label="Усі фото">
              {photos.map((src, index) => (
                <li key={`${index}-${src.length}`}>
                  <button
                    type="button"
                    onClick={() => setShownIndex(index)}
                    aria-label={`Фото ${index + 1}`}
                    aria-current={index === current ? 'true' : undefined}
                    className={cn(
                      'block size-14 cursor-pointer overflow-hidden rounded-md bg-white shadow-(--lift) outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      index === current ? 'ring-2 ring-primary' : 'opacity-70 hover:opacity-100'
                    )}
                  >
                    <ProductPhoto src={src} className="size-full object-cover" loading="lazy" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Ціна продажу і кількість тут — дві плашки, через 8px */}
      <div className="grid grid-cols-2 gap-2">
        <div className="surface flex flex-col gap-1 rounded-[18px] px-4 py-3">
          <span className="text-xs text-muted-foreground">Ціна продажу</span>
          <Price value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} big />
        </div>
        <div className="surface flex flex-col gap-1 rounded-[18px] px-4 py-3">
          <span className="text-xs text-muted-foreground">Тут</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">
            {amount.format(stockAt(product, store.id))} {unit}
          </span>
        </div>
      </div>

      {/* Дані: назва → значення, рядки через 8px */}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 text-sm">
        {/* ціна закупівлі — лише з правилом «Бачити ціну закупівлі» */}
        {showPurchase && (
          <>
            <dt className="text-muted-foreground">Закупівля</dt>
            <dd>
              <Price value={product.purchasePrice} code={product.purchaseCurrency} currencies={currencies} rates={rates} />
            </dd>
          </>
        )}
        {product.sku && (
          <>
            <dt className="text-muted-foreground">Артикул</dt>
            <dd className="font-mono break-all">{product.sku}</dd>
          </>
        )}
        {product.code && (
          <>
            <dt className="text-muted-foreground">Код</dt>
            <dd className="font-mono break-all">{product.code}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Одиниця</dt>
        <dd>{UNITS[product.unit]?.label ?? unit}</dd>
        {groupPath(groupsOf(network), product.groupId) && (
          <>
            <dt className="text-muted-foreground">Група</dt>
            <dd className="break-words">{groupPath(groupsOf(network), product.groupId)}</dd>
          </>
        )}
        {/* знижка на касі: що діє для товару (своє правило, групи чи мережі) */}
        <dt className="text-muted-foreground">Знижка</dt>
        <dd>{discountText(network, product)}</dd>
        {/* ставка ПДВ — лише в мережі-платника ПДВ */}
        {isVatPayerNetwork(network) && (
          <>
            <dt className="text-muted-foreground">ПДВ</dt>
            <dd>
              {VAT_RATES[vatKey(product.vat)].letter} — {VAT_RATES[vatKey(product.vat)].label}
            </dd>
          </>
        )}
        {minStockAt(product, store.id) > 0 && (
          <>
            <dt className="text-muted-foreground">Мін. залишок</dt>
            <dd>
              {String(minStockAt(product, store.id)).replace('.', ',')} {unit}
            </dd>
          </>
        )}
      </dl>

      {/* Залишки в мережі: назва → кількість; поточна точка — «тут», пов’язані — «склад магазину» / «постачає сюди» */}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Залишки</h3>
        <ListBox as="ul" className="rounded-[18px]">
          {locations.map((location) => {
            const Icon = location.kind === 'stores' ? Store : Warehouse
            const here = location.id === store.id
            return (
              <li key={location.id} className="flex min-h-10 items-center gap-2 px-4 py-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {location.name}
                  {here && <span className="text-muted-foreground"> · тут</span>}
                  {!here && linked.has(location.id) && (
                    <span className="text-muted-foreground">{hereKind === 'stores' ? ' · склад магазину' : ' · постачаємо'}</span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {amount.format(stockAt(product, location.id))} {unit}
                </span>
              </li>
            )
          })}
        </ListBox>
      </section>

      <ProductMovements store={store} product={product} />

      <ProductPhotosDialog product={viewing ? { ...product, mainPhoto: current } : undefined} open={viewing} onOpenChange={setViewing} />
    </>
  )
}

/** Найменше й найбільше: «22,31 $ – 24,25 $» і (не гривня) «≈ 1 000,00 ₴ – 1 090,00 ₴»; різні валюти — «Різна валюта». */
function PriceRange({ products, field, currencyField, currencies, rates, big, rounding = null }) {
  const size = cn('tabular-nums', big ? 'text-lg leading-tight font-semibold' : 'text-sm')
  const list = products.filter((p) => Number(p[field]) > 0)
  if (!list.length) return <span className={size}>—</span>
  const code = list[0][currencyField] || BASE_CURRENCY
  if (!list.every((p) => (p[currencyField] || BASE_CURRENCY) === code)) return <span className={size}>Різна валюта</span>
  const values = list.map((p) => Number(p[field]))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const fmt = (n) => formatAmount(n, code, kindOf(currencies, code))
  const isBase = code === BASE_CURRENCY
  const rate = isBase ? null : resolveRate(currencies, code, rates)
  const uah = (n) => formatUah(roundPrice(toUah(n, rate), rounding))
  return (
    <div className="flex flex-col gap-1">
      <span className={size}>{min === max ? fmt(min) : `${fmt(min)} – ${fmt(max)}`}</span>
      {!isBase && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {rate == null ? 'курс недоступний' : min === max ? `≈ ${uah(min)}` : `≈ ${uah(min)} – ${uah(max)}`}
        </span>
      )}
    </div>
  )
}

/**
 * Подробиці товару з варіантами в правій панелі (натиснули на рядок самого товару; рішення власника 2026-11-20):
 * БЕЗ фото (фото — у кожного варіанту) → ціна продажу (від–до) і кількість «Тут» усіх варіантів → закупівля (від–до),
 * кількість варіантів і значення ознак, одиниця, група, знижка → залишки всіх варіантів разом у кожній точці мережі.
 */
export function VariantGroupDetails({ network, store, group, showPurchase = true }) {
  const rates = useRates()
  const currencies = network.currencies ?? []
  const variants = group.variants
  const first = variants[0]
  const unit = UNITS[first?.unit]?.short ?? ''
  const sum = (locationId) => variants.reduce((acc, p) => acc + stockAt(p, locationId), 0)
  const hereKind = kindOfLocation(network, store.id)
  const linked = new Set(hereKind ? linkedLocations(network, hereKind, store.id).map((l) => l.id) : [])
  const rank = (l) => (l.id === store.id ? 0 : linked.has(l.id) ? 1 : 2)
  const locations = [
    ...network.stores.map((s) => ({ ...s, kind: 'stores' })),
    ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' })),
  ]
    .filter((l) => l.id === store.id || canSeeStockAt(network, store.id, l.id))
    .sort((a, b) => rank(a) - rank(b))
  const path = groupPath(groupsOf(network), first?.groupId)

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="surface flex flex-col gap-1 rounded-[18px] px-4 py-3">
          <span className="text-xs text-muted-foreground">Ціна продажу</span>
          <PriceRange products={variants} field="salePrice" currencyField="saleCurrency" currencies={currencies} rates={rates} rounding={roundingOf(network)} big />
        </div>
        <div className="surface flex flex-col gap-1 rounded-[18px] px-4 py-3">
          <span className="text-xs text-muted-foreground">Тут, усі варіанти</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">
            {amount.format(sum(store.id))} {unit}
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 text-sm">
        {showPurchase && (
          <>
            <dt className="text-muted-foreground">Закупівля</dt>
            <dd>
              <PriceRange products={variants} field="purchasePrice" currencyField="purchaseCurrency" currencies={currencies} rates={rates} />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Варіантів</dt>
        <dd className="tabular-nums">{variants.length}</dd>
        {group.attributes.map((a) => (
          <Fragment key={a.name}>
            <dt className="text-muted-foreground">{a.name}</dt>
            <dd className="break-words">{a.values.join(', ')}</dd>
          </Fragment>
        ))}
        <dt className="text-muted-foreground">Одиниця</dt>
        <dd>{UNITS[first?.unit]?.label ?? unit}</dd>
        {path && (
          <>
            <dt className="text-muted-foreground">Група</dt>
            <dd className="break-words">{path}</dd>
          </>
        )}
        {first && (
          <>
            <dt className="text-muted-foreground">Знижка</dt>
            <dd>{discountText(network, first)}</dd>
          </>
        )}
      </dl>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Залишки, усі варіанти</h3>
        <ListBox as="ul" className="rounded-[18px]">
          {locations.map((location) => {
            const Icon = location.kind === 'stores' ? Store : Warehouse
            const here = location.id === store.id
            return (
              <li key={location.id} className="flex min-h-10 items-center gap-2 px-4 py-2">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {location.name}
                  {here && <span className="text-muted-foreground"> · тут</span>}
                  {!here && linked.has(location.id) && (
                    <span className="text-muted-foreground">{hereKind === 'stores' ? ' · склад магазину' : ' · постачаємо'}</span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {amount.format(sum(location.id))} {unit}
                </span>
              </li>
            )
          })}
        </ListBox>
      </section>
    </>
  )
}

const MOVEMENTS_SHOWN = 10
const qtyFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * «Рух товару» в цьому магазині, нові зверху (до 10): продажі й повернення (чеки) і проведені
 * документи «Облік» (прихід, списання, інвентаризація). Рядок 40px+: що (№) і коли → зміна ±.
 */
function ProductMovements({ store, product }) {
  const openShifts = useShifts()
  const history = useShiftHistory()
  const docs = useStockDocs()
  const unit = UNITS[product.unit]?.short ?? ''

  const moves = useMemo(() => {
    const list = []
    for (const event of storeEvents(store.id, openShifts, history)) {
      if (event.type !== 'receipt' && event.type !== 'return') continue
      const qty = event.receipt.lines.filter((l) => l.productId === product.id).reduce((acc, l) => acc + l.quantity, 0)
      if (!qty) continue
      const sale = event.type === 'receipt'
      list.push({
        id: event.id,
        at: event.at,
        label: `${sale ? 'Продаж' : 'Повернення'} · чек №${event.receipt.number}`,
        delta: sale ? -qty : qty,
      })
    }
    for (const doc of docs) {
      const isTransfer = doc.type === 'transfer'
      if (isTransfer ? doc.fromId !== store.id && doc.toId !== store.id : doc.status !== 'posted' || doc.storeId !== store.id) continue
      const line = doc.lines.find((l) => l.productId === product.id)
      if (!line) continue
      const delta = lineDelta(doc, line, store.id)
      if (isTransfer) {
        if (!delta) continue
        const out = doc.fromId === store.id
        list.push({
          id: `${doc.id}-${out ? 'out' : 'in'}`,
          at: out ? doc.sentAt : doc.receivedAt,
          label: `Переміщення · ${doc.number} ${out ? '→ ' + doc.toName : '← ' + doc.fromName}`,
          delta,
        })
        continue
      }
      if (!delta && doc.type !== 'inventory') continue
      list.push({ id: doc.id, at: doc.postedAt, label: `${DOC_TYPES[doc.type].label} · ${doc.number}`, delta })
    }
    return list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MOVEMENTS_SHOWN)
  }, [store.id, openShifts, history, docs, product.id])

  if (moves.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Рух товару</h3>
      <ListBox as="ul" className="rounded-[18px]">
        {moves.map((move) => (
          <li key={move.id} className="flex min-h-10 items-center justify-between gap-2 px-4 py-2">
            <span className="flex min-w-0 flex-col gap-1">
              <span className="truncate text-sm">{move.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {dateFormat.format(new Date(move.at))}, {timeFormat.format(new Date(move.at))}
              </span>
            </span>
            <span
              className={cn(
                'shrink-0 text-sm font-medium tabular-nums',
                move.delta < 0 && 'text-destructive',
                move.delta > 0 && 'text-emerald-600 dark:text-emerald-400'
              )}
            >
              {move.delta > 0 ? '+' : move.delta < 0 ? '−' : ''}
              {qtyFormat.format(Math.abs(move.delta))} {unit}
            </span>
          </li>
        ))}
      </ListBox>
    </section>
  )
}
