import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MessagePage, Page } from '@/components/page'
import { useNetworks } from '@/hooks/use-networks'
import { networkPath, networksPath } from '@/lib/routes'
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

/**
 * Куди веде застаріле посилання: мережі з адреси в людини немає — на головну (там її бізнес), магазину чи складу немає —
 * на сторінку мережі. Закріплена на телефоні іконка зберігає адресу назавжди (і після очищення сервера 2026-12-04), тож
 * перший запуск показував «Магазин не знайдено», хоча в шапці вже був її магазин (власник 2026-12-07). Своїх даних ще
 * немає (перший запуск без зв’язку) — нікуди не ведемо, лишаємо повідомлення.
 */
function useStaleLinkTarget() {
  const { networkId, itemId } = useParams()
  const networks = useNetworks()
  if (!networkId || !networks.length) return null
  const network = networks.find((n) => n.id === networkId)
  if (!network) return networksPath()
  if (itemId && !network.stores.some((s) => s.id === itemId) && !network.warehouses.some((w) => w.id === itemId)) return networkPath(network.id)
  return null
}

/** Страница не найдена (или принадлежит другому профилю). */
export function NotFound({ title = 'Не знайдено' }) {
  const canSay = useCanSayNotFound()
  const target = useStaleLinkTarget()
  if (canSay && target) return <Navigate to={target} replace />
  if (!canSay) {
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
      description="Можливо, посилання застаріло або належить іншому профілю."
      actions={
        <Button asChild variant="secondary">
          <Link to="/">На головну</Link>
        </Button>
      }
    />
  )
}
