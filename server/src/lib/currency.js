// Курс USD: НБУ (кеш на день) або вручну в налаштуваннях магазину. Ціни зберігаються в своїй валюті.
import { config } from "../config.js";
import { D, cents } from "./money.js";
import { kyivToday } from "./time.js";

const NBU_URL = "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&json";
const cache = { date: null, rate: null, checked: 0 };

export async function refreshNbu() {
  const today = kyivToday();
  if (cache.date === today && cache.rate) return cache.rate;
  if (Date.now() - cache.checked > 300000) {           // не частіше разу на 5 хв при помилках
    cache.checked = Date.now();
    try {
      const r = await fetch(NBU_URL, { signal: AbortSignal.timeout(4000) });
      const data = await r.json();
      cache.date = today;
      cache.rate = D(data[0].rate).toDecimalPlaces(4);
    } catch { /* немає зв'язку — останній відомий курс */ }
  }
  return cache.rate || D(config.CURRENCY_USD_FALLBACK);
}
// Синхронно: останній відомий курс (оновлюється у фоні)
export function nbuRate() {
  if (cache.date !== kyivToday()) refreshNbu();
  return cache.rate || D(config.CURRENCY_USD_FALLBACK);
}

export const storeRate = (store) =>
  store.usd_rate_mode === "manual" && store.usd_rate_manual && D(store.usd_rate_manual).gt(0) ? D(store.usd_rate_manual) : nbuRate();

export const toUah = (amount, currency, rate) => cents(D(amount).times(currency === "USD" ? D(rate) : 1));
