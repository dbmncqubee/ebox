import { useSyncExternalStore } from 'react'
import { getKepDirectorySnapshot, getKepSnapshot, getOrgsSnapshot, subscribe } from '@/lib/kep'

/** Ключ першої організації активного профілю (відкриті дані) або null — «чи є ключ узагалі». */
export function useKep() {
  return useSyncExternalStore(subscribe, getKepSnapshot)
}

/** Організації активного профілю: [{ taxId, info, payer }] (один ключ КЕП = одна організація). */
export function useOrgs() {
  return useSyncExternalStore(subscribe, getOrgsSnapshot)
}

/** Відкриті дані ключів (для зв’язку касирів ДПС з людьми за РНОКПП). */
export function useKepDirectory() {
  return useSyncExternalStore(subscribe, getKepDirectorySnapshot)
}
