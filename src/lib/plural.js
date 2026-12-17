const rules = new Intl.PluralRules('uk')

/** Лише слово: pluralWord(5, ['магазин', 'магазини', 'магазинів']) → «магазинів». */
export function pluralWord(count, [one, few, many]) {
  const form = rules.select(count)
  return form === 'one' ? one : form === 'few' ? few : many
}

/**
 * Українські форми множини: plural(5, ['магазин', 'магазини', 'магазинів']) → «5 магазинів».
 * @param {number} count
 * @param {[string, string, string]} forms  one / few / many
 */
export const plural = (count, forms) => `${count} ${pluralWord(count, forms)}`

export const STORE_FORMS = ['магазин', 'магазини', 'магазинів']
export const WAREHOUSE_FORMS = ['склад', 'склади', 'складів']
export const PRODUCT_FORMS = ['товар', 'товари', 'товарів']
export const VARIANT_FORMS = ['варіант', 'варіанти', 'варіантів']
