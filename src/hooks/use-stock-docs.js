import { useSyncExternalStore } from 'react'

import { getStockDocsSnapshot, subscribe } from '@/lib/stock-docs'

/** Усі документи «Облік» (прихід, списання, інвентаризація). */
export function useStockDocs() {
  return useSyncExternalStore(subscribe, getStockDocsSnapshot, getStockDocsSnapshot)
}
