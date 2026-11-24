import { useSyncExternalStore } from 'react'

import { supplierMoneyStore, suppliersStore } from '@/lib/suppliers'

/** Усі постачальники (фільтр за мережею — у місці використання). */
export const useSuppliers = () => useSyncExternalStore(suppliersStore.subscribe, suppliersStore.all, suppliersStore.all)
/** Оплати й борги постачальникам. */
export const useSupplierMoney = () => useSyncExternalStore(supplierMoneyStore.subscribe, supplierMoneyStore.all, supplierMoneyStore.all)
