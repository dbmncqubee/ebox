import { useEffect, useState } from 'react'
import { Segmented } from '@/components/segmented'
import { ListBox, SettingRow, SwitchRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'

/** Програма для комп’ютера (Electron) — лише там є вкладка «Система». */

const CLOSE_OPTIONS = [
  { value: 'ask', label: 'Питати' },
  { value: 'tray', label: 'У трей' },
  { value: 'quit', label: 'Закрити' },
]

/**
 * Вкладка «Система» (лише програма для Windows; налаштування цього комп’ютера) — будова, як у всіх налаштувань
 * (DESIGN.md «Одна будова налаштувань»):
 *   «Запуск» — картка з рядками: «Запускати разом з Windows» → перемикач; «Запускати в треї» → перемикач (лише коли
 *     увімкнено перше — інакше недоступний);
 *   «Хрестик вікна» — картка: рядок «Що робить хрестик вікна» з поясненням → праворуч сегменти (як «Графік» у магазині):
 *     «Питати» / «У трей» / «Закрити» (на телефоні — під назвою, на всю ширину).
 *   Кнопки «Видалити EBox» тут НЕМАЄ (рішення власника 2026-12-02): видаляють програму лише з Windows — «Параметри» →
 *     «Програми» (там запускається видалення з програми 0.1.31: програма, ярлики, тимчасові файли, за бажанням — дані).
 * Діє одразу, без «Зберегти».
 */
export function SystemTab() {
  const [settings, setSettings] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    window.ebox.system.get().then((value) => alive && setSettings(value))
    return () => {
      alive = false
    }
  }, [])

  const save = async (patch) => {
    setError('')
    setSettings((current) => ({ ...current, ...patch }))
    try {
      setSettings(await window.ebox.system.set(patch))
    } catch {
      setError('Не вдалося зберегти. Спробуйте ще раз.')
    }
  }

  if (!settings) return null

  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Запуск',
            content: (
              <ListBox>
                <SwitchRow id="system-autostart" label="Запускати разом з Windows" description="EBox відкривається сам, коли вмикається комп’ютер" checked={settings.autoStart} onChange={(autoStart) => save({ autoStart })} />
                <SwitchRow
                  id="system-tray"
                  label="Запускати в треї"
                  description="Без вікна — значок біля годинника"
                  checked={settings.startInTray}
                  disabled={!settings.autoStart}
                  onChange={(startInTray) => save({ startInTray })}
                />
              </ListBox>
            ),
          },
          {
            title: 'Хрестик вікна',
            content: (
              <ListBox>
                <SettingRow
                  label="Що робить хрестик вікна"
                  hint="Згорнута в трей програма працює далі. Повністю вийти — меню значка в треї → «Вийти»."
                  control={<Segmented label="Що робить хрестик вікна" options={CLOSE_OPTIONS} value={settings.closeAction} onChange={(closeAction) => save({ closeAction })} className="w-full" />}
                />
              </ListBox>
            ),
          },
        ]}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
