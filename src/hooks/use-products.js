import { useMemo, useSyncExternalStore } from 'react'
import { getProductsSnapshot, subscribe } from '@/lib/products'

/**
 * Каталог товаров сети (по названию) — один и тот же во всех магазинах;
 * количество в конкретном магазине — stockAt(product, storeId).
 * Доступ к сети / магазину проверяет страница — через useNetwork.
 */
export function useNetworkProducts(networkId) {
  const all = useSyncExternalStore(subscribe, getProductsSnapshot)
  return useMemo(
    () =>
      all
        .filter((p) => p.networkId === networkId)
        .sort((a, b) => a.name.localeCompare(b.name, 'uk')),
    [all, networkId]
  )
}
