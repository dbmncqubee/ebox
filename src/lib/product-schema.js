import { z } from 'zod'
import { BASE_CURRENCY, decimalToField, kindOf, priceDecimals } from '@/lib/currencies'
import { MAX_PRODUCT_PHOTOS, minStockAt, stockAt, UNITS } from '@/lib/products'
import { DEFAULT_VAT, vatKey } from '@/lib/vat'
import { normalizeRule } from '@/lib/discounts'
import { cleanRule } from '@/lib/payroll'

const QUANTITY = /^\d{1,9}([.,]\d{1,3})?$/

/**
 * Окна «Новий товар» и «Налаштування товару». Числа хранятся строками до сохранения.
 * Цены и количество необязательны: пустое поле = 0.
 * Знаков после запятой в цене: гривна и обычные валюты — 2, криптовалюты и свои — до 8.
 * @param {object[]} currencies  валюты сети (network.currencies)
 */
export function makeProductSchema(currencies = []) {
  return z
    .object({
      name: z.string().trim().min(1, 'Введіть назву товару').max(200, 'Не більше 200 символів'),
      sku: z.string().trim().max(50, 'Не більше 50 символів'),
      code: z.string().trim().max(50, 'Не більше 50 символів'),
      unit: z.enum(Object.keys(UNITS), { message: 'Оберіть одиницю виміру' }),
      purchasePrice: z.string().trim(),
      purchaseCurrency: z.string().min(1),
      salePrice: z.string().trim(),
      saleCurrency: z.string().min(1),
      quantity: z.string().trim(),
      minStock: z.string().trim(),
      vat: z.string(),
      // група ('' — без групи) і правило знижки: inherit / off / percent / amount (+ значення)
      groupId: z.string(),
      discountMode: z.enum(['inherit', 'off', 'percent', 'amount']),
      discountValue: z.string().trim(),
      // зарплата продавцю за цей товар (lib/payroll): '%' від продажу чи '₴ за од.'; порожньо — як у групи / схеми
      payrollType: z.enum(['percent', 'fixed']),
      payrollValue: z.string().trim(),
      photos: z.array(z.string()).max(MAX_PRODUCT_PHOTOS, `Не більше ${MAX_PRODUCT_PHOTOS} фото`),
      mainPhoto: z.number().int().min(0), // номер головного фото (порядок фото не змінюється)
      // характеристики: рядки вкладки «Характеристики» (порожні не збережуться — lib/products normalizeSpecs)
      // group — розділ («Розміри»), порожньо — без розділу
      specs: z.array(
        z.object({
          key: z.string().optional(),
          group: z.string().max(60, 'Розділ — до 60 символів').optional(),
          name: z.string().max(60, 'Назва — до 60 символів'),
          value: z.string().max(200, 'Значення — до 200 символів'),
        })
      ),
    })
    .superRefine((value, ctx) => {
      const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message })
      for (const [price, currency] of [
        ['purchasePrice', 'purchaseCurrency'],
        ['salePrice', 'saleCurrency'],
      ]) {
        if (!value[price]) continue
        const decimals = priceDecimals(kindOf(currencies, value[currency]))
        if (!new RegExp(`^\\d{1,12}([.,]\\d{1,${decimals}})?$`).test(value[price])) {
          issue(
            price,
            decimals === 2
              ? 'Введіть суму, наприклад: 125,50'
              : `Введіть суму, до ${decimals} знаків після коми: 0,00045`
          )
        }
      }
      if (value.quantity && !QUANTITY.test(value.quantity)) {
        issue('quantity', 'Введіть кількість, наприклад: 2,5')
      }
      if (value.minStock && !QUANTITY.test(value.minStock)) {
        issue('minStock', 'Введіть кількість, наприклад: 5')
      }
      if (value.discountMode === 'percent' || value.discountMode === 'amount') {
        const n = Number(value.discountValue.replace(',', '.'))
        const ok = /^\d{1,9}([.,]\d{1,2})?$/.test(value.discountValue) && n > 0 && (value.discountMode === 'amount' || n <= 100)
        if (!ok) issue('discountValue', value.discountMode === 'percent' ? 'Введіть відсоток від 0,01 до 100' : 'Введіть суму, наприклад: 10')
      }
      if (value.payrollValue && (!/^\d{1,9}([.,]\d{1,2})?$/.test(value.payrollValue) || !formToPayroll(value))) {
        issue('payrollValue', value.payrollType === 'percent' ? 'Введіть відсоток від 0,01 до 100' : 'Введіть суму, наприклад: 500')
      }
    })
}

export const EMPTY_PRODUCT = {
  name: '',
  sku: '',
  code: '',
  unit: 'pcs',
  purchasePrice: '',
  purchaseCurrency: BASE_CURRENCY,
  salePrice: '',
  saleCurrency: BASE_CURRENCY,
  quantity: '',
  minStock: '',
  vat: DEFAULT_VAT,
  groupId: '',
  discountMode: 'inherit',
  discountValue: '',
  payrollType: 'fixed',
  payrollValue: '',
  photos: [],
  mainPhoto: 0,
  specs: [],
}

/**
 * Товар → значения формы, с запятой, как привычно в Украине: «26,50», «15,75».
 * Ноль показываем пустым полем (с подсказкой «0,00») — поля необязательные.
 */
export function productToForm(product, currencies = [], storeId) {
  const price = (value, currency) =>
    Number(value) ? decimalToField(value, priceDecimals(kindOf(currencies, currency))) : ''
  const purchaseCurrency = product.purchaseCurrency ?? BASE_CURRENCY
  const saleCurrency = product.saleCurrency ?? BASE_CURRENCY
  return {
    name: product.name,
    sku: product.sku ?? '',
    code: product.code ?? '',
    unit: product.unit ?? 'pcs',
    purchasePrice: price(product.purchasePrice, purchaseCurrency),
    purchaseCurrency,
    salePrice: price(product.salePrice, saleCurrency),
    saleCurrency,
    // кількість — у цьому магазині (товар один на мережу, кількість у кожного магазину своя)
    quantity: stockAt(product, storeId) ? String(stockAt(product, storeId)).replace('.', ',') : '',
    // мінімальний залишок — теж у цій точці
    minStock: minStockAt(product, storeId) ? String(minStockAt(product, storeId)).replace('.', ',') : '',
    vat: vatKey(product.vat),
    groupId: product.groupId ?? '',
    ...ruleToForm(product.discount),
    payrollType: product.payroll?.type ?? 'fixed',
    payrollValue: product.payroll ? String(product.payroll.value).replace('.', ',') : '',
    photos: product.photos ?? [],
    mainPhoto: product.mainPhoto ?? 0,
    // key — лише для рядків вікна (React), у товар не йде
    specs: (product.specs ?? []).map((s, i) => ({ key: `s${i}`, group: s.group ?? '', name: s.name, value: s.value })),
  }
}

/** Правило знижки товару → поля форми. */
function ruleToForm(rule) {
  const r = normalizeRule(rule)
  return { discountMode: r.mode, discountValue: r.mode === 'percent' || r.mode === 'amount' ? String(r.value).replace('.', ',') : '' }
}

/** Поля форми → зарплата продавцю за товар ({ type, value } чи null — без свого правила). */
export const formToPayroll = (values) => (values.payrollValue ? cleanRule({ type: values.payrollType, value: values.payrollValue }) : null)

/** Поля форми → правило знижки товару. */
export function formToRule(values) {
  return normalizeRule({ mode: values.discountMode, value: Number(String(values.discountValue ?? '').replace(',', '.')) })
}
