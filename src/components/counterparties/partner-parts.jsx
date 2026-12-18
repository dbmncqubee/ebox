import { useId, useState } from 'react'
import { Banknote } from 'lucide-react'

import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { FormField } from '@/components/form-field'
import { FormBox, ListBox, SwitchRow } from '@/components/list-box'
import { PANEL_DL, PANEL_HEADING, PANEL_LIST, PANEL_STATS } from '@/components/panel-styles'
import { PhoneInput } from '@/components/phone-input'
import { Segmented } from '@/components/segmented'
import { buyerName } from '@/components/store/buyer-field'
import { dateFormat } from '@/components/store/receipt-details'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatUah } from '@/lib/currencies'
import { addCustomerPayment, CUSTOMER_PAY_METHODS, pricesText, SALE_PRICE_MODES, saleTotal, todayKey, wholesaleOf } from '@/lib/customer-debts'
import { addCustomer, canEditCustomers, phoneLabel, updateCustomer } from '@/lib/customers'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'

/*
 * Партнер — покупець-підприємець (ФОП, компанія з договором) на сторінці «Контрагенти» (власник 2026-12-18: «Контрагенти давай
 * так и сделаем»). Зберігається серед покупців мережі (kind 'partner', ebox.mock.customers), борг — за видатковими накладними й
 * оплатами (lib/customer-debts). Тут: права панель, вікно картки й «Прийняти оплату».
 */

const pctText = (v) => String(v).replace('.', ',')
const HISTORY_SHOWN = 30

/** Права панель партнера: борг → реквізити й умови → накладні й оплати. ledger — customerLedger (або null — боргу ще немає). */
export function PartnerDetails({ partner, network, ledger }) {
  const terms = wholesaleOf(partner)
  const storeName = (id) => [...network.stores, ...(network.warehouses ?? [])].find((s) => s.id === id)?.name ?? '—'
  const creditText = terms.credit ? [`можна${terms.limit ? ` до ${formatUah(terms.limit)}` : ''}, ${terms.days} дн.`, terms.stop && 'стоп при прострочці'].filter(Boolean).join(' · ') : 'не можна'
  const debt = ledger ?? { debt: 0, overdue: 0, nextDue: null }
  const row = (label, value, className = '') =>
    value ? (
      <>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className={className}>{value}</dd>
      </>
    ) : null
  return (
    <>
      <div className={PANEL_STATS}>
        <div className="flex flex-col gap-1.5">
          <span className="text-small text-muted-foreground">Винні нам</span>
          <span className={cn('text-2xl leading-none font-semibold tracking-tight tabular-nums', debt.overdue > 0 && 'text-destructive')}>{formatUah(Math.max(0, debt.debt))}</span>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-right">
          <span className="text-small text-muted-foreground">{debt.overdue > 0 ? 'Прострочено' : 'Оплатити до'}</span>
          <span className={cn('text-lg leading-tight font-semibold tabular-nums', debt.overdue > 0 && 'text-destructive')}>
            {debt.overdue > 0 ? formatUah(debt.overdue) : debt.nextDue ? dateFormat.format(parseIso(debt.nextDue)) : '—'}
          </span>
        </div>
      </div>
      <dl className={PANEL_DL}>
        {row(partner.taxId?.length === 8 ? 'ЄДРПОУ' : 'РНОКПП', partner.taxId, 'tabular-nums')}
        {row('Адреса', partner.address, 'break-words')}
        {row('Телефон', phoneLabel(partner.phone), 'tabular-nums')}
        {row('Контакт', [partner.firstName, partner.lastName].filter(Boolean).join(' '), 'break-words')}
        {row('Пошта', partner.email, 'break-all')}
        {row('Ціни', pricesText(terms))}
        {row('У борг', creditText)}
        {row('Примітка', partner.note, 'break-words')}
        {row('Покупець з', partner.createdAt ? dateFormat.format(new Date(partner.createdAt)) : '—', 'tabular-nums')}
      </dl>
      {ledger?.history.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Накладні й оплати</h3>
          <ListBox as="ul" className={PANEL_LIST}>
            {ledger.history.slice(0, HISTORY_SHOWN).map((h) => (
              <li key={h.doc?.id ?? h.pay.id} className="flex items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-sm">
                    {h.doc ? `Накладна ${h.doc.number} · ${storeName(h.doc.storeId)}` : `Оплата · ${CUSTOMER_PAY_METHODS.find((m) => m.value === h.pay.method)?.label ?? ''}`}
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
      )}
    </>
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
          <DialogDescription className="sr-only">Оплата боргу покупця за видатковими накладними</DialogDescription>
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

/**
 * Вікно «Новий покупець» / «Зміна покупця» для контрагента-підприємця: назва → код → телефон → контакт → адреса →
 * пошта → ціни накладної (одна знижка — і в накладній, і на касі) і борг → примітка. prefill — з картки постачальника
 * («Також покупець»): назва, код, телефон, контакт.
 */
export function PartnerDialog({ open, partner, network, prefill, onOpenChange, onSaved }) {
  const id = useId()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{partner ? 'Зміна покупця' : 'Новий покупець'}</DialogTitle>
          <DialogDescription className="sr-only">Реквізити, ціни й борг покупця-підприємця</DialogDescription>
        </DialogHeader>
        {open && (
          <PartnerForm
            formId={`${id}-form`}
            partner={partner}
            network={network}
            prefill={prefill}
            onSaved={(saved) => {
              onSaved?.(saved)
              onOpenChange(false)
            }}
          />
        )}
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {partner ? 'Зберегти' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Поля покупця-підприємця (кнопка — у вікні, form={formId}). */
export function PartnerForm({ formId, partner, network, prefill, onSaved }) {
  const id = useId()
  const [form, setForm] = useState(() => formOf(partner, prefill))
  const [errors, setErrors] = useState({})
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const setW = (patch) => setForm((f) => ({ ...f, w: { ...f.w, ...patch } }))
  const editTerms = canEditCustomers(network)

  const submit = (event) => {
    event.preventDefault()
    try {
      const { w, ...fields } = form
      const data = {
        ...fields,
        kind: 'partner',
        wholesale: editTerms ? { ...w, limit: w.credit ? w.limit : '0' } : undefined,
      }
      const saved = partner ? updateCustomer(partner.id, data) : addCustomer(network.id, data)
      showNotice({ title: partner ? 'Збережено' : 'Покупця додано' })
      onSaved?.(saved)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }

  return (
    <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-6">
      {/* спільні з постачальником — у тому ж порядку й з тими ж назвами (одне вікно «Новий контрагент» без перескоку) */}
      <FormField id={`${id}-legal`} label="Назва" error={errors.legalName}>
        {(p) => <Input {...p} value={form.legalName} onChange={set('legalName')} maxLength={200} autoComplete="off" placeholder="Напр. ФОП Коваль Петро Іванович" />}
      </FormField>
      <FormField id={`${id}-tax`} label="ЄДРПОУ або РНОКПП" optional error={errors.taxId}>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={form.taxId}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                taxId: e.target.value.replace(/\D/g, '').slice(0, 10),
              }))
            }
            autoComplete="off"
          />
        )}
      </FormField>
      <FormField id={`${id}-phone`} label="Телефон" error={errors.phone}>
        {(p) => <PhoneInput {...p} value={form.phone} invalid={Boolean(errors.phone)} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />}
      </FormField>
      <FormField id={`${id}-first`} label="Контакт" optional>
        {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} maxLength={60} autoComplete="off" placeholder="Ім’я менеджера" />}
      </FormField>
      <FormField id={`${id}-address`} label="Адреса" optional>
        {(p) => <Input {...p} value={form.address} onChange={set('address')} maxLength={200} autoComplete="off" placeholder="Місто, вулиця, будинок" />}
      </FormField>
      <FormField id={`${id}-email`} label="Пошта" optional error={errors.email}>
        {(p) => <Input {...p} type="email" inputMode="email" value={form.email} onChange={set('email')} autoComplete="off" placeholder="name@example.com" />}
      </FormField>
      {/* ціни й борг задає лише той, хто змінює покупців; накладна бере їх звідси */}
      {editTerms && (
        <FormBox>
          <Segmented label="Ціни" showLabel options={SALE_PRICE_MODES} value={form.w.prices} onChange={(prices) => setW({ prices })} />
          {form.w.prices === 'discount' && (
            <FormField id={`${id}-wdiscount`} label="Знижка" error={errors.wholesaleDiscount} description="Від звичайної ціни — і в накладній, і на касі.">
              {(p) => (
                <AddonField>
                  <AddonInput {...p} inputMode="decimal" value={form.w.discount} onChange={(e) => setW({ discount: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="0" />
                  <AddonText>%</AddonText>
                </AddonField>
              )}
            </FormField>
          )}
          <SwitchRow id={`${id}-credit`} label="Можна в борг" description="Видаткова накладна з оплатою пізніше" checked={form.w.credit} onChange={(credit) => setW({ credit })}>
            {form.w.credit && (
              <>
                <FormField id={`${id}-limit`} label="Ліміт боргу" optional error={errors.limit} description="Більше — провести накладну зможе лише власник. Порожньо — без ліміту.">
                  {(p) => (
                    <AddonField>
                      <AddonInput
                        {...p}
                        inputMode="decimal"
                        value={form.w.limit}
                        onChange={(e) =>
                          setW({
                            limit: e.target.value.replace(/[^\d.,]/g, ''),
                          })
                        }
                        autoComplete="off"
                        placeholder="0"
                      />
                      <AddonText>₴</AddonText>
                    </AddonField>
                  )}
                </FormField>
                <FormField id={`${id}-days`} label="Відстрочка" error={errors.days} description="Скільки днів на оплату після накладної.">
                  {(p) => (
                    <AddonField>
                      <AddonInput
                        {...p}
                        inputMode="numeric"
                        value={form.w.days}
                        onChange={(e) =>
                          setW({
                            days: e.target.value.replace(/\D/g, '').slice(0, 3),
                          })
                        }
                        autoComplete="off"
                        placeholder="14"
                      />
                      <AddonText>дн.</AddonText>
                    </AddonField>
                  )}
                </FormField>
                <SwitchRow id={`${id}-stop`} label="Стоп при прострочці" description="Не продавати в борг, доки не сплатять прострочене" checked={form.w.stop} onChange={(stop) => setW({ stop })} />
              </>
            )}
          </SwitchRow>
        </FormBox>
      )}
      <FormField id={`${id}-note`} label="Примітка" optional>
        {(p) => <Input {...p} value={form.note} onChange={set('note')} autoComplete="off" placeholder="Напр. договір № 12 від 01.12.2026" />}
      </FormField>
      {errors.root && (
        <p role="alert" className="text-sm text-destructive">
          {errors.root}
        </p>
      )}
    </form>
  )
}

/** Поля вікна з картки (або з картки постачальника — prefill). */
function formOf(partner, prefill = null) {
  return {
    phone: partner?.phone ?? prefill?.phone ?? '',
    firstName: partner?.firstName ?? prefill?.contact ?? '',
    lastName: partner?.lastName ?? '',
    email: partner?.email ?? '',
    note: partner?.note ?? '',
    discount: '',
    taxId: partner?.taxId ?? prefill?.taxId ?? '',
    legalName: partner?.legalName ?? prefill?.name ?? '',
    address: partner?.address ?? '',
    w: termsForm(partner),
  }
}
