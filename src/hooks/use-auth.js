import { useSyncExternalStore } from 'react'
import { getAuthSnapshot, subscribe } from '@/lib/auth'

/**
 * Профили и активный пользователь. Компонент перерисовывается при входе,
 * выходе и переключении профиля (в том числе из другой вкладки).
 * @returns {{ accounts: object[], currentUser: object|null }}
 */
export function useAuth() {
  return useSyncExternalStore(subscribe, getAuthSnapshot)
}
