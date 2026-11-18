import { useEffect, useSyncExternalStore } from 'react'
import { getRatesSnapshot, RATES_TTL_MS, refreshRates, subscribeRates } from '@/lib/rates'

/**
 * Офіційні курси (НБУ, CoinGecko). Поки компонент на екрані — підтягує свіжі,
 * коли збережені застаріли (раз на 15 хвилин).
 */
export function useRates() {
  const rates = useSyncExternalStore(subscribeRates, getRatesSnapshot)
  useEffect(() => {
    refreshRates()
    const timer = setInterval(() => refreshRates(), RATES_TTL_MS)
    return () => clearInterval(timer)
  }, [])
  return rates
}
