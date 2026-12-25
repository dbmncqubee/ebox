import { useEffect } from 'react'

import { useVisibleNotifications } from '@/hooks/use-notifications'

// оновлення самої програми — не справа людини, на значку їх не рахуємо
const APP_UPDATES = new Set(['update-ready', 'update-downloading', 'update-available', 'web-ready'])

/** Записати число на значок (Badging API); браузер не вміє — нічого. 0 — прибрати. */
function setBadge(count) {
  const nav = typeof navigator === 'undefined' ? null : navigator
  if (!nav?.setAppBadge) return
  const done = count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge()
  done?.catch?.(() => {})
}

/**
 * Число на значку EBox (власник 2026-12-18: «Ступень 1, потом 2») — скільки сповіщень чекає, як у дзвіночка
 * (components/notifications-dialog.jsx), без оновлень програми. Працює, коли EBox встановлено як застосунок:
 * iPhone / iPad з iOS 16.4 (на екрані «Додому», сповіщення дозволені), Windows і Mac у Chrome / Edge; на Android числа немає.
 * Вийшли з акаунта — число прибираємо.
 */
export function useAppBadge() {
  const { list } = useVisibleNotifications()
  const count = list.filter((n) => !APP_UPDATES.has(n.kind)).length
  useEffect(() => setBadge(count), [count])
  useEffect(() => () => setBadge(0), [])
}
