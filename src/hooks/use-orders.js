import { useSyncExternalStore } from 'react'

import { getOrdersSnapshot, subscribe } from '@/lib/orders'

/** Усі замовлення з сайту (усіх мереж; фільтр за мережею — у місці використання). */
export function useOrders() {
  return useSyncExternalStore(subscribe, getOrdersSnapshot, getOrdersSnapshot)
}
