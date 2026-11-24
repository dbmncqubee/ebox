import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { HandCoins, PackagePlus, Pencil, Plus, Trash2, Truck, Wallet } from 'lucide-react'

import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyTableRow } from '@/components/empty-state'
import { FormField } from '@/components/form-field'
import { IconBox, ListBox } from '@/components/list-box'
import { ConfirmDialog } from '@/components/networks/cash-registers'
import { PageHeader } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { PANEL_DL, PANEL_HEADING, PANEL_STATS } from '@/components/panel-styles'
import { Pill, PillRow } from '@/components/pill'
import { Segmented } from '@/components/segmented'
import { dateFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useNetwork } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSupplierMoney, useSuppliers } from '@/hooks/use-suppliers'
import { currencyChoices, currencySymbol, kindOf } from '@/lib/currencies'
import { kindOfLocation, placeName } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { toInputDate } from '@/lib/reports'
import { locationStockPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { sumByCurrency } from '@/lib/stock-doc-print'
import {
  addSupplierMoney,
  canSuppliers,
  createSupplier,
  deleteSupplier,
  deleteSupplierMoney,
  namesWithoutCard,
  PAY_METHODS,
  supplierLedgers,
  updateSupplier,
} from '@/lib/suppliers'
import { cn } from '@/lib/utils'

const ENTRIES_SHOWN = 30
const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'debt', label: 'Винні ми' },
  { value: 'over', label: 'Переплата' },
]
const METHOD = Object.fromEntries(PAY_METHODS.map((m) => [m.value, m.label.toLocaleLowerCase('uk')]))

/** Map(код → сума) словами; лише суми потрібного знака (sign 1 — борг, −1 — переплата). */
const sums = (map, currencies, sign = 0) =>
  sumByCurrency(
    [...map].filter(([, v]) => !sign || v * sign > 0).map(([currency, v]) => ({ amount: sign ? Math.abs(v) : v, currency })),
    currencies
  )
const owes = (ledger) => [...ledger.debt.values()].some((v) => v > 0)
const overpaid = (ledger) => [...ledger.debt.values()].some((v) => v < 0)

/**
 * «Постачальники» мережі чи окремої точки (правило мережі «Постачальники: картки, борги й оплати»):
 * пошук → «Додати постачальника»; «пігулки» Усі · Винні ми · Переплата; над таблицею — скільки винні разом.
 * Таблиця: Постачальник · Телефон · Приходів · Куплено · Останній прихід · Борг. Рядок — права панель: борг і «Оплатити»,
 * дані, історія (приходи, оплати, борги).
 * Борг — приходи «У борг» мінус оплати (lib/suppliers).
 */
export function SuppliersPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const suppliers = useSuppliers()
  const money = useSupplierMoney()
  const docs = useStockDocs()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [selectedId, setSelectedId] = useState(null)
  const [dialog, setDialog] = useState(null) // { kind: 'card', supplier? } | { kind: 'money', type, supplier }

  useEffect(() => {
    document.title = network ? `Постачальники · ${placeName(network)} — EBox` : 'Постачальники — EBox'
  }, [network])

  const currencies = network?.currencies ?? []
  const list = useMemo(() => {
    const ledgers = supplierLedgers(networkId, suppliers, docs, money)
    return suppliers
      .filter((s) => s.networkId === networkId)
      .map((s) => ({ ...s, ledger: ledgers.get(s.id) }))
      .sort((a, b) => Number(owes(b.ledger)) - Number(owes(a.ledger)) || String(b.ledger.last ?? '').localeCompare(String(a.ledger.last ?? '')) || a.name.localeCompare(b.name, 'uk'))
  }, [networkId, suppliers, docs, money])
  const total = useMemo(() => {
    const map = new Map()
    for (const s of list) for (const [code, v] of s.ledger.debt) if (v > 0) map.set(code, (map.get(code) ?? 0) + v)
    return map
  }, [list])
  const fromDocs = useMemo(() => namesWithoutCard(suppliers, docs, networkId), [suppliers, docs, networkId])

  const needle = query.trim()
  const shown = list.filter((s) => {
    if (filter === 'debt' && !owes(s.ledger)) return false
    if (filter === 'over' && !overpaid(s.ledger)) return false
    return !needle || smartMatch(needle, [s.name, s.phone, s.contact, s.taxId, s.note])
  })
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((s) => s.id), selectedId, onSelect: setSelectedId, frameRef })

  if (!network || !canSuppliers(network)) return <Navigate to="/" replace />
  const selected = list.find((s) => s.id === selectedId) ?? null

  const addFromDocs = () => {
    let added = 0
    for (const name of fromDocs) {
      try {
        createSupplier(network.id, { name })
        added += 1
      } catch {
        // така вже є — пропускаємо
      }
    }
    showNotice({ title: `Постачальників додано: ${added}`, text: 'Їхні старі приходи вже в історії й вважаються оплаченими.' })
  }

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={selected?.name ?? ''}
          footer={
            selected && (
              <div className="flex items-center justify-end gap-3">
                <ConfirmDeleteButton
                  iconOnly
                  look="panelIcon"
                  label="Видалити постачальника"
                  className="mr-auto"
                  title={`Видалити «${selected.name}»?`}
                  description={`Картка й записані оплати зникнуть${owes(selected.ledger) ? `, борг ${sums(selected.ledger.debt, currencies, 1)} більше не рахуватиметься` : ''}. Приходи лишаться. Цю дію не можна скасувати.`}
                  errorMessage="Не вдалося видалити постачальника. Спробуйте ще раз."
                  onDelete={async () => deleteSupplier(selected.id)}
                  onDeleted={() => setSelectedId(null)}
                />
                <PanelIconButton label="Змінити" icon={Pencil} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'card', supplier: selected })} />
                <PanelIconButton label="Додати борг" icon={HandCoins} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'debt', supplier: selected })} />
                <Button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'pay', supplier: selected })}>
                  <Wallet aria-hidden="true" />
                  Оплатити
                </Button>
              </div>
            )
          }
        >
          {selected && <SupplierDetails supplier={selected} network={network} currencies={currencies} />}
        </SidePanel>
      }
    >
      <PageHeader title="Постачальники" description={placeName(network)} />
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="Назва, телефон або ЄДРПОУ" label="Пошук постачальника" className="flex min-w-64 flex-1 items-center gap-2" />
        <div className="flex flex-wrap items-center gap-3">
          {fromDocs.length > 0 && (
            <Button type="button" variant="secondary" onClick={addFromDocs}>
              <PackagePlus aria-hidden="true" />
              Додати з приходів ({fromDocs.length})
            </Button>
          )}
          <Button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'card' })}>
            <Plus aria-hidden="true" />
            Додати постачальника
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillRow label="Постачальники">
          {FILTERS.map((f) => (
            <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </Pill>
          ))}
        </PillRow>
        {total.size > 0 && (
          <span className="flex items-baseline gap-2 text-sm text-muted-foreground">
            Винні разом
            <span className="text-lg font-semibold text-foreground tabular-nums">{sums(total, currencies)}</span>
          </span>
        )}
      </div>

      <div ref={frameRef} className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Постачальник</TableHead>
              <TableHead className="@max-[40rem]:hidden">Телефон</TableHead>
              <TableHead className="text-right @max-[48rem]:hidden">Приходів</TableHead>
              <TableHead className="text-right @max-[34rem]:hidden">Куплено</TableHead>
              <TableHead className="@max-[56rem]:hidden">Останній прихід</TableHead>
              <TableHead className="text-right">Борг</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={6} icon={Truck} title={list.length === 0 ? 'Постачальників поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((s) => (
                <TableRow
                  key={s.id}
                  data-row-id={s.id}
                  tabIndex={0}
                  aria-label={`${s.name} — показати`}
                  data-state={s.id === selectedId ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(s.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelectedId(s.id))}
                >
                  <TableCell className="whitespace-normal">
                    <span className="flex flex-col gap-1">
                      <span className="font-medium">{s.name}</span>
                      {s.phone && <span className="text-xs text-muted-foreground tabular-nums @min-[40rem]:hidden">{s.phone}</span>}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums @max-[40rem]:hidden">{s.phone || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[48rem]:hidden">{s.ledger.receipts || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[34rem]:hidden">{s.ledger.bought.size ? sums(s.ledger.bought, currencies) : '—'}</TableCell>
                  <TableCell className="tabular-nums @max-[56rem]:hidden">{s.ledger.last ? dateFormat.format(new Date(s.ledger.last)) : '—'}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {owes(s.ledger) ? <span className="text-destructive">{sums(s.ledger.debt, currencies, 1)}</span> : overpaid(s.ledger) ? <span className="text-muted-foreground">переплата {sums(s.ledger.debt, currencies, -1)}</span> : '—'}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <SupplierDialog
        open={dialog?.kind === 'card'}
        supplier={dialog?.supplier ?? null}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(s) => setSelectedId(s.id)}
      />
      <MoneyDialog
        open={dialog?.kind === 'money'}
        type={dialog?.type ?? 'pay'}
        supplier={dialog?.supplier ?? null}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </StoreLayout>
  )
}

/** Права панель: борг → дані → історія (приходи, оплати, борги). */
function SupplierDetails({ supplier, network, currencies }) {
  const { ledger } = supplier
  const navigate = useNavigate()
  const [removing, setRemoving] = useState(null)
  const place = (id) => [...network.stores, ...network.warehouses].find((x) => x.id === id)?.name ?? ''
  const openDoc = (doc) => {
    const kind = kindOfLocation(network, doc.storeId)
    if (kind) navigate(`${locationStockPath(network.id, kind, doc.storeId)}?doc=${doc.id}`)
  }
  return (
    <>
      <div className={PANEL_STATS}>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-muted-foreground">{overpaid(ledger) && !owes(ledger) ? 'Переплата' : 'Борг'}</span>
          <span className={cn('text-2xl leading-none font-semibold tracking-tight tabular-nums', owes(ledger) && 'text-destructive')}>
            {owes(ledger) ? sums(ledger.debt, currencies, 1) : overpaid(ledger) ? sums(ledger.debt, currencies, -1) : 'немає'}
          </span>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-right">
          <span className="text-[13px] text-muted-foreground">Куплено</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">{sums(ledger.bought, currencies)}</span>
        </div>
      </div>
      <dl className={PANEL_DL}>
        {[
          ['Телефон', supplier.phone],
          ['Контакт', supplier.contact],
          ['ЄДРПОУ / РНОКПП', supplier.taxId],
          ['Примітка', supplier.note],
          ['Приходів', ledger.receipts || ''],
        ]
          .filter(([, v]) => v)
          .map(([term, value]) => (
            <Fragment key={term}>
              <dt>{term}</dt>
              <dd className="tabular-nums">{value}</dd>
            </Fragment>
          ))}
      </dl>
      {ledger.entries.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Історія</h3>
          <ListBox as="ul">
            {ledger.entries.slice(0, ENTRIES_SHOWN).map((e) => {
              const receipt = e.type === 'receipt'
              const title = receipt ? `Прихід ${e.doc.number ?? ''}` : e.type === 'pay' ? 'Оплата' : 'Борг без приходу'
              const note = receipt
                ? [place(e.doc.storeId), e.debt.size ? `у борг ${sums(e.debt, currencies)}` : 'оплачено']
                : [METHOD[e.type === 'pay' ? e.money.method : ''], e.money.note, e.money.authorName]
              const body = (
                <>
                  <IconBox icon={receipt ? PackagePlus : e.type === 'pay' ? Wallet : HandCoins} tone={e.type === 'pay' ? 'success' : 'default'} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm">{title}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{[dateFormat.format(new Date(e.at)), ...note].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={cn('shrink-0 text-sm font-medium tabular-nums', e.type === 'pay' && 'text-emerald-600 dark:text-emerald-400')}>
                    {e.type === 'pay' ? '−' : ''}
                    {sums(e.sums, currencies)}
                  </span>
                </>
              )
              return (
                <li key={e.id} className="flex items-center">
                  {receipt ? (
                    <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100" onClick={() => openDoc(e.doc)}>
                      {body}
                    </button>
                  ) : (
                    <>
                      <span className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 py-2">{body}</span>
                      <Button type="button" variant="quiet" size="icon-sm" className="mr-1 shrink-0 text-destructive" aria-label={`Видалити: ${title}`} aria-haspopup="dialog" onClick={() => setRemoving(e)}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </>
                  )}
                </li>
              )
            })}
          </ListBox>
        </section>
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing?.type === 'pay' ? 'Видалити оплату?' : 'Видалити борг?'}
        description={removing ? `${sums(removing.sums, currencies)} від ${dateFormat.format(new Date(removing.at))}. Борг постачальнику перерахується.` : ''}
        confirmLabel="Видалити"
        onConfirm={async () => deleteSupplierMoney(removing.id)}
      />
    </>
  )
}

/** Вікно «Новий постачальник» / «Зміна постачальника». */
function SupplierDialog({ open, supplier, network, onOpenChange, onSaved }) {
  const id = useId()
  const [form, setForm] = useState({})
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', contact: supplier?.contact ?? '', taxId: supplier?.taxId ?? '', note: supplier?.note ?? '' })
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const submit = (event) => {
    event.preventDefault()
    try {
      const saved = supplier ? updateSupplier(supplier.id, form) : createSupplier(network.id, form)
      showNotice({ title: supplier ? 'Збережено' : 'Постачальника додано' })
      onSaved?.(saved)
      onOpenChange(false)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{supplier ? 'Зміна постачальника' : 'Новий постачальник'}</DialogTitle>
          <DialogDescription className="sr-only">Назва й контакти постачальника</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-3">
          <FormField id={`${id}-name`} label="Назва" error={errors.name}>
            {(p) => <Input {...p} value={form.name ?? ''} onChange={set('name')} maxLength={100} autoComplete="off" />}
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id={`${id}-phone`} label="Телефон" optional>
              {(p) => <Input {...p} type="tel" value={form.phone ?? ''} onChange={set('phone')} maxLength={40} autoComplete="off" />}
            </FormField>
            <FormField id={`${id}-contact`} label="Контакт" optional>
              {(p) => <Input {...p} value={form.contact ?? ''} onChange={set('contact')} maxLength={100} autoComplete="off" placeholder="Ім’я менеджера" />}
            </FormField>
          </div>
          <FormField id={`${id}-tax`} label="ЄДРПОУ / РНОКПП" optional error={errors.taxId}>
            {(p) => <Input {...p} inputMode="numeric" value={form.taxId ?? ''} onChange={set('taxId')} maxLength={10} autoComplete="off" />}
          </FormField>
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note ?? ''} onChange={set('note')} maxLength={300} autoComplete="off" placeholder="Напр. відстрочка 14 днів" />}
          </FormField>
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {supplier ? 'Зберегти' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Вікно «Оплата постачальнику» / «Борг без приходу»: сума з валютою → дата → чим → примітка. */
function MoneyDialog({ open, type, supplier, network, onOpenChange }) {
  const id = useId()
  const pay = type === 'pay'
  const currencies = network.currencies ?? []
  const [form, setForm] = useState({})
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      // оплата — одразу весь борг у його валюті (можна змінити)
      const owed = supplier ? [...supplier.ledger.debt].find(([, v]) => v > 0) : null
      setForm({ amount: pay && owed ? String(owed[1]).replace('.', ',') : '', currency: owed?.[0] ?? 'UAH', date: toInputDate(new Date()), method: 'cash', note: '' })
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const choices = currencyChoices(currencies)
  const submit = (event) => {
    event.preventDefault()
    try {
      addSupplierMoney(supplier.id, type, form)
      showNotice({ title: pay ? `Оплату «${supplier.name}» записано` : `Борг «${supplier.name}» додано` })
      onOpenChange(false)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pay ? `Оплата «${supplier?.name ?? ''}»` : `Борг «${supplier?.name ?? ''}» без приходу`}</DialogTitle>
          <DialogDescription className="sr-only">{pay ? 'Сума, дата і спосіб оплати' : 'Борг, якого немає в приходах'}</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-3">
          <FormField id={`${id}-amount`} label="Сума" error={errors.amount}>
            {(p) => (
              <AddonField>
                <AddonInput {...p} inputMode="decimal" value={form.amount ?? ''} onChange={set('amount')} autoComplete="off" placeholder="0,00" />
                {choices.length > 1 ? (
                  <AddonSelect
                    label="Валюта"
                    value={form.currency ?? 'UAH'}
                    onValueChange={(currency) => setForm((f) => ({ ...f, currency }))}
                    options={choices.map((c) => ({ value: c.code, label: c.code, symbol: currencySymbol(c.code, kindOf(currencies, c.code)) }))}
                  />
                ) : (
                  <AddonText>₴</AddonText>
                )}
              </AddonField>
            )}
          </FormField>
          <FormField id={`${id}-date`} label="Дата" error={errors.date}>
            {(p) => <Input {...p} type="date" value={form.date ?? ''} onChange={set('date')} />}
          </FormField>
          {pay && <Segmented label="Чим" showLabel options={PAY_METHODS} value={form.method ?? 'cash'} onChange={(method) => setForm((f) => ({ ...f, method }))} />}
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note ?? ''} onChange={set('note')} maxLength={200} autoComplete="off" placeholder={pay ? 'Напр. за накладною 125' : 'Напр. борг до EBox'} />}
          </FormField>
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {pay ? 'Записати оплату' : 'Додати борг'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default SuppliersPage
