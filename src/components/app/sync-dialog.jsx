import { useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowUpDown, Check, Cloud, CloudOff, FileText, Network, Package, Receipt, RefreshCw, ShoppingCart, UserRound, Truck, Wallet } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DOC_TYPES } from '@/lib/stock-docs'
import { Segmented } from '@/components/segmented'
import { getDoneSnapshot, getQueueSnapshot, getSyncSnapshot, subscribeSync } from '@/lib/sync'
import { getPhotoCacheSnapshot, subscribePhotoCache } from '@/lib/photos'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { qtyFormat } from '@/lib/format'

/*
 * Вікно «Синхронізація» — з кнопки-хмари в лівій панелі. Сама синхронізація йде у фоні після кожної
 * дії (кнопкою її не запускають); тут видно, що відбувається:
 *   ОДНА рамка (16px; як «Хрестик вікна» у «Системі»): хмара 40px (зелена — зв’язок є / червона — немає /
 *     крутиться — синхронізуємо) → «Зв’язок із сервером є» / «Немає зв’язку…» → «Синхронізовано о 14:05» /
 *     помилка червоним; під ними через 16px — перемикач на всю ширину «Черга · N» (головна) / «Виконані».
 *     Рамка ЗАКРІПЛЕНА — прокручується лише список під нею:
 *     черга — дії, що чекають відправлення, по порядку; відхилена сервером дія ЛИШАЄТЬСЯ тут із
 *       текстом помилки червоним (повторюється з кожною синхронізацією);
 *     виконані — що вже на сервері (останні 200, нові згори) з часом відправлення;
 *   рядок — як рамка стану: 16px з боків, 12px згори й знизу; іконка 40px → що (назва з даних
 *     пристрою) і час → праворуч зміна залишку (+/−), «відправляється…» або ✓.
 */
const listeners = new Set()
let isOpen = false
const setOpen = (value) => {
  isOpen = value
  listeners.forEach((listener) => listener())
}
export const openSyncDialog = () => setOpen(true)
const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const timeFormat = new Intl.DateTimeFormat('uk', { hour: '2-digit', minute: '2-digit' })
const dayTimeFormat = new Intl.DateTimeFormat('uk', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

const KEYS = {
  networks: 'ebox.mock.networks',
  products: 'ebox.mock.products',
  stockDocs: 'ebox.mock.stockDocs',
  shifts: 'ebox.mock.shifts',
  shiftsHistory: 'ebox.mock.shiftsHistory',
  customers: 'ebox.mock.customers',
  suppliers: 'ebox.mock.suppliers',
  supplierMoney: 'ebox.mock.supplierMoney',
  carts: 'ebox.mock.carts',
  savedCarts: 'ebox.mock.savedCarts',
}
const ICONS = {
  networks: Network,
  products: Package,
  stockDocs: FileText,
  shifts: Receipt,
  shiftsHistory: Receipt,
  customers: UserRound,
  suppliers: Truck,
  supplierMoney: Wallet,
  carts: ShoppingCart,
  savedCarts: ShoppingCart,
}
const KIND = {
  networks: 'Мережа',
  products: 'Товар',
  stockDocs: 'Документ',
  shifts: 'Зміна',
  shiftsHistory: 'Закрита зміна',
  customers: 'Покупець',
  suppliers: 'Постачальник',
  supplierMoney: 'Оплата постачальнику',
  carts: 'Кошик',
  savedCarts: 'Відкладений кошик',
}

/** Дані пристрою для назв: колекції за id і назви точок. */
function readData() {
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return null
    }
  }
  const byId = {}
  for (const [name, key] of Object.entries(KEYS)) {
    const value = read(key)
    byId[name] = new Map(Array.isArray(value) ? value.map((r) => [String(r.id), r]) : Object.entries(value ?? {}))
  }
  const places = new Map()
  for (const n of byId.networks.values()) for (const l of [...(n.stores ?? []), ...(n.warehouses ?? [])]) places.set(l.id, l.name)
  return { byId, places }
}

/** Дія черги → { icon, title, detail } зрозумілими словами. */
function describe(op, { byId, places }) {
  if (op.type === 'stock') {
    const product = byId.products.get(op.productId)
    return {
      icon: ArrowUpDown,
      title: `Залишок «${product?.name ?? 'товар'}»`,
      detail: places.get(op.locationId) ?? '',
      delta: op.delta,
    }
  }
  const record = byId[op.collection]?.get(String(op.id))
  const kind = KIND[op.collection] ?? 'Запис'
  const icon = ICONS[op.collection] ?? FileText
  if (op.type === 'delete' || !record) return { icon, title: `${kind} — видалення`, detail: '' }
  let name = ''
  if (op.collection === 'networks' || op.collection === 'products') name = `«${record.name}»`
  else if (op.collection === 'stockDocs') name = `${DOC_TYPES[record.type]?.label ?? ''} ${record.number ?? ''}`.trim()
  else if (op.collection === 'shifts' || op.collection === 'shiftsHistory') name = record.number ? `№ ${record.number}` : ''
  else if (op.collection === 'suppliers') name = `«${record.name}»`
  else if (op.collection === 'supplierMoney') name = `«${record.supplierName ?? ''}»`
  else if (op.collection === 'customers') name = [record.firstName, record.lastName].filter(Boolean).join(' ')
  else if (op.collection === 'carts') name = places.get(String(op.id).split(':')[1]?.split('#')[0]) ?? ''
  return { icon, title: [kind, name].filter(Boolean).join(' '), detail: 'зміни' }
}

export function SyncDialog() {
  const open = useSyncExternalStore(subscribe, () => isOpen)
  const [tab, setTab] = useState('queue') // вкладка пам’ятається між відкриттями
  // закрите вікно нічого не читає й не підписується на чергу (черга й виконане розбираються лише відкритим)
  if (!open) return <Dialog open={false} onOpenChange={setOpen} />
  return <OpenSyncDialog tab={tab} setTab={setTab} />
}

function OpenSyncDialog({ tab, setTab }) {
  const open = true
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const done = useSyncExternalStore(subscribeSync, getDoneSnapshot, getDoneSnapshot)
  // усі колекції пристрою (товарів — тисячі) розбираємо лише коли змінилась синхронізація, черга чи виконане — не на кожен кадр завантаження фото
  const data = useMemo(() => readData(), [sync, queue, done])
  // офлайн: скільки фото товарів уже на пристрої (lib/photos.js cachePhotos)
  const photos = useSyncExternalStore(subscribePhotoCache, getPhotoCacheSnapshot, getPhotoCacheSnapshot)

  const StatusIcon = sync.syncing ? RefreshCw : sync.online ? Cloud : CloudOff
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* прокручується лише список; рамка стану з перемикачем стоїть на місці */}
      <DialogContent className="sm:max-w-3xl" bodyClassName="overflow-hidden">
        <DialogHeader>
          <DialogTitle>Синхронізація</DialogTitle>
        </DialogHeader>

        {/* одна рамка (як «Хрестик вікна» у «Системі»): стан → під ним перемикач на всю ширину, 16px */}
        <div className="flex shrink-0 flex-col gap-3 surface rounded-xl p-3">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-md',
                sync.online ? 'bg-gs-green/15 text-gs-green-fg' : 'bg-destructive/15 text-destructive'
              )}
              aria-hidden="true"
            >
              <StatusIcon className={cn('size-5', sync.syncing && 'animate-spin')} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium">
                {sync.syncing ? 'Синхронізуємо…' : sync.online ? 'Зв’язок із сервером є' : 'Немає зв’язку — працюємо без інтернету'}
              </span>
              <span className="text-xs text-muted-foreground">
                {sync.lastSyncAt ? `Синхронізовано о ${timeFormat.format(new Date(sync.lastSyncAt))}` : 'Ще не синхронізовано'}
                {!sync.online && queue.length > 0 && ' · дії відправляться, щойно з’явиться зв’язок'}
              </span>
              {photos.total > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {photos.off
                    ? `Фото товарів без інтернету вимкнено${photos.archived ? ` — ${photos.archived} фото стиснуто в архів` : ''}`
                    : photos.local >= photos.total
                      ? `Усі фото товарів на пристрої (${photos.total}) — видно й без інтернету`
                      : photos.failed > 0 && photos.local + photos.failed >= photos.total
                        ? `Фото на пристрої: ${photos.local} з ${photos.total} — ще ${photos.failed} немає на сервері: з’являться, щойно їх відправить пристрій, на якому вони є`
                        : `Фото на пристрої: ${photos.local} з ${photos.total}${photos.loading ? ' — завантажуємо…' : sync.online ? ' — решта завантажиться після наступної синхронізації' : ' — решта завантажиться, щойно буде зв’язок'}`}
                </span>
              )}
              {sync.error && <span className="text-xs text-destructive">{sync.error}</span>}
            </div>
          </div>
          {/* черга (головна) / виконані */}
          <Segmented
            label="Що показати"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'queue', label: queue.length ? `Черга · ${queue.length}` : 'Черга' },
              { value: 'done', label: 'Виконані' },
            ]}
          />
        </div>
        <div className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">
          {tab === 'queue' ? (
            queue.length === 0 ? (
              <EmptyState plain icon={Cloud} title="Черга порожня — усе на сервері" />
            ) : (
              <OpList ops={queue} data={data} />
            )
          ) : done.length === 0 ? (
            <EmptyState plain icon={Check} title="Ще нічого не відправлено" />
          ) : (
            <OpList ops={done} data={data} done />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Список дій: рядок як рамка стану (16px / 12px), іконка 40px → що й коли → праворуч результат. */
function OpList({ ops, data, done = false }) {
  return (
    <ListBox as="ul">
      {ops.map((op) => {
        const { icon: Icon, title, detail, delta } = describe(op, data)
        const when = done ? op.doneAt : op.at
        return (
          <li key={op.opId} className="flex items-center gap-3 px-3 py-3">
            <span
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-md',
                op.error ? 'bg-destructive/15 text-destructive' : 'bg-gs-100 text-muted-foreground'
              )}
              aria-hidden="true"
            >
              <Icon className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm">{title}</span>
              <span className="truncate text-xs text-muted-foreground tabular-nums">
                {[detail, when ? dayTimeFormat.format(new Date(when)) : ''].filter(Boolean).join(' · ')}
              </span>
              {op.error && <span className="text-xs text-destructive">{op.error}</span>}
            </span>
            {op.sending ? (
              <span className="shrink-0 text-xs text-muted-foreground">відправляється…</span>
            ) : delta !== undefined ? (
              <span className={cn('shrink-0 text-sm font-medium tabular-nums', delta < 0 ? 'text-destructive' : 'text-gs-green-fg')}>
                {delta > 0 ? '+' : '−'}
                {qtyFormat.format(Math.abs(delta))}
              </span>
            ) : (
              done && !op.error && <Check className="size-4 shrink-0 text-gs-green-fg" aria-label="Виконано" />
            )}
          </li>
        )
      })}
    </ListBox>
  )
}
