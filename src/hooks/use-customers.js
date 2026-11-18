import { useSyncExternalStore } from 'react'

import { getCustomersSnapshot, subscribe } from '@/lib/customers'

/** Усі покупці (усіх мереж; фільтр за мережею — у місці використання). */
export function useCustomers() {
  return useSyncExternalStore(subscribe, getCustomersSnapshot, getCustomersSnapshot)
}
