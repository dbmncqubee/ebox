import { useState } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useSoundSettings } from '@/hooks/use-sound'
import { playScanSignal, saveSoundSettings } from '@/lib/scan-sound'
import { ListBox, RowActions, SettingRow, SwitchRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'

/**
 * Вкладка «Звук» (налаштування цього пристрою) — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»):
 * розділ «Сигнали сканера» → картка з рядками: «Звук під час сканування» → перемикач; «Перевірити звук» → «Знайдено» /
 * «Не знайдено» праворуч (на телефоні — під назвою, порівну на всю ширину).
 */
export function SoundTab() {
  const settings = useSoundSettings()
  const [error, setError] = useState('')

  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Сигнали сканера',
            content: (
              <ListBox>
                <SwitchRow
                  id="sound-scan"
                  label="Звук під час сканування"
                  description="Сигнал, коли товар за штрихкодом знайдено або не знайдено"
                  checked={settings.scanSound}
                  onChange={(scanSound) => {
                    setError('')
                    try {
                      saveSoundSettings({ scanSound })
                    } catch (err) {
                      setError(err.message)
                    }
                  }}
                />
                <SettingRow
                  label="Перевірити звук"
                  hint="Послухати обидва сигнали"
                  control={
                    <RowActions>
                      <Button type="button" variant="secondary" onClick={() => playScanSignal('found', { force: true })}>
                        <CircleCheck aria-hidden="true" />
                        Знайдено
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => playScanSignal('notFound', { force: true })}>
                        <CircleAlert aria-hidden="true" />
                        Не знайдено
                      </Button>
                    </RowActions>
                  }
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
