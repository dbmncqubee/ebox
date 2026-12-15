import { useSyncExternalStore } from 'react'
import { getShiftHistorySnapshot, getShiftsSnapshot, subscribe } from '@/lib/shifts'

/** Відкриті зміни всіх кас: { [registrarId]: зміна }. */
export function useShifts() {
  return useSyncExternalStore(subscribe, getShiftsSnapshot)
}

const NONE = []
const noHistory = () => NONE

/**
 * Закриті зміни з чеками (для звітів). needed = false — поки не потрібні: порожньо й без читання (за рік — десятки МБ, касі на
 * старті вони ні до чого).
 */
export function useShiftHistory(needed = true) {
  return useSyncExternalStore(subscribe, needed ? getShiftHistorySnapshot : noHistory)
}
