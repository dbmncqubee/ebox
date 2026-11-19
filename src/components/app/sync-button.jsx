import { useSyncExternalStore } from 'react'
import { Cloud, CloudOff, RefreshCw } from '@/components/icons'
import { Button } from '@/components/ui/button'

import { Hint } from '@/components/ui/tooltip'
import { openSyncDialog } from '@/components/app/sync-dialog'
import { getSyncSnapshot, subscribeSync } from '@/lib/sync'
import { cn } from '@/lib/utils'

const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)

const time = new Intl.DateTimeFormat('uk', { hour: '2-digit', minute: '2-digit' })

/**
 * Кнопка синхронізації в лівій панелі — іконка праворуч від назви в панелі розділів (вузька панель — над «Налаштування»):
 *   хмара ЗЕЛЕНА — є зв’язок із сервером; ЧЕРВОНА (з рискою) — немає, програма працює без інтернету;
 *   під час синхронізації — кругла стрілка крутиться;
 *   на іконці — скільки дій чекають у черзі (0 — нічого);
 *   лише в програмі для Windows (window.ebox.desktop); на сайті кнопки немає;
 *   натиснули — вікно «Синхронізація» (стан і черга дій). Сама синхронізація — завжди у фоні,
 *   після кожної дії (lib/sync.js), кнопкою її не запускають.
 */
export function SyncButton({ compact = false, onNavigate }) {
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  // лише в програмі для ПК: на сайті (браузер, телефон) черги без інтернету немає — показувати нічого
  if (!sync.signedIn || !isDesktopApp) return null

  const label = sync.syncing
    ? 'Синхронізуємо…'
    : sync.online
      ? sync.pending
        ? 'Синхронізація'
        : 'Синхронізовано'
      : 'Немає зв’язку'
  const hint = [
    sync.online ? 'Зв’язок із сервером є' : 'Немає зв’язку — працюємо без інтернету, дії в черзі',
    sync.pending ? `У черзі: ${sync.pending}` : 'Черга порожня',
    sync.lastSyncAt ? `Остання синхронізація о ${time.format(new Date(sync.lastSyncAt))}` : '',
    sync.error ? `Помилка: ${sync.error}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const Icon = sync.syncing ? RefreshCw : sync.online ? Cloud : CloudOff

  return (
    <Hint label={hint} side={compact ? 'right' : 'bottom'}>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`${label}. ${hint}`}
        aria-haspopup="dialog"
        className={cn('relative', compact && 'size-12')}
        onClick={() => {
          onNavigate?.()
          openSyncDialog()
        }}
      >
        <Icon aria-hidden="true" className={cn(compact ? 'size-5' : 'size-4.5', sync.syncing && 'animate-spin', sync.online ? 'text-primary' : 'text-destructive')} />
        {sync.pending > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground tabular-nums">{sync.pending}</span>
        )}
      </Button>
    </Hint>
  )
}
