import { useEffect } from 'react'
import { Navigate, useParams } from 'react-router-dom'

import { NotFound } from '@/components/not-found'
import { ProductDetails } from '@/components/products/product-details'
import { useNetwork } from '@/hooks/use-networks'
import { useNetworkProducts } from '@/hooks/use-products'
import { can, placeName } from '@/lib/networks'
import { networkPath } from '@/lib/routes'

/*
 * Запис як сторінка (Obsidian, етап 3, 2026-11-28): товар відкривається окремою вкладкою — як нотатка в Obsidian.
 * Ширина запису 704 по центру, поля 24 / 32; угорі назва 28/36, далі те саме, що в правій панелі «Товарів»:
 * ціна й залишки, властивості, залишки в інших точках, рух товару («Пов’язане»).
 * Адреса: /networks/:networkId/:kind/:itemId/products/:productId — відкривається кнопкою «Відкрити у вкладці» в панелі товару.
 */
export function ProductRecordPage({ kind = 'stores' }) {
  const { networkId, itemId, productId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.[kind]?.find((s) => s.id === itemId)
  const products = useNetworkProducts(networkId)
  const product = products.find((p) => p.id === productId)

  useEffect(() => {
    if (product) document.title = `${product.name} · ${network ? placeName(network) : ''} — EBox`
  }, [product, network])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!store) return <NotFound title="Точку не знайдено" />
  if (!can(network, store.id, 'productsView')) return <Navigate to={networkPath(network.id)} replace />
  if (!product) return <NotFound title="Товар не знайдено" />

  return (
    <article className="mx-auto flex w-full max-w-176 flex-col gap-6 px-8 pt-6 pb-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          {placeName(network)} / Товари / {store.name}
        </p>
        <h1 className="text-3xl font-bold text-balance break-words">{product.name}</h1>
      </header>
      <ProductDetails network={network} store={store} product={product} showPurchase={can(network, store.id, 'purchasePrice')} />
    </article>
  )
}
