import { useEffect, useState } from 'react'

import { hasPulled, waitFirstPull } from '@/lib/sync'

/**
 * Чи можна показувати програму профілю userId: дані з сервера вже є на пристрої (звичайний запуск — одразу true)
 * або перше отримання після входу закінчилось (чи не вдалось — тоді теж true, щоб не тримати людину без інтернету).
 * Поки false, каркас показує «Завантажуємо дані…», а не порожні сторінки «нічого немає» (зауваження власника 2026-11-28).
 */
export function useFirstPull(userId) {
  const [ready, setReady] = useState(() => !userId || hasPulled(userId))
  const [readyFor, setReadyFor] = useState(userId)
  // інший профіль — перевіряємо заново (під час рендера, без зайвого кадру з чужими даними)
  if (readyFor !== userId) {
    setReadyFor(userId)
    setReady(!userId || hasPulled(userId))
  }
  useEffect(() => {
    if (!userId || hasPulled(userId)) return undefined
    let alive = true
    waitFirstPull(userId).then(() => alive && setReady(true))
    return () => {
      alive = false
    }
  }, [userId])
  return ready
}
