import { useSyncExternalStore } from 'react'
import { getNetworksSnapshot, subscribe } from '@/lib/networks'

/** Торговые сети активного профиля; обновляется при любых изменениях и смене профиля. */
export function useNetworks() {
  return useSyncExternalStore(subscribe, getNetworksSnapshot)
}

/** Одна сеть по id (или undefined, если её нет у активного профиля). */
export function useNetwork(id) {
  return useNetworks().find((n) => n.id === id)
}
