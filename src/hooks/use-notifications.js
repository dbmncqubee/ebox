import { useMemo, useSyncExternalStore } from 'react'

import { useNetworks } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { downloadedText, formatMb, getUpdateState, subscribeUpdate } from '@/lib/desktop-update'
import { buildNotifications } from '@/lib/notifications'
import { useAccessRequests } from '@/lib/staff'

/**
 * Оновлення програми для Windows як сповіщення (першим): доступне (автозавантаження вимкнено) /
 * завантажується N% / готове — «Перезапустити». Натиснули — «Налаштування» → «Про програму».
 */
function updateNotification(update) {
  const base = { id: 'update', networkId: null, locationKind: null, locationId: null, place: 'Програма EBox', date: null, to: null, settingsTab: 'about' }
  if (update.status === 'ready') return { ...base, kind: 'update-ready', title: `Оновлення EBox ${update.version} готове`, summary: 'Перезапустіть, щоб оновити — або оновиться, коли закриєте програму' }
  if (update.status === 'downloading') return { ...base, kind: 'update-downloading', title: `Завантажується оновлення EBox ${update.version} · ${update.progress ?? 0}%`, summary: downloadedText(update) }
  if (update.status === 'available') return { ...base, kind: 'update-available', title: `Доступне оновлення EBox ${update.version}`, summary: update.size ? formatMb(update.size) : '' }
  return null
}

/** Запит працівника «дозвольте працювати» (власнику) — «Дозволити» / «Відхилити» (components/notifications-dialog.jsx). */
function requestNotification(r) {
  const paused = r.kind === 'paused'
  return {
    id: `staff-request-${r.staffId}`,
    kind: 'staff-request',
    staffId: r.staffId,
    staffName: r.name,
    requestKind: r.kind,
    networkId: null,
    locationKind: null,
    locationId: null,
    place: 'Команда',
    date: r.createdAt,
    to: null,
    title: `${r.name} ${paused ? 'просить відновити роботу' : 'просить дозволу працювати'}`,
    summary: paused ? 'Роботу призупинено — «Дозволити» відновить роботу' : 'Зараз неробочий час — «Дозволити» дасть працювати до кінця дня',
  }
}

/** Сповіщення активного профілю (див. lib/notifications.js) — оновлюються самі. */
export function useNotifications() {
  const networks = useNetworks()
  const docs = useStockDocs()
  const update = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)
  const requests = useAccessRequests()
  return useMemo(() => notificationsOf(networks, docs, update, requests), [networks, docs, update, requests])
}

/**
 * Список будуємо ОДИН раз на ті самі дані: хук стоїть у кількох місцях панелі (лічильники, «Сповіщення»),
 * раніше кожне перебирало всі мережі й документи саме.
 */
let memo = null
function notificationsOf(networks, docs, update, requests) {
  if (memo && memo.networks === networks && memo.docs === docs && memo.update === update && memo.requests === requests) return memo.result
  const list = buildNotifications(networks, docs)
  const extra = [updateNotification(update), ...requests.map(requestNotification)].filter(Boolean)
  const result = [...extra, ...list]
  memo = { networks, docs, update, requests, result }
  return result
}
