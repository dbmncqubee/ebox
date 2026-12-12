import { useSyncExternalStore } from 'react'

import { getInvoice, subscribeInvoices } from '@/lib/invoice-import'

/** «Прихід з накладної» цієї чернетки (lib/invoice-import): undefined — ще читаємо з пристрою, null — немає. */
export function useInvoice(docId) {
  return useSyncExternalStore(
    subscribeInvoices,
    () => getInvoice(docId),
    () => undefined
  )
}
