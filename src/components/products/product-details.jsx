import { useEffect, useMemo, useRef, useState } from 'react'
import { Store, Warehouse } from 'lucide-react'

import { ProductPhoto } from '@/components/product-photo'
import { ProductSupply } from '@/components/products/product-supply'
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
import { cn, round3 } from '@/lib/utils'
import { effectiveRule, groupPath, groupsOf } from '@/lib/discounts'
import { ListBox } from '@/components/list-box'
import { PANEL_DL, PANEL_HEADING, PANEL_STATS } from '@/components/panel-styles'
import { Hint } from '@/components/ui/tooltip'
import { groupStockAt, optionLabel, range, valueOf, variantGrid } from '@/lib/variants'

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
function Price({ value, code, currencies, rates, big, huge = false, rounding = null }) {
  const isBase = !code || code === BASE_CURRENCY
  const uah = isBase ? null : roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
  return (
    <div className="flex flex-col gap-1">
      <span className={cn('tabular-nums', huge ? 'text-2xl leading-none font-semibold tracking-tight' : big ? 'text-lg leading-tight font-semibold' : 'text-sm')}>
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
/* places — «Уся мережа» на сторінці «Товари»: «Усього» замість «Тут», без мінімуму й руху (вони — окремої точки). */
export function ProductDetails({ network, store, places = null, product, showPurchase = true }) {
  const rates = useRates()
  const currencies = network.currencies ?? []
  const photos = product.photos ?? []
  const main = Math.min(product.mainPhoto ?? 0, Math.max(photos.length - 1, 0))
  const [shownIndex, setShownIndex] = useState(main)
  const [viewing, setViewing] = useState(false)
  const current = photos[shownIndex] ? shownIndex : main
  const unit = (UNITS[product.unit] ?? UNITS.pcs).short ?? ''
  const here = places ? round3(places.reduce((acc, x) => acc + stockAt(product, x.item.id), 0)) : stockAt(product, store.id)
  const supplyOf = useMemo(() => [product], [product])
  // стрілки ← / → — попереднє / наступне фото цього товару, поки панель відкрита (рішення власника 2026-11-21);
  // у полях, меню й відкритих вікнах стрілки працюють як завжди; закрита панель (inert) не слухає
  const photosRef = useRef(null)
  const flip = useRef(null)
  flip.current = (step) => setShownIndex((current + step + photos.length) % photos.length)
  useEffect(() => {
    if (photos.length < 2) return
    const onKey = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const box = photosRef.current
      if (!box || box.closest('[inert]')) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="tablist"], [role="radiogroup"], [role="slider"]')) return
      // відкрите вікно поверх панелі (напр. фото на весь екран) — стрілки його
      const open = document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]')
      if ([...open].some((layer) => !layer.contains(box))) return
      event.preventDefault()
      flip.current(event.key === 'ArrowRight' ? 1 : -1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [photos.length])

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
        <div ref={photosRef} className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setViewing(true)}
            aria-label="Відкрити фото на весь екран"
            data-keep-frame="" className="cursor-pointer overflow-hidden surface rounded-xl bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
          >
            <ProductPhoto src={photos[current]} alt={product.name} className="aspect-[4/3] w-full object-contain" />
          </button>
          {photos.length > 1 && (
            <ul className="flex flex-wrap gap-3" aria-label="Усі фото">
              {photos.map((src, index) => (
                <li key={`${index}-${src.length}`}>
                  <button
                    type="button"
                    onClick={() => setShownIndex(index)}
                    aria-label={`Фото ${index + 1}`}
                    aria-current={index === current ? 'true' : undefined}
                    className={cn(
                      'block size-14 cursor-pointer overflow-hidden rounded-md bg-white shadow-gs-border outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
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

      {/* Ціна продажу — найбільшим (її шукають першою), «Тут» — праворуч; лінія під ними (стиль сайту, варіант «А») */}
      <div className={PANEL_STATS}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[13px] text-muted-foreground">Ціна продажу</span>
          <Price value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} huge />
        </div>
        <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
          <span className="text-[13px] text-muted-foreground">{places ? 'Усього' : 'Тут'}</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">
            {amount.format(here)} {unit}
          </span>
        </div>
      </div>

      {/* Дані: назва → значення, лінія під кожним рядком */}
      <dl className={PANEL_DL}>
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
            <dt className="text-muted-foreground">Штрихкод</dt>
            <dd className="font-mono break-all">{product.code}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Одиниця</dt>
        <dd>{(UNITS[product.unit] ?? UNITS.pcs).label ?? unit}</dd>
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
        {!places && minStockAt(product, store.id) > 0 && (
          <>
            <dt className="text-muted-foreground">Мін. залишок</dt>
            <dd>
              {String(minStockAt(product, store.id)).replace('.', ',')} {unit}
            </dd>
          </>
        )}
      </dl>

      {/* Залишки в мережі: назва → кількість; поточна точка — «тут», пов’язані — «склад магазину» / «постачає сюди» */}
      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>Залишки</h3>
        <ListBox as="ul">
          {locations.map((location) => {
            const Icon = location.kind === 'stores' ? Store : Warehouse
            const here = !places && location.id === store.id
            return (
              <li key={location.id} className="flex min-h-11 items-center gap-2 px-3 py-2.5">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {location.name}
                  {here && <span className="text-muted-foreground"> · тут</span>}
                  {!places && !here && linked.has(location.id) && (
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

      <ProductSupply network={network} products={supplyOf} showPurchase={showPurchase} />

      {!places && <ProductMovements store={store} product={product} />}

      <ProductPhotosDialog product={viewing ? { ...product, mainPhoto: current } : undefined} open={viewing} onOpenChange={setViewing} />
    </>
  )
}

/**
 * Подробиці товару з характеристиками (рішення власника 2026-11-22, макет А2): фото за значеннями першої характеристики
 * (колір) → ціна (діапазон) і «Тут» (разом) → залишки тут за варіантами: сіткою «колір × розмір» при двох характеристиках,
 * інакше списком (жовте — менше мінімуму, заштриховане — такого варіанту немає) → дані → залишки в мережі (разом).
 */
export function VariantGroupDetails({ network, store, places = null, group, showPurchase = true }) {
  const rates = useRates()
  const currencies = network.currencies ?? []
  const first = group.variants[0]
  const unit = (UNITS[first?.unit] ?? UNITS.pcs).short ?? ''
  const rounding = roundingOf(network)
  // фото — по одному на значення першої характеристики (у першого варіанту цього значення з фото)
  const firstAttr = group.attributes[0]
  const thumbs = (firstAttr?.values ?? [])
    .map((value) => {
      const p = group.variants.find((v) => valueOf(v, firstAttr.name) === value && v.photos?.length)
      return p ? { value, product: p, src: p.photos[Math.min(p.mainPhoto ?? 0, p.photos.length - 1)] } : null
    })
    .filter(Boolean)
  const unique = thumbs.filter((t, i) => thumbs.findIndex((x) => x.src === t.src) === i)
  const [shown, setShown] = useState(0)
  const [viewing, setViewing] = useState(false)
  const current = unique[shown] ?? unique[0]
  // стрілки ← / → — попереднє / наступне фото (як у панелі звичайного товару), поки панель відкрита; у полях, меню
  // й відкритих вікнах стрілки працюють як завжди; закрита панель (inert) не слухає
  const photosRef = useRef(null)
  const flip = useRef(null)
  flip.current = (step) => setShown((i) => ((unique.indexOf(current) < 0 ? 0 : unique.indexOf(current)) + step + unique.length) % unique.length)
  useEffect(() => {
    if (unique.length < 2) return
    const onKey = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const box = photosRef.current
      if (!box || box.closest('[inert]')) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="tablist"], [role="radiogroup"], [role="slider"]')) return
      const open = document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]')
      if ([...open].some((layer) => !layer.contains(box))) return
      event.preventDefault()
      flip.current(event.key === 'ArrowRight' ? 1 : -1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [unique.length])

  const uah = (p) => (p.saleCurrency && p.saleCurrency !== BASE_CURRENCY ? roundPrice(toUah(p.salePrice, resolveRate(currencies, p.saleCurrency, rates)), rounding) : Number(p.salePrice) || 0)
  const prices = range(group.variants.map(uah))
  const purchases = range(group.variants.map((p) => (p.purchaseCurrency && p.purchaseCurrency !== BASE_CURRENCY ? toUah(p.purchasePrice, resolveRate(currencies, p.purchaseCurrency, rates)) : Number(p.purchasePrice) || 0)))
  const rangeText = (r) => (!r ? '—' : r.min === r.max ? formatUah(r.min) : `${formatUah(r.min).replace(/\s?₴$/, '')}–${formatUah(r.max)}`)
  const stockOf = (p) => (places ? round3(places.reduce((acc, x) => acc + stockAt(p, x.item.id), 0)) : stockAt(p, store.id))
  const here = round3(group.variants.reduce((acc, p) => acc + stockOf(p), 0))
  const grid = variantGrid(group)
  const cellTone = (p) => {
    if (!p) return 'na'
    const n = stockOf(p)
    const low = (id) => minStockAt(p, id) > 0 && stockAt(p, id) < minStockAt(p, id)
    if (places ? places.some((x) => low(x.item.id)) : low(store.id)) return 'low'
    return n === 0 ? 'zero' : 'ok'
  }
  const toneClass = {
    // клітинки без рамок (стиль сайту): число на тлі панелі; такого варіанту немає — легке штрихування
    ok: 'font-medium',
    zero: 'text-gs-700',
    low: 'font-semibold text-amber-600 dark:text-amber-400',
    na: 'bg-[repeating-linear-gradient(-45deg,transparent_0_5px,var(--gs-alpha-200)_5px_6px)]',
  }
  const hereKind = kindOfLocation(network, store.id)
  const linked = new Set(hereKind ? linkedLocations(network, hereKind, store.id).map((l) => l.id) : [])
  const locations = [
    ...network.stores.map((s) => ({ ...s, kind: 'stores' })),
    ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' })),
  ]
    .filter((l) => l.id === store.id || canSeeStockAt(network, store.id, l.id))
    .sort((a, b) => (a.id === store.id ? 0 : linked.has(a.id) ? 1 : 2) - (b.id === store.id ? 0 : linked.has(b.id) ? 1 : 2))

  return (
    <>
      {current && (
        <div ref={photosRef} className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setViewing(true)}
            aria-label="Відкрити фото на весь екран"
            data-keep-frame="" className="cursor-pointer overflow-hidden surface rounded-xl bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
          >
            <ProductPhoto src={current.src} alt={`${group.base} — ${current.value}`} className="aspect-[4/3] w-full object-contain" />
          </button>
          {unique.length > 1 && (
            <ul className="flex flex-wrap gap-3" aria-label={`Фото за «${firstAttr.name}»`}>
              {unique.map((t, index) => (
                <li key={t.value}>
                  <Hint label={t.value}>
                    <button
                      type="button"
                      onClick={() => setShown(index)}
                      aria-label={`Фото «${t.value}»`}
                      aria-current={t === current ? 'true' : undefined}
                      className={cn(
                        'block size-14 cursor-pointer overflow-hidden rounded-md bg-white shadow-gs-border outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                        t === current ? 'ring-2 ring-primary' : 'opacity-70 hover:opacity-100'
                      )}
                    >
                      <ProductPhoto src={t.src} className="size-full object-cover" loading="lazy" />
                    </button>
                  </Hint>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className={PANEL_STATS}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[13px] text-muted-foreground">Ціна продажу</span>
          <span className={cn('leading-none font-semibold tracking-tight tabular-nums', prices && prices.min !== prices.max ? 'text-xl' : 'text-2xl')}>{rangeText(prices)}</span>
        </div>
        <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
          <span className="text-[13px] text-muted-foreground">{places ? 'Усього' : 'Тут'}</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">
            {amount.format(here)} {unit}
          </span>
        </div>
      </div>

      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>{places ? 'Залишки в мережі за варіантами' : 'Залишки тут за варіантами'}</h3>
        {grid ? (
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1 text-sm">
              <thead>
                <tr>
                  <th className="px-1 text-left text-xs font-medium text-gs-900">
                    {grid.rowName} \ {grid.colName}
                  </th>
                  {grid.cols.map((c) => (
                    <th key={c} className="px-1 text-center text-xs font-medium text-gs-900">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r}>
                    <th className="max-w-28 truncate px-1 pr-2 text-left font-medium">{r}</th>
                    {grid.cols.map((c) => {
                      const p = grid.cell(r, c)
                      const tone = cellTone(p)
                      return (
                        <td key={c}>
                          <span
                            className={cn('flex h-8 min-w-10 items-center justify-center rounded-md px-1.5 tabular-nums', toneClass[tone])}
                            aria-label={p ? `${r} ${c}: ${amount.format(stockOf(p))} ${unit}` : `${r} ${c}: такого варіанту немає`}
                          >
                            {p ? amount.format(stockOf(p)) : ''}
                          </span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ListBox as="ul">
            {group.variants.map((p) => {
              const tone = cellTone(p)
              return (
                <li key={p.id} className="flex min-h-10 items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 truncate text-sm">{optionLabel(p)}</span>
                  <span className={cn('shrink-0 text-sm tabular-nums', tone === 'low' && 'font-semibold text-amber-600 dark:text-amber-400', tone === 'zero' && 'text-muted-foreground', tone === 'ok' && 'font-medium')}>
                    {amount.format(stockOf(p))} {unit}
                  </span>
                </li>
              )
            })}
          </ListBox>
        )}
        <p className="text-xs text-muted-foreground">Жовте — менше мінімального залишку{places ? ' хоч в одній точці' : ''}{grid ? ' · заштриховане — такого варіанту немає' : ''}</p>
      </section>

      <dl className={PANEL_DL}>
        <dt className="text-muted-foreground">Варіантів</dt>
        <dd>
          {group.variants.length} · {group.attributes.map((a) => a.name).join(', ')}
        </dd>
        {showPurchase && (
          <>
            <dt className="text-muted-foreground">Закупівля</dt>
            <dd className="tabular-nums">{rangeText(purchases)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Одиниця</dt>
        <dd>{(UNITS[first?.unit] ?? UNITS.pcs).label ?? unit}</dd>
        {groupPath(groupsOf(network), first?.groupId) && (
          <>
            <dt className="text-muted-foreground">Група</dt>
            <dd className="break-words">{groupPath(groupsOf(network), first.groupId)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Знижка</dt>
        <dd>{first ? discountText(network, first) : '—'}</dd>
      </dl>

      {locations.length > 1 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Залишки в мережі</h3>
          <ListBox as="ul">
            {locations.map((location) => {
              const Icon = location.kind === 'stores' ? Store : Warehouse
              return (
                <li key={location.id} className="flex min-h-11 items-center gap-2 px-3 py-2.5">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {location.name}
                    {!places && location.id === store.id && <span className="text-muted-foreground"> · тут</span>}
                  </span>
                  <span className="shrink-0 text-sm font-medium tabular-nums">
                    {amount.format(groupStockAt(group, location.id))} {unit}
                  </span>
                </li>
              )
            })}
          </ListBox>
        </section>
      )}

      <ProductSupply network={network} products={group.variants} showPurchase={showPurchase} />

      <ProductPhotosDialog product={viewing && current ? { ...current.product, name: `${group.base} — ${current.value}` } : undefined} open={viewing} onOpenChange={setViewing} />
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
  const unit = (UNITS[product.unit] ?? UNITS.pcs).short ?? ''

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
    <section className="flex flex-col gap-3">
      <h3 className={PANEL_HEADING}>Рух товару</h3>
      <ListBox as="ul">
        {moves.map((move) => (
          <li key={move.id} className="flex min-h-11 items-center justify-between gap-2 px-3 py-2.5">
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
