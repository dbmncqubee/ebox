import { useEffect, useState, useSyncExternalStore } from 'react'
import { CircleCheck, Download, Loader2, RefreshCw, RotateCw, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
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
import { FormBox, SwitchRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { dateTimeShort as dateFormat } from '@/lib/format'


/**
 * Вкладка «Про програму» (лише програма для Windows) — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»):
 *   розділ «Версія» — рядок на всю ширину: значок EBox 40px → «EBox X», «Інтерфейс від …» → «Перевірити оновлення» праворуч;
 *   під ним — стан оновлення (значок у тій самій колонці 40px): остання версія / доступна (+ «Завантажити», коли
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
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Версія',
            content: (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
                  <AppLogo className="size-10 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-medium tabular-nums">EBox {version}</span>
                    {webBuilt && <span className="text-xs text-muted-foreground tabular-nums">Інтерфейс від {webBuilt}</span>}
                  </div>
                  <Button type="button" variant="secondary" className="max-sm:w-full" disabled={busy} onClick={check}>
                    {checking || update.status === 'checking' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                    Перевірити оновлення
                  </Button>
                </div>
                <UpdateStatus update={update} />
              </div>
            ),
          },
          settings && {
            title: 'Оновлення',
            content: (
              <FormBox>
                <SwitchRow
                  id="about-auto"
                  label="Автоматично завантажувати оновлення"
                  description="Нова версія завантажується у фоні й встановлюється, коли закриєте програму"
                  checked={settings.autoUpdate}
                  onChange={setAuto}
                />
              </FormBox>
            ),
          },
        ]}
      />
    </div>
  )
}

/** Рядок стану оновлення під рядком версії (порожньо, поки не перевіряли). */
function UpdateStatus({ update }) {
  // значок — у колонці 40px під значком EBox: текст стоїть рівно з «EBox …»; дія — у правому краю (вузько — на всю ширину)
  const row = (icon, text, tone = '', action = null, sub = null) => (
    <div className="flex flex-wrap items-center gap-3">
      <span className={`flex min-w-0 flex-1 basis-60 items-center gap-3 text-sm ${tone}`}>
        <span className="flex size-10 shrink-0 items-center justify-center [&_svg]:size-5">{icon}</span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">{text}</span>
          {sub && <span className="text-xs text-muted-foreground tabular-nums">{sub}</span>}
        </span>
      </span>
      {action}
    </div>
  )
  switch (update.status) {
    case 'none':
      return row(
        <CircleCheck className="text-gs-green-fg" aria-hidden="true" />,
        'У вас остання версія',
        '',
        null,
        update.checkedAt ? `Перевірено ${dateFormat.format(new Date(update.checkedAt))}` : null
      )
    case 'available':
      return row(
        <Download className="text-primary" aria-hidden="true" />,
        `Доступна версія ${update.version}${update.size ? ` · ${formatMb(update.size)}` : ''}`,
        '',
        <Button type="button" className="max-sm:w-full" onClick={downloadUpdate}>
          <Download aria-hidden="true" />
          Завантажити
        </Button>
      )
    case 'downloading':
      return (
        <div className="flex min-h-10 flex-col justify-center gap-2 sm:pl-13">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>Завантажуємо версію {update.version}…</span>
            <span className="text-muted-foreground tabular-nums">
              {downloadedText(update)}
              {update.size ? ' · ' : ''}
              {update.progress ?? 0}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-gs-200">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${update.progress ?? 0}%` }} />
          </div>
        </div>
      )
    case 'ready':
      return row(
        <CircleCheck className="text-gs-green-fg" aria-hidden="true" />,
        `Оновлення ${update.version} готове — або встановиться, коли закриєте програму`,
        '',
        <Button type="button" className="max-sm:w-full" onClick={installUpdate}>
          <RotateCw aria-hidden="true" />
          Перезапустити й оновити
        </Button>
      )
    case 'error':
      return row(<TriangleAlert aria-hidden="true" />, update.error || 'Не вдалося перевірити оновлення', 'text-destructive')
    default:
      return null
  }
}
