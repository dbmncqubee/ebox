import { useMemo, useSyncExternalStore } from 'react'
import { Cloud, CloudOff, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useBackgroundTasks } from '@/lib/background-tasks'
import { getPhotoCacheSnapshot, subscribePhotoCache } from '@/lib/photos'
import { plural } from '@/lib/plural'
import { getQueueSnapshot, getSyncSnapshot, subscribeSync } from '@/lib/sync'
import { describeOp, readOpsData } from '@/lib/sync-ops'
import { cn } from '@/lib/utils'

const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)
const time = new Intl.DateTimeFormat('uk', { hour: '2-digit', minute: '2-digit' })
const num = new Intl.NumberFormat('uk')
const changes = (n) => `${num.format(n)} ${plural(n, ['зміна', 'зміни', 'змін'])}`

// «Відправляємо зміни 40 з 100»: скільки змін було в черзі на початку відправлення (черга спорожніла — з нуля)
let peak = 0
function sentOf(pending) {
  peak = pending ? Math.max(peak, pending) : 0
  return { sent: peak - pending, total: peak }
}

/**
 * Кнопка фонової роботи (власник 2026-12-05: «удали окно синхронизации и кнопку… чтобы оно входило все в фоновую задачу…
 * минималистично… визуально что ведется что-то ползунком а при нажатии показывать что происходит»). Замість кнопки
 * синхронізації з вікном «Синхронізація» (прибрано) і окремої кнопки фонових завдань — ОДНА:
 *   спокій — хмара: зелена (зв’язок із сервером є) чи червона з рискою (немає — програма працює без інтернету);
 *   щось триває (відправляємо зміни, фото товарів на пристрій, завантаження з Excel — lib/background-tasks) — коло крутиться,
 *     двоє й більше — число на ньому; сервер не прийняв зміну — червона крапка;
 *   натиснули — короткий список: рядок зв’язку («синхронізовано о 10:42»), кожне завдання зі смугою поступу, а зміни, які
 *     сервер не прийняв, — червоним із причиною (без цього вони пропали б непомітно).
 * У програмі для Windows — завжди (хмара); на сайті (черги без інтернету немає) — лише поки йде фонове завдання.
 * Розташування — як було: у лівій панелі поруч із пошуком, у вузькій панелі, у шапці телефона.
 */
export function ActivityButton({ compact = false, size = 'icon' }) {
  const tasks = useBackgroundTasks()
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  const photos = useSyncExternalStore(subscribePhotoCache, getPhotoCacheSnapshot, getPhotoCacheSnapshot)
  const desktop = isDesktopApp && sync.signedIn

  const { sent, total } = sentOf(sync.online ? sync.pending : 0)
  const jobs = [
    ...(sync.online && sync.pending > 0 ? [{ id: 'sync', title: 'Відправляємо зміни', count: `${num.format(sent)} з ${num.format(total)}`, progress: total ? sent / total : 0 }] : []),
    ...(desktop && photos.loading && !photos.off && photos.total > photos.local
      ? [{ id: 'photos', title: 'Фото товарів на пристрій', count: `${num.format(photos.local)} з ${num.format(photos.total)}`, progress: photos.local / photos.total }]
      : []),
    ...tasks.map((t) => ({ id: t.id, title: t.title, count: `${Math.round((t.progress ?? 0) * 100)}%`, progress: t.progress ?? 0, detail: t.detail })),
  ]
  if (!desktop && !tasks.length) return null

  const busy = jobs.length > 0
  const Icon = busy ? Loader2 : sync.online ? Cloud : CloudOff
  const label = [
    busy ? jobs.map((j) => `${j.title} ${j.count}`).join(', ') : sync.online ? 'Зв’язок із сервером є' : 'Немає зв’язку — працюємо без інтернету',
    sync.error ? 'Сервер не прийняв зміни' : '',
  ]
    .filter(Boolean)
    .join('. ')

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size={size} aria-label={label} className={cn('relative', compact && 'size-10')}>
          <Icon
            aria-hidden="true"
            className={cn(compact ? 'size-4' : 'size-4.5', busy ? 'animate-spin text-primary' : sync.online ? 'text-gs-green-fg' : 'text-destructive')}
          />
          {jobs.length > 1 && (
            <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground tabular-nums">
              {jobs.length}
            </span>
          )}
          {sync.error && jobs.length <= 1 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-secondary" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent side={compact ? 'right' : 'bottom'} align={compact ? 'end' : 'start'} className="flex w-80 flex-col gap-3 p-3">
        <span className="text-xs text-muted-foreground">
          {sync.online
            ? ['Зв’язок із сервером є', sync.lastSyncAt ? `синхронізовано о ${time.format(new Date(sync.lastSyncAt))}` : ''].filter(Boolean).join(' · ')
            : ['Немає зв’язку — працюємо без інтернету', sync.pending ? `${changes(sync.pending)} у черзі — відправляться, щойно буде зв’язок` : ''].filter(Boolean).join(' · ')}
        </span>
        {jobs.length > 0 && (
          <ul className="flex flex-col gap-3">
            {jobs.map((job) => (
              <li key={job.id} className="flex flex-col gap-2">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <span className="min-w-0 flex-1 truncate">{job.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{job.count}</span>
                </span>
                <span
                  role="progressbar"
                  aria-label={job.title}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(job.progress * 100)}
                  className="block h-1.5 overflow-hidden rounded-full bg-gs-a200"
                >
                  <span className="block h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.max(2, Math.round(job.progress * 100))}%` }} />
                </span>
                {job.detail && <span className="text-xs text-muted-foreground tabular-nums">{job.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        {desktop && !photos.loading && photos.failed > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {num.format(photos.failed)} фото ще немає на сервері — з’являться, щойно їх відправить пристрій, на якому вони є
          </span>
        )}
        {sync.error && <Rejected />}
      </PopoverContent>
    </Popover>
  )
}

/** Зміни, які сервер не прийняв: лишаються в черзі й повторюються з кожною синхронізацією — тут назва й причина. */
function Rejected() {
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const broken = queue.filter((op) => op.error)
  const data = useMemo(() => (broken.length ? readOpsData() : null), [broken.length])
  if (!broken.length) return null
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-destructive">Сервер не прийняв: {changes(broken.length)}</span>
      <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto">
        {broken.slice(0, 50).map((op) => (
          <li key={op.opId} className="flex flex-col gap-0.5">
            <span className="truncate text-xs">{describeOp(op, data)}</span>
            <span className="text-xs text-destructive">{op.error}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
