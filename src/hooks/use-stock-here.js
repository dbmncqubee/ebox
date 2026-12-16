import { useMemo, useSyncExternalStore } from 'react'

import { ownStockSight } from '@/lib/networks'
import { isPlacedAt, minStockAt, stockAt, stockState, UNITS } from '@/lib/products'
import { getHaveSnapshot, haveAt, subscribeHave } from '@/lib/stock-have'
import { qtyFormat as amount } from '@/lib/format'


/**
 * Залишки очима людини (рішення власника 2026-11-26, lib/rules stockMode): власник і більшість працівників бачать кількість;
 * у точці, де власник поставив працівнику «Лише є чи немає», сервер чисел не віддає — є лише позначка (lib/stock-have).
 * { exactAt(точка), qty(товар, точка), text(товар | число, одиниця, точка) }:
 *   qty — число для перевірок (кошик, «немає тут», сортування): у режимі «є / немає» — Infinity (є) або 0 (немає);
 *   text — що показати: «12 шт» або «є» / «немає»;
 *   placed(товар, точка) — чи це товар цієї точки (lib/products isPlacedAt).
 */
export function useStockView(network) {
  const have = useSyncExternalStore(subscribeHave, getHaveSnapshot)
  return useMemo(() => {
    const exactAt = (locationId) => !network || !locationId || ownStockSight(network, locationId) === 'qty'
    const qty = (product, locationId) => {
      if (!product) return 0
      if (exactAt(locationId)) return stockAt(product, locationId)
      return haveAt(have, network.id, product.id, locationId) ? Infinity : 0
    }
    const text = (value, unit, locationId) => {
      const n = typeof value === 'number' ? value : qty(value, locationId)
      if (!exactAt(locationId) || !Number.isFinite(n)) return n > 0 ? 'є' : 'немає'
      const short = UNITS[unit ?? (typeof value === 'object' ? value?.unit : null)]?.short ?? ''
      return `${amount.format(n)} ${short}`.trim()
    }
    const placed = (product, locationId) => isPlacedAt(product, locationId) || (!exactAt(locationId) && have[network.id]?.[`${product.id}|${locationId}`] !== undefined)
    return { exactAt, qty, text, placed }
  }, [network, have])
}

/**
 * Залишок САМОЇ точки locationId: { exact, qty(товар), text(товар | число, одиниця), state(товар | товари) }.
 * state — колір мітки (components/stock-badge): 'ok' | 'low' (на мінімумі чи нижче) | 'out'; кілька товарів (варіанти) —
 * немає жодного → 'out', хоч один на мінімумі чи нижче → 'low'.
 */
export function useStockHere(network, locationId) {
  const view = useStockView(network)
  return useMemo(
    () => ({
      exact: view.exactAt(locationId),
      qty: (product) => view.qty(product, locationId),
      text: (value, unit) => view.text(value, unit, locationId),
      state: (products) => {
        const list = Array.isArray(products) ? products : [products]
        const one = (p) => stockState(view.qty(p, locationId), view.exactAt(locationId) ? minStockAt(p, locationId) : 0)
        const states = list.map(one)
        if (states.every((x) => x === 'out')) return 'out'
        return states.includes('low') ? 'low' : 'ok'
      },
    }),
    [view, locationId]
  )
}
