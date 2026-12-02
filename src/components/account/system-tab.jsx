import { useEffect, useState } from 'react'
import { CircleHelp, Minus, MonitorUp, Power, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Segmented } from '@/components/segmented'
import { Block, IconBox, ListBox } from '@/components/list-box'

/** Програма для комп’ютера (Electron) — лише там є вкладка «Система». */

const CLOSE_OPTIONS = [
  { value: 'ask', label: 'Питати', icon: CircleHelp },
  { value: 'tray', label: 'Згорнути в трей', icon: Minus },
  { value: 'quit', label: 'Закрити програму', icon: Power },
]

/**
 * Вкладка «Система» (лише програма для Windows; налаштування цього комп’ютера):
 *   «Запуск» — рамка з рядками через лінію (16px / 12px): іконка 40px → назва (і підпис) → перемикач:
 *     «Запускати разом з Windows»; «Запускати в треї» (лише коли увімкнено перше — інакше недоступний);
 *   «Хрестик вікна» — рамка: іконка 40px → «Що робить хрестик вікна» і підпис → під ними
 *     перемикач-сегменти на всю ширину: «Питати» / «Згорнути в трей» / «Закрити програму».
 *   «Видалення» (з програми 0.1.31) — рамка: іконка → «Видалити EBox з комп’ютера» і підпис → червона кнопка «Видалити…»,
 *     що відкриває вікно видалення (як «Програми та компоненти»): програма, ярлики, тимчасові файли, за бажанням — дані
 *     (рішення власника 2026-12-02: хто хоче видалити — видаляє без проблем).
 * Діє одразу, без «Зберегти». Розділ → розділ і заголовок → рамка — 16px.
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
    <div className="flex flex-col gap-3">
      <section aria-labelledby="system-start" className="flex flex-col gap-3">
        <h3 id="system-start" className="text-sm font-medium">
          Запуск
        </h3>
        <ListBox>
          <div className="flex items-center gap-3 px-3 py-3">
            <RowIcon icon={Power} />
            <Label htmlFor="system-autostart" className="min-w-0 flex-1 text-sm font-medium">
              Запускати разом з Windows
            </Label>
            <Switch id="system-autostart" checked={settings.autoStart} onCheckedChange={(autoStart) => save({ autoStart })} />
          </div>
          <div className="flex items-center gap-3 px-3 py-3">
            <RowIcon icon={MonitorUp} />
            <Label
              htmlFor="system-tray"
              className={`flex min-w-0 flex-1 flex-col items-start gap-1 text-sm font-medium ${settings.autoStart ? '' : 'opacity-50'}`}
            >
              Запускати в треї
              <span className="text-xs font-normal text-muted-foreground">Без вікна — значок біля годинника</span>
            </Label>
            <Switch
              id="system-tray"
              checked={settings.startInTray}
              disabled={!settings.autoStart}
              onCheckedChange={(startInTray) => save({ startInTray })}
            />
          </div>
        </ListBox>
      </section>

      <section aria-labelledby="system-close" className="flex flex-col gap-3">
        <h3 id="system-close" className="text-sm font-medium">
          Хрестик вікна
        </h3>
        <Block as="div">
          <div className="flex items-center gap-2">
            <RowIcon icon={X} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium">Що робить хрестик вікна</span>
              <span className="text-xs text-muted-foreground">
                У треї програма працює далі. Повністю вийти — меню значка в треї → «Вийти».
              </span>
            </div>
          </div>
          <Segmented
            label="Що робить хрестик вікна"
            options={CLOSE_OPTIONS}
            value={settings.closeAction}
            onChange={(closeAction) => save({ closeAction })}
          />
        </Block>
      </section>

      {window.ebox?.system?.uninstall && (
        <section aria-labelledby="system-remove" className="flex flex-col gap-3">
          <h3 id="system-remove" className="text-sm font-medium">
            Видалення
          </h3>
          <ListBox>
            <div className="flex items-center gap-3 px-3 py-3">
              <RowIcon icon={Trash2} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium">Видалити EBox з комп’ютера</span>
                <span className="text-xs text-muted-foreground">Програма, ярлики й тимчасові файли. Дані на сервері лишаться</span>
              </div>
              <Button variant="danger" onClick={() => window.ebox.system.uninstall()}>
                Видалити…
              </Button>
            </div>
          </ListBox>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function RowIcon({ icon: Icon }) {
  return (
    <IconBox>
      <Icon className="size-4" />
    </IconBox>
  )
}
