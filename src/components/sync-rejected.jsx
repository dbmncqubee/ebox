import { useMemo, useState, useSyncExternalStore } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cancelOp, getQueueSnapshot, subscribeSync } from '@/lib/sync'
import { describeOp, readOpsData } from '@/lib/sync-ops'

/**
 * Зміни, які сервер не прийняв (сповіщення «Сервер не прийняв зміни», hooks/use-notifications.js): лишаються в черзі й повторюються з
 * кожною синхронізацією — тут назва й причина і «Прибрати» в кожної: зміна з черги геть, дані на пристрої — як на сервері.
 * «Повторити» (усі одразу) — дія самого сповіщення. Хід синхронізації людині не показуємо (власник 2026-12-17: «все в фоне»).
 */
export function SyncRejected() {
  const queue = useSyncExternalStore(subscribeSync, getQueueSnapshot, getQueueSnapshot)
  const broken = queue.filter((op) => op.error)
  const ids = broken.map((op) => op.opId).join()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => (broken.length ? readOpsData() : null), [ids])
  const [busy, setBusy] = useState(null) // opId, що скасовується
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
      <ul className="flex max-h-60 flex-col gap-3 overflow-y-auto">
        {broken.slice(0, 50).map((op) => (
          <li key={op.opId} className="flex items-center gap-2">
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
              Прибрати
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
