import { useSyncExternalStore } from 'react'
import { getProductsSnapshot, subscribe } from '@/lib/products'

/** Порівняння назв — як localeCompare(…, 'uk'), але один Intl.Collator на всю програму (у рази швидше на 20 000 товарів). */
export const ukCollator = new Intl.Collator('uk')
const byName = (a, b) => ukCollator.compare(a.name, b.name)

// мережа → { all, net, sorted }: останній знімок, товари мережі в порядку знімка і за назвою
const cache = new Map()

/**
 * Товари мережі за назвою з урахуванням попереднього результату: змінились лише ціни / залишки (назви й порядок ті самі —
 * продаж, зміна ціни, синхронізація) — не сортуємо 20 000 заново, а підставляємо нові об’єкти на ті самі місця; нічого
 * в мережі не змінилось — той самий масив (сторінки не перераховують фільтри й рядки).
 */
function networkProducts(all, networkId) {
  const prev = cache.get(networkId)
  if (prev?.all === all) return prev.sorted
  const net = all.filter((p) => p.networkId === networkId)
  let sorted = null
  if (prev && prev.net.length === net.length) {
    let same = true
    const changed = new Map()
    for (let i = 0; i < net.length; i++) {
      const was = prev.net[i]
      const now = net[i]
      if (was === now) continue
      // інший товар на цьому місці чи інша назва — порядок міг змінитись: сортуємо заново
      if (was.id !== now.id || was.name !== now.name) {
        same = false
        break
      }
      changed.set(now.id, now)
    }
    if (same) sorted = changed.size ? prev.sorted.map((p) => changed.get(p.id) ?? p) : prev.sorted
  }
  // сортування стабільне: однакові назви — у порядку знімка (як і раніше)
  if (!sorted) sorted = [...net].sort(byName)
  cache.set(networkId, { all, net, sorted })
  return sorted
}

/**
 * Каталог товаров сети (по названию) — один и тот же во всех магазинах;
 * количество в конкретном магазине — stockAt(product, storeId).
 * Доступ к сети / магазину проверяет страница — через useNetwork.
 */
export function useNetworkProducts(networkId) {
  const all = useSyncExternalStore(subscribe, getProductsSnapshot)
  return networkProducts(all, networkId)
}
