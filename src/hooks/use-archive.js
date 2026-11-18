import { useSyncExternalStore } from 'react'

import { getArchiveSnapshot, subscribe } from '@/lib/networks'

/**
 * Архів активного профілю (магазини й склади, перенесені «В архів»).
 * Окремо від сторінки «Архів», щоб «Головна» не тягнула її код: сторінка завантажується лише при відкритті.
 */
export function useArchive() {
  return useSyncExternalStore(subscribe, getArchiveSnapshot)
}
