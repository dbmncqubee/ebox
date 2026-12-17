import { useMemo, useSyncExternalStore } from 'react'

import { useNetworks } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { downloadedText, formatMb, getFresh, getUpdateState, subscribeFresh, subscribeUpdate } from '@/lib/desktop-update'
import { buildNotifications } from '@/lib/notifications'
import { useAccessRequests } from '@/lib/members'
import { useWorkplaceNotices } from '@/lib/workplace'
import { shiftNoticePath, useShiftNotices } from '@/lib/shift-notices'
import { useMyCashierKey } from '@/lib/cashier-keys'
import { canHide, noteKey, useHiddenNotifications } from '@/lib/hidden-notifications'
import { getQueueSnapshot, subscribeSync } from '@/lib/sync'
import { plural } from '@/lib/plural'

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

/** Нова версія інтерфейсу (сайт і програма, lib/desktop-update.js) — оновиться сама в спокійний момент; «Оновити зараз» — одразу. */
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
    title: 'Нова версія EBox готова',
    summary: 'Оновиться сама, коли нічого не робите — або натисніть «Оновити зараз»',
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

/** Працівнику про його зміни (server/shift-notices.js): завтра на роботу, вихідний, графік змінено — відкриває «Графік» на тому дні. */
const shiftNotification = (n) => ({
  id: `shift-${n.id}`,
  kind: 'shift',
  networkId: null,
  locationKind: null,
  locationId: null,
  place: 'Графік',
  date: n.createdAt,
  to: shiftNoticePath(n),
  title: n.title,
  summary: n.body,
})

/**
 * Зміни, які сервер не прийняв (черга, lib/sync.js) — єдине про синхронізацію, що бачить людина: хід синхронізації в фоні
 * (власник 2026-12-17: «не нужно показывать пользователю этап синхронизации»), а відмова — це дані, яких немає на сервері.
 * Список із причинами й «Прибрати» — у самому рядку (components/sync-rejected.jsx), «Повторити» — його дія.
 */
const rejectedNotification = (count) =>
  count > 0 && {
    id: 'sync-rejected',
    kind: 'sync-rejected',
    networkId: null,
    locationKind: null,
    locationId: null,
    place: 'EBox',
    date: null,
    to: null,
    still: true, // відкривати нікуди: рядок — не кнопка, список і дії — в ньому
    title: `Сервер не прийняв ${plural(count, ['зміну', 'зміни', 'змін'])}`,
    summary: 'Ці зміни є лише на цьому пристрої',
  }

/** Власник просить ключ касира (lib/cashier-keys.js) — «Додати ключ» відкриває «Налаштування» → «Ключ касира». */
const cashierKeyNotification = (r) => ({
  id: `cashier-key-${r.networkId}`,
  kind: 'cashier-key',
  networkId: null,
  locationKind: null,
  locationId: null,
  place: [r.network, 'Ключ касира'].filter(Boolean).join(' · '),
  date: r.createdAt,
  to: null,
  settingsTab: 'cashier-key',
  title: `${r.owner || 'Власник'} просить додати ваш ключ касира`,
  summary: 'Тоді чеки будуть від вашого імені. Файл ключа й пароль бачите лише ви',
})

/**
 * Усі сповіщення активного профілю (див. lib/notifications.js) — оновлюються самі. Це й червоні крапки на місцях
 * (мережа, «Облік», «Налаштування»): вони лишаються, навіть коли сповіщення сховали, — доки справу не зроблено.
 */
export function useNotifications() {
  const networks = useNetworks()
  const docs = useStockDocs()
  const update = useSyncExternalStore(subscribeUpdate, getUpdateState, getUpdateState)
  const requests = useAccessRequests()
  const workplaces = useWorkplaceNotices()
  const fresh = useSyncExternalStore(subscribeFresh, getFresh, getFresh)
  const keys = useMyCashierKey().requests
  const shifts = useShiftNotices()
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const rejected = queue.filter((op) => op.error).length
  return useMemo(() => {
    const list = notificationsOf(networks, docs, update, requests, workplaces, fresh, keys, shifts)
    const refused = rejectedNotification(rejected)
    return refused ? [refused, ...list] : list
  }, [networks, docs, update, requests, workplaces, fresh, keys, shifts, rejected])
}

/** Для вікна «Сповіщення» й дзвіночка: без схованих (lib/hidden-notifications.js). → { list, hidden } */
export function useVisibleNotifications() {
  const all = useNotifications()
  const hiddenKeys = useHiddenNotifications()
  return useMemo(() => {
    const list = all.filter((n) => !canHide(n) || !hiddenKeys.has(noteKey(n)))
    return { list, hidden: all.length - list.length }
  }, [all, hiddenKeys])
}

/** Скільки справ чекає в «Налаштуваннях» (усього й по вкладках) — крапки на кнопці й вкладках, і коли сповіщення сховали. */
export function useSettingsDots() {
  const all = useNotifications()
  return useMemo(() => {
    const tabs = {}
    for (const n of all) if (n.settingsTab && n.kind !== 'update-downloading') tabs[n.settingsTab] = (tabs[n.settingsTab] ?? 0) + 1
    // з крапкою «Налаштування» відкриваються одразу там, де справа (ключ касира — першим)
    const first = tabs['cashier-key'] ? 'cashier-key' : (Object.keys(tabs)[0] ?? null)
    return { total: Object.values(tabs).reduce((a, b) => a + b, 0), tabs, first }
  }, [all])
}

/**
 * Список будуємо ОДИН раз на ті самі дані: хук стоїть у кількох місцях панелі (лічильники, «Сповіщення»),
 * раніше кожне перебирало всі мережі й документи саме.
 */
let memo = null
function notificationsOf(networks, docs, update, requests, workplaces, fresh, keys, shifts) {
  if (memo && memo.networks === networks && memo.docs === docs && memo.update === update && memo.requests === requests && memo.workplaces === workplaces && memo.fresh === fresh && memo.keys === keys && memo.shifts === shifts) return memo.result
  const list = buildNotifications(networks, docs)
  const extra = [webNotification(fresh), updateNotification(update), ...requests.map(requestNotification), ...workplaces.map(workplaceNotification), ...keys.map(cashierKeyNotification), ...shifts.map(shiftNotification)].filter(Boolean)
  const result = [...extra, ...list]
  memo = { networks, docs, update, requests, workplaces, fresh, keys, shifts, result }
  return result
}
