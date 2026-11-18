import { useCallback, useSyncExternalStore } from 'react'

import { useAuth } from '@/hooks/use-auth'
import { getCartSnapshot, getDesksSnapshot, subscribe } from '@/lib/carts'

/**
 * Кошик ВИБРАНОГО робочого столу активного профілю в магазині ({ lines, customer }) —
 * оновлюється одразу з усіх пристроїв і при перемиканні столу.
 */
export function useCart(storeId) {
  // інший профіль — інший кошик
  const { currentUser } = useAuth()
  const userId = currentUser?.id
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getSnapshot = useCallback(() => getCartSnapshot(storeId), [storeId, userId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Робочі столи магазину: { active, desks: [{ desk, count }] }. */
export function useCartDesks(storeId) {
  const { currentUser } = useAuth()
  const userId = currentUser?.id
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getSnapshot = useCallback(() => getDesksSnapshot(storeId), [storeId, userId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
