import { useId, useRef, useState } from 'react'
import { Banknote, Plus } from 'lucide-react'

import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { FormField } from '@/components/form-field'
import { FormBox, ListBox, SwitchRow } from '@/components/list-box'
import { PANEL_HEADING, PANEL_LIST } from '@/components/panel-styles'
import { PhoneInput } from '@/components/phone-input'
import { Segmented } from '@/components/segmented'
import { buyerName } from '@/components/store/buyer-field'
import { dateFormat } from '@/components/store/receipt-details'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatUah } from '@/lib/currencies'
import { useCustomers } from '@/hooks/use-customers'
import { addCustomerPayment, CUSTOMER_PAY_METHODS, isPartner, SALE_PRICE_MODES, saleTotal, todayKey, wholesaleOf } from '@/lib/customer-debts'
import { addCustomer, canCreateCustomers, canEditCustomers, phoneDigits, updateCustomer } from '@/lib/customers'
import { canAddSupplier, canSuppliers, createSupplier, findSupplier, nameKey, suppliersStore, updateSupplier } from '@/lib/suppliers'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'

/*
 * Контрагент (власник 2026-12-19: «можно же сделать пользователя как и поставщика так и мы можем товар у него брать»): одна
 * картка — і постачальник (ebox.mock.suppliers), і покупець-підприємець (ebox.mock.customers kind 'partner', борг за
 * відвантаженнями — lib/customer-debts). Тут: «Новий контрагент», розділи картки, «Відвантаження й оплати» й «Прийняти оплату».
 */

const pctText = (v) => String(v).replace('.', ',')
const HISTORY_SHOWN = 30

/** Умови боргу текстом: «можна до 50 000 ₴, 14 дн. · стоп при прострочці» / «не можна». */
export const creditText = (terms) =>
  terms.credit ? [`можна${terms.limit ? ` до ${formatUah(terms.limit)}` : ''}, ${terms.days} дн.`, terms.stop && 'стоп при прострочці'].filter(Boolean).join(' · ') : 'не можна'

/** «Накладні й оплати» контрагента-покупця (ledger — customerLedger). */
export function PartnerHistory({ network, ledger }) {
  const storeName = (id) => [...network.stores, ...(network.warehouses ?? [])].find((s) => s.id === id)?.name ?? '—'
  if (!ledger?.history.length) return null
  return (
    <section className="flex flex-col gap-3">
      <h3 className={PANEL_HEADING}>Відвантаження й оплати</h3>
      <ListBox as="ul" className={PANEL_LIST}>
        {ledger.history.slice(0, HISTORY_SHOWN).map((h) => (
          <li key={h.doc?.id ?? h.pay.id} className="flex items-center justify-between gap-2 py-2">
            <span className="flex min-w-0 flex-col gap-1">
              <span className="truncate text-sm">
                {h.doc ? `Відвантаження ${h.doc.number} · ${storeName(h.doc.storeId)}` : `Оплата · ${CUSTOMER_PAY_METHODS.find((m) => m.value === h.pay.method)?.label ?? ''}`}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {h.doc ? dateFormat.format(new Date(h.at)) : dateFormat.format(parseIso(h.pay.date) ?? new Date(h.pay.createdAt))}
                {h.doc && (h.amount > 0 ? ` · до ${h.doc.dueDate ? dateFormat.format(parseIso(h.doc.dueDate)) : '—'}` : ' · оплачено')}
                {h.pay?.note && ` · ${h.pay.note}`}
              </span>
            </span>
            <span className={cn('shrink-0 text-sm font-medium tabular-nums', h.pay && 'text-gs-green-fg')}>
              {h.pay ? `−${formatUah(-h.amount)}` : h.amount > 0 ? `+${formatUah(h.amount)}` : formatUah(saleTotal(h.doc))}
            </span>
          </li>
        ))}
      </ListBox>
    </section>
  )
}

/** Умови продажу оптом → поля вікна (числа рядками, з комою). */
export function termsForm(customer) {
  const t = wholesaleOf(customer)
  return {
    prices: t.prices,
    discount: t.discount ? pctText(t.discount) : '',
    credit: t.credit,
    limit: t.limit ? pctText(t.limit) : '',
    days: String(t.days),
    stop: t.stop,
  }
}

/** Вікно «Прийняти оплату»: сума (спершу весь борг) → чим платять → дата → коментар. Оплата закриває найстаріші накладні. */
export function PartnerPayDialog({ open, customer, network, onOpenChange }) {
  const id = useId()
  const ledger = customer?.debt
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('bank')
  const [date, setDate] = useState(todayKey())
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setAmount(ledger?.debt > 0 ? pctText(ledger.debt) : '')
      setMethod('bank')
      setDate(todayKey())
      setNote('')
      setError(null)
    }
  }
  const submit = (event) => {
    event.preventDefault()
    try {
      const value = Number(String(amount).replace(/\s/g, '').replace(',', '.'))
      addCustomerPayment(network.id, customer, {
        amount: value,
        method,
        date,
        note,
      })
      const left = Math.round(((ledger?.debt ?? 0) - value) * 100) / 100
      showNotice({
        title: 'Оплату прийнято',
        text: left > 0 ? `Борг «${buyerName(customer)}» — ${formatUah(left)}.` : `«${buyerName(customer)}» нічого не винні.`,
      })
      onOpenChange(false)
    } catch (err) {
      setError({ field: err.field ?? 'root', message: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Прийняти оплату</DialogTitle>
          <DialogDescription className="sr-only">Оплата боргу покупця за відвантаженнями</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
          <FormField
            id={`${id}-amount`}
            label="Сума"
            error={error?.field === 'amount' ? error.message : undefined}
            description={ledger ? [`Борг ${formatUah(ledger.debt)}`, ledger.overdue > 0 && `прострочено ${formatUah(ledger.overdue)}`].filter(Boolean).join(' · ') : undefined}
          >
            {(p) => (
              <AddonField>
                <AddonInput {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} autoComplete="off" placeholder="0,00" />
                <AddonText>₴</AddonText>
              </AddonField>
            )}
          </FormField>
          <div className="flex flex-col gap-2">
            <Segmented label="Чим платять" showLabel options={CUSTOMER_PAY_METHODS} value={method} onChange={setMethod} />
            {method !== 'bank' && <p className="text-sm text-muted-foreground">Готівку й картку ще й пробийте чеком на касі.</p>}
          </div>
          <FormField id={`${id}-date`} label="Дата">
            {(p) => <DateField {...p} title="Дата оплати" value={parseIso(date)} max={new Date()} onChange={(d) => setDate(isoOf(d))} />}
          </FormField>
          <FormField id={`${id}-note`} label="Коментар" optional>
            {(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} autoComplete="off" placeholder="Напр. платіжка № 148" />}
          </FormField>
          {error?.field === 'root' && (
            <p role="alert" className="text-sm text-destructive">
              {error.message}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            <Banknote aria-hidden="true" />
            Прийняти оплату
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Код у полі «ЄДРПОУ, РНОКПП або назва»: 8 чи 10 цифр (пробіли не рахуємо) — код, інакше ''. */
export function taxIdOf(text) {
  const digits = String(text ?? '').replace(/\s/g, '')
  return /^(\d{8}|\d{10})$/.test(digits) ? digits : ''
}

/** Така фірма вже є в мережі — за кодом, а без коду за назвою: { supplier, partner } або null. */
export function findCounterparty(networkId, customers, { name, taxId }) {
  const key = nameKey(name)
  const same = (code, title) => (taxId && code ? code === taxId : Boolean(key) && nameKey(title) === key)
  const supplier = suppliersStore.all().find((s) => s.networkId === networkId && same(s.taxId, s.name)) ?? null
  const partner = customers.find((c) => c.networkId === networkId && isPartner(c) && same(c.taxId, buyerName(c))) ?? null
  return supplier || partner ? { supplier, partner } : null
}

/**
 * Вікно «Новий контрагент» — варіант А (власник 2026-12-20: «сделай А и отгрузка»): ОДНЕ поле «ЄДРПОУ, РНОКПП або назва».
 * Вписали код — під ним з’являється «Назва»; вписали назву — і все. Телефон, ціни й борг — потім у картці.
 * Така фірма вже є — замість «Додати» кнопка «Відкрити» (без двійників). Створює обидві картки — постачальника й
 * покупця-підприємця, наскільки дозволяють правила. initial — що вже вписали (у полі «Покупець» / «Постачальник» документа).
 * onSaved({ supplier, partner }) — нова або знайдена. needPartner — з поля «Покупець»: знайдена фірма лише постачальник —
 * дописуємо їй картку покупця (як нова картка — обидві).
 */
export function CounterpartyAddDialog({ open, network, initial = '', needPartner = false, onOpenChange, onSaved }) {
  const id = useId()
  const customers = useCustomers()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setText(initial)
      setName('')
      setErrors({})
    }
  }
  const taxId = taxIdOf(text)
  const typed = taxId ? { name: name.trim(), taxId } : { name: text.trim(), taxId: '' }
  const twin = typed.name || typed.taxId ? findCounterparty(network.id, customers, typed) : null
  const twinName = twin && (twin.supplier?.name || buyerName(twin.partner))
  const done = (saved) => {
    onSaved?.(saved)
    onOpenChange(false)
  }
  const submit = (event) => {
    event.preventDefault()
    try {
      if (twin) return done(needPartner && !twin.partner ? saveCounterparty(network, twin, formOf(twin)) : twin)
      if (!text.trim()) throw Object.assign(new Error('Введіть код або назву'), { field: 'text' })
      if (/^\d[\d\s]*$/.test(text.trim()) && !taxId) throw Object.assign(new Error('ЄДРПОУ — 8 цифр, РНОКПП — 10'), { field: 'text' })
      const saved = saveCounterparty(network, { supplier: null, partner: null }, { ...formOf(null), ...typed })
      showNotice({ title: 'Контрагента додано' })
      done(saved)
    } catch (err) {
      const field = err.field === 'legalName' || err.field === 'name' ? (taxId ? 'name' : 'text') : err.field === 'taxId' ? 'text' : (err.field ?? 'root')
      setErrors({ [field]: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Новий контрагент</DialogTitle>
          <DialogDescription className="sr-only">Код ЄДРПОУ чи РНОКПП або назва фірми</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
          <FormField id={`${id}-text`} label="ЄДРПОУ, РНОКПП або назва" error={errors.text} description="Телефон, ціни й борг — потім у картці">
            {(p) => (
              <Input
                {...p}
                autoFocus
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setErrors({})
                }}
                maxLength={100}
                autoComplete="off"
                placeholder="Напр. 39876543 або ФОП Коваль"
              />
            )}
          </FormField>
          {taxId && (
            <FormField id={`${id}-name`} label={taxId.length === 8 ? 'Назва фірми' : 'Ім’я ФОП'} error={errors.name}>
              {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" placeholder={taxId.length === 8 ? 'Напр. ТОВ «Молочар»' : 'Напр. ФОП Коваль Петро Іванович'} />}
            </FormField>
          )}
          {twin && (
            <p role="status" className="text-sm text-muted-foreground">
              Такий контрагент уже є: <span className="font-medium text-foreground">{twinName}</span>
            </p>
          )}
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {twin ? (
              'Відкрити'
            ) : (
              <>
                <Plus aria-hidden="true" />
                Додати
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Розділи картки контрагента: рядок зведення → підсторінка в панелі з цими полями (власник 2026-12-20, варіант А). */
export const COUNTERPARTY_SECTIONS = {
  prices: 'Ціни',
  credit: 'У борг',
  contacts: 'Контакти',
  details: 'Реквізити',
}

/**
 * Збереження контрагента: обидві картки — постачальника (приходи, оплати йому) й покупця-підприємця (відвантаження, його борг),
 * наскільки дозволяють правила. made — { supplier, partner } уже наявні (змінюються) або null (створюються); повертає оновлені.
 */
function saveCounterparty(network, made, form) {
  const { supplier, partner } = made
  const doSupplier = supplier ? canSuppliers(network) : canAddSupplier(network)
  const doPartner = partner ? canEditCustomers(network) : canCreateCustomers(network)
  const name = form.name.trim()
  if (!name) throw Object.assign(new Error('Введіть назву'), { field: 'name' })
  if (doSupplier) {
    const twin = findSupplier(suppliersStore.all(), network.id, name)
    if (twin && twin.id !== supplier?.id) throw Object.assign(new Error('Контрагент із такою назвою вже є'), { field: 'name' })
  }
  const out = { ...made }
  if (doPartner) {
    const { w } = form
    const data = {
      kind: 'partner',
      legalName: name,
      taxId: form.taxId,
      phone: form.phone,
      firstName: form.contact,
      lastName: '',
      address: form.address,
      email: form.email,
      note: form.note,
      wholesale: canEditCustomers(network) ? { ...w, limit: w.credit ? w.limit : '0' } : undefined,
    }
    out.partner = partner ? updateCustomer(partner.id, data) : addCustomer(network.id, data)
  }
  if (doSupplier) {
    const data = { name, taxId: form.taxId, phone: form.phone, contact: form.contact, note: form.note }
    out.supplier = supplier ? updateSupplier(supplier.id, data) : createSupplier(network.id, data)
  }
  return out
}

/**
 * Підсторінка розділу картки (section — ключ COUNTERPARTY_SECTIONS): лише його поля, решта лишається як була.
 * «Зберегти» — кнопкою форми formId (у підвалі панелі, праворуч).
 */
export function CounterpartyForm({ formId, row, network, section, onSaved }) {
  const id = useId()
  const [form, setForm] = useState(() => formOf(row))
  const [errors, setErrors] = useState({})
  // уже створена тут картка (покупця для постачальника) — повтор після помилки її змінює, а не створює вдруге
  const made = useRef({ supplier: row?.supplier ?? null, partner: row?.partner ?? null })
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const setW = (patch) => setForm((f) => ({ ...f, w: { ...f.w, ...patch } }))

  const submit = (event) => {
    event.preventDefault()
    try {
      made.current = saveCounterparty(network, made.current, form)
      showNotice({ title: 'Збережено' })
      onSaved?.({ ...made.current })
    } catch (err) {
      const field = err.field === 'legalName' ? 'name' : (err.field ?? 'root')
      setErrors({ [field]: err.message })
    }
  }

  return (
    // FormBox — поля одне під одним через 24px, і перемикач «Можна в борг» теж поле форми, а не рядок списку
    <FormBox as="form" id={formId} noValidate onSubmit={submit}>
      {section === 'details' && (
        <>
          <FormField id={`${id}-name`} label="Назва" error={errors.name}>
            {(p) => <Input {...p} value={form.name} onChange={set('name')} maxLength={100} autoComplete="off" placeholder="Напр. ФОП Коваль Петро Іванович" />}
          </FormField>
          <FormField id={`${id}-tax`} label="ЄДРПОУ або РНОКПП" optional error={errors.taxId}>
            {(p) => <Input {...p} inputMode="numeric" value={form.taxId} onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value.replace(/\D/g, '').slice(0, 10) }))} autoComplete="off" />}
          </FormField>
          <FormField id={`${id}-address`} label="Адреса" optional description="Для друкованої видаткової накладної">
            {(p) => <Input {...p} value={form.address} onChange={set('address')} maxLength={200} autoComplete="off" placeholder="Місто, вулиця, будинок" />}
          </FormField>
        </>
      )}
      {section === 'contacts' && (
        <>
          <FormField id={`${id}-phone`} label="Телефон" optional error={errors.phone}>
            {(p) => <PhoneInput {...p} value={form.phone} invalid={Boolean(errors.phone)} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />}
          </FormField>
          <FormField id={`${id}-contact`} label="Контакт" optional>
            {(p) => <Input {...p} value={form.contact} onChange={set('contact')} maxLength={60} autoComplete="off" placeholder="Ім’я менеджера" />}
          </FormField>
          <FormField id={`${id}-email`} label="Пошта" optional error={errors.email}>
            {(p) => <Input {...p} type="email" inputMode="email" value={form.email} onChange={set('email')} autoComplete="off" placeholder="name@example.com" />}
          </FormField>
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note} onChange={set('note')} maxLength={300} autoComplete="off" placeholder="Напр. договір № 12 від 01.12.2026" />}
          </FormField>
        </>
      )}
      {section === 'prices' && (
        <>
          {/* назва «Ціни» — уже в шапці підсторінки */}
          <Segmented label="Ціни" options={SALE_PRICE_MODES} value={form.w.prices} onChange={(prices) => setW({ prices })} />
          {form.w.prices === 'discount' && (
            <FormField id={`${id}-wdiscount`} label="Знижка" error={errors.wholesaleDiscount} description="Від звичайної ціни — і у відвантаженні, і на касі.">
              {(p) => (
                <AddonField>
                  <AddonInput {...p} inputMode="decimal" value={form.w.discount} onChange={(e) => setW({ discount: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="0" />
                  <AddonText>%</AddonText>
                </AddonField>
              )}
            </FormField>
          )}
        </>
      )}
      {section === 'credit' && (
        <SwitchRow id={`${id}-credit`} label="Можна в борг" description="Відвантаження з оплатою пізніше" checked={form.w.credit} onChange={(credit) => setW({ credit })}>
          {form.w.credit && (
            <>
              <FormField id={`${id}-limit`} label="Ліміт боргу" optional error={errors.limit} description="Більше — провести відвантаження зможе лише власник. Порожньо — без ліміту.">
                {(p) => (
                  <AddonField>
                    <AddonInput {...p} inputMode="decimal" value={form.w.limit} onChange={(e) => setW({ limit: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="0" />
                    <AddonText>₴</AddonText>
                  </AddonField>
                )}
              </FormField>
              <FormField id={`${id}-days`} label="Відстрочка" error={errors.days} description="Скільки днів на оплату після відвантаження.">
                {(p) => (
                  <AddonField>
                    <AddonInput {...p} inputMode="numeric" value={form.w.days} onChange={(e) => setW({ days: e.target.value.replace(/\D/g, '').slice(0, 3) })} autoComplete="off" placeholder="14" />
                    <AddonText>дн.</AddonText>
                  </AddonField>
                )}
              </FormField>
              <SwitchRow id={`${id}-stop`} label="Стоп при прострочці" description="Не продавати в борг, доки не сплатять прострочене" checked={form.w.stop} onChange={(stop) => setW({ stop })} />
            </>
          )}
        </SwitchRow>
      )}
      {/* помилка поля з іншого розділу (напр. назва вже зайнята) — тут, щоб не зникла */}
      {Object.entries(errors).map(([key, message]) => !FIELDS_OF[section]?.includes(key) && (
        <p key={key} role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ))}
    </FormBox>
  )
}

/** Які помилки показує поле самого розділу (решту — текстом під формою). */
const FIELDS_OF = {
  details: ['name', 'taxId'],
  contacts: ['phone', 'email'],
  prices: ['wholesaleDiscount'],
  credit: ['limit', 'days'],
}

/** Поля з карток рядка: спільне — з постачальника, чого в нього немає — з покупця. */
function formOf(row) {
  const s = row?.supplier
  const c = row?.partner
  return {
    name: s?.name || c?.legalName || '',
    taxId: s?.taxId || c?.taxId || '',
    phone: phoneDigits(s?.phone || c?.phone || ''),
    contact: s?.contact || [c?.firstName, c?.lastName].filter(Boolean).join(' '),
    address: c?.address ?? '',
    email: c?.email ?? '',
    note: s?.note || c?.note || '',
    w: termsForm(c),
  }
}
