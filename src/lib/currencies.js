/**
 * Валюти мережі: каталог, курси, формати сум.
 *
 * Основна валюта — гривня (UAH): у ній рахуються всі суми. Власник мережі додає
 * будь-які інші валюти (вкладка «Валюти» в налаштуваннях мережі):
 *   fiat   — валюти, курс яких встановлює НБУ;
 *   crypto — криптовалюти (офіційний курс — ринковий, CoinGecko);
 *   custom — будь-яка інша валюта, лише з ручним курсом.
 * Валюта в мережі: { code, kind, name?, rateMode: 'official' | 'manual', manualRate }
 * manualRate — скільки гривень коштує 1 одиниця валюти.
 */

export const BASE_CURRENCY = 'UAH'

// Спочатку найпоширеніші, далі — за абеткою (назви — як у НБУ)
const FIAT = [
  ['USD', 'Долар США'],
  ['EUR', 'Євро'],
  ['PLN', 'Злотий'],
  ['GBP', 'Фунт стерлінгів'],
  ['CHF', 'Швейцарський франк'],
  ['CZK', 'Чеська крона'],
  ['MDL', 'Молдовський лей'],
  ['RON', 'Румунський лей'],
  ['HUF', 'Форинт'],
  ['TRY', 'Турецька ліра'],
  ['CAD', 'Канадський долар'],
  ['CNY', 'Юань Женьміньбі'],
  ['JPY', 'Єна'],
  ['AUD', 'Австралійський долар'],
  ['AZN', 'Азербайджанський манат'],
  ['BDT', 'Така'],
  ['GEL', 'Ларі'],
  ['HKD', 'Гонконгівський долар'],
  ['DKK', 'Данська крона'],
  ['AED', 'Дирхам ОАЕ'],
  ['DZD', 'Алжирський динар'],
  ['VND', 'Донг'],
  ['EGP', 'Єгипетський фунт'],
  ['INR', 'Індійська рупія'],
  ['KZT', 'Теньге'],
  ['KRW', 'Вона'],
  ['LBP', 'Ліванський фунт'],
  ['MYR', 'Малайзійський ринггіт'],
  ['MXN', 'Мексиканське песо'],
  ['NZD', 'Новозеландський долар'],
  ['NOK', 'Норвезька крона'],
  ['ZAR', 'Ренд'],
  ['IDR', 'Рупія'],
  ['SAR', 'Саудівський ріял'],
  ['RSD', 'Сербський динар'],
  ['SGD', 'Сінгапурський долар'],
  ['THB', 'Бат'],
  ['TND', 'Туніський динар'],
  ['SEK', 'Шведська крона'],
  ['ILS', 'Новий ізраїльський шекель'],
]

// [код, назва, id на CoinGecko]
const CRYPTO = [
  ['BTC', 'Bitcoin', 'bitcoin'],
  ['ETH', 'Ethereum', 'ethereum'],
  ['USDT', 'Tether', 'tether'],
  ['USDC', 'USD Coin', 'usd-coin'],
  ['BNB', 'BNB', 'binancecoin'],
  ['SOL', 'Solana', 'solana'],
  ['XRP', 'XRP', 'ripple'],
  ['TON', 'Toncoin', 'the-open-network'],
  ['TRX', 'TRON', 'tron'],
  ['DOGE', 'Dogecoin', 'dogecoin'],
  ['LTC', 'Litecoin', 'litecoin'],
  ['ADA', 'Cardano', 'cardano'],
]

export const FIAT_CURRENCIES = FIAT.map(([code, name]) => ({ code, name, kind: 'fiat' }))
export const CRYPTO_CURRENCIES = CRYPTO.map(([code, name, coingeckoId]) => ({
  code,
  name,
  kind: 'crypto',
  coingeckoId,
}))

const CATALOG = new Map(
  [...FIAT_CURRENCIES, ...CRYPTO_CURRENCIES].map((currency) => [currency.code, currency])
)

/** Валюта з каталогу (USD, BTC…) або undefined. */
export function catalogCurrency(code) {
  return CATALOG.get(code)
}

/** Код власної валюти: 2–10 латинських літер або цифр, наприклад «BONUS». */
export const CUSTOM_CODE = /^[A-Z0-9]{2,10}$/

/** Назва валюти мережі: з каталогу або власна. */
export function currencyName(currency) {
  if (!currency) return ''
  if (currency.code === BASE_CURRENCY) return 'Українська гривня'
  return catalogCurrency(currency.code)?.name ?? currency.name ?? currency.code
}

/** Знаків після коми в ціні: гривня і звичайні валюти — 2, крипто та власні — до 8. */
export function priceDecimals(kind) {
  return kind === 'crypto' || kind === 'custom' ? 8 : 2
}

/** Валюти, які можна обрати для ціни: гривня + валюти мережі. */
export function currencyChoices(currencies = []) {
  return [{ code: BASE_CURRENCY, kind: 'fiat' }, ...currencies]
}

/** Вид валюти за кодом у мережі (гривня — 'fiat'). */
export function kindOf(currencies = [], code) {
  if (code === BASE_CURRENCY) return 'fiat'
  return currencies.find((c) => c.code === code)?.kind ?? 'custom'
}

/* ---------- курс ---------- */

/**
 * Курс валюти до гривні за налаштуваннями мережі.
 * @param {object[]} currencies  network.currencies
 * @param {string} code
 * @param {{ fiat: object, fiatDate: string|null, crypto: object }} rates  офіційні курси (lib/rates)
 * @returns {{ rate: number|null, mode: 'base'|'official'|'manual', source?: string, date?: string } | null}
 *   rate === null — офіційний курс зараз недоступний; null — валюти немає в мережі.
 */
export function resolveRate(currencies = [], code, rates) {
  if (code === BASE_CURRENCY) return { rate: 1, mode: 'base' }
  const currency = currencies.find((c) => c.code === code)
  if (!currency) return null
  if (currency.rateMode === 'manual' || currency.kind === 'custom') {
    return { rate: currency.manualRate ?? null, mode: 'manual' }
  }
  if (currency.kind === 'crypto') {
    return { rate: rates?.crypto?.[code] ?? null, mode: 'official', source: 'CoinGecko' }
  }
  return {
    rate: rates?.fiat?.[code] ?? null,
    mode: 'official',
    source: 'НБУ',
    date: rates?.fiatDate ?? undefined,
  }
}

/** Сума в гривнях або null, якщо курсу немає. */
export function toUah(amount, rateInfo) {
  if (!rateInfo || rateInfo.rate == null) return null
  return Math.round(Number(amount ?? 0) * rateInfo.rate * 100) / 100
}

/* ---------- формати ---------- */

const uah = new Intl.NumberFormat('uk-UA', {
  style: 'currency',
  currency: BASE_CURRENCY,
  currencyDisplay: 'narrowSymbol', // «32,50 ₴»
})

/** «1 234,50 ₴» */
export function formatUah(value) {
  return uah.format(Number(value ?? 0))
}

const fiatFormats = new Map()

/**
 * Сума у валюті: гривня і звичайні валюти — зі знаком («12,00 $», «9,99 €»),
 * криптовалюти та власні — з кодом («0,00041 BTC»).
 */
export function formatAmount(value, code = BASE_CURRENCY, kind = 'fiat') {
  const number = Number(value ?? 0)
  if (code === BASE_CURRENCY) return formatUah(number)
  if (kind === 'fiat') {
    if (!fiatFormats.has(code)) {
      try {
        fiatFormats.set(
          code,
          new Intl.NumberFormat('uk-UA', {
            style: 'currency',
            currency: code,
            currencyDisplay: 'narrowSymbol',
          })
        )
      } catch {
        fiatFormats.set(code, null)
      }
    }
    const format = fiatFormats.get(code)
    if (format) return format.format(number)
  }
  // код не зі списку — лише якщо він як код валюти (A–Z, 0–9): інакше в HTML документа (друк) потрапив би чужий код (аудит 2026-12-06)
  return `${plainFormat(kind === 'fiat' ? 2 : 0, priceDecimals(kind)).format(number)}${CUSTOM_CODE.test(String(code)) ? ` ${code}` : ''}`
}

// формати чисел без знака валюти — за кількістю знаків після коми (створюються один раз)
const plainFormats = new Map()
function plainFormat(min, max) {
  const key = `${min}:${max}`
  if (!plainFormats.has(key)) plainFormats.set(key, new Intl.NumberFormat('uk-UA', { minimumFractionDigits: min, maximumFractionDigits: max }))
  return plainFormats.get(key)
}

/** Курс: «45,3849», «0,0025», «3 256 447». */
export function formatRate(rate) {
  if (rate == null) return '—'
  const digits = rate >= 1000 ? 2 : rate >= 1 ? 4 : 6
  return plainFormat(0, digits).format(rate)
}

/** «1 USD = 45,3849 ₴» */
export function formatRateLine(code, rate) {
  return `1 ${code} = ${formatRate(rate)} ₴`
}

/** Число з поля форми: «125,50» → 125.5; порожнє → 0. */
export function parseDecimal(value) {
  const text = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.')
  return text === '' ? 0 : Number(text)
}

/** Число → поле форми з комою: 0.00041 → «0,00041», 12 → «12,00» (для 2 знаків). */
export function decimalToField(value, decimals = 2) {
  const number = Number(value ?? 0)
  const text =
    decimals === 2
      ? number.toFixed(2)
      : number.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: decimals })
  return text.replace('.', ',')
}

// Знаки криптовалют (у Intl їх немає)
const CRYPTO_SYMBOLS = {
  BTC: '₿',
  ETH: 'Ξ',
  USDT: '₮',
  USDC: '$',
  LTC: 'Ł',
  DOGE: 'Ð',
  ADA: '₳',
  SOL: '◎',
  XRP: '✕',
  TRX: '♦',
  TON: '◆',
  BNB: '◈',
}

/**
 * Знак валюти для списків: UAH → «₴», USD → «$», EUR → «€», PLN → «zł», BTC → «₿».
 * Якщо в валюти немає власного знака (CHF, власні валюти) — «¤» (загальний знак валюти).
 */
export function currencySymbol(code, kind = 'fiat') {
  if (code === BASE_CURRENCY) return '₴'
  if (kind === 'crypto' || CRYPTO_SYMBOLS[code]) return CRYPTO_SYMBOLS[code] ?? '¤'
  if (kind === 'custom') return '¤'
  try {
    const symbol = new Intl.NumberFormat('uk-UA', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value
    return symbol && symbol !== code ? symbol : '¤'
  } catch {
    return '¤'
  }
}
