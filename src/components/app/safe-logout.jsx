import { useState } from 'react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { getCurrentUser, logout } from '@/lib/auth'
import { plural } from '@/lib/plural'
import { dropOutboxOf, flushBeforeLogout } from '@/lib/sync'

/** «Є 3 незбережені зміни — вони пропадуть. Вийти?» */
const unsavedTitle = (count) =>
  count === 1
    ? 'Не надіслано на сервер: 1 запис\u00a0— він пропаде. Вийти?'
    : `Не надіслано на сервер: ${plural(count, ['запис', 'записи', 'записів'])}\u00a0— вони пропадуть. Вийти?`

/**
 * Вихід із профілю без тихої втрати змін (аудит 2026-12-13): спершу пробуємо надіслати його чергу на сервер (lib/sync
 * flushBeforeLogout, кілька секунд); щось лишилось (немає зв’язку) — питаємо, чи виходити без цього.
 * → { requestLogout(userId) → true — вийшли, false — чекаємо відповіді у вікні; dialog — вікно, вставити поруч із кнопкою }.
 * onDone(next) — після виходу (next — профіль, що лишився, або null).
 */
export function useSafeLogout(onDone) {
  const [ask, setAsk] = useState(null) // { userId, count }

  const finish = async (userId, dropUnsent = false) => {
    // тим часом перемкнулись на інший профіль — не виходимо з нього
    if (getCurrentUser()?.id !== userId) return
    if (dropUnsent) dropOutboxOf(userId)
    const next = await logout()
    onDone?.(next)
  }

  const requestLogout = async (userId) => {
    const count = await flushBeforeLogout(userId)
    if (count) {
      setAsk({ userId, count })
      return false
    }
    await finish(userId)
    return true
  }

  const dialog = (
    <ConfirmDialog
      open={Boolean(ask)}
      onOpenChange={(open) => !open && setAsk(null)}
      title={ask ? unsavedTitle(ask.count) : ''}
      description="Немає зв’язку з сервером — їх не вдалося надіслати."
      confirmLabel="Вийти"
      confirmVariant="destructive"
      onConfirm={() => finish(ask?.userId, true)}
    />
  )

  return { requestLogout, dialog }
}
