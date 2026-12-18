import { useSyncExternalStore } from 'react'

import { customerMoneyStore } from '@/lib/customer-debts'
import { getCustomersSnapshot, subscribe } from '@/lib/customers'

/** Усі покупці (усіх мереж; фільтр за мережею — у місці використання). */
export function useCustomers() {
  return useSyncExternalStore(subscribe, getCustomersSnapshot, getCustomersSnapshot)
}

/** Оплати покупців за видатковими накладними (lib/customer-debts). */
export const useCustomerMoney = () => useSyncExternalStore(customerMoneyStore.subscribe, customerMoneyStore.all, customerMoneyStore.all)
