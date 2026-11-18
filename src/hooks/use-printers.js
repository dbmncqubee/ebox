import { useSyncExternalStore } from 'react'

import { getPrinterSettings, subscribePrinters } from '@/lib/printers'

/** Налаштування принтерів цього пристрою. */
export function usePrinterSettings() {
  return useSyncExternalStore(subscribePrinters, getPrinterSettings, getPrinterSettings)
}
