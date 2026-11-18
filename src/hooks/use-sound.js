import { useSyncExternalStore } from 'react'

import { getSoundSettings, subscribeSound } from '@/lib/scan-sound'

/** Налаштування звуку цього пристрою. */
export function useSoundSettings() {
  return useSyncExternalStore(subscribeSound, getSoundSettings, getSoundSettings)
}
