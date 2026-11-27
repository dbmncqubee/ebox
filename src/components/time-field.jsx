import { useEffect, useRef, useState } from 'react'
import { Clock } from 'lucide-react'

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/*
 * Поле часу з вікном вибору (рішення власника 2026-11-27: «время неудобно ставить — почему нет всплывающего окна?»).
 * Натиснули — поверх сторінки дві колонки: години 00–23 і хвилини з кроком 5; вибрана — підсвічена й прокручена до видимої.
 * Година — вікно лишається (далі хвилини), хвилина — закривається. value / onChange — «HH:MM».
 */

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))

// як поле-список (SelectTrigger): той самий вигляд і висота 36px
const FIELD =
  'flex h-9 items-center justify-between gap-2 rounded-md bg-gs-bg px-3 text-left text-sm whitespace-nowrap text-gs-1000 tabular-nums shadow-gs-border transition-shadow outline-none hover:shadow-[0_0_0_1px_var(--gs-gray-500)] focus-visible:shadow-gs-input-focus disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:shadow-gs-input-focus [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-gs-900'

const CELL =
  'flex h-9 w-full shrink-0 items-center justify-center rounded-md text-sm tabular-nums outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 data-[on=true]:bg-gs-1000 data-[on=true]:text-gs-bg'

function Column({ label, items, value, onPick }) {
  const ref = useRef(null)
  // вибране — посередині видимої частини, щойно вікно відкрилось
  useEffect(() => {
    const el = ref.current?.querySelector('[data-on=true]')
    if (el) el.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div className="flex flex-col gap-1">
      <span className="px-1 text-center text-xs text-muted-foreground">{label}</span>
      <div ref={ref} role="listbox" aria-label={label} className="flex h-56 w-16 flex-col gap-1 overflow-y-auto pr-1">
        {items.map((x) => (
          <button key={x} type="button" role="option" aria-selected={x === value} data-on={x === value} className={CELL} onClick={() => onPick(x)}>
            {x}
          </button>
        ))}
      </div>
    </div>
  )
}

export function TimeField({ id, value, onChange, disabled = false, label, className }) {
  const [open, setOpen] = useState(false)
  const [h = '09', m = '00'] = String(value || '').split(':')
  // хвилина не кратна 5 (вписали раніше) — у списку найближча нижча, у полі — як є
  const minute = MINUTES.includes(m) ? m : String(Math.floor(Number(m) / 5) * 5).padStart(2, '0')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button id={id} type="button" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} data-state={open ? 'open' : 'closed'} onClick={() => setOpen((v) => !v)} aria-label={label ? `${label}: ${value || 'не вибрано'}` : undefined} className={cn(FIELD, 'w-28', className)}>
          <span>{value || '––:––'}</span>
          <Clock aria-hidden="true" />
        </button>
      </PopoverAnchor>
      <PopoverContent
        sideOffset={4}
        className="w-auto p-2"
        onOpenAutoFocus={(e) => e.preventDefault()}
        // натиснули на саме поле — його onClick і закриє (без подвійного перемикання)
        onInteractOutside={(e) => e.target?.closest?.(`[id="${id}"]`) && e.preventDefault()}
      >
        <div className="flex gap-2">
          <Column label="Год" items={HOURS} value={h} onPick={(x) => onChange(`${x}:${m}`)} />
          <Column
            label="Хв"
            items={MINUTES}
            value={minute}
            onPick={(x) => {
              onChange(`${h}:${x}`)
              setOpen(false)
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
