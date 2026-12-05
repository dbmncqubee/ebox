import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MessagePage, Page } from '@/components/page'
import { getSyncSnapshot, subscribeSync, syncNow } from '@/lib/sync'

// синхронізація зависла (немає відповіді сервера) — довше не чекаємо, кажемо «не знайдено»
const WAIT_MS = 20 * 1000

/**
 * Чи можна вже казати «не знайдено»: перш ніж сказати, звіряємося з сервером — просимо синхронізацію й чекаємо, поки
 * закінчиться та, що почалась уже ПІСЛЯ відкриття сторінки (немає зв’язку — кажемо одразу; сервер мовчить — за WAIT_MS).
 * Закріплене посилання на магазин на телефоні відкривало «Магазин не знайдено», поки не оновиш сторінку (власник 2026-12-05):
 * сторінка вирішувала ще до свіжих даних. Тепер до того — «Завантажуємо дані…», а щойно дані прийшли — сама сторінка.
 */
function useCanSayNotFound() {
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot)
  // синхронізація, що вже йде, могла початись до відкриття сторінки — тоді чекаємо ще одну, наступну
  const [target] = useState(() => {
    const s = getSyncSnapshot()
    return s.round + (s.syncing ? 2 : 1)
  })
  const [waited, setWaited] = useState(false)
  const done = sync.round >= target || sync.online === false || waited
  useEffect(() => {
    syncNow()
    const timer = setTimeout(() => setWaited(true), WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  return done
}

/** Страница не найдена (или принадлежит другому профилю). */
export function NotFound({ title = 'Не знайдено' }) {
  if (!useCanSayNotFound()) {
    return (
      <Page className="max-w-none flex-1 items-center justify-center">
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-5 animate-spin" />
          Завантажуємо дані…
        </div>
      </Page>
    )
  }
  return (
    <MessagePage
      title={title}
      description="Можливо, її видалили або вона належить іншому профілю."
      actions={
        <Button asChild variant="secondary">
          <Link to="/">На головну</Link>
        </Button>
      }
    />
  )
}
