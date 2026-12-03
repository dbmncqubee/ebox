import { useId, useMemo, useState } from 'react'
import { ArrowLeft, CalendarClock, Phone, Search, ShoppingCart } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/phone-input'
import { Segmented } from '@/components/segmented'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { formatUah } from '@/lib/currencies'
import { customerName, findCustomer, formatPhone, phoneDigits } from '@/lib/customers'
import { checkSavedCart, savedCartsOf, SavedCartError } from '@/lib/saved-carts'
import { getPublicProfile } from '@/lib/auth'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'

const PAYMENTS = [
  { value: 'none', label: 'Без оплати' },
  { value: 'full', label: 'Оплачено повністю' },
]

const dayFormat = new Intl.DateTimeFormat('uk', { day: '2-digit', month: '2-digit' })
const timeFormat = new Intl.DateTimeFormat('uk', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** «сьогодні» / «завтра» / «05.12». */
export function pickupLabel(iso) {
  if (!iso) return ''
  const today = todayIso()
  if (iso === today) return 'сьогодні'
  const tomorrow = new Date(Date.now() + 86_400_000)
  if (iso === `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`) return 'завтра'
  const [y, m, d] = iso.split('-').map(Number)
  return dayFormat.format(new Date(y, m - 1, d))
}

/** Мітка стану: без оплати (сіра), оплачено (зелена), видано, скасовано. */
export function SavedStatus({ cart, className }) {
  const [text, tone] =
    cart.status === 'issued'
      ? ['видано', 'muted']
      : cart.status === 'cancelled'
        ? ['скасовано', 'red']
        : cart.paid
          ? ['оплачено', 'green']
          : ['без оплати', 'amber']
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-sm px-2 text-xs font-semibold whitespace-nowrap',
        tone === 'green' && 'bg-gs-green/15 text-gs-green-fg',
        tone === 'amber' && 'bg-gs-amber/15 text-gs-amber-fg',
        tone === 'red' && 'bg-destructive/10 text-destructive',
        tone === 'muted' && 'bg-gs-a100 text-muted-foreground',
        className
      )}
    >
      {text}
    </span>
  )
}

/**
 * «Відкласти кошик» (меню ⋯ кошика; власник 2026-12-03): назва → телефон клієнта (обов’язково — без нього не відкласти; з кошика,
 * якщо введено) → коли заберуть (необов’язково) → оплата: «Без оплати» (кошик відкладається одразу, стіл порожніє) або «Оплачено
 * повністю» (вікно закривається, кнопка оплати стає «Оплатити й відкласти»: після чека кошик відкладено оплаченим).
 * Кошик уже відкрито з відкладеного — ті самі дані, «Зберегти» оновлює його.
 */
export function SaveCartDialog({ open, onOpenChange, initial, total, update = false, paidAlready = false, onSave }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{update ? `Відкласти знову ${initial?.number ?? ''}`.trim() : 'Відкласти кошик'}</DialogTitle>
        </DialogHeader>
        {open && <SaveCartForm initial={initial} total={total} update={update} paidAlready={paidAlready} onSave={onSave} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function SaveCartForm({ initial, total, update, paidAlready, onSave, onClose }) {
  const id = useId()
  const [name, setName] = useState(initial?.name ?? '')
  const [phone, setPhone] = useState(phoneDigits(initial?.phone ?? ''))
  const [pickup, setPickup] = useState(initial?.pickup ?? '')
  const [payment, setPayment] = useState('none')
  const [error, setError] = useState(null) // { field, message }

  const submit = (event) => {
    event.preventDefault()
    try {
      const checked = checkSavedCart({ name, phone })
      onSave({ ...checked, pickup: pickup || null, payment: paidAlready ? 'none' : payment })
      onClose()
    } catch (err) {
      setError({ field: err instanceof SavedCartError ? err.field : null, message: err?.message || 'Не вдалося відкласти кошик' })
    }
  }
  const fieldError = (field) => (error?.field === field ? error.message : '')

  return (
    <>
      <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`} className={cn(fieldError('name') && 'text-destructive')}>
            Назва
          </Label>
          <Input
            id={`${id}-name`}
            autoFocus
            value={name}
            maxLength={80}
            autoComplete="off"
            placeholder="Напр.: Замовлення — кавоварка й мед"
            aria-invalid={fieldError('name') ? true : undefined}
            onChange={(event) => {
              setName(event.target.value)
              if (error?.field === 'name') setError(null)
            }}
          />
          {fieldError('name') && <p role="alert" className="text-sm text-destructive">{fieldError('name')}</p>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-phone`} className={cn(fieldError('phone') && 'text-destructive')}>
            Телефон клієнта
          </Label>
          <PhoneInput
            id={`${id}-phone`}
            value={phone}
            invalid={Boolean(fieldError('phone'))}
            onChange={(digits) => {
              setPhone(digits)
              if (error?.field === 'phone') setError(null)
            }}
          />
          {fieldError('phone') ? (
            <p role="alert" className="text-sm text-destructive">{fieldError('phone')}</p>
          ) : (
            <p className="text-xs text-muted-foreground">Обов’язково: без номера кошик не відкласти</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-pickup`}>
            <span>
              Коли заберуть <span className="font-normal text-muted-foreground">· необов’язково</span>
            </span>
          </Label>
          <Input id={`${id}-pickup`} type="date" value={pickup} min={todayIso()} onChange={(event) => setPickup(event.target.value)} />
        </div>
        {!paidAlready && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium" id={`${id}-pay`}>
              Оплата
            </span>
            <Segmented label="Оплата" options={PAYMENTS} value={payment} onChange={setPayment} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {payment === 'full'
                ? `Далі — звичайна оплата ${formatUah(total)} (чек одразу); після неї кошик відкладено оплаченим, при видачі — лише «Видати».`
                : `Заплатять при видачі: ${formatUah(total)}. Товар лишається в магазині, доки кошик не оплатять.`}
            </p>
          </div>
        )}
        {paidAlready && <p className="text-sm text-gs-green-fg">Кошик уже оплачено — змінити можна назву, телефон і дату.</p>}
        {error && !error.field && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      </form>
      <DialogFooter>
        <Button type="submit" form={`${id}-form`}>
          {payment === 'full' && !paidAlready ? 'Далі — до оплати' : update ? 'Зберегти' : 'Відкласти'}
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * «Відкладені кошики» (меню ⋯ кошика) — права панель на місці кошика, як картка товару: пошук (назва, номер, телефон) →
 * «Очікують · N» / «Видані й скасовані» → рядки «ВК-N · назва · сума», під ними «телефон · забрати …» і стан. Натиснули —
 * докладно: клієнт, коли забрати, хто відклав, товари, сума, оплата; дії внизу (footer):
 *   без оплати — «Відкрити на столі» (кошик на вільний стіл: доплатити й видати, змінити) і «Скасувати»;
 *   оплачено — «Видати» (товар продано чеком при відкладанні).
 */
export function SavedCartsBody({ network, store, list, customers, productById, view, onView }) {
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('waiting')
  const { waiting, done } = useMemo(() => savedCartsOf(list, store.id), [list, store.id])
  const current = view && view !== 'list' ? list.find((c) => c.id === view) : null

  if (current) return <SavedCartDetails cart={current} network={network} customers={customers} productById={productById} onBack={() => onView('list')} />

  const q = query.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  const rows = (tab === 'waiting' ? waiting : done).filter(
    (c) => !q || c.name.toLowerCase().includes(q) || String(c.number).toLowerCase().includes(q) || (digits.length >= 3 && c.phone.includes(digits))
  )
  return (
    <>
      <div className="flex h-10 items-center gap-2 rounded-md bg-gs-field px-3 transition-colors hover:bg-gs-field-hover focus-within:bg-gs-field-hover">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Назва, номер, телефон"
          aria-label="Пошук відкладених кошиків"
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <Segmented
        label="Які кошики"
        options={[
          { value: 'waiting', label: `Очікують · ${waiting.length}` },
          { value: 'done', label: 'Видані й скасовані' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {rows.length === 0 ? (
        <EmptyState icon={ShoppingCart} title={q ? 'Нічого не знайдено' : tab === 'waiting' ? 'Відкладених кошиків немає' : 'Поки порожньо'} plain />
      ) : (
        <ul className="flex flex-col divide-y" aria-label="Відкладені кошики">
          {rows.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onView(c.id)}
                className="flex w-full flex-col gap-1 rounded-sm py-2.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-gs-blue"
              >
                <span className="flex w-full items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-medium">
                    <span className="text-muted-foreground">{c.number}</span> · {c.name}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatUah(c.total)}</span>
                </span>
                <span className="flex w-full items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
                    {formatPhone(c.phone)}
                    {c.pickup ? ` · забрати ${pickupLabel(c.pickup)}` : ''}
                  </span>
                  <SavedStatus cart={c} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function SavedCartDetails({ cart, network, customers, productById, onBack }) {
  const buyer = findCustomer(customers, network.id, cart.phone)
  const who = cart.createdBy ? getPublicProfile(cart.createdBy) : null
  return (
    <>
      <Button type="button" variant="link" className="self-start" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
        Усі відкладені
      </Button>
      <section className="flex flex-col gap-1.5">
        <span className="flex items-start justify-between gap-3">
          <span className="text-base font-semibold break-words">{cart.name}</span>
          <SavedStatus cart={cart} />
        </span>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
          <Phone className="size-3.5 shrink-0" aria-hidden="true" />
          {buyer ? `${customerName(buyer)} · ` : ''}+38 {formatPhone(cart.phone)}
        </span>
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
          {cart.pickup ? `Забрати ${pickupLabel(cart.pickup)} · ` : ''}відклав{who ? ` ${formatShortName(who)}` : ''} {timeFormat.format(new Date(cart.createdAt))}
        </span>
      </section>
      <ul className="flex flex-col divide-y" aria-label="Товари відкладеного кошика">
        {cart.lines.map((l) => {
          const p = productById.get(l.productId)
          return (
            <li key={l.productId} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className={cn('min-w-0 break-words', !p && 'text-muted-foreground')}>{p ? p.name : 'Товар видалено'}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">× {String(l.quantity).replace('.', ',')}</span>
            </li>
          )
        })}
      </ul>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{cart.paid ? 'Оплачено' : 'До сплати при видачі'}</span>
        <span className="text-2xl font-bold tracking-tight tabular-nums">{formatUah(cart.paid ? cart.paid.amount : cart.total)}</span>
      </div>
      {cart.paid && (
        <p className="text-xs text-muted-foreground tabular-nums">
          Чек{cart.paid.number ? ` №${cart.paid.number}` : ''} · {timeFormat.format(new Date(cart.paid.at))}
        </p>
      )}
      {!cart.paid && cart.status === 'waiting' && <p className="text-xs text-muted-foreground">Ціни — на момент відкладання; при видачі кошик рахується за цінами каси.</p>}
    </>
  )
}

/** Дії внизу панелі для відкладеного кошика: «Відкрити на столі» / «Видати» / «Скасувати». */
export function SavedCartActions({ cart, selling, onOpen, onIssue, onCancel }) {
  const [cancelling, setCancelling] = useState(false)
  if (!cart || cart.status !== 'waiting') return null
  return (
    <div className="flex flex-col gap-2">
      {cart.paid ? (
        <Button type="button" className="w-full" onClick={onIssue}>
          Видати
        </Button>
      ) : (
        <>
          <Button type="button" className="w-full" disabled={!selling} onClick={onOpen}>
            <ShoppingCart aria-hidden="true" />
            Відкрити на столі — оплатити й видати
          </Button>
          <Button type="button" variant="danger" className="w-full" onClick={() => setCancelling(true)}>
            Скасувати
          </Button>
          <ConfirmDialog
            open={cancelling}
            onOpenChange={setCancelling}
            title={`Скасувати ${cart.number}?`}
            description={`«${cart.name}» · ${formatUah(cart.total)}. Кошик зникне зі списку тих, що очікують.`}
            confirmLabel="Скасувати кошик"
            onConfirm={onCancel}
          />
        </>
      )}
      {!selling && !cart.paid && <p className="text-xs text-muted-foreground">Відкрийте зміну, щоб оплатити й видати.</p>}
    </div>
  )
}
