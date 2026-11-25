/**
 * Офіційні курси для перевірки ціни в чеку (server/pricing.js): НБУ (звичайні валюти) і CoinGecko (криптовалюти), як на пристрої
 * (src/lib/rates.js). Питаємо лише коли товар у такій валюті справді продають; кеш 15 хв, не вдалося — останні відомі (немає — {}).
 */
import { CRYPTO_CURRENCIES } from '../src/lib/currencies.js'

const TTL = 15 * 60 * 1000
const NBU_URL = 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json'
const COINGECKO_URL = `https://api.coingecko.com/api/v3/simple/price?vs_currencies=uah&ids=${CRYPTO_CURRENCIES.map((c) => c.coingeckoId).join(',')}`

let state = { fiat: {}, crypto: {}, at: 0 }
let pending = null

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function refresh() {
  const [nbu, coins] = await Promise.allSettled([getJson(NBU_URL), getJson(COINGECKO_URL)])
  const next = { ...state, at: Date.now() }
  if (nbu.status === 'fulfilled' && Array.isArray(nbu.value)) next.fiat = Object.fromEntries(nbu.value.filter((r) => r?.cc && r.rate > 0).map((r) => [r.cc, r.rate]))
  if (coins.status === 'fulfilled' && coins.value) {
    next.crypto = Object.fromEntries(CRYPTO_CURRENCIES.filter((c) => coins.value[c.coingeckoId]?.uah > 0).map((c) => [c.code, coins.value[c.coingeckoId].uah]))
  }
  state = next
  return state
}

/** Курси { fiat, crypto }: перший раз чекаємо (до 5 с), далі — останні відомі, а оновлення у фоні. */
export async function officialRates() {
  if (Date.now() - state.at < TTL) return state
  pending ??= refresh()
    .catch(() => state)
    .finally(() => {
      pending = null
    })
  return state.at ? state : pending
}
