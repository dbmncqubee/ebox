import { useSyncExternalStore } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'

import { Segmented } from '@/components/segmented'
import { cn } from '@/lib/utils'
import { getAccentPref, getThemePref, setAccentPref, setThemePref, subscribeTheme } from '@/lib/theme'

const OPTIONS = [
  { value: 'system', label: 'Як у системі', icon: Monitor },
  { value: 'light', label: 'Світла', icon: Sun },
  { value: 'dark', label: 'Темна', icon: Moon },
]

// кольори кружечків — ті самі відтінки, що й акцент у index.css (data-accent)
const ACCENT_OPTIONS = [
  { value: 'violet', label: 'Фіолетовий', color: 'hsl(258 88% 66%)' },
  { value: 'blue', label: 'Синій', color: 'hsl(214 84% 56%)' },
  { value: 'orange', label: 'Помаранчевий', color: 'hsl(24 90% 54%)' },
  { value: 'red', label: 'Червоний', color: 'hsl(354 80% 58%)' },
]

/**
 * Вкладка «Вигляд» (налаштування цього пристрою): «Тема» → перемикач-сегменти «Як у системі» / «Світла» / «Темна»;
 * «Колір акценту» (Obsidian, 2026-11-28) — кружечки 28: головні кнопки, вибрані пункти, перемикачі й посилання.
 * Діє одразу, без «Зберегти».
 */
export function AppearanceTab() {
  const theme = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)
  const accent = useSyncExternalStore(subscribeTheme, getAccentPref, getAccentPref)
  return (
    <div className="flex flex-col gap-4">
      <Segmented label="Тема" showLabel options={OPTIONS} value={theme} onChange={setThemePref} />
      <div role="radiogroup" aria-label="Колір акценту" className="flex flex-col gap-2">
        <span className="text-sm font-medium">Колір акценту</span>
        <div className="flex gap-2">
          {ACCENT_OPTIONS.map((x) => (
            <button
              key={x.value}
              type="button"
              role="radio"
              aria-checked={accent === x.value}
              aria-label={x.label}
              title={x.label}
              onClick={() => setAccentPref(x.value)}
              style={{ backgroundColor: x.color }}
              className={cn(
                'grid size-7 place-items-center rounded-full text-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ob-accent',
                accent === x.value && 'shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--foreground)]'
              )}
            >
              {accent === x.value && <Check className="size-4" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
