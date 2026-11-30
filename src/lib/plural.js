const rules = new Intl.PluralRules('uk')

/**
 * Українські форми множини: plural(5, ['магазин', 'магазини', 'магазинів']) → «5 магазинів».
 * @param {number} count
 * @param {[string, string, string]} forms  one / few / many
 */
export function plural(count, [one, few, many]) {
  const form = rules.select(count)
  const word = form === 'one' ? one : form === 'few' ? few : many
  return `${count} ${word}`
}

export const STORE_FORMS = ['магазин', 'магазини', 'магазинів']
export const WAREHOUSE_FORMS = ['склад', 'склади', 'складів']
export const PRODUCT_FORMS = ['товар', 'товари', 'товарів']
export const VARIANT_FORMS = ['варіант', 'варіанти', 'варіантів']
export const CASH_FORMS = ['каса', 'каси', 'кас']
