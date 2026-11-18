import { useSyncExternalStore } from 'react'
import { getShiftHistorySnapshot, getShiftsSnapshot, subscribe } from '@/lib/shifts'

/** Відкриті зміни всіх кас: { [registrarId]: зміна }. */
export function useShifts() {
  return useSyncExternalStore(subscribe, getShiftsSnapshot)
}

/** Закриті зміни з чеками (для звітів). */
export function useShiftHistory() {
  return useSyncExternalStore(subscribe, getShiftHistorySnapshot)
}
