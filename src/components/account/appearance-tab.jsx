import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

import { Segmented } from '@/components/segmented'
import { getThemePref, setThemePref, subscribeTheme } from '@/lib/theme'

const OPTIONS = [
  { value: 'system', label: 'Як у системі', icon: Monitor },
  { value: 'light', label: 'Світла', icon: Sun },
  { value: 'dark', label: 'Темна', icon: Moon },
]

/**
 * Вкладка «Вигляд» (налаштування цього пристрою): «Тема» → перемикач-сегменти, як «Готівка / Картка / Змішана» в кошику
 * (рішення власника 2026-11-21, замість карток-мініатюр): «Як у системі» (монітор) / «Світла» (сонце) / «Темна» (місяць).
 * Діє одразу, без «Зберегти».
 */
export function AppearanceTab() {
  const theme = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)
  return <Segmented label="Тема" showLabel options={OPTIONS} value={theme} onChange={setThemePref} />
}
