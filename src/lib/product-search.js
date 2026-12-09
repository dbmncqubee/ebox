import { warmCodeIndex, warmProductEan } from '@/lib/barcode'
import { compileQuery, searchText, tokensOf } from '@/lib/smart-search'

// текст для пошуку — один раз на об’єкт товару (новий об’єкт після зміни — новий текст)
const cache = new WeakMap()

function textOf(product) {
  let text = cache.get(product)
  if (text === undefined) {
    text = searchText([product.sku, product.code, ...(product.altCodes ?? []), product.name, ...(product.specs ?? []).map((s) => s.value)])
    cache.set(product, text)
  }
  return text
}

/**
 * Пошук товару (lib/smart-search.js): артикул, код, назва, значення характеристик (Bosch, Німеччина) — слова в будь-якому порядку,
 * без регістру й розділових знаків, з іншої розкладки теж. Запит розбираємо раз → (товар) => так / ні (на кожну літеру по 20 000 товарів).
 * Порожній запит — null (фільтра немає).
 */
export function productMatcher(query) {
  if (!query || !tokensOf(query).length) return null
  const test = compileQuery(query)
  return (product) => test(textOf(product))
}

let warmJob = 0
/**
 * Тексти для пошуку й EAN-13 етикеток — заздалегідь, у вільний час браузера (requestIdleCallback, шматками): перший пошук
 * чи скан по 20 000 товарів не будує їх усі під час натискання Enter. Новий список — попередня підготовка зупиняється.
 */
export function warmProductSearch(products) {
  const job = ++warmJob
  if (typeof window === 'undefined' || !products?.length) return
  const idle = window.requestIdleCallback ?? ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 50))
  let i = 0
  const step = (deadline) => {
    if (job !== warmJob) return
    // не довше 10 мс за раз: «вільний час» браузера буває й 50 мс, а натискання, що прийде тоді, чекало б кінця шматка
    const until = performance.now() + 10
    while (i < products.length && deadline.timeRemaining() > 1 && performance.now() < until) {
      // 200 за раз — перевірка часу не на кожному товарі
      for (const end = Math.min(products.length, i + 200); i < end; i++) {
        textOf(products[i])
        warmProductEan(products[i])
      }
    }
    if (i < products.length) idle(step)
    // усе пораховано — покажчики штрихкодів (кілька мілісекунд)
    else warmCodeIndex(products)
  }
  idle(step)
}
