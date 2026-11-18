/**
 * Офіційні курси до гривні:
 *   звичайні валюти — НБУ (bank.gov.ua, курс на день);
 *   криптовалюти    — ринковий курс CoinGecko.
 * Курси зберігаються в localStorage і оновлюються не частіше ніж раз на 15 хвилин.
 * Якщо мережі немає — показуються останні збережені.
 */

import { CRYPTO_CURRENCIES } from '@/lib/currencies'

const RATES_KEY = 'ebox.rates'
const TTL_MS = 15 * 60 * 1000
const NBU_URL = 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json'
const COINGECKO_URL = `https://api.coingecko.com/api/v3/simple/price?vs_currencies=uah&ids=${CRYPTO_CURRENCIES.map(
  (c) => c.coingeckoId
).join(',')}`

/**
 * fiat: { USD: 45.38, … }, fiatDate: '13.11.2026', fiatAt: мс;
 * crypto: { BTC: 3256447, … }, cryptoAt: мс;
 * loading — іде оновлення; failed — останнє оновлення не вдалося.
 */
const EMPTY = {
  fiat: {},
  fiatDate: null,
  fiatAt: 0,
  crypto: {},
  cryptoAt: 0,
  loading: false,
  failed: { fiat: false, crypto: false },
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(RATES_KEY) ?? 'null')
    return saved ? { ...EMPTY, ...saved, loading: false } : EMPTY
  } catch {
    return EMPTY
  }
}

let state = load()
const listeners = new Set()

function setState(patch) {
  state = { ...state, ...patch }
  try {
    const { loading: _loading, ...saved } = state
    localStorage.setItem(RATES_KEY, JSON.stringify(saved))
  } catch {
    // без сховища курси просто живуть до перезавантаження
  }
  listeners.forEach((listener) => listener())
}

export function subscribeRates(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getRatesSnapshot() {
  return state
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function loadFiat() {
  try {
    const list = await fetchJson(NBU_URL)
    const fiat = {}
    let fiatDate = null
    for (const item of list) {
      if (item?.cc && Number.isFinite(item.rate)) fiat[item.cc] = item.rate
      fiatDate ??= item?.exchangedate ?? null
    }
    return { fiat, fiatDate, fiatAt: Date.now(), failed: { ...state.failed, fiat: false } }
  } catch {
    return { failed: { ...state.failed, fiat: true } }
  }
}

async function loadCrypto() {
  try {
    const data = await fetchJson(COINGECKO_URL)
    const crypto = {}
    for (const { code, coingeckoId } of CRYPTO_CURRENCIES) {
      const rate = data?.[coingeckoId]?.uah
      if (Number.isFinite(rate)) crypto[code] = rate
    }
    return { crypto, cryptoAt: Date.now(), failed: { ...state.failed, crypto: false } }
  } catch {
    return { failed: { ...state.failed, crypto: true } }
  }
}

let inflight = null

/** Оновити курси, якщо вони застаріли (force — примусово, кнопка «Оновити курси»). */
export function refreshRates({ force = false } = {}) {
  if (inflight) return inflight
  const now = Date.now()
  const needFiat = force || now - state.fiatAt > TTL_MS
  const needCrypto = force || now - state.cryptoAt > TTL_MS
  if (!needFiat && !needCrypto) return Promise.resolve()

  setState({ loading: true })
  inflight = (async () => {
    const [fiat, crypto] = await Promise.all([
      needFiat ? loadFiat() : null,
      needCrypto ? loadCrypto() : null,
    ])
    setState({
      ...fiat,
      ...crypto,
      failed: {
        fiat: fiat ? fiat.failed.fiat : state.failed.fiat,
        crypto: crypto ? crypto.failed.crypto : state.failed.crypto,
      },
      loading: false,
    })
    inflight = null
  })()
  return inflight
}

export const RATES_TTL_MS = TTL_MS
