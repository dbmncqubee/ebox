import { useSyncExternalStore } from 'react'
import { CircleCheck, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { getNotice, hideNotice, subscribeNotices } from '@/lib/notices'

/**
 * Сповіщення внизу ПО ЦЕНТРУ (не закриває кнопки правої панелі; на телефоні — на всю ширину, 16px від країв):
 * рамка, тінь, край → вміст 16px; ✓ (зелене коло 40px) → назва й пояснення (4px) → × праворуч.
 * Для диктора — role="status" (читається одразу).
 */
export function NoticeHost() {
  const notice = useSyncExternalStore(subscribeNotices, getNotice)
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center">
      {notice && (
        <div
          key={notice.id}
          className="pointer-events-auto flex w-full items-start gap-2 surface-host glass-panel rounded-2xl p-2 text-popover-foreground shadow-(--lift-window) sm:w-96"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <CircleCheck className="size-5" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
            <div className="flex flex-col gap-1.5">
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
          <Button type="button" variant="secondary" size="icon" className="-mt-2 -mr-2 shrink-0" aria-label="Закрити сповіщення" onClick={hideNotice}>
            <X aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  )
}
