/**
 * Курси до гривні на сервері (для API інтернет-магазину — ціни в гривнях за курсом мережі): НБУ (звичайні валюти)
 * і CoinGecko (криптовалюти), як у програмі (src/lib/rates.js). Кешуємо на 15 хв; не вдалося — останні відомі.
 */
import { CRYPTO_CURRENCIES } from '../src/lib/currencies.js'

const TTL = 15 * 60 * 1000
const NBU_URL = 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json'
const COINGECKO_URL = `https://api.coingecko.com/api/v3/simple/price?vs_currencies=uah&ids=${CRYPTO_CURRENCIES.map((c) => c.coingeckoId).join(',')}`

let state = { fiat: {}, fiatDate: null, crypto: {}, at: 0 }
let pending = null

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function refresh() {
  const [nbu, coins] = await Promise.allSettled([getJson(NBU_URL), getJson(COINGECKO_URL)])
  const next = { ...state, at: Date.now() }
  if (nbu.status === 'fulfilled' && Array.isArray(nbu.value)) {
    next.fiat = Object.fromEntries(nbu.value.filter((r) => r?.cc && r.rate > 0).map((r) => [r.cc, r.rate]))
    next.fiatDate = nbu.value[0]?.exchangedate ?? null
  }
  if (coins.status === 'fulfilled' && coins.value) {
    next.crypto = Object.fromEntries(CRYPTO_CURRENCIES.filter((c) => coins.value[c.coingeckoId]?.uah > 0).map((c) => [c.code, coins.value[c.coingeckoId].uah]))
  }
  state = next
  return state
}

/** Курси { fiat, fiatDate, crypto } — свіжі (до 15 хв) або останні відомі. */
export async function getRates() {
  if (Date.now() - state.at < TTL) return state
  pending ??= refresh()
    .catch(() => state)
    .finally(() => {
      pending = null
    })
  // перший раз чекаємо, далі — віддаємо останні й оновлюємо у фоні
  return state.at ? state : pending
}
