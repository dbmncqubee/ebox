import { Fragment, useState } from 'react'

import { ProductPhoto } from '@/components/product-photo'
import { SpecsList } from '@/components/products/product-specs'
import { PANEL_DL, PANEL_HEADING } from '@/components/panel-styles'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useStockView } from '@/hooks/use-stock-here'
import { BASE_CURRENCY, formatAmount } from '@/lib/currencies'
import { can } from '@/lib/networks'
import { tillInfoFor } from '@/lib/till-info'
import { cn } from '@/lib/utils'

/**
 * «Про товар» на касі (рішення власника 2026-11-28): назва й ціна — завжди; фото, артикул, штрихкод, опис, характеристики
 * й залишки в інших точках — лише те, що увімкнено в «Каси й термінали» → «Картка товару на касі» (власник бачить усе).
 * Залишки інших точок — ще й за правилом «Бачити залишки інших точок». Порожніх рядків немає: чого в товару нема — не показуємо.
 */
export function ProductInfoDialog({ network, store, product, priceText, open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {product && <ProductInfo network={network} store={store} product={product} priceText={priceText} />}
      </DialogContent>
    </Dialog>
  )
}

function ProductInfo({ network, store, product, priceText }) {
  const show = tillInfoFor(network)
  const view = useStockView(network)
  const photos = show.photo ? (product.photos ?? []) : []
  const [shown, setShown] = useState(() => Math.min(product.mainPhoto ?? 0, Math.max(photos.length - 1, 0)))
  const others =
    show.stock && can(network, store.id, 'stockOthers')
      ? [...(network.stores ?? []), ...(network.warehouses ?? [])].filter((p) => p.id !== store.id).map((p) => ({ id: p.id, name: p.name, text: view.text(product, product.unit, p.id) }))
      : []
  const rows = [show.sku && product.sku && ['Артикул', product.sku], show.code && product.code && ['Штрихкод', product.code], ['Тут', view.text(product, product.unit, store.id)]].filter(Boolean)
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{product.name}</DialogTitle>
      </DialogHeader>
      {photos.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="overflow-hidden rounded-xl bg-white">
            <ProductPhoto src={photos[shown]} alt={product.name} className="aspect-[4/3] w-full object-contain" />
          </div>
          {photos.length > 1 && (
            <ul className="flex flex-wrap gap-2" aria-label="Усі фото">
              {photos.map((src, i) => (
                <li key={`${i}-${src.length}`}>
                  <button
                    type="button"
                    onClick={() => setShown(i)}
                    aria-label={`Фото ${i + 1}`}
                    aria-current={i === shown ? 'true' : undefined}
                    className={cn('block size-12 cursor-pointer overflow-hidden rounded-md bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue', i === shown ? 'ring-2 ring-gs-accent' : 'opacity-70 hover:opacity-100')}
                  >
                    <ProductPhoto src={src} className="size-full object-cover" loading="lazy" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="flex flex-col text-2xl font-semibold tabular-nums">
        {priceText}
        {/* ціна у валюті товару (5,50 $) — якщо дозволено (lib/till-info) */}
        {show.foreignPrice && product.saleCurrency && product.saleCurrency !== BASE_CURRENCY && (
          <span className="text-sm font-normal text-muted-foreground">{formatAmount(product.salePrice, product.saleCurrency)}</span>
        )}
      </p>
      <dl className={PANEL_DL}>
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd className={label === 'Тут' ? 'tabular-nums' : 'font-mono'}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      {show.description && product.description && (
        <section aria-label="Опис" className="flex flex-col gap-2">
          <h3 className={PANEL_HEADING}>Опис</h3>
          <p className="text-sm whitespace-pre-line">{product.description}</p>
        </section>
      )}
      {show.specs && <SpecsList product={product} headingClass={PANEL_HEADING} />}
      {others.length > 0 && (
        <section aria-label="В інших точках" className="flex flex-col gap-2">
          <h3 className={PANEL_HEADING}>В інших точках</h3>
          <dl className={PANEL_DL}>
            {others.map((p) => (
              <Fragment key={p.id}>
                <dt>{p.name}</dt>
                <dd className="tabular-nums">{p.text}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      )}
    </>
  )
}
