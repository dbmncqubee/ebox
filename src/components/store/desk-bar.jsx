import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Plus, X } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { SellerMenu } from '@/components/store/seller-menu'
import { PILL, PILL_OFF, PILL_ON } from '@/components/pill'
import { Button } from '@/components/ui/button'
import { formatShortName } from '@/lib/user-name'
import { addDesk, getCartSnapshot, removeDesk, setActiveDesk } from '@/lib/carts'
import { cardOfCart } from '@/lib/pay-attempts'
import { cn } from '@/lib/utils'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * Робочі столи каси (рішення власника 2026-12-01): під полем пошуку, «пігулками» з гортанням убік; спершу один, одразу за
 * столами — «+ Новий стіл» зі словом (власник 2026-12-17; не гортається), «×» на столі — закрити (стіл із товарами — з підтвердженням і лише з правилом
 * «Прибирати товар з кошика»); останній стіл не закривається. Номер — за порядком: закрили «Стіл 2» — «Стіл 3» стає «Стіл 2».
 * На столі — чий він (рішення власника 2026-12-01, lib/sellers): «Стіл N · Прізвище І. · к-сть» (без фото); вибрали стіл — продає його хазяїн.
 *   desks — { active, desks: [{ desk, number, count, seller }] } (hooks/use-cart useCartDesks);
 *   sellerOf — (id) → профіль продавця столу.
 *   compact, meId — телефон: своє прізвище на столі не пишемо (видно лише чуже), кількість вибраного столу — у нижній смузі кошика; trailing — «Зміна»
 *   в тому ж ряду праворуч. Разом не вміщаються (столів кілька, продає інший, вузький екран) — столи рядком нижче на всю ширину,
 *   а «+ Новий стіл» і «Зміна» лишаються вгорі: нічого не сховано й «Зміна» не стрибає;
 *   locked — іде оплата: столи не перемикаються («Зміна» — як завжди);
 *   onHeld(card) — стіл не закрито: за його кошик сплачено карткою, а чека ще немає (сторінка показує, що робити);
 *   sellers — { people, current, desks, meId, onChoose } (кілька продавців): вибраний стіл — «Стіл N · Прізвище І. ⌄», натиснули —
 *   список «Хто продає на цій касі» (власник 2026-12-04: кнопку продавця з шапки кошика прибрати, функцію лишити).
 */
export function DeskBar({ storeId, desks, canClear, sellerOf = null, sellers = null, compact = false, meId = null, trailing = null, locked = false, onHeld }) {
  const [closing, setClosing] = useState(null) // { desk, number, count }
  const many = desks.desks.length > 1
  const boxRef = useRef(null)
  const rowRef = useRef(null)
  const addRef = useRef(null)
  const trailingRef = useRef(null)
  // trailing не вміщається поруч зі столами — столи окремим рядком (ширини беремо природні, тож вигляд не «блимає» туди-сюди)
  const [stacked, setStacked] = useState(false)
  // край ряду тане, лише коли столи не вміщаються, — інакше між останнім столом і «+ Новий стіл» була б зайва порожнеча
  const [over, setOver] = useState(false)
  useLayoutEffect(() => {
    const row = rowRef.current
    const measure = () => {
      const first = row.firstElementChild
      const last = row.lastElementChild
      const width = first ? last.offsetLeft + last.offsetWidth - first.offsetLeft : 0
      setOver(width > row.clientWidth - 8)
      setStacked(Boolean(trailingRef.current) && width + addRef.current.offsetWidth + trailingRef.current.offsetWidth + 2 * parseFloat(getComputedStyle(boxRef.current).columnGap) > boxRef.current.clientWidth)
    }
    measure()
    const watch = new ResizeObserver(measure)
    for (const el of [boxRef.current, row, trailingRef.current, ...row.children]) if (el) watch.observe(el)
    return () => watch.disconnect()
  }, [desks.desks.length, stacked, compact])
  // вибраний стіл (новий — у кінці) завжди видно: ряд догортається до нього
  useEffect(() => {
    // увесь стіл разом із «×», а не лише назву
    rowRef.current?.querySelector('[aria-checked="true"]')?.closest('[data-desk]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [desks.active, desks.desks.length, over, stacked])
  const close = (d) => {
    // за кошик столу вже сплачено карткою, а чека немає — не закриваємо: гроші загубились би
    const card = cardOfCart(getCartSnapshot(storeId, d.desk).nonce)
    if (card) {
      setActiveDesk(storeId, d.desk)
      onHeld(card)
    } else if (d.count > 0) setClosing(d)
    else removeDesk(storeId, d.desk)
  }
  const off = { inert: locked || undefined }
  return (
    <div ref={boxRef} className={cn('flex min-w-0 items-center gap-3 max-[374px]:gap-x-2', stacked && 'flex-wrap')}>
      <div
        ref={rowRef}
        {...off}
        role="radiogroup"
        aria-label="Робочі столи"
        className={cn('no-scrollbar -m-1 flex min-w-0 scroll-pr-6 scroll-pl-1 gap-3 overflow-x-auto p-1', stacked && 'order-last basis-[calc(100%+0.5rem)]', locked && 'opacity-50', over && 'pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]')}
      >
        {desks.desks.map((d) => {
          const active = d.desk === desks.active
          const removable = many && (d.count === 0 || canClear)
          const person = sellerOf ? sellerOf(d.seller) : null
          const label = [`Стіл ${d.number}`, person && !(compact && person.id === meId) && formatShortName(person), (!compact || !active) && d.count > 0 && amount.format(d.count)].filter(Boolean).join(' · ')
          return (
            // «пігулка» столу: назва (перемкнути) → «×» (закрити) в одній рамці. Відступи однакові з усіх боків (власник 2026-12-03):
            // текст — 12px від лівого краю; «×» — квадрат 32px за 4px від правого, верхнього й нижнього країв, як кнопки в полях (components/field-button),
            // тож сам значок — теж за 12px
            <span key={d.desk} data-desk="" className={cn(PILL, 'gap-0 px-0', active ? PILL_ON : PILL_OFF)}>
              {active && sellers ? (
                <SellerMenu
                  {...sellers}
                  trigger={
                    <button
                      type="button"
                      role="radio"
                      aria-checked
                      aria-label={`${label} — змінити продавця`}
                      className={cn('flex h-full items-center gap-1.5 rounded-md px-3 outline-none focus-visible:outline-2 focus-visible:outline-gs-blue', removable && 'pr-1.5')}
                    >
                      {label}
                      <ChevronDown className="size-4 shrink-0 opacity-80" aria-hidden="true" />
                    </button>
                  }
                />
              ) : (
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn('flex h-full items-center rounded-md px-3 outline-none focus-visible:outline-2 focus-visible:outline-gs-blue', removable && 'pr-1.5')}
                  onClick={() => setActiveDesk(storeId, d.desk)}
                >
                  {label}
                </button>
              )}
              {removable && (
                <button
                  type="button"
                  aria-label={`Закрити стіл ${d.number}`}
                  aria-haspopup={d.count > 0 ? 'dialog' : undefined}
                  // на вибраному (салатовому) столі значок — кольору тексту акцентної кнопки: світлий сірий там не видно (власник 2026-12-03)
                  className={cn(
                    'mr-1 flex size-8 items-center justify-center rounded-full outline-none transition-colors focus-visible:outline-2 focus-visible:outline-gs-blue',
                    active ? 'text-gs-accent-fg hover:bg-gs-accent-fg/15' : 'text-muted-foreground hover:bg-gs-a400 hover:text-foreground'
                  )}
                  onClick={() => close(d)}
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </span>
          )
        })}
      </div>
      <Button ref={addRef} type="button" variant="secondary" className={cn('max-sm:has-[>svg]:px-3', locked && 'opacity-50')} {...off} onClick={() => addDesk(storeId)}>
        <Plus aria-hidden="true" />
        Новий стіл
      </Button>
      {trailing && (
        <div ref={trailingRef} className="ml-auto shrink-0">
          {trailing}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(closing)}
        onOpenChange={(open) => !open && setClosing(null)}
        title={`Закрити стіл ${closing?.number ?? ''}?`}
        description={`На ньому товарів: ${amount.format(closing?.count ?? 0)} — кошик цього столу очиститься.`}
        confirmLabel="Закрити"
        onConfirm={() => closing && removeDesk(storeId, closing.desk)}
      />
    </div>
  )
}
