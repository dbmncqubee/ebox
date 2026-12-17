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
 * Робочі столи каси (рішення власника 2026-12-01): під полем пошуку, «пігулками» в ОДИН рядок, що гортається вбік; спершу один.
 * «+ Новий стіл» — у тому ж ряду останньою, одразу за останнім столом, і гортається разом з ними (власник 2026-12-17: «должны быть
 * в 1 строчку, можно листать их как на пк так и на телефоне… кнопку создать стол перемещаем в их сетку в конец»).
 * «×» на столі — закрити (стіл із товарами — з підтвердженням і лише з правилом
 * «Прибирати товар з кошика»); останній стіл не закривається. Номер — за порядком: закрили «Стіл 2» — «Стіл 3» стає «Стіл 2».
 * На столі — чий він (рішення власника 2026-12-01, lib/sellers): «Стіл N · Прізвище І. · к-сть» (без фото); вибрали стіл — продає його хазяїн.
 *   desks — { active, desks: [{ desk, number, count, seller }] } (hooks/use-cart useCartDesks);
 *   sellerOf — (id) → профіль продавця столу.
 *   compact, meId — телефон: своє прізвище на столі не пишемо (видно лише чуже), кількість вибраного столу — у нижній смузі кошика;
 *   locked — іде оплата: столи не перемикаються («Зміна» — як завжди);
 *   onHeld(card) — стіл не закрито: за його кошик сплачено карткою, а чека ще немає (сторінка показує, що робити);
 *   sellers — { people, current, desks, meId, onChoose } (кілька продавців): вибраний стіл — «Стіл N · Прізвище І. ⌄», натиснули —
 *   список «Хто продає на цій касі» (власник 2026-12-04: кнопку продавця з шапки кошика прибрати, функцію лишити).
 */
export function DeskBar({ storeId, desks, canClear, sellerOf = null, sellers = null, compact = false, meId = null, locked = false, onHeld }) {
  const [closing, setClosing] = useState(null) // { desk, number, count }
  const many = desks.desks.length > 1
  const rowRef = useRef(null)
  // правий край тане, лише поки за ним ще щось є: догорнули до кінця — «+ Новий стіл» видно повністю
  const [more, setMore] = useState(false)
  useLayoutEffect(() => {
    const row = rowRef.current
    const measure = () => setMore(row.scrollWidth - row.clientWidth - row.scrollLeft > 6) // 4px — поле під рамку фокуса
    // миша без бокового коліщатка: звичайне коліщатко над столами гортає їх убік
    const wheel = (event) => {
      if (row.scrollWidth <= row.clientWidth || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      event.preventDefault()
      row.scrollLeft += event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY
    }
    measure()
    const watch = new ResizeObserver(measure)
    for (const el of [row, ...row.querySelectorAll('[data-desk]')]) watch.observe(el)
    row.addEventListener('scroll', measure, { passive: true })
    row.addEventListener('wheel', wheel, { passive: false })
    return () => {
      watch.disconnect()
      row.removeEventListener('scroll', measure)
      row.removeEventListener('wheel', wheel)
    }
  }, [desks.desks.length])
  // вибраний стіл завжди видно повністю, разом із «×»; останній (новий) — разом із «+ Новий стіл» за ним
  useEffect(() => {
    const row = rowRef.current
    const desk = row.querySelector('[aria-checked="true"]')?.closest('[data-desk]')
    if (!desk) return
    const all = row.querySelectorAll('[data-desk]')
    if (desk === all[all.length - 1]) row.scrollLeft = row.scrollWidth
    desk.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [desks.active, desks.desks.length])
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
    <div className="min-w-0 flex-1">
      <div
        ref={rowRef}
        {...off}
        className={cn('no-scrollbar -m-1 flex min-w-0 scroll-px-1 gap-3 overflow-x-auto p-1 [mask-image:linear-gradient(to_right,transparent,black_4px,black_calc(100%-var(--fade)),transparent)]', more ? '[--fade:1.5rem]' : '[--fade:0px]', locked && 'opacity-50')}
      >
        <div role="radiogroup" aria-label="Робочі столи" className="contents">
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
        <Button type="button" variant="secondary" className="shrink-0 max-sm:has-[>svg]:px-3" onClick={() => addDesk(storeId)}>
          <Plus aria-hidden="true" />
          Новий стіл
        </Button>
      </div>
      <ConfirmDialog
        open={Boolean(closing)}
        onOpenChange={(open) => !open && setClosing(null)}
        title={`Закрити стіл ${closing?.number ?? ''}?`}
        description={`На ньому товарів: ${amount.format(closing?.count ?? 0)} — кошик цього столу очиститься.`}
        confirmLabel="Закрити стіл"
        onConfirm={() => closing && removeDesk(storeId, closing.desk)}
      />
    </div>
  )
}
