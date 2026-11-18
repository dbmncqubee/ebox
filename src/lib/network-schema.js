import { z } from 'zod'

const NAME_MAX = 100
const ADDRESS_MAX = 200

/** Окна создания и настроек сети: только название. */
export const networkNameSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Введіть назву мережі')
    .max(NAME_MAX, `Не більше ${NAME_MAX} символів`),
})

const locationName = (requiredMessage) =>
  z.string().trim().min(1, requiredMessage).max(NAME_MAX, `Не більше ${NAME_MAX} символів`)

const locationAddress = z.string().trim().max(ADDRESS_MAX, `Не більше ${ADDRESS_MAX} символів`)

/** Окно «Новий магазин»: название + адрес (необязательно). */
export const storeSchema = z.object({
  name: locationName('Введіть назву магазину'),
  address: locationAddress,
})

const RATE = /^\d{1,12}([.,]\d{1,8})?$/
export const CUSTOM_CURRENCY = 'custom'

/**
 * Окна «Нова валюта» / «Валюта USD».
 * choice — код з каталогу або 'custom' (інша валюта: код + назва, лише ручний курс).
 * manualRate — скільки гривень коштує 1 одиниця (рядок з поля, з комою).
 */
export const currencySchema = z
  .object({
    choice: z.string().min(1, 'Оберіть валюту'),
    customCode: z.string().trim(),
    customName: z.string().trim(),
    rateMode: z.enum(['official', 'manual']),
    manualRate: z.string().trim(),
  })
  .superRefine((value, ctx) => {
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message })
    const custom = value.choice === CUSTOM_CURRENCY
    if (custom) {
      if (!/^[A-Za-z0-9]{2,10}$/.test(value.customCode)) {
        issue('customCode', 'Код — від 2 до 10 латинських літер або цифр')
      }
      if (!value.customName) issue('customName', 'Введіть назву валюти')
      else if (value.customName.length > 50) issue('customName', 'Не більше 50 символів')
    }
    if (custom || value.rateMode === 'manual') {
      if (!value.manualRate) issue('manualRate', 'Введіть курс')
      else if (!RATE.test(value.manualRate)) issue('manualRate', 'Введіть число, наприклад: 41,25')
      else if (Number(value.manualRate.replace(',', '.')) <= 0) {
        issue('manualRate', 'Курс має бути більше нуля')
      }
    }
  })

/** Окно «Новий склад»: название + адрес (необязательно). */
export const warehouseSchema = z.object({
  name: locationName('Введіть назву складу'),
  address: locationAddress,
})
