import { useSyncExternalStore } from 'react'
import { getSessionsSnapshot, subscribeSessions } from '@/lib/auth'

/** Пристрої, на яких виконано вхід в активний профіль (поточний — першим); список — із сервера. */
export function useSessions() {
  return useSyncExternalStore(subscribeSessions, getSessionsSnapshot)
}
