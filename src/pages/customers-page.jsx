import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { ChevronDown, Download, FileDown, FileSpreadsheet, Gift, Loader2, Pencil, Upload, UserPlus, Users } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyTableRow } from '@/components/empty-state'
import { FormField } from '@/components/form-field'
import { ListBox } from '@/components/list-box'
import { PageHeader } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { PhoneInput } from '@/components/phone-input'
import { Pill, PillRow } from '@/components/pill'
import { Segmented } from '@/components/segmented'
import { formatBonus } from '@/components/store/customer-field'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCustomers } from '@/hooks/use-customers'
import { useNetworks } from '@/hooks/use-networks'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import { addCustomer, adjustBonus, canEditCustomers, customerName, deleteCustomer, importCustomers, phoneLabel, updateCustomer } from '@/lib/customers'
import { customerTitle, exportCustomersTemplate, exportCustomersXlsx, parseCustomersFile } from '@/lib/customers-excel'
import { can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { smartMatch } from '@/lib/smart-search'
import { cn } from '@/lib/utils'

const ALL = 'all'
const DAY = 24 * 60 * 60 * 1000
const PURCHASES_SHOWN = 20

const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'bonus', label: 'З бонусами' },
  { value: 'sleeping', label: 'Не купували 60 днів' },
  { value: 'never', label: 'Без покупок' },
]

/** Покупці бачить власник і той, хто може шукати покупців хоча б в одному магазині мережі. */
const canSeeCustomers = (n) => n.access?.isOwner || n.stores.some((s) => can(n, s.id, 'customersView'))

/**
 * Покупки кожного покупця з чеків (відкриті й закриті зміни): Map(customerId → { count, sum, bonusAccrued, bonusSpent, last, receipts }).
 * Продаж — + до суми й кількості, повернення — − від суми.
 */
function usePurchases() {
  const open = useShifts()
  const history = useShiftHistory()
  return useMemo(() => {
    const map = new Map()
    for (const shift of [...Object.values(open ?? {}), ...(history ?? [])]) {
      for (const r of shift?.receipts ?? []) {
        const id = r.customer?.id
        if (!id) continue
        const s = map.get(id) ?? { count: 0, sum: 0, last: null, receipts: [] }
        const sale = r.type !== 'return'
        s.sum = Math.round((s.sum + (sale ? 1 : -1) * (Number(r.total) || 0)) * 100) / 100
        if (sale) {
          s.count += 1
          if (!s.last || r.createdAt > s.last) s.last = r.createdAt
        }
        s.receipts.push({ id: r.id, at: r.createdAt, number: r.number, total: r.total, sale, storeId: shift.storeId, bonus: r.bonus })
        map.set(id, s)
      }
    }
    for (const s of map.values()) s.receipts.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    return map
  }, [open, history])
}

/**
 * «Покупці» (пункт лівої панелі під «Звіти»): покупці мереж, їхні бонуси й покупки.
 * Рядок інструментів: пошук (ім’я, телефон, примітка) → мережа (якщо їх кілька) → «Excel» → «Додати покупця».
 * «Пігулки»: Усі · З бонусами · Не купували 60 днів · Без покупок.
 * Таблиця: Покупець · Телефон · Бонуси · Покупок · Сума покупок · Остання покупка (нові зверху).
 * Рядок відкриває праву панель: бонуси й покупки → дані → останні покупки; знизу «Видалити» · «Бонуси» · «Змінити».
 * Змінювати — власник і правило магазину «Змінювати й видаляти покупців, вручну змінювати бонуси».
 */
export function CustomersPage() {
  const networks = useNetworks()
  const allowed = useMemo(() => networks.filter(canSeeCustomers), [networks])
  const customers = useCustomers()
  const purchases = usePurchases()
  const [networkId, setNetworkId] = useState(ALL)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [dialog, setDialog] = useState(null) // { kind: 'edit' | 'add' | 'bonus' | 'import', ... }
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => {
    document.title = 'Покупці — EBox'
  }, [])

  const netIds = useMemo(() => new Set(allowed.map((n) => n.id)), [allowed])
  const scopeIds = networkId === ALL ? netIds : new Set([networkId])
  const now = Date.now()
  const list = useMemo(() => {
    const rows = customers
      .filter((c) => scopeIds.has(c.networkId))
      .map((c) => ({ ...c, stats: purchases.get(c.id) ?? { count: 0, sum: 0, last: null, receipts: [] } }))
    return rows.sort((a, b) => String(b.stats.last ?? '').localeCompare(String(a.stats.last ?? '')) || customerName(a).localeCompare(customerName(b), 'uk'))
    // scopeIds — з networkId і netIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, purchases, networkId, netIds])

  const trimmed = query.trim()
  const shown = list.filter((c) => {
    if (filter === 'bonus' && !(c.bonus > 0)) return false
    if (filter === 'sleeping' && !(c.stats.last && now - Date.parse(c.stats.last) > 60 * DAY)) return false
    if (filter === 'never' && c.stats.count > 0) return false
    return !trimmed || smartMatch(trimmed, [customerName(c), c.phone, phoneLabel(c.phone), c.note])
  })

  if (!allowed.length) return <Navigate to="/" replace />

  const editable = allowed.filter(canEditCustomers)
  const target = networkId === ALL ? (editable.length === 1 ? editable[0] : null) : editable.find((n) => n.id === networkId)
  const selected = list.find((c) => c.id === selectedId) ?? null
  const selectedNet = selected ? allowed.find((n) => n.id === selected.networkId) : null
  const canEdit = selected ? canEditCustomers(selectedNet) : false
  const totalBonus = shown.reduce((acc, c) => acc + (c.bonus ?? 0), 0)

  const exportAll = async () => {
    setBusy(true)
    try {
      const net = networkId === ALL ? null : allowed.find((n) => n.id === networkId)
      await exportCustomersXlsx(shown, net ? `Покупці ${net.name}` : 'Покупці EBox')
    } catch {
      showNotice({ title: 'Не вдалося вивантажити', text: 'Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !target) return
    setBusy(true)
    try {
      const parsed = await parseCustomersFile(file)
      setDialog({ kind: 'import', network: target, file: file.name, ...parsed })
    } catch {
      showNotice({ title: 'Не вдалося прочитати файл', text: 'Збережіть його як .xlsx і спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={selected ? customerTitle(selected) : ''}
          footer={
            selected &&
            canEdit && (
              <div className="flex items-center justify-end gap-4">
                <ConfirmDeleteButton
                  iconOnly
                  look="panelIcon"
                  label="Видалити покупця"
                  className="mr-auto"
                  title={`Видалити покупця «${customerTitle(selected)}»?`}
                  description="Покупець і його бонуси зникнуть. Чеки з ним лишаться. Цю дію не можна скасувати."
                  errorMessage="Не вдалося видалити покупця. Спробуйте ще раз."
                  onDelete={() => deleteCustomer(selected.id)}
                  onDeleted={() => setSelectedId(null)}
                />
                <PanelIconButton label="Бонуси" icon={Gift} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'bonus', customer: selected })} />
                <PanelIconButton label="Змінити" icon={Pencil} variant="default" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'edit', customer: selected })} />
              </div>
            )
          }
        >
          {selected && <CustomerDetails customer={selected} network={selectedNet} networks={allowed} />}
        </SidePanel>
      }
    >
      <PageHeader title="Покупці" />
      <div className="flex flex-wrap items-center gap-4">
        <SearchField value={query} onChange={setQuery} placeholder="Ім’я, телефон або примітка" label="Пошук покупця" className="flex min-w-64 flex-1 items-center gap-2" />
        {allowed.length > 1 && (
          <Select value={networkId} onValueChange={setNetworkId}>
            <SelectTrigger aria-label="Бізнес" className="w-60 max-sm:w-full">
              <SelectValue>{networkId === ALL ? 'Усі бізнеси' : allowed.find((n) => n.id === networkId)?.name}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-80">
              <SelectItem value={ALL} className="min-h-10">
                Усі бізнеси
              </SelectItem>
              {allowed.map((n) => (
                <SelectItem key={n.id} value={n.id} className="min-h-10">
                  {n.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
                Excel
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuItem className="min-h-10" disabled={!shown.length} onSelect={exportAll}>
                <Download aria-hidden="true" />
                Вивантажити в Excel
              </DropdownMenuItem>
              {editable.length > 0 && (
                <DropdownMenuItem className="min-h-10" disabled={!target} onSelect={() => fileRef.current?.click()}>
                  <Upload aria-hidden="true" />
                  {target ? 'Завантажити з Excel' : 'Завантажити — спершу виберіть бізнес'}
                </DropdownMenuItem>
              )}
              {editable.length > 0 && (
                <DropdownMenuItem className="min-h-10" onSelect={() => exportCustomersTemplate()}>
                  <FileDown aria-hidden="true" />
                  Шаблон для заповнення
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={pickFile} />
          {editable.length > 0 && (
            <Button type="button" disabled={!target} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'add', network: target })}>
              <UserPlus aria-hidden="true" />
              Додати покупця
            </Button>
          )}
        </div>
      </div>
      <PillRow label="Покупці">
        {FILTERS.map((f) => (
          <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </Pill>
        ))}
      </PillRow>
      {shown.length > 0 && (
        <p className="text-sm text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{shown.length} покуп.</span> · бонусів на рахунках {formatBonus(totalBonus)}
        </p>
      )}

      <div className={TABLE_FRAME}>
        <Table className="[&_td]:px-4 [&_th]:px-4">
          <TableHeader>
            <TableRow>
              <TableHead>Покупець</TableHead>
              <TableHead className="@max-[34rem]:hidden">Телефон</TableHead>
              <TableHead className="text-right">Бонуси</TableHead>
              <TableHead className="text-right @max-[40rem]:hidden">Покупок</TableHead>
              <TableHead className="text-right @max-[48rem]:hidden">Сума покупок</TableHead>
              <TableHead className="@max-[56rem]:hidden">Остання покупка</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={6} icon={Users} title={list.length === 0 ? 'Покупців поки немає' : 'Нічого не знайдено'}>
                {list.length === 0 && target && (
                  <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
                    <Upload aria-hidden="true" />
                    Завантажити з Excel
                  </Button>
                )}
              </EmptyTableRow>
            ) : (
              shown.map((c) => (
                <TableRow
                  key={c.id}
                  tabIndex={0}
                  aria-label={`${customerTitle(c)} — показати`}
                  data-state={c.id === selectedId ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(c.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelectedId(c.id))}
                >
                  <TableCell>
                    <span className="flex flex-col gap-1">
                      <span className="font-medium">{customerName(c) || '—'}</span>
                      {/* вузько (телефон): номер під ім’ям, стовпця «Телефон» немає */}
                      <span className="text-xs text-muted-foreground tabular-nums @min-[34rem]:hidden">{phoneLabel(c.phone)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums @max-[34rem]:hidden">{phoneLabel(c.phone)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatBonus(c.bonus)}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[40rem]:hidden">{c.stats.count || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[48rem]:hidden">{c.stats.count ? formatUah(c.stats.sum) : '—'}</TableCell>
                  <TableCell className="tabular-nums @max-[56rem]:hidden">{c.stats.last ? dateFormat.format(new Date(c.stats.last)) : '—'}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <CustomerDialog
        open={dialog?.kind === 'add' || dialog?.kind === 'edit'}
        customer={dialog?.kind === 'edit' ? dialog.customer : null}
        network={dialog?.network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(c) => setSelectedId(c.id)}
      />
      <BonusDialog open={dialog?.kind === 'bonus'} customer={dialog?.customer} onOpenChange={(open) => !open && setDialog(null)} />
      <ImportDialog data={dialog?.kind === 'import' ? dialog : null} onOpenChange={(open) => !open && setDialog(null)} />
    </StoreLayout>
  )
}

/** Права панель: бонуси й покупки → дані → останні ручні бонуси → останні покупки. */
function CustomerDetails({ customer, network, networks }) {
  const { stats } = customer
  const storeName = (id) => networks.flatMap((n) => n.stores).find((s) => s.id === id)?.name ?? '—'
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="surface flex flex-col gap-1.5 rounded-2xl p-4">
          <span className="text-xs text-muted-foreground">Бонуси</span>
          <span className="text-2xl font-semibold tabular-nums">{formatBonus(customer.bonus)}</span>
        </div>
        <div className="surface flex flex-col gap-1.5 rounded-2xl p-4">
          <span className="text-xs text-muted-foreground">Покупок</span>
          <span className="text-2xl font-semibold tabular-nums">{stats.count}</span>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Телефон</dt>
        <dd className="tabular-nums">{phoneLabel(customer.phone)}</dd>
        {networks.length > 1 && (
          <>
            <dt className="text-muted-foreground">Бізнес</dt>
            <dd>{network?.name ?? '—'}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Сума покупок</dt>
        <dd className="tabular-nums">{formatUah(stats.sum)}</dd>
        {stats.count > 0 && (
          <>
            <dt className="text-muted-foreground">Середній чек</dt>
            <dd className="tabular-nums">{formatUah(Math.round((stats.sum / stats.count) * 100) / 100)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Покупець з</dt>
        <dd className="tabular-nums">{customer.createdAt ? dateFormat.format(new Date(customer.createdAt)) : '—'}</dd>
        {customer.note && (
          <>
            <dt className="text-muted-foreground">Примітка</dt>
            <dd className="break-words">{customer.note}</dd>
          </>
        )}
        {customer.adjust && (
          <>
            <dt className="text-muted-foreground">Бонуси вручну</dt>
            <dd>
              {customer.adjust.amount > 0 ? '+' : '−'}
              {formatBonus(Math.abs(customer.adjust.amount))} · {customer.adjust.byName}, {dateFormat.format(new Date(customer.adjust.at))}
              {customer.adjust.note ? ` (${customer.adjust.note})` : ''}
            </dd>
          </>
        )}
      </dl>
      {stats.receipts.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Покупки</h3>
          <ListBox as="ul">
            {stats.receipts.slice(0, PURCHASES_SHOWN).map((r) => (
              <li key={r.id} className="flex min-h-10 items-center justify-between gap-4 px-4 py-2">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-sm">
                    {r.sale ? 'Чек' : 'Повернення'} №{r.number} · {storeName(r.storeId)}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {dateFormat.format(new Date(r.at))}, {timeFormat.format(new Date(r.at))}
                    {r.bonus?.accrued > 0 && ` · +${formatBonus(r.bonus.accrued)} бонусів`}
                    {r.bonus?.spent > 0 && ` · −${formatBonus(r.bonus.spent)} бонусів`}
                  </span>
                </span>
                <span className={cn('shrink-0 text-sm font-medium tabular-nums', !r.sale && 'text-destructive')}>
                  {r.sale ? '' : '−'}
                  {formatUah(r.total)}
                </span>
              </li>
            ))}
          </ListBox>
        </section>
      )}
    </>
  )
}

/** Вікно «Новий покупець» / «Зміна покупця»: телефон → ім’я і прізвище → примітка. */
function CustomerDialog({ open, customer, network, onOpenChange, onSaved }) {
  const id = useId()
  const [form, setForm] = useState({ phone: '', firstName: '', lastName: '', note: '' })
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm({ phone: customer?.phone ?? '', firstName: customer?.firstName ?? '', lastName: customer?.lastName ?? '', note: customer?.note ?? '' })
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = (event) => {
    event.preventDefault()
    try {
      const saved = customer ? updateCustomer(customer.id, form) : addCustomer(network.id, form)
      showNotice({ title: customer ? 'Збережено' : 'Покупця додано' })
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
          <DialogTitle>{customer ? 'Зміна покупця' : 'Новий покупець'}</DialogTitle>
          <DialogDescription className="sr-only">Телефон, ім’я і примітка покупця</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-phone`}>Номер телефону</Label>
            <PhoneInput id={`${id}-phone`} value={form.phone} invalid={Boolean(errors.phone)} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />
            {errors.phone && (
              <p role="alert" className="text-sm text-destructive">
                {errors.phone}
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
            <FormField id={`${id}-first`} label="Ім’я" error={errors.firstName}>
              {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} autoComplete="off" />}
            </FormField>
            <FormField id={`${id}-last`} label="Прізвище" optional>
              {(p) => <Input {...p} value={form.lastName} onChange={set('lastName')} autoComplete="off" />}
            </FormField>
          </div>
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note} onChange={set('note')} autoComplete="off" placeholder="Напр. постійна покупниця, знижка 5%" />}
          </FormField>
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {customer ? 'Зберегти' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Вікно «Бонуси покупця»: «Нарахувати / Списати» → кількість → за що → новий залишок. */
function BonusDialog({ open, customer, onOpenChange }) {
  const id = useId()
  const [mode, setMode] = useState('add')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setMode('add')
      setAmount('')
      setNote('')
      setError('')
    }
  }
  const value = Number(String(amount).replace(',', '.')) || 0
  const balance = Math.round(((customer?.bonus ?? 0) + (mode === 'add' ? value : -value)) * 100) / 100

  const submit = (event) => {
    event.preventDefault()
    try {
      adjustBonus(customer.id, mode === 'add' ? value : -value, note)
      showNotice({ title: 'Бонуси змінено' })
      onOpenChange(false)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Бонуси покупця</DialogTitle>
          <DialogDescription>{customer ? `${customerTitle(customer)}: зараз ${formatBonus(customer.bonus)}. Зміна буде в журналі дій.` : ''}</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <Segmented
            label="Що зробити"
            options={[
              { value: 'add', label: 'Нарахувати' },
              { value: 'spend', label: 'Списати' },
            ]}
            value={mode}
            onChange={setMode}
          />
          <FormField id={`${id}-amount`} label="Скільки бонусів" error={error}>
            {(p) => <Input {...p} inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} autoComplete="off" />}
          </FormField>
          <FormField id={`${id}-note`} label="За що" optional>
            {(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" placeholder="Напр. день народження" />}
          </FormField>
          {value > 0 && (
            <p className="text-sm text-muted-foreground tabular-nums">
              Буде: <span className={cn('font-medium', balance < 0 ? 'text-destructive' : 'text-foreground')}>{formatBonus(balance)}</span>
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`} disabled={!(value > 0)}>
            {mode === 'add' ? 'Нарахувати' : 'Списати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Вікно перевірки файлу: скільки рядків → «Завантажити» → нових / оновлено / помилки. */
function ImportDialog({ data, onOpenChange }) {
  const [result, setResult] = useState(null)
  const [wasData, setWasData] = useState(null)
  if (data !== wasData) {
    setWasData(data)
    setResult(null)
  }
  const rows = data?.rows ?? []
  const run = () => setResult(importCustomers(data.network.id, rows))
  return (
    <Dialog open={Boolean(data)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Завантаження покупців</DialogTitle>
          <DialogDescription>{data ? `«${data.file}» → ${data.network.name}` : ''}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-sm">
          {data?.error ? (
            <p role="alert" className="text-destructive">
              {data.error}
            </p>
          ) : result ? (
            <>
              <p>
                Нових: <span className="font-medium tabular-nums">{result.added}</span> · оновлено: <span className="font-medium tabular-nums">{result.updated}</span>
              </p>
              {result.errors.length > 0 && (
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-muted-foreground">
                  {result.errors.map((e) => (
                    <li key={e.row}>
                      Рядок {e.row}: {e.message}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p>
              Рядків із телефоном: <span className="font-medium tabular-nums">{rows.length}</span>. Нові покупці додадуться з бонусами з файлу, у тих, хто вже є, —
              оновляться ім’я і примітка.
            </p>
          )}
        </div>
        <DialogFooter>
          {result || data?.error ? (
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Готово
            </Button>
          ) : (
            <Button type="button" disabled={!rows.length} onClick={run}>
              <Upload aria-hidden="true" />
              Завантажити
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default CustomersPage
