import { useState, useSyncExternalStore } from 'react'
import { CalendarClock, ChevronDown, CircleAlert, CircleCheck, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-mobile'
import { getNotice, hideNotice, holdNotice, subscribeNotices } from '@/lib/notices'
import { cn } from '@/lib/utils'

/**
 * Сповіщення внизу ПО ЦЕНТРУ (не закриває кнопки правої панелі):
 * рамка, тінь, край → вміст 12px з усіх боків (як у картках); ✓ у зеленому колі 40px (як усі кнопки) → назва й пояснення → × 40px
 * праворуч. Один рядок тексту — по центру висоти кола й «×»; два рядки — коло й «×» по центру тексту; з кнопкою дії — згори
 * (власник 2026-12-03: «іконку вирівняй по центру, з усіх боків однакові відступи, висота як у всіх кнопок, текст теж по центру»).
 * Телефон — одним рядком угорі (PhoneNotice).
 * z-60 — поверх вікон (z-50): інакше «Чек не надруковано» ховалось за вікном чека на телефоні.
 * Для диктора — role="status" (читається одразу).
 */
export function NoticeHost() {
  const notice = useSyncExternalStore(subscribeNotices, getNotice)
  const isMobile = useIsMobile()
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('pointer-events-none fixed z-60 flex justify-center', isMobile ? 'inset-x-3 top-[calc(0.75rem+env(safe-area-inset-top,0px))]' : 'inset-x-4 bottom-4')}
    >
      {notice && (isMobile ? <PhoneNotice key={notice.id} notice={notice} /> : <WideNotice key={notice.id} notice={notice} />)}
    </div>
  )
}

const TONES = {
  ok: { icon: CircleCheck, text: 'text-gs-green-fg', fill: 'bg-gs-green/15' },
  wait: { icon: CalendarClock, text: 'text-gs-amber-fg', fill: 'bg-gs-amber/15' },
  error: { icon: CircleAlert, text: 'text-gs-red-fg', fill: 'bg-gs-red/15' },
}

/**
 * Телефон (власник 2026-12-17: «максимально компактное уведомление, чтобы не много места занимало»): «пігулка» 40px угорі, завширшки
 * як текст — не закриває ні нижнього меню, ні «До оплати». Значок → назва → ×. Є пояснення — «⌄»: натиснули — видно повністю,
 * і саме вже не зникає. Помилка — одразу з поясненням: касир має прочитати, що робити.
 */
function PhoneNotice({ notice }) {
  const error = notice.tone === 'error'
  const [open, setOpen] = useState(error)
  // без пояснення розгортати нічого — довга назва одразу цілком, двома рядками
  const more = Boolean(notice.text) && !open
  const { icon: Icon, text: color } = TONES[notice.tone] ?? TONES.ok
  return (
    <div className="pointer-events-auto flex max-w-full flex-col surface-host rounded-ctl bg-popover text-popover-foreground shadow-gs-menu">
      <div className="flex min-h-10 items-center">
        <button
          type="button"
          disabled={!more}
          aria-expanded={notice.text ? open : undefined}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-ctl py-2 pl-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-gs-blue"
          onClick={() => {
            holdNotice()
            setOpen(true)
          }}
        >
          <Icon className={cn('size-4 shrink-0', color)} aria-hidden="true" />
          <span className={cn('min-w-0 text-small leading-tight font-medium', more && 'truncate')}>{notice.title}</span>
          {more && <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          {more && <span className="sr-only">{notice.text}</span>}
        </button>
        <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label="Закрити сповіщення" onClick={hideNotice}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {open && notice.text && <p className="-mt-1 pr-3 pb-2.5 pl-9 text-xs text-muted-foreground">{notice.text}</p>}
      {notice.action && (
        <Button
          type="button"
          className="mx-3 mb-3 self-end"
          onClick={() => {
            hideNotice()
            notice.action.onClick()
          }}
        >
          {notice.action.label}
        </Button>
      )}
    </div>
  )
}

function WideNotice({ notice }) {
  const { icon: Icon, text: color, fill } = TONES[notice.tone] ?? TONES.ok
  return (
    <div className={cn('pointer-events-auto flex w-full gap-3 surface-host rounded-xl bg-popover p-3 text-popover-foreground shadow-gs-menu sm:w-96', notice.action ? 'items-start' : 'items-center')}>
      {/* помилка — червоне коло зі знаком оклику (не зелена галочка) */}
      <span className={cn('flex size-10 shrink-0 items-center justify-center self-center rounded-full', fill, color)}>
        <Icon className="size-5" aria-hidden="true" />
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
  )
}
