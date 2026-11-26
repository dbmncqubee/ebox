import { searchText, smartMatch } from '@/lib/smart-search'

// текст для пошуку — один раз на об’єкт товару (новий об’єкт після зміни — новий текст)
const cache = new WeakMap()

/**
 * Пошук товару (lib/smart-search.js): артикул, код, назва, значення характеристик (Bosch, Німеччина) — слова в будь-якому порядку,
 * без регістру й розділових знаків, з іншої розкладки теж.
 */
export function matchesProduct(product, query) {
  if (!query) return true
  let text = cache.get(product)
  if (text === undefined) {
    text = searchText([product.sku, product.code, product.name, ...(product.specs ?? []).map((s) => s.value)])
    cache.set(product, text)
  }
  return smartMatch(query, text)
}
