import { useMemo, useSyncExternalStore } from 'react'

import { useStockView } from '@/hooks/use-stock-here'
import { sortByName } from '@/lib/name-sort'
import { locationTotal, networkLocationsBrief } from '@/lib/networks'
import { getProductsSnapshot, pointProducts, subscribe } from '@/lib/products'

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
  // ті самі товари (змінились лише ціни / залишки) чи ще й нові в кінці (додали товар, завантаження з Excel частинами) —
  // нові сортуємо окремо й вливаємо у вже впорядковані, а не сортуємо всі 20 000 заново
  if (prev && prev.net.length <= net.length) {
    let same = true
    const changed = new Map()
    for (let i = 0; i < prev.net.length; i++) {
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
    if (same) {
      const base = changed.size ? prev.sorted.map((p) => changed.get(p.id) ?? p) : prev.sorted
      sorted = net.length === prev.net.length ? base : mergeByName(base, sortByName(net.slice(prev.net.length), ukCollator))
    }
  }
  // сортування стабільне: однакові назви — у порядку знімка (як і раніше)
  if (!sorted) sorted = sortByName(net, ukCollator)
  cache.set(networkId, { all, net, sorted })
  return sorted
}

/** Два списки за назвою → один; однакові назви — спершу з першого (як стабільне сортування знімка). */
function mergeByName(a, b) {
  const out = new Array(a.length + b.length)
  let i = 0
  let j = 0
  let k = 0
  while (i < a.length && j < b.length) out[k++] = byName(b[j], a[i]) < 0 ? b[j++] : a[i++]
  while (i < a.length) out[k++] = a[i++]
  while (j < b.length) out[k++] = b[j++]
  return out
}

const NONE = []

/**
 * Товари точки — для «Товарів» і каси (власник 2026-12-16: «выбранный магазин отображает товар … с кассой от выбранной кассы зависит
 * отображение товара в выбранной кассе и продажа»):
 *   catalogue — увесь каталог мережі; products — товари точки locationId (all — увесь каталог); unplaced — товари без точки
 *   (lib/products pointProducts): магазинів кілька — чиї вони, вирішує власник («Додати сюди» в «Товарах»).
 */
export function usePointProducts(network, networkId, locationId, { all = false } = {}) {
  const catalogue = useNetworkProducts(networkId)
  const view = useStockView(network)
  return useMemo(() => {
    if (all || locationTotal(network) <= 1) return { catalogue, products: catalogue, unplaced: NONE }
    return { catalogue, ...pointProducts(catalogue, locationId, networkLocationsBrief(networkId, null), view.placed) }
  }, [catalogue, view, network, networkId, locationId, all])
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
