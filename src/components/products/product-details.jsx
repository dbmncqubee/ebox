import { Fragment, useMemo, useState } from 'react'

import { ProductPhoto } from '@/components/product-photo'
import { ProductSupply } from '@/components/products/product-supply'
import { StockPlaces } from '@/components/products/stock-elsewhere'
import { ProductPhotosDialog } from '@/components/products/product-photos-dialog'
import { ProductThumb } from '@/components/product-thumb'
import { groupPriceText, groupState } from '@/components/products/variant-row'
import { StockBadge } from '@/components/stock-badge'
import { optionLabel, optionsOf } from '@/lib/variants'
import { SpecsList } from '@/components/products/product-specs'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { minStockAt, stockState, UNITS } from '@/lib/products'
import { useStockView } from '@/hooks/use-stock-here'
import { movesStock, storeEvents, testReceipt } from '@/lib/shifts'
import { DOC_TYPES, lineDelta } from '@/lib/stock-docs'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { isVatPayerNetwork } from '@/lib/prro'
import { VAT_RATES, vatKey } from '@/lib/vat'
import { cn, round3 } from '@/lib/utils'

/** Колір великого залишку «Тут / Усього» (як мітка StockBadge): на мінімумі чи нижче — жовтий, немає — червоний. */
const HERE_TONE = { ok: '', low: 'text-gs-amber-fg', out: 'text-destructive' }
const hereText = (state, text) => (state === 'out' ? 'Немає' : text === 'є' ? 'Є' : text)
import { effectiveRule, groupPath, groupsOf } from '@/lib/discounts'
import { ListBox } from '@/components/list-box'
import { PANEL_DL, PANEL_HEADING, PANEL_LIST, PANEL_STATS } from '@/components/panel-styles'
import { qtyFormat } from '@/lib/format'

/** Знижка на касі для товару: «до 5%», «до 10,00 ₴ за од.», «заборонено», «без обмежень». */
function discountText(network, product) {
  const { rule } = effectiveRule(network, product)
  if (rule.mode === 'off') return 'Заборонено'
  if (rule.mode === 'percent') return `До ${String(rule.value).replace('.', ',')}%`
  if (rule.mode === 'amount') return `До ${rule.value.toFixed(2).replace('.', ',')} ₴ за од.`
  return 'Без обмежень'
}


/** Ціна у валюті товару + (якщо не гривня) сума в гривнях під нею. */
function Price({ value, code, currencies, rates, huge = false, rounding = null }) {
  const isBase = !code || code === BASE_CURRENCY
  // ціна в гривнях — за спільним заокругленням мережі (рішення власника 2026-12-02); змінилась — під нею введена
  if (isBase) {
    const shown = roundPrice(Number(value ?? 0), rounding)
    return (
      <div className="flex flex-col gap-1">
        <span className={cn('tabular-nums', huge ? 'text-2xl leading-none font-semibold tracking-tight' : 'text-sm')}>{formatUah(shown)}</span>
        {shown !== Number(value ?? 0) && <span className="text-xs text-muted-foreground tabular-nums">до заокр. {formatUah(value ?? 0)}</span>}
      </div>
    )
  }
  const uah = roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
  return (
    <div className="flex flex-col gap-1">
      <span className={cn('tabular-nums', huge ? 'text-2xl leading-none font-semibold tracking-tight' : 'text-sm')}>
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
/* places — «Уся мережа» на сторінці «Товари»: «Усього» замість «Тут», без мінімуму й руху (вони — окремої точки).
   group — товар з варіантами (lib/variants): загальні фото, ціна «від», залишок разом і варіанти рядками (onSelect — картка варіанта). */
export function ProductDetails({ network, store, places = null, product: one, group = null, onSelect, showPurchase = true }) {
  const rates = useRates()
  const currencies = network.currencies ?? []
  const product = useMemo(() => (group ? { ...one, ...group.face } : one), [one, group])
  const photos = product.photos ?? []
  const main = Math.min(product.mainPhoto ?? 0, Math.max(photos.length - 1, 0))
  const [viewing, setViewing] = useState(false)
  const unit = (UNITS[product.unit] ?? UNITS.pcs).short ?? ''
  // залишок очима людини: де їй видно лише «є / немає» — без чисел (lib/rules stockMode)
  const sv = useStockView(network)
  const hereId = places ? null : store.id
  const qtyOf = (p) => (places ? round3(places.reduce((acc, x) => acc + sv.qty(p, x.item.id), 0)) : sv.qty(p, store.id))
  const stateOf = (p) => stockState(qtyOf(p), places || !sv.exactAt(store.id) ? 0 : minStockAt(p, store.id))
  const here = group ? round3(group.variants.reduce((acc, p) => acc + qtyOf(p), 0)) : qtyOf(product)
  const hereState = group ? groupState(group.variants, stateOf) : stateOf(product)
  const uahOf = (p) => (p.salePrice == null || p.salePrice === '' ? null : roundPrice(!p.saleCurrency || p.saleCurrency === BASE_CURRENCY ? Number(p.salePrice) : toUah(p.salePrice, resolveRate(currencies, p.saleCurrency, rates)), roundingOf(network)))
  const supplyOf = useMemo(() => group?.variants ?? [product], [group, product])
  return (
    <>
      {/* Фото — маленьке поруч із ціною (власник 2026-12-16, варіант А): велике займало пів екрана, залишки йшли вниз.
          Натиснули — на весь екран. Без фото — лише ціна */}
      {/* Ціна продажу — найбільшим (її шукають першою), «Тут» — праворуч; лінія під ними (стиль сайту, варіант «А») */}
      <div className={cn(PANEL_STATS, photos.length > 0 && 'items-center')}>
        {photos.length > 0 && (
          <button type="button" onClick={() => setViewing(true)} aria-label={photos.length > 1 ? `Відкрити фото на весь екран, усього ${photos.length}` : 'Відкрити фото на весь екран'} data-keep-frame="" className="relative block size-24 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-gs-line bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue">
            <ProductPhoto slot="panel" src={photos[main]} alt={product.name} className="size-full object-contain" />
            {/* фото кілька — скільки; гортають їх у вікні на весь екран */}
            {photos.length > 1 && <span aria-hidden="true" className="absolute right-1 bottom-1 rounded-full bg-black/60 px-1.5 text-2xs leading-4.5 font-semibold text-white tabular-nums">{photos.length}</span>}
          </button>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-small text-muted-foreground">Ціна продажу</span>
          {group ? (
            <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{groupPriceText(group.variants, uahOf)}</span>
          ) : (
            <Price value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} huge />
          )}
        </div>
        <div className="flex min-w-0 flex-col items-end gap-1.5 text-right">
          <span className="text-small text-muted-foreground">{places ? 'Усього' : 'Тут'}</span>
          <span className={cn('text-lg leading-tight font-semibold tabular-nums', HERE_TONE[hereState])}>
            {hereText(hereState, sv.text(here, product.unit, hereId))}
          </span>
        </div>
      </div>

      {/* залишки по точках — одразу під ціною (власник 2026-12-16): їх шукають частіше за артикул;
          кількість або «є / немає», працівнику — «Попросити» (рішення власника 2026-11-25) */}
      <StockPlaces network={network} store={store} places={places} products={supplyOf} unit={unit} />

      {/* Дані: назва → значення, без ліній (власник 2026-12-10, варіант C) */}
      <dl className={PANEL_DL}>
        {/* ціна закупівлі — лише з правилом «Бачити ціну закупівлі» */}
        {/* варіант — чим відрізняється: Колір · Чорний, Розмір · M */}
        {!group &&
          optionsOf(product).map((o) => (
            <Fragment key={o.name}>
              <dt className="text-muted-foreground">{o.name}</dt>
              <dd className="break-words">{o.value}</dd>
            </Fragment>
          ))}
        {showPurchase && !group && (
          <>
            <dt className="text-muted-foreground">Закупівля</dt>
            <dd>
              <Price value={product.purchasePrice} code={product.purchaseCurrency} currencies={currencies} rates={rates} />
            </dd>
          </>
        )}
        {!group && product.sku && (
          <>
            <dt className="text-muted-foreground">Артикул</dt>
            <dd className="font-mono break-all">{product.sku}</dd>
          </>
        )}
        {!group && product.code && (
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
        {!group && isVatPayerNetwork(network) && (
          <>
            <dt className="text-muted-foreground">ПДВ</dt>
            <dd>
              {VAT_RATES[vatKey(product.vat)].letter} — {VAT_RATES[vatKey(product.vat)].label}
            </dd>
          </>
        )}
        {!group && !places && sv.exactAt(store.id) && minStockAt(product, store.id) > 0 && (
          <>
            <dt className="text-muted-foreground">Мін. залишок</dt>
            <dd>
              {String(minStockAt(product, store.id)).replace('.', ',')} {unit}
            </dd>
          </>
        )}
      </dl>

      {/* характеристики: Бренд · Bosch… (вкладка «Характеристики» вікна товару) */}
      {!group && <SpecsList product={product} headingClass={PANEL_HEADING} />}

      {group && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Варіанти</h3>
          <ListBox as="ul" className={PANEL_LIST}>
            {group.variants.map((p) => {
              const uah = uahOf(p)
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onSelect?.(p.id)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <ProductThumb product={p} name={optionLabel(p)} />
                    <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{optionLabel(p)}</span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
                      <span className="text-sm tabular-nums">{uah == null ? '—' : formatUah(uah)}</span>
                      <StockBadge state={stateOf(p)} text={sv.text(qtyOf(p), p.unit, hereId)} />
                    </span>
                  </button>
                </li>
              )
            })}
          </ListBox>
        </section>
      )}


      <ProductSupply network={network} products={supplyOf} showPurchase={showPurchase} />

      {!places && !group && <ProductMovements store={store} product={product} />}

      <ProductPhotosDialog product={viewing ? { ...product, mainPhoto: main } : undefined} open={viewing} onOpenChange={setViewing} />
    </>
  )
}

const MOVEMENTS_SHOWN = 10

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
      // передоплата й чергова сплата замовлення товар не рухають — рух лише в остаточному чеку; чек тестової каси — теж ні
      if ((event.type !== 'receipt' && event.type !== 'return') || !movesStock(event.receipt) || testReceipt(event.receipt)) continue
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
      // скасоване в дорозі: відправили й повернули — два рухи (історію не стираємо)
      if (isTransfer && doc.status === 'cancelled' && doc.fromId === store.id) {
        const label = `Переміщення · ${doc.number} → ${doc.toName}`
        list.push({ id: `${doc.id}-out`, at: doc.sentAt, label, delta: -line.quantity })
        list.push({ id: `${doc.id}-back`, at: doc.cancelledAt, label: `${label} · скасовано`, delta: line.quantity })
        continue
      }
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
      <ListBox as="ul" className={PANEL_LIST}>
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
                move.delta > 0 && 'text-gs-green-fg'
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
