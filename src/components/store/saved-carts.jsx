import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, CalendarClock, Phone, Plus, ReceiptText, Search, ShoppingCart, Undo2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { Input } from '@/components/ui/input'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Label } from '@/components/ui/label'
import { PhoneInput } from '@/components/phone-input'
import { CustomerField, useCartCustomer } from '@/components/store/customer-field'
import { Segmented } from '@/components/segmented'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { formatUah } from '@/lib/currencies'
import { customerName, findCustomer, formatPhone, phoneDigits } from '@/lib/customers'
import { checkSavedCart, partOf, savedCartsOf, SavedCartError } from '@/lib/saved-carts'
import { parseDecimal } from '@/lib/currencies'
import { getPublicProfile } from '@/lib/auth'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { qtyWithUnit } from '@/lib/units'

// власник 2026-12-04: «Без оплати · Передоплата · Повністю»; швидких сум (20 / 30 / 50 %) немає — суму вводять
const PAYMENTS = [
  { value: 'none', label: 'Без оплати' },
  { value: 'part', label: 'Передоплата' },
  { value: 'full', label: 'Повністю' },
]
const PART_KIND = { prepay: 'Передоплата', next: 'Ще частина', final: 'Доплата' }
const METHOD_NAME = { cash: 'готівка', card: 'картка', mixed: 'змішана' }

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
          : cart.payment === 'part'
            ? ['передоплата', 'blue']
            : ['без оплати', 'amber']
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap',
        tone === 'green' && 'bg-gs-green/15 text-gs-green-fg',
        tone === 'amber' && 'bg-gs-amber/15 text-gs-amber-fg',
        tone === 'blue' && 'bg-gs-blue/15 text-gs-blue',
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
 * «Відкласти кошик» (кнопка «Відкласти» внизу кошика; власник 2026-12-03): назва → телефон клієнта (обов’язково — без нього
 * не відкласти; з кошика, якщо введено). Клієнт уже є — під номером його картка (ім’я, знижка, бонуси); немає — поля «Ім’я» і
 * «Прізвище» (власник 2026-12-04: «если клиента ещё нету поля для имени и фамилии, если клиент есть показать его данные»)
 * → коли заберуть (необов’язково) → оплата: «Без оплати» (кошик відкладається одразу, стіл порожніє), «Передоплата» (сума)
 * або «Повністю»; для передоплати й повної — тут же спосіб оплати «Готівка · Картка · Змішана» (власник: «где выбор средства
 * оплаты»), далі — сторінка «Оплата» з ним. Сума передоплати — уся сума кошика: перемикач сам стає на «Повністю».
 * Кошик уже відкрито з відкладеного — ті самі дані, «Зберегти» оновлює його.
 * Не вікно, а сторінка в панелі кошика (власник 2026-12-04: «вместо окна для архивировки корзины сделать прямо в ней — удобнее»):
 * «‹ Відкласти кошик» у шапці, поля — на місці товарів, кнопка — унизу панелі (sale-page: footer, `form={formId}`).
 * customers — показувати й створювати покупців: { network, canSee, canCreate }; payMethods — способи оплати каси.
 * formId — id форми (кнопка внизу панелі її надсилає); onLabel(text) — напис цієї кнопки; onClose — після збереження.
 */
/** Назва й телефон проходять перевірку відкладеного кошика (lib/saved-carts checkSavedCart). */
function fieldsOk(name, phone) {
  try {
    checkSavedCart({ name, phone })
    return true
  } catch {
    return false
  }
}

export function SaveCartForm({ initial, total, update = false, paidAlready = false, customers = null, payMethods = [], onSave, onClose, formId, onLabel, onDraft = null }) {
  const id = useId()
  const [name, setName] = useState(initial?.name ?? '')
  // клієнт: телефон і, якщо його ще немає серед покупців, ім’я й прізвище
  const [buyer, setBuyer] = useState({ phone: phoneDigits(initial?.phone ?? ''), firstName: initial?.firstName ?? '', lastName: initial?.lastName ?? '' })
  const phone = buyer.phone
  const setPhone = (digits) => setBuyer((current) => ({ ...current, phone: digits }))
  const showBuyer = Boolean(customers?.canSee)
  const found = useCartCustomer(customers?.network ?? { id: null }, buyer)
  const needName = showBuyer && customers.canCreate && found.isNew
  const [method, setMethod] = useState(initial?.method ?? null)
  // сума передоплати — уся сума кошика: перемикач сам перейшов на «Повністю» (власник 2026-12-04)
  const [autoFull, setAutoFull] = useState(false)
  const [pickup, setPickup] = useState(initial?.pickup ?? '')
  const [payment, setPayment] = useState(initial?.payment ?? 'none')
  const [amountText, setAmountText] = useState(initial?.amount ? String(initial.amount).replace('.', ',') : '')
  const [error, setError] = useState(null) // { field, message }
  const amount = amountText.trim() === '' ? NaN : Math.round(parseDecimal(amountText.trim()) * 100) / 100
  const mode = paidAlready ? 'none' : payment
  const paying = mode === 'part' || mode === 'full'
  const choosePayment = (value) => {
    setPayment(value)
    setAutoFull(false)
    if (error?.field === 'amount' || error?.field === 'method') setError(null)
  }
  const changeAmount = (text) => {
    if (error?.field === 'amount') setError(null)
    const value = text.trim() === '' ? NaN : Math.round(parseDecimal(text.trim()) * 100) / 100
    // уся сума — це вже не передоплата, а повна оплата (бронювання, оплачене повністю)
    if (total > 0 && Number.isFinite(value) && value >= total) {
      setPayment('full')
      setAmountText('')
      setAutoFull(true)
      return
    }
    setAmountText(text)
  }

  const submit = (event) => {
    event.preventDefault()
    try {
      const checked = checkSavedCart({ name, phone })
      if (needName && !buyer.firstName.trim()) throw new SavedCartError('Введіть ім’я нового клієнта', { field: 'firstName' })
      if (mode === 'part' && !(amount > 0)) throw new SavedCartError('Введіть суму передоплати', { field: 'amount' })
      if (paying && !method && !inline) throw new SavedCartError('Оберіть спосіб оплати', { field: 'method' })
      // одна сторінка: з оплатою — лише перевірка полів, оплату проводить кнопка під формою
      if (paying && inline) return
      onSave({
        ...checked,
        pickup: pickup || null,
        payment: mode,
        ...(mode === 'part' ? { amount } : {}),
        ...(paying ? { method } : {}),
        buyer: { phone: checked.phone, firstName: needName ? buyer.firstName.trim() : '', lastName: needName ? buyer.lastName.trim() : '', isNew: needName },
      })
      onClose()
    } catch (err) {
      setError({ field: err instanceof SavedCartError ? err.field : null, message: err?.message || 'Не вдалося відкласти кошик' })
    }
  }
  const fieldError = (field) => (error?.field === field ? error.message : '')
  const label = mode === 'full' ? 'Далі — до оплати' : mode === 'part' ? `Далі — прийняти${amount > 0 ? ` ${formatUah(amount)}` : ''}` : update ? 'Зберегти' : 'Відкласти'
  useEffect(() => {
    onLabel?.(label)
  }, [label, onLabel])
  // ОДНА СТОРІНКА (власник 2026-12-04: «зачем повторять страницы? все на 1 странице предоплата и сразу проводит в архив»): з onDraft
  // передоплату й оплату повністю приймають тут же — спосіб оплати, «Отримано» й кнопка оплати під формою (sale-page CartFooter step 'save')
  const draftRef = useRef(onDraft)
  draftRef.current = onDraft
  const draftKey = JSON.stringify({
    valid: fieldsOk(name, phone) && !(needName && !buyer.firstName.trim()) && !(mode === 'part' && !(amount > 0)),
    name: name.trim(),
    phone,
    pickup: pickup || null,
    payment: mode,
    amount: mode === 'part' && amount > 0 ? amount : null,
    buyer: { phone, firstName: needName ? buyer.firstName.trim() : '', lastName: needName ? buyer.lastName.trim() : '', isNew: needName },
  })
  useEffect(() => {
    draftRef.current?.(JSON.parse(draftKey))
  }, [draftKey])
  const inline = Boolean(onDraft)

  return (
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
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
        {showBuyer ? (
          // як у кошику: номер → картка знайденого клієнта або поля «Ім’я» / «Прізвище» нового (його створять при відкладанні чи оплаті)
          <div className="flex flex-col gap-2">
            <CustomerField
              network={customers.network}
              draft={buyer}
              label="Телефон клієнта"
              invalid={Boolean(fieldError('phone'))}
              canCreate={customers.canCreate}
              newTitle="Новий клієнт"
              onChange={(patch) => {
                setBuyer((current) => ({ ...current, ...patch }))
                if (error?.field === 'phone' || error?.field === 'firstName') setError(null)
              }}
            />
            {fieldError('phone') || fieldError('firstName') ? (
              <p role="alert" className="text-sm text-destructive">{fieldError('phone') || fieldError('firstName')}</p>
            ) : (
              !found.full && <p className="text-xs text-muted-foreground">Обов’язково: без номера кошик не відкласти</p>
            )}
          </div>
        ) : (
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
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-pickup`}>
            <span>
              Коли заберуть <span className="font-normal text-muted-foreground">· необов’язково</span>
            </span>
          </Label>
          <DateField id={`${id}-pickup`} title="Коли заберуть" value={parseIso(pickup)} min={parseIso(todayIso())} onChange={(d) => setPickup(isoOf(d))} />
        </div>
        {!paidAlready && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium" id={`${id}-pay`}>
              Оплата
            </span>
            <Segmented label="Оплата" options={PAYMENTS} value={payment} onChange={choosePayment} />
            {payment === 'part' && (
              <div className="flex flex-col gap-2">
                <div className="flex min-w-0 flex-col gap-2">
                  <Label htmlFor={`${id}-amount`} className={cn(fieldError('amount') && 'text-destructive')}>
                    Сума передоплати
                  </Label>
                  <AddonField>
                    <AddonInput
                      id={`${id}-amount`}
                      value={amountText}
                      onChange={(event) => changeAmount(event.target.value)}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0,00"
                      aria-invalid={fieldError('amount') ? true : undefined}
                      className="tabular-nums"
                    />
                    <AddonText>₴</AddonText>
                  </AddonField>
                </div>
                {/* поле — на всю ширину, під ним «Залишок при видачі» рядком (власник 2026-12-04) */}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-muted-foreground">Залишок при видачі</span>
                  <span className="flex h-10 items-center text-lg font-bold tabular-nums">
                    {Number.isFinite(amount) && amount > 0 ? formatUah(Math.max(0, Math.round((total - amount) * 100) / 100)) : '—'}
                  </span>
                </div>
              </div>
            )}
            {fieldError('amount') && <p role="alert" className="text-sm text-destructive">{fieldError('amount')}</p>}
            {paying && !inline && (
              // спосіб оплати — тут же (власник 2026-12-04); далі — «Оплата» з ним: «Отримано» · «Решта» і чек
              <div className="flex flex-col gap-2 pt-2">
                <span className={cn('text-sm font-medium', fieldError('method') && 'text-destructive')}>Спосіб оплати</span>
                <Segmented
                  label="Спосіб оплати"
                  options={payMethods}
                  value={method}
                  onChange={(value) => {
                    setMethod(value)
                    if (error?.field === 'method') setError(null)
                  }}
                />
                {fieldError('method') && <p role="alert" className="text-sm text-destructive">{fieldError('method')}</p>}
              </div>
            )}
            <p className="text-xs text-muted-foreground tabular-nums">
              {mode === 'full'
                ? `${autoFull ? 'Передоплата на всю суму — це повна оплата. ' : ''}Чек на ${formatUah(total)} — одразу, кошик відкладається оплаченим; при видачі — лише «Видати».`
                : mode === 'part'
                  ? `Чек передоплати${amount > 0 ? ` на ${formatUah(amount)}` : ''} з усіма товарами замовлення — одразу, кошик відкладається. Решту доплатять при видачі.`
                  : `Заплатять при видачі: ${formatUah(total)}. Товар лишається в магазині, доки кошик не оплатять.`}
            </p>
          </div>
        )}
        {paidAlready && <p className="text-sm text-gs-green-fg">Кошик уже {paidAlready === 'part' ? 'з передоплатою' : 'оплачено'} — змінити можна назву, телефон і дату.</p>}
        {error && !error.field && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
      </form>
  )
}

/**
 * «Відкладені кошики» (меню ⋯ кошика) — права панель на місці кошика, як картка товару: пошук (назва, номер, телефон) →
 * «Очікують · N» / «Видані й скасовані» → рядки «ВК-N · назва · сума», під ними «телефон · забрати …» і стан. Натиснули —
 * докладно: клієнт, коли забрати, хто відклав, товари, сума, оплата; дії внизу (footer):
 *   без оплати — «Відкрити на столі» (кошик на вільний стіл: доплатити й видати, змінити) і «Скасувати»;
 *   оплачено — «Видати» (товар продано чеком при відкладанні).
 */
export function SavedCartsBody({ network, store, list, customers, productById, view, onView, returned = null }) {
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('waiting')
  const { waiting, done } = useMemo(() => savedCartsOf(list, store.id), [list, store.id])
  const current = view && view !== 'list' ? list.find((c) => c.id === view) : null

  if (current) return <SavedCartDetails cart={current} network={network} customers={customers} productById={productById} returned={returned} onBack={() => onView('list')} />

  const q = query.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  const rows = (tab === 'waiting' ? waiting : done).filter(
    (c) => !q || c.name.toLowerCase().includes(q) || String(c.number).toLowerCase().includes(q) || (digits.length >= 3 && c.phone.includes(digits))
  )
  return (
    <>
      <div className="flex h-10 items-center gap-2 rounded-ctl bg-gs-field px-3 transition-colors hover:bg-gs-field-hover focus-within:bg-gs-field-hover">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Назва, номер, телефон"
          aria-label="Пошук відкладених кошиків"
          maxLength={100}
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
        <ul className="flex flex-col gap-3" aria-label="Відкладені кошики">
          {rows.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onView(c.id)}
                className="flex w-full flex-col gap-1 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue"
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
                    {c.status === 'waiting' && partOf(c, returned) ? ` · залишок ${formatUah(partOf(c, returned).left)}` : ''}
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

function SavedCartDetails({ cart, network, customers, productById, returned, onBack }) {
  const buyer = findCustomer(customers, network.id, cart.phone)
  const part = partOf(cart, returned)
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
      <ul className="flex flex-col gap-3" aria-label="Товари відкладеного кошика">
        {(cart.order ? [] : cart.lines).map((l) => {
          const p = productById.get(l.productId)
          return (
            <li key={l.productId} className="flex items-center justify-between gap-3 text-sm">
              <span className={cn('min-w-0 break-words', !p && 'text-muted-foreground')}>{p ? p.name : 'Товар видалено'}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">× {qtyWithUnit(l.quantity, p?.unit ?? l.unit)}</span>
            </li>
          )
        })}
        {/* після передоплати — позиції з чека передоплати (назва, кількість, сума зі знижкою) */}
        {(cart.order?.lines ?? []).map((l, i) => (
          <li key={i} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 break-words">{l.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              × {qtyWithUnit(l.quantity, l.unit)} · {formatUah(Math.round((l.price * l.quantity - (Number(l.discount) || 0)) * 100) / 100)}
            </span>
          </li>
        ))}
      </ul>
      {part && (
        <section className="flex flex-col gap-3 rounded-md border border-gs-line p-3" aria-label="Оплата замовлення">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-semibold tabular-nums">Внесено {formatUah(part.paid)}</span>
            <span className="text-sm text-muted-foreground tabular-nums">з {formatUah(cart.order.total)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-gs-a100" aria-hidden="true">
            <div className="h-full rounded-full bg-gs-green" style={{ width: `${Math.min(100, Math.round((part.paid / cart.order.total) * 100))}%` }} />
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-muted-foreground">Залишок</span>
            <span className="text-xl font-bold tabular-nums">{formatUah(part.left)}</span>
          </div>
          <ul className="flex flex-col gap-2" aria-label="Платежі">
            {(cart.payments ?? []).map((p) => (
              <li key={p.receiptId} className={cn('flex items-center gap-3 text-sm tabular-nums', returned?.has(p.receiptId) && 'text-muted-foreground line-through')}>
                <ReceiptText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  {PART_KIND[p.kind] ?? 'Оплата'} · {METHOD_NAME[p.method] ?? p.method}
                  <span className="block text-xs text-muted-foreground">
                    {timeFormat.format(new Date(p.at))}
                    {p.number ? ` · чек №${p.number}` : ''}
                    {returned?.has(p.receiptId) ? ' · повернено' : ''}
                  </span>
                </span>
                <span className="font-semibold">{formatUah(p.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className={cn('flex items-center justify-between gap-2', part && 'hidden')}>
        <span className="text-sm font-medium">{cart.paid ? 'Оплачено' : 'До сплати при видачі'}</span>
        <span className="text-2xl font-bold tracking-tight tabular-nums">{formatUah(cart.paid ? cart.paid.amount : cart.total)}</span>
      </div>
      {cart.paid && (
        <p className="text-xs text-muted-foreground tabular-nums">
          Чек{cart.paid.number ? ` №${cart.paid.number}` : ''} · {timeFormat.format(new Date(cart.paid.at))}
        </p>
      )}
      {!cart.paid && !part && cart.status === 'waiting' && <p className="text-xs text-muted-foreground">Ціни — на момент відкладання; при видачі кошик рахується за цінами каси.</p>}
      {part && cart.status === 'waiting' && <p className="text-xs text-muted-foreground">Ціни й склад — як у чеку передоплати; змінити їх не можна.</p>}
    </>
  )
}

/**
 * Дії внизу панелі для відкладеного кошика: «Відкрити на столі» / «Видати» / «Скасувати кошик». З передоплатою: «Видати — доплатити Z»
 * (кошик на стіл: остаточний чек), «Внести ще…» (стіл: ще частина) і «Скасувати кошик» — спершу повернення кожного чека передоплати
 * (onRefund — вікно повернення з цим чеком), коли все повернено — скасувати кошик.
 */
export function SavedCartActions({ cart, selling, returned = null, onOpen, onIssue, onCancel, onRefund }) {
  const [cancelling, setCancelling] = useState(false)
  if (!cart || cart.status !== 'waiting') return null
  const part = partOf(cart, returned)
  if (part) {
    const next = part.live[0] ?? null
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="danger" onClick={() => (next ? onRefund(next.receiptId) : setCancelling(true))}>
            <Undo2 aria-hidden="true" />
            Скасувати кошик
          </Button>
          <Button type="button" variant="outline" disabled={!selling || !(part.left > 0)} onClick={() => onOpen({ next: true })}>
            <Plus aria-hidden="true" />
            Внести ще…
          </Button>
          <Button type="button" disabled={!selling || !(part.left > 0)} onClick={() => onOpen({ next: false })}>
            <ShoppingCart aria-hidden="true" />
            Видати — доплатити {formatUah(part.left)}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {next
            ? `«Скасувати кошик» — спершу повернення чека №${next.number ?? ''} (${formatUah(next.amount)} покупцю)${part.live.length > 1 ? `, далі решти внесеного` : ''}; коли все повернено — кошик скасовано.`
            : 'Усе внесене повернено — кошик можна скасувати.'}
        </p>
        {!selling && <p className="text-xs text-muted-foreground">Відкрийте зміну, щоб доплатити й видати.</p>}
        <ConfirmDialog
          open={cancelling}
          onOpenChange={setCancelling}
          title={`Скасувати ${cart.number}?`}
          description={`«${cart.name}». Усе внесене повернено; кошик зникне зі списку тих, що очікують.`}
          confirmLabel="Скасувати кошик"
          onConfirm={onCancel}
        />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {cart.paid && returned?.has(cart.paid.receiptId) ? (
        // чек оплати повернули (гроші покупцю віддано) — видавати нічого; лише скасувати кошик
        <>
          <Button type="button" variant="danger" className="self-end" onClick={() => setCancelling(true)}>
            Скасувати кошик
          </Button>
          <p className="text-xs text-muted-foreground">Чек оплати повернено — видати кошик не можна.</p>
          <ConfirmDialog
            open={cancelling}
            onOpenChange={setCancelling}
            title={`Скасувати ${cart.number}?`}
            description={`«${cart.name}». Оплату вже повернено; кошик зникне зі списку тих, що очікують.`}
            confirmLabel="Скасувати кошик"
            onConfirm={onCancel}
          />
        </>
      ) : cart.paid ? (
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="danger" onClick={() => onRefund(cart.paid.receiptId)}>
            <Undo2 aria-hidden="true" />
            Скасувати — повернути оплату
          </Button>
          <Button type="button" onClick={onIssue}>
            Видати
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="danger" onClick={() => setCancelling(true)}>
              Скасувати кошик
            </Button>
            <Button type="button" disabled={!selling} onClick={() => onOpen({ next: false })}>
              <ShoppingCart aria-hidden="true" />
              Відкрити на столі
            </Button>
          </div>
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
