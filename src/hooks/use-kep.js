import { useSyncExternalStore } from 'react'
import { getKepDirectorySnapshot, getKepSnapshot, subscribe } from '@/lib/kep'

/** Ключ КЕП активного профілю: { fileName, size, uploadedAt } або null. */
export function useKep() {
  return useSyncExternalStore(subscribe, getKepSnapshot)
}

/** Відкриті дані ключів усіх акаунтів (для зв’язку касирів ДПС з учасниками). */
export function useKepDirectory() {
  return useSyncExternalStore(subscribe, getKepDirectorySnapshot)
}
