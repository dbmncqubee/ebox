import { useSyncExternalStore } from 'react'
import { CircleAlert, CircleCheck, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { getNotice, hideNotice, subscribeNotices } from '@/lib/notices'
import { cn } from '@/lib/utils'

/**
 * Сповіщення внизу ПО ЦЕНТРУ (не закриває кнопки правої панелі; на телефоні — на всю ширину, 16px від країв):
 * рамка, тінь, край → вміст 12px з усіх боків (як у картках); ✓ у зеленому колі 40px (як усі кнопки) → назва й пояснення → × 40px
 * праворуч. Один рядок тексту — по центру висоти кола й «×»; два рядки — коло й «×» по центру тексту; з кнопкою дії — згори
 * (власник 2026-12-03: «іконку вирівняй по центру, з усіх боків однакові відступи, висота як у всіх кнопок, текст теж по центру»).
 * z-60 — поверх вікон (z-50): інакше «Чек не надруковано» ховалось за вікном чека на телефоні.
 * Для диктора — role="status" (читається одразу).
 */
export function NoticeHost() {
  const notice = useSyncExternalStore(subscribeNotices, getNotice)
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-60 flex justify-center">
      {notice && (
        <div
          key={notice.id}
          className={cn('pointer-events-auto flex w-full gap-3 surface-host rounded-xl bg-popover p-3 text-popover-foreground shadow-gs-menu sm:w-96', notice.action ? 'items-start' : 'items-center')}
        >
          {/* помилка — червоне коло зі знаком оклику (не зелена галочка) */}
          <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', notice.tone === 'error' ? 'bg-gs-red/15 text-gs-red-fg' : 'bg-gs-green/15 text-gs-green-fg')}>
            {notice.tone === 'error' ? <CircleAlert className="size-5" aria-hidden="true" /> : <CircleCheck className="size-5" aria-hidden="true" />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex min-h-10 flex-col justify-center gap-1">
              <span className="text-sm font-medium">{notice.title}</span>
              {notice.text && <span className="text-sm text-muted-foreground">{notice.text}</span>}
            </div>
            {/* дія в сповіщенні (напр. «Перезапустити» для оновлення) — під текстом, 40px */}
            {notice.action && (
              <Button
                type="button"
                className="self-start"
                onClick={() => {
                  hideNotice()
                  notice.action.onClick()
                }}
              >
                {notice.action.label}
              </Button>
            )}
          </div>
          <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label="Закрити сповіщення" onClick={hideNotice}>
            <X aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  )
}
