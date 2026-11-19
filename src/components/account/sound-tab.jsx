import { useState } from 'react'
import { AudioLines, CircleAlert, CircleCheck, Volume2 } from '@/components/icons'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSoundSettings } from '@/hooks/use-sound'
import { playScanSignal, saveSoundSettings } from '@/lib/scan-sound'
import { IconBox, ListBox } from '@/components/list-box'

/**
 * Вкладка «Звук» (налаштування цього пристрою): «Сигнали сканера».
 * Заголовок → картка 16px; у картці два рядки з лінією, по боках 16px, зверху/знизу 12px:
 *   іконка 40px → назва → перемикач «Звук під час сканування»;
 *   іконка 40px → «Перевірити звук» → «Знайдено» / «Не знайдено» навпроти, кнопки 40px через 8px;
 *   на телефоні кнопки під назвою (12px), порівну на всю ширину.
 */
export function SoundTab() {
  const settings = useSoundSettings()
  const [error, setError] = useState('')

  return (
    <section aria-labelledby="sound-scanner" className="flex flex-col gap-4">
      <h3 id="sound-scanner" className="text-sm font-medium">
        Сигнали сканера
      </h3>
      <ListBox>
        <div className="flex items-center gap-4 px-4 py-3">
          <RowIcon icon={Volume2} />
          <Label htmlFor="sound-scan" className="min-w-0 flex-1 text-sm font-medium">
            Звук під час сканування
          </Label>
          <Switch
            id="sound-scan"
            checked={settings.scanSound}
            onCheckedChange={(scanSound) => {
              setError('')
              try {
                saveSoundSettings({ scanSound })
              } catch (err) {
                setError(err.message)
              }
            }}
          />
        </div>
        <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <RowIcon icon={AudioLines} />
            <span className="text-sm font-medium">Перевірити звук</span>
          </div>
          {/* кнопки — навпроти назви (на телефоні — під нею, порівну на всю ширину) */}
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="secondary"
              className="max-sm:flex-1"
              onClick={() => playScanSignal('found', { force: true })}
            >
              <CircleCheck aria-hidden="true" />
              Знайдено
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="max-sm:flex-1"
              onClick={() => playScanSignal('notFound', { force: true })}
            >
              <CircleAlert aria-hidden="true" />
              Не знайдено
            </Button>
          </div>
        </div>
      </ListBox>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}

function RowIcon({ icon: Icon }) {
  return (
    <IconBox>
      <Icon className="size-4" />
    </IconBox>
  )
}
