import { useSyncExternalStore } from 'react'

import { expensesStore } from '@/lib/finance'

/** Усі витрати (фільтр за мережею — у місці використання). */
export const useExpenses = () => useSyncExternalStore(expensesStore.subscribe, expensesStore.all, expensesStore.all)
