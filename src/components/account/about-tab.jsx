import { useEffect, useState, useSyncExternalStore } from 'react'
import { CircleCheck, Download, Loader2, RefreshCw, RotateCw, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AppLogo } from '@/components/app-logo'
import {
  checkForUpdates,
  downloadedText,
  downloadUpdate,
  formatMb,
  getUpdateState,
  getWebState,
  installUpdate,
  subscribeUpdate,
  subscribeWeb,
} from '@/lib/desktop-update'
import { Block, IconBox } from '@/components/list-box'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })

/**
 * Вкладка «Про програму» (лише програма для Windows):
 *   картка (рамка, 16px): значок EBox 56px → «EBox», «Версія X · інтерфейс від …» → «Перевірити оновлення» праворуч;
 *   під нею — стан оновлення (рядок з іконкою): остання версія / доступна (+ «Завантажити», коли
 *   автозавантаження вимкнено) / завантажується N% (смуга) / готове — «Перезапустити й оновити» / помилка;
 *   «Оновлення»: рядок «Автоматично завантажувати оновлення» → перемикач (нові версії вантажаться
 *   у фоні, потім сповіщення з «Перезапустити»; не перезапустили — оновиться, коли закриєте програму).
 */
export function AboutTab() {
  const update = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)
  const web = useSyncExternalStore(subscribeWeb, getWebState, getWebState)
  const webBuilt = web.active?.builtAt ? dateFormat.format(new Date(web.active.builtAt)) : ''
  const [settings, setSettings] = useState(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let alive = true
    window.ebox.system.get().then((value) => alive && setSettings(value))
    return () => {
      alive = false
    }
  }, [])

  const version = update.current || '—'
  const check = async () => {
    setChecking(true)
    try {
      await checkForUpdates()
    } finally {
      setChecking(false)
    }
  }
  const setAuto = async (autoUpdate) => {
    setSettings((current) => ({ ...current, autoUpdate }))
    setSettings(await window.ebox.system.set({ autoUpdate }))
  }
  const busy = checking || update.status === 'checking' || update.status === 'downloading'

  return (
    <div className="flex flex-col gap-2">
      <Block>
        <div className="flex flex-wrap items-center gap-2">
          <AppLogo className="size-10" />
          {/* назва й версія — як у рядку списку (14 + 12, разом 40px — по висоті значка й кнопки), щоб поле зверху було тим самим 8px */}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">EBox</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              Версія {version}
              {webBuilt && ` · інтерфейс від ${webBuilt}`}
            </span>
          </div>
          <Button type="button" variant="secondary" className="max-sm:w-full" disabled={busy} onClick={check}>
            {checking || update.status === 'checking' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            Перевірити оновлення
          </Button>
        </div>
        <UpdateStatus update={update} />
      </Block>

      {settings && (
        <section aria-labelledby="about-updates" className="flex flex-col gap-2">
          <h3 id="about-updates" className="text-sm font-medium">
            Оновлення
          </h3>
          <div className="flex items-center gap-2 surface rounded-[24px] px-5 py-4">
            <IconBox>
              <Download className="size-4" />
            </IconBox>
            <Label htmlFor="about-auto" className="min-w-0 flex-1 text-sm font-medium">
              Автоматично завантажувати оновлення
            </Label>
            <Switch id="about-auto" checked={settings.autoUpdate} onCheckedChange={setAuto} />
          </div>
        </section>
      )}
    </div>
  )
}

/** Рядок стану оновлення під карткою (порожньо, поки не перевіряли). */
function UpdateStatus({ update }) {
  const row = (icon, text, tone = '', action = null) => (
    <div className="flex flex-wrap items-center gap-2 border-t pt-2">
      <span className={`flex min-w-0 flex-1 items-center gap-2 text-sm ${tone}`}>
        {icon}
        <span>{text}</span>
      </span>
      {action}
    </div>
  )
  switch (update.status) {
    case 'none':
      return row(
        <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />,
        `У вас остання версія${update.checkedAt ? ` · перевірено ${dateFormat.format(new Date(update.checkedAt))}` : ''}`
      )
    case 'available':
      return row(
        <Download className="size-4 shrink-0 text-primary" aria-hidden="true" />,
        `Доступна версія ${update.version}${update.size ? ` · ${formatMb(update.size)}` : ''}`,
        '',
        <Button type="button" className="max-sm:w-full" onClick={downloadUpdate}>
          <Download aria-hidden="true" />
          Завантажити
        </Button>
      )
    case 'downloading':
      return (
        <div className="flex flex-col gap-2 border-t pt-2">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>Завантажуємо версію {update.version}…</span>
            <span className="text-muted-foreground tabular-nums">
              {downloadedText(update)}
              {update.size ? ' · ' : ''}
              {update.progress ?? 0}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-control">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${update.progress ?? 0}%` }} />
          </div>
        </div>
      )
    case 'ready':
      return row(
        <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />,
        `Оновлення ${update.version} готове — або встановиться, коли закриєте програму`,
        '',
        <Button type="button" className="max-sm:w-full" onClick={installUpdate}>
          <RotateCw aria-hidden="true" />
          Перезапустити й оновити
        </Button>
      )
    case 'error':
      return row(<TriangleAlert className="size-4 shrink-0" aria-hidden="true" />, update.error || 'Не вдалося перевірити оновлення', 'text-destructive')
    default:
      return null
  }
}
