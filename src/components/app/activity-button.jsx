import { useMemo, useState, useSyncExternalStore } from 'react'
import { Cloud, CloudOff, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useBackgroundTasks } from '@/lib/background-tasks'
import { getPhotoCacheSnapshot, subscribePhotoCache } from '@/lib/photos'
import { plural } from '@/lib/plural'
import { cancelOp, getQueueSnapshot, getSyncSnapshot, retryRejected, subscribeSync } from '@/lib/sync'
import { describeOp, readOpsData } from '@/lib/sync-ops'
import { cn } from '@/lib/utils'

const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)
const time = new Intl.DateTimeFormat('uk', { hour: '2-digit', minute: '2-digit' })
const num = new Intl.NumberFormat('uk')
// plural уже з числом ("1 зміна"); тисячі — з пробілом, як скрізь
const changes = (n) => plural(n, ['зміна', 'зміни', 'змін']).replace(String(n), num.format(n))

// Скільки змін пішло на сервер, відколи почалась фонова робота: черга зменшилась — стільки й пішло. Окремим рядком
// «Відправляємо зміни 40 з 100» не показуємо (власник 2026-12-06: «отправленно смен не нужно показывать… нужно показывать
// только общий процесс где все сразу а не по 100») — лише як частина спільної смуги поступу
let sentSoFar = 0
let lastPending = 0
function sentOf(pending, active) {
  if (pending < lastPending) sentSoFar += lastPending - pending
  lastPending = pending
  if (!active && !pending) sentSoFar = 0
  return sentSoFar
}
// спільна смуга не їде назад, коли в черзі з’являються нові зміни
let shownMax = 0

/**
 * Кнопка фонової роботи (власник 2026-12-05: «удали окно синхронизации и кнопку… чтобы оно входило все в фоновую задачу…
 * минималистично… визуально что ведется что-то ползунком а при нажатии показывать что происходит»). Замість кнопки
 * синхронізації з вікном «Синхронізація» (прибрано) і окремої кнопки фонових завдань — ОДНА:
 *   спокій — хмара: зелена (зв’язок із сервером є) чи червона з рискою (немає — програма працює без інтернету);
 *   щось триває (відправляємо зміни, фото товарів на пристрій, завантаження з Excel — lib/background-tasks) — коло крутиться;
 *     сервер не прийняв зміну — червона крапка;
 *   натиснули — рядок зв’язку («синхронізовано о 10:42» / «відправляємо зміни»), ОДНА спільна смуга поступу на всю роботу
 *     (рядки, фото, відправлення на сервер — 2026-12-06), а зміни, які сервер не прийняв, — червоним із причиною.
 * У програмі для Windows — завжди (хмара); на сайті (черги без інтернету немає) — лише поки йде фонове завдання.
 * Розташування — як було: у лівій панелі поруч із пошуком, у вузькій панелі, у шапці телефона.
 */
export function ActivityButton({ compact = false, size = 'icon' }) {
  const tasks = useBackgroundTasks()
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  const photos = useSyncExternalStore(subscribePhotoCache, getPhotoCacheSnapshot, getPhotoCacheSnapshot)
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const desktop = isDesktopApp && sync.signedIn

  // зміни, які сервер не прийняв, — не «відправляємо» (вони внизу, у списку відмов)
  const refused = queue.filter((op) => op.error).length
  const failed = Boolean(sync.error) || refused > 0
  const sending = Math.max(0, sync.pending - refused)
  const photoJob = desktop && photos.loading && !photos.off && photos.total > photos.local
  // одна спільна смуга на все, що триває: рядки й фото завантаження з Excel (done/total завдання), фото на пристрій і
  // відправлення змін на сервер — у штуках роботи, а не частинами
  const working = tasks.length > 0 || photoJob
  const sent = sentOf(sync.online ? sending : 0, working)
  const parts = [
    ...tasks.map((t) => (t.total ? [t.done ?? 0, t.total] : [t.progress ?? 0, 1])),
    ...(photoJob ? [[photos.local, photos.total]] : []),
    ...(working && sync.online && sent + sending > 0 ? [[sent, sent + sending]] : []),
  ]
  const units = parts.reduce((sum, [, all]) => sum + all, 0)
  const raw = units ? parts.reduce((sum, [done]) => sum + done, 0) / units : 0
  shownMax = working ? Math.max(shownMax, Math.min(1, raw)) : 0
  const job = working
    ? {
        title: tasks[0]?.title ?? 'Фото товарів на пристрій',
        progress: shownMax,
        details: [
          ...tasks.map((t) => t.detail).filter(Boolean),
          ...(photoJob ? [`${tasks.length ? 'Фото на пристрій ' : ''}${num.format(photos.local)} з ${num.format(photos.total)}`] : []),
        ],
      }
    : null
  const percent = job ? `${Math.round(job.progress * 100)}%` : ''
  if (!desktop && !tasks.length) return null

  // відправлення без іншої роботи — коло крутиться, у вікні лише тихий рядок «відправляємо зміни», без чисел
  const busy = working || (sync.online && sending > 0)
  const Icon = busy ? Loader2 : sync.online ? Cloud : CloudOff
  const label = [
    job ? `${job.title} ${percent}` : busy ? 'Відправляємо зміни на сервер' : sync.online ? 'Зв’язок із сервером є' : 'Немає зв’язку — працюємо без інтернету',
    failed ? 'Сервер не прийняв зміни' : '',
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
          {failed &&<span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-secondary" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent side={compact ? 'right' : 'bottom'} align={compact ? 'end' : 'start'} className="flex w-80 flex-col gap-3 p-3">
        <span className="text-xs text-muted-foreground">
          {sync.online
            ? ['Зв’язок із сервером є', sending > 0 ? 'відправляємо зміни' : sync.lastSyncAt ? `синхронізовано о ${time.format(new Date(sync.lastSyncAt))}` : ''].filter(Boolean).join(' · ')
            : ['Немає зв’язку — працюємо без інтернету', sync.pending ? `${changes(sync.pending)} у черзі — відправляться, щойно буде зв’язок` : ''].filter(Boolean).join(' · ')}
        </span>
        {job && (
          <div className="flex flex-col gap-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="min-w-0 flex-1 truncate">{job.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{percent}</span>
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
            {job.details.map((text) => (
              <span key={text} className="text-xs text-muted-foreground tabular-nums">
                {text}
              </span>
            ))}
          </div>
        )}
        {desktop && !photos.loading && photos.failed > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {num.format(photos.failed)} фото ще немає на сервері — з’являться, щойно їх відправить пристрій, на якому вони є
          </span>
        )}
        {failed && <Rejected />}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Зміни, які сервер не прийняв: лишаються в черзі й повторюються з кожною синхронізацією — тут назва й причина,
 * «Повторити» (усі одразу, зараз) і «Скасувати» в кожної: зміна з черги геть, дані на пристрої — як на сервері.
 */
function Rejected() {
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const broken = queue.filter((op) => op.error)
  const data = useMemo(() => (broken.length ? readOpsData() : null), [broken.length])
  const [busy, setBusy] = useState(null) // opId, що скасовується, чи 'retry'
  if (!broken.length) return null
  const run = (id, work) => {
    setBusy(id)
    Promise.resolve()
      .then(work)
      .catch(() => {})
      .finally(() => setBusy(null))
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-destructive">Не прийнято: {changes(broken.length)}</span>
        <Button type="button" variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => run('retry', retryRejected)}>
          {busy === 'retry' && <Loader2 aria-hidden="true" className="animate-spin" />}
          Повторити
        </Button>
      </div>
      <ul className="flex max-h-60 flex-col overflow-y-auto">
        {broken.slice(0, 50).map((op) => (
          <li key={op.opId} className="flex items-center gap-2 border-t border-gs-line py-2 first:border-t-0">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-xs">{describeOp(op, data)}</span>
              <span className="text-xs text-destructive">{op.error}</span>
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={Boolean(busy) || op.sending}
              title="Прибрати зміну з черги — на пристрої буде як на сервері"
              onClick={() => run(op.opId, () => cancelOp(op.opId))}
            >
              {busy === op.opId && <Loader2 aria-hidden="true" className="animate-spin" />}
              Скасувати
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
