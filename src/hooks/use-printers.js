import { useSyncExternalStore } from 'react'

import { getPrinterSettings, subscribePrinters } from '@/lib/printers'

/** Налаштування принтерів цього пристрою; kasaId — для цієї каси (принтер чеків, ширина стрічки, «Друкувати одразу»). */
export function usePrinterSettings(kasaId = null) {
  return useSyncExternalStore(subscribePrinters, () => getPrinterSettings(kasaId), () => getPrinterSettings(kasaId))
}
