import { useMemo, useSyncExternalStore } from 'react'

import { useNetworks } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { downloadedText, formatMb, getFresh, getUpdateState, subscribeFresh, subscribeUpdate } from '@/lib/desktop-update'
import { buildNotifications } from '@/lib/notifications'
import { useAccessRequests } from '@/lib/members'
import { useWorkplaceNotices } from '@/lib/workplace'

/**
 * Оновлення програми для Windows як сповіщення (першим): доступне (автозавантаження вимкнено) /
 * завантажується N% / готове — «Перезапустити». Натиснули — «Налаштування» → «Про програму».
 */
function updateNotification(update) {
  const base = { id: 'update', networkId: null, locationKind: null, locationId: null, place: 'Програма EBox', date: null, to: null, settingsTab: 'about' }
  if (update.status === 'ready') return { ...base, kind: 'update-ready', title: `Оновлення EBox ${update.version} готове`, summary: 'Перезапустіть, щоб оновити — або оновиться, коли закриєте програму' }
  if (update.status === 'downloading') return { ...base, kind: 'update-downloading', title: `Завантажується оновлення EBox ${update.version} · ${update.progress ?? 0}%`, summary: downloadedText(update), progress: update.progress ?? 0 }
  if (update.status === 'available') return { ...base, kind: 'update-available', title: `Доступне оновлення EBox ${update.version}`, summary: update.size ? formatMb(update.size) : '' }
  return null
}

/** Нова версія інтерфейсу (сайт і програма, lib/desktop-update.js) — «Оновити» перезавантажує сторінку; сама вона не перезавантажується. */
const webNotification = (fresh) =>
  fresh && {
    id: 'web-update',
    kind: 'web-ready',
    networkId: null,
    locationKind: null,
    locationId: null,
    place: 'EBox',
    date: fresh.builtAt,
    to: null,
    title: 'Вийшла нова версія EBox',
    summary: 'Натисніть «Оновити», коли буде зручно — кошики й чернетки збережуться',
  }

/** Запит працівника «дозвольте працювати» (власнику) — «Дозволити» / «Відхилити» (components/notifications-dialog.jsx). */
function requestNotification(r) {
  const paused = r.kind === 'paused'
  return {
    id: `staff-request-${r.userId}-${r.networkId}`,
    kind: 'staff-request',
    staffId: r.userId,
    staffName: r.name,
    requestKind: r.kind,
    networkId: r.networkId,
    locationKind: null,
    locationId: null,
    place: 'Працівники',
    date: r.createdAt,
    to: null,
    title: `${r.name} ${paused ? 'просить відновити роботу' : 'просить дозволу працювати'}`,
    summary: paused ? 'Роботу призупинено — «Дозволити» відновить роботу' : 'Зараз неробочий час — «Дозволити» дасть працювати до кінця дня',
  }
}

/** Робоче місце працівника (server/workplace.js): просить доступ на сьогодні або почав роботу не в мережі магазину. */
function workplaceNotification(n) {
  const request = n.kind === 'request'
  return {
    id: `workplace-${n.id}`,
    kind: request ? 'workplace-request' : 'workplace-outside',
    noticeId: n.id,
    staffName: n.name,
    store: n.store,
    networkId: null,
    locationKind: null,
    locationId: null,
    place: `${n.network} · ${n.store}`,
    date: n.createdAt,
    to: null,
    title: request ? `${n.name} просить доступ` : 'Не в мережі магазину',
    summary: request ? `Продавати сьогодні в «${n.store}»${n.reason ? `: ${n.reason}` : ''}` : `${n.name} — робота в «${n.store}» з пристрою, який не в мережі цього магазину`,
  }
}

/** Сповіщення активного профілю (див. lib/notifications.js) — оновлюються самі. */
export function useNotifications() {
  const networks = useNetworks()
  const docs = useStockDocs()
  const update = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)
  const requests = useAccessRequests()
  const workplaces = useWorkplaceNotices()
  const fresh = useSyncExternalStore(subscribeFresh, getFresh, getFresh)
  return useMemo(() => notificationsOf(networks, docs, update, requests, workplaces, fresh), [networks, docs, update, requests, workplaces, fresh])
}

/**
 * Список будуємо ОДИН раз на ті самі дані: хук стоїть у кількох місцях панелі (лічильники, «Сповіщення»),
 * раніше кожне перебирало всі мережі й документи саме.
 */
let memo = null
function notificationsOf(networks, docs, update, requests, workplaces, fresh) {
  if (memo && memo.networks === networks && memo.docs === docs && memo.update === update && memo.requests === requests && memo.workplaces === workplaces && memo.fresh === fresh) return memo.result
  const list = buildNotifications(networks, docs)
  const extra = [webNotification(fresh), updateNotification(update), ...requests.map(requestNotification), ...workplaces.map(workplaceNotification)].filter(Boolean)
  const result = [...extra, ...list]
  memo = { networks, docs, update, requests, workplaces, fresh, result }
  return result
}
