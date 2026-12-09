import { z } from 'zod'
import { BASE_CURRENCY, decimalToField, kindOf, priceDecimals } from '@/lib/currencies'
import { MAX_PRODUCT_PHOTOS, minStockAt, stockAt, UNITS } from '@/lib/products'
import { DEFAULT_VAT, vatKey } from '@/lib/vat'
import { normalizeRule } from '@/lib/discounts'
import { exciseHeading, formatUktzed, isUktzed, uktzedDigits } from '@/lib/excise'

const QUANTITY = /^\d{1,9}([.,]\d{1,3})?$/
const DECIMAL = /^\d{1,6}([.,]\d{1,3})?$/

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
      // усі штрихкоди товару (власник 2026-12-09): перший — головний (code), решта — altCodes
      codes: z.array(z.string().trim().min(1).max(50, 'Штрихкод — до 50 символів')).max(20, 'Не більше 20 штрихкодів'),
      // податки й акциз (lib/excise.js): УКТЗЕД — 10 цифр або порожньо; марка, марок на одиницю, міцність і об’єм алкоголю
      uktzed: z.string().trim(),
      exciseStamps: z.boolean(),
      stampsPerUnit: z.string().trim(),
      alcStrength: z.string().trim(),
      alcVolume: z.string().trim(),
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
      const seen = new Set()
      for (const c of value.codes) {
        const key = c.toLocaleLowerCase('uk')
        if (seen.has(key)) issue('codes', `Штрихкод ${c} — двічі`)
        seen.add(key)
      }
      if (value.uktzed && !isUktzed(value.uktzed)) {
        issue('uktzed', uktzedDigits(value.uktzed).length < 10 ? 'Потрібен повний код — 10 цифр, як у накладній: 2203 00 01 00' : 'У коді УКТЗЕД — 10 цифр')
      }
      const heading = exciseHeading(value.uktzed)
      if (heading && value.exciseStamps && value.stampsPerUnit && !(/^\d{1,2}$/.test(value.stampsPerUnit) && Number(value.stampsPerUnit) >= 1)) {
        issue('stampsPerUnit', 'Ціле число, наприклад: 3')
      }
      if (heading?.kind === 'alcohol') {
        if (value.alcStrength && !(DECIMAL.test(value.alcStrength) && Number(value.alcStrength.replace(',', '.')) <= 100)) issue('alcStrength', 'Відсоток, наприклад: 4,8')
        if (value.alcVolume && !DECIMAL.test(value.alcVolume)) issue('alcVolume', 'Літри, наприклад: 0,5')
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
    })
}

export const EMPTY_PRODUCT = {
  name: '',
  sku: '',
  code: '',
  codes: [],
  uktzed: '',
  exciseStamps: false,
  stampsPerUnit: '',
  alcStrength: '',
  alcVolume: '',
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
    codes: [product.code, ...(product.altCodes ?? [])].map((c) => String(c ?? '').trim()).filter(Boolean),
    uktzed: product.uktzed ? formatUktzed(product.uktzed) : '',
    exciseStamps: typeof product.exciseStamps === 'boolean' ? product.exciseStamps : Boolean(exciseHeading(product.uktzed)?.stamps),
    stampsPerUnit: product.stampsPerUnit > 1 ? String(product.stampsPerUnit) : '',
    alcStrength: product.alcStrength ? String(product.alcStrength).replace('.', ',') : '',
    alcVolume: product.alcVolume ? String(product.alcVolume).replace('.', ',') : '',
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

/** Поля форми → правило знижки товару. */
export function formToRule(values) {
  return normalizeRule({ mode: values.discountMode, value: Number(String(values.discountValue ?? '').replace(',', '.')) })
}
