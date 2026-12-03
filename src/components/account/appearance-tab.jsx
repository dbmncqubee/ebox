import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'

import { ListBox, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { Segmented } from '@/components/segmented'
import { getThemePref, setThemePref, subscribeTheme } from '@/lib/theme'

const OPTIONS = [
  { value: 'system', label: 'Системна', icon: Monitor },
  { value: 'light', label: 'Світла', icon: Sun },
  { value: 'dark', label: 'Темна', icon: Moon },
]

/**
 * Вкладка «Вигляд» (налаштування цього пристрою) — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»):
 * картка з рядком «Тема» → праворуч перемикач-сегменти «Системна» (як у Windows чи телефоні) / «Світла» / «Темна» (на телефоні — під назвою,
 * на всю ширину). Діє одразу, без «Зберегти».
 */
export function AppearanceTab() {
  const theme = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)
  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Тема',
            untitled: true,
            content: (
              <ListBox>
                <SettingRow label="Тема" hint="Діє одразу, лише на цьому пристрої" control={<Segmented label="Тема" options={OPTIONS} value={theme} onChange={setThemePref} className="w-full" />} />
              </ListBox>
            ),
          },
        ]}
      />
    </div>
  )
}
