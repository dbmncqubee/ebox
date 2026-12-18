import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { Banknote, ChevronDown, Download, FileDown, FileSpreadsheet, Loader2, Pencil, Upload, UserPlus, Users } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { PhoneRows, RowInitials } from '@/components/phone-rows'
import { useSidebar } from '@/components/ui/sidebar'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { FormBox, ListBox, SwitchRow } from '@/components/list-box'
import { Segmented } from '@/components/segmented'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { buyerName } from '@/components/store/buyer-field'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { addCustomerPayment, canTakeCustomerPay, CUSTOMER_KINDS, CUSTOMER_PAY_METHODS, customerLedgers, isPartner, pricesText, SALE_PRICE_MODES, saleTotal, todayKey, wholesaleOf } from '@/lib/customer-debts'
import { PANEL_DL, PANEL_HEADING, PANEL_LIST, PANEL_STATS } from '@/components/panel-styles'
import { PageHeader, PHONE_HIDE, TOOLBAR, TOOLBAR_ACTIONS, TOOLBAR_SEARCH } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { PhoneInput } from '@/components/phone-input'
import { Pill, PillRow } from '@/components/pill'
import { formatBonus } from '@/components/store/customer-field'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCustomerMoney, useCustomers } from '@/hooks/use-customers'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useNetwork } from '@/hooks/use-networks'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import { addCustomer, canCreateCustomers, canEditCustomers, canSeeCustomers, customerDiscountOf, customerName, deleteCustomer, importCustomers, phoneLabel, updateCustomer } from '@/lib/customers'
import { customersTemplate, customerTitle, exportCustomersXlsx, parseCustomersFile } from '@/lib/customers-excel'
import { TemplatePreview } from '@/components/template-preview'
import { placeName } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { compileQuery, searchText, tokensOf } from '@/lib/smart-search'
import { useVirtualRows, VirtualSpacer } from '@/components/virtual-rows'
import { ukCollator } from '@/hooks/use-products'
import { useUrlQuery } from '@/hooks/use-url-action'
import { cn } from '@/lib/utils'

const pctText = (v) => String(v).replace('.', ',')
const DAY = 24 * 60 * 60 * 1000
const PURCHASES_SHOWN = 20

const FILTERS = [
  { value: 'all', label: 'Усі' },
  // партнери (ФОП, компанії з договором) і їхні борги — лише коли в мережі вже є партнери чи борги
  { value: 'partners', label: 'Партнери', wholesale: true },
  { value: 'owe', label: 'Винні нам', wholesale: true },
  { value: 'overdue', label: 'Прострочено', wholesale: true },
  { value: 'bonus', label: 'З бонусами' },
  { value: 'discount', label: 'Зі знижкою' },
  { value: 'sleeping', label: 'Не купували 60 днів' },
  { value: 'never', label: 'Без покупок' },
]


/**
 * Покупки кожного покупця з чеків (відкриті й закриті зміни): Map(customerId → { count, sum, bonusAccrued, bonusSpent, last, receipts }).
 * Продаж — + до суми й кількості, повернення — − від суми.
 */
// текст для пошуку — раз на об’єкт покупця (змінили покупця — новий об’єкт, новий текст); рядок списку → його покупець
const customerTexts = new WeakMap()
const rowCustomer = new WeakMap()
function customerText(c) {
  let text = customerTexts.get(c)
  if (text === undefined) {
    text = searchText([customerName(c), c.legalName, c.taxId, c.phone, phoneLabel(c.phone), c.email, c.note])
    customerTexts.set(c, text)
  }
  return text
}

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
 * «Покупці» (пункт лівої панелі): покупці мереж, їхні бонуси й покупки.
 * Сторінка — В КОЖНІЙ мережі й окремому магазині (/networks/:id/customers; ліва панель: мережа → «Покупці», окремий
 * магазин → «Продажі» → «Покупці»): база покупців своя в кожного бізнесу (lib/customers networkId).
 * Рядок інструментів: пошук (ім’я, телефон, примітка) → «Excel» → «Додати покупця».
 * «Пігулки»: Усі · З бонусами · Зі знижкою · Не купували 60 днів · Без покупок.
 * Таблиця: Покупець · Телефон · Знижка · Бонуси · Покупок · Сума покупок · Остання покупка (нові зверху).
 * Рядок відкриває праву панель: бонуси й покупки → дані (зокрема «Знижка покупця») → останні покупки; знизу «Видалити» · «Змінити».
 * Бонуси вручну НЕ змінюються (рішення власника 2026-11-18) — лише продажі й повернення.
 * Змінювати (і задавати знижку покупця) — власник і правило магазину «Змінювати й видаляти покупців, задавати їм знижку».
 */
export function CustomersPage() {
  const { isMobile } = useSidebar()
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  // список мереж — лише ця (назви магазинів у «Покупках»)
  const allowed = useMemo(() => (network && canSeeCustomers(network) ? [network] : []), [network])
  const customers = useCustomers()
  const purchases = usePurchases()
  // борги за видатковими накладними (lib/customer-debts)
  const stockDocs = useStockDocs()
  const customerMoney = useCustomerMoney()
  const ledgers = useMemo(() => customerLedgers(networkId, stockDocs, customerMoney), [networkId, stockDocs, customerMoney])
  const wholesale = ledgers.size > 0 || customers.some((c) => c.networkId === networkId && isPartner(c))
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  // покупець з пошуку Ctrl+K (?q=…)
  useUrlQuery(setQuery)
  const [selectedId, setSelectedId] = useState(null)
  const [dialog, setDialog] = useState(null) // { kind: 'edit' | 'add' | 'import', ... }
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)
  const [templateOpen, setTemplateOpen] = useState(false)

  useEffect(() => {
    document.title = network ? `Покупці · ${placeName(network)} — EBox` : 'Покупці — EBox'
  }, [network])

  const list = useMemo(() => {
    const rows = customers
      .filter((c) => c.networkId === networkId)
      .map((c) => {
        const row = { ...c, stats: purchases.get(c.id) ?? { count: 0, sum: 0, last: null, receipts: [] }, debt: ledgers.get(c.id) ?? null }
        rowCustomer.set(row, c)
        return row
      })
    return rows.sort((a, b) => String(b.stats.last ?? '').localeCompare(String(a.stats.last ?? '')) || ukCollator.compare(customerName(a), customerName(b)))
  }, [customers, purchases, networkId, ledgers])

  // пошук — відкладено (useDeferredValue): поле відповідає одразу, список фільтрується за ним
  const searchQuery = useDeferredValue(query)
  const trimmed = searchQuery.trim()
  // «давно не купували» рахується від сьогодні: новий день — перерахувати
  const today = new Date().toDateString()
  const shown = useMemo(() => {
    const now = Date.now()
    // запит розбираємо раз, текст покупця — з кешу
    const test = trimmed && tokensOf(trimmed).length ? compileQuery(trimmed) : null
    return list.filter((c) => {
      if (filter === 'partners' && !isPartner(c)) return false
      if (filter === 'owe' && !(c.debt?.debt > 0)) return false
      if (filter === 'overdue' && !(c.debt?.overdue > 0)) return false
      if (filter === 'bonus' && !(c.bonus > 0)) return false
      if (filter === 'discount' && !customerDiscountOf(c)) return false
      if (filter === 'sleeping' && !(c.stats.last && now - Date.parse(c.stats.last) > 60 * DAY)) return false
      if (filter === 'never' && c.stats.count > 0) return false
      return !test || test(customerText(rowCustomer.get(c) ?? c))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, filter, trimmed, today])

  // ↑ / ↓ — попередній / наступний покупець (права панель — за ним)
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((c) => c.id), selectedId, onSelect: setSelectedId, frameRef })
  // тисячі покупців — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const selectedIndex = selectedId ? shown.findIndex((c) => c.id === selectedId) : -1
  const virtual = useVirtualRows({ items: shown, count: shown.length, scrollRef: frameRef, keyOf: (i) => shown[i].id, scrollTo: selectedIndex })
  if (!allowed.length) return <Navigate to="/" replace />

  const editable = allowed.filter(canEditCustomers)
  const target = editable[0] ?? null
  // «Додати покупця» — і з правилом «Створювати нових покупців» (як на касі й на сервері); імпорт з Excel — лише «Змінювати…»
  const creatable = allowed.filter(canCreateCustomers)
  const addTarget = creatable[0] ?? null
  const selected = list.find((c) => c.id === selectedId) ?? null
  const selectedNet = selected ? allowed.find((n) => n.id === selected.networkId) : null
  const canEdit = selected ? canEditCustomers(selectedNet) : false
  const canPay = Boolean(selected && selected.debt?.debt > 0 && canTakeCustomerPay(selectedNet))
  const cols = wholesale ? 8 : 7

  const exportAll = async () => {
    setBusy(true)
    try {
      await exportCustomersXlsx(shown, `Покупці ${placeName(network)}`)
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
          title={selected ? (selected.legalName || customerTitle(selected)) : ''}
          footer={
            selected &&
            (canEdit || canPay) && (
              <div className="flex items-center justify-end gap-3">
                {canEdit && (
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
                )}
                {canEdit && <PanelIconButton label="Змінити" icon={Pencil} variant={canPay ? undefined : 'default'} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'edit', customer: selected, network: selectedNet })} />}
                {/* борг за накладними — прийняти оплату (власник 2026-12-18, варіант Б) */}
                {canPay && (
                  <Button type="button" className="flex-1" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'pay', customer: selected, network: selectedNet })}>
                    <Banknote aria-hidden="true" />
                    Прийняти оплату
                  </Button>
                )}
              </div>
            )
          }
        >
          {selected && <CustomerDetails customer={selected} networks={allowed} />}
        </SidePanel>
      }
    >
      <PageHeader title="Покупці" />
      <div className={TOOLBAR}>
        <SearchField value={query} onChange={setQuery} placeholder={wholesale ? 'Ім’я, назва, телефон або код' : 'Ім’я, телефон або примітка'} label="Пошук покупця" className={TOOLBAR_SEARCH} />
        <div className={TOOLBAR_ACTIONS}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
                Excel
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuItem disabled={!shown.length} onSelect={exportAll}>
                <Download aria-hidden="true" />
                Вивантажити в Excel
              </DropdownMenuItem>
              {editable.length > 0 && (
                <DropdownMenuItem disabled={!target} onSelect={() => fileRef.current?.click()}>
                  <Upload aria-hidden="true" />
                  Завантажити з Excel
                </DropdownMenuItem>
              )}
              {editable.length > 0 && (
                <DropdownMenuItem onSelect={() => setTemplateOpen(true)}>
                  <FileDown aria-hidden="true" />
                  Шаблон для заповнення
                </DropdownMenuItem>
              )}
              {editable.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="h-auto py-1 whitespace-normal">Підходять і файли з Poster, Checkbox, 1С — з бонусами для нових покупців</DropdownMenuLabel>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={pickFile} />
          {/* шаблон — спершу на весь екран (як має бути), звідти «Завантажити шаблон» */}
          <TemplatePreview
            template={customersTemplate()}
            what="покупець"
            doneText="Заповніть його в Excel і натисніть «Завантажити з Excel»."
            open={templateOpen}
            onOpenChange={setTemplateOpen}
          />
          {creatable.length > 0 && (
            <Button type="button" disabled={!addTarget} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'add', network: addTarget })}>
              <UserPlus aria-hidden="true" />
              Додати<span className={PHONE_HIDE}> покупця</span>
            </Button>
          )}
        </div>
      </div>
      <PillRow label="Покупці">
        {FILTERS.filter((f) => !f.wholesale || wholesale).map((f) => (
          <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </Pill>
        ))}
      </PillRow>

      {/* телефон — рядками-картками, як усі списки (власник 2026-12-18, варіант А) */}
      {isMobile ? (
        shown.length === 0 ? (
          <EmptyState icon={Users} title={list.length === 0 ? 'Покупців поки немає' : 'Нічого не знайдено'}>
            {list.length === 0 && target && (
              <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
                <Upload aria-hidden="true" />
                Завантажити з Excel
              </Button>
            )}
          </EmptyState>
        ) : (
          <PhoneRows
            items={shown}
            label="Покупці"
            keyOf={(c) => c.id}
            row={(c) => ({
              lead: <RowInitials name={buyerName(c)} />,
              title: buyerName(c) || '—',
              sub: [phoneLabel(c.phone), customerDiscountOf(c) ? `знижка ${pctText(customerDiscountOf(c))}%` : '', c.stats.last ? `остання ${dateFormat.format(new Date(c.stats.last))}` : ''].filter(Boolean).join(' · '),
              value: c.debt?.debt > 0 ? formatUah(c.debt.debt) : c.stats.count ? formatUah(c.stats.sum) : null,
              valueSub: c.debt?.debt > 0 ? (c.debt.overdue > 0 ? 'прострочено' : 'борг') : `бонуси ${formatBonus(c.bonus)}`,
              label: `${customerTitle(c)} — показати`,
              selected: c.id === selectedId,
              onClick: () => setSelectedId(c.id),
            })}
          />
        )
      ) : (
      <div ref={frameRef} className={`${TABLE_FRAME} rows-clip`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Покупець</TableHead>
              <TableHead className="@max-[34rem]:hidden">Телефон</TableHead>
              {wholesale && <TableHead className="text-right">Борг</TableHead>}
              <TableHead className="text-right @max-[30rem]:hidden">Знижка</TableHead>
              <TableHead className="text-right">Бонуси</TableHead>
              <TableHead className="text-right @max-[44rem]:hidden">Покупок</TableHead>
              <TableHead className="text-right @max-[54rem]:hidden">Сума покупок</TableHead>
              <TableHead className="@max-[60rem]:hidden">Остання покупка</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={cols} icon={Users} title={list.length === 0 ? 'Покупців поки немає' : 'Нічого не знайдено'}>
                {list.length === 0 && target && (
                  <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
                    <Upload aria-hidden="true" />
                    Завантажити з Excel
                  </Button>
                )}
              </EmptyTableRow>
            ) : (
              <>
              <VirtualSpacer height={virtual.top} colSpan={cols} />
              {virtual.rows.map(({ index }) => {
                const c = shown[index]
                return (
                <TableRow
                  key={c.id}
                  ref={virtual.virtualizer.measureElement}
                  data-index={index}
                  data-row-id={c.id}
                  tabIndex={0}
                  aria-label={`${customerTitle(c)} — показати`}
                  data-state={c.id === selectedId ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(c.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelectedId(c.id))}
                >
                  {/* довге ім’я — на другий рядок, а не за край */}
                  <TableCell className="min-w-36 whitespace-normal">
                    <span className="flex flex-col gap-1">
                      <span className="font-medium [overflow-wrap:anywhere]">{buyerName(c) || '—'}</span>
                      {/* вузько (телефон): номер під ім’ям, стовпця «Телефон» немає */}
                      <span className="text-xs text-muted-foreground tabular-nums @min-[34rem]:hidden">{phoneLabel(c.phone)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums @max-[34rem]:hidden">{phoneLabel(c.phone)}</TableCell>
                  {wholesale && (
                    <TableCell className={cn('text-right tabular-nums', c.debt?.overdue > 0 && 'font-medium text-destructive')}>{c.debt?.debt > 0 ? formatUah(c.debt.debt) : '—'}</TableCell>
                  )}
                  <TableCell className="text-right tabular-nums @max-[30rem]:hidden">{customerDiscountOf(c) ? `${pctText(customerDiscountOf(c))}%` : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatBonus(c.bonus)}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[44rem]:hidden">{c.stats.count || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums @max-[54rem]:hidden">{c.stats.count ? formatUah(c.stats.sum) : '—'}</TableCell>
                  <TableCell className="tabular-nums @max-[60rem]:hidden">{c.stats.last ? dateFormat.format(new Date(c.stats.last)) : '—'}</TableCell>
                </TableRow>
                )
              })}
              <VirtualSpacer height={virtual.bottom} colSpan={cols} />
              </>
            )}
          </TableBody>
        </Table>
      </div>
      )}

      <CustomerDialog
        open={dialog?.kind === 'add' || dialog?.kind === 'edit'}
        customer={dialog?.kind === 'edit' ? dialog.customer : null}
        network={dialog?.network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(c) => setSelectedId(c.id)}
      />
      <ImportDialog data={dialog?.kind === 'import' ? dialog : null} onOpenChange={(open) => !open && setDialog(null)} />
      <PayDialog
        open={dialog?.kind === 'pay'}
        customer={dialog?.kind === 'pay' ? (list.find((c) => c.id === dialog.customer.id) ?? dialog.customer) : null}
        network={dialog?.network}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </StoreLayout>
  )
}

/** Права панель: бонуси й покупки → дані → останні ручні бонуси → останні покупки. */
function CustomerDetails({ customer, networks }) {
  const { stats, debt: ledger } = customer
  const storeName = (id) => networks.flatMap((n) => [...n.stores, ...(n.warehouses ?? [])]).find((s) => s.id === id)?.name ?? '—'
  const terms = wholesaleOf(customer)
  const partner = isPartner(customer)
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
      {/* партнер (власник 2026-12-18): головне — борг за накладними, далі реквізити й умови; покупець — бонуси й покупки */}
      {partner ? (
        <>
          <div className={PANEL_STATS}>
            <div className="flex flex-col gap-1.5">
              <span className="text-small text-muted-foreground">Борг</span>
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
            {row(customer.taxId?.length === 8 ? 'ЄДРПОУ' : 'РНОКПП', customer.taxId, 'tabular-nums')}
            {row('Адреса', customer.address, 'break-words')}
            {row('Телефон', phoneLabel(customer.phone), 'tabular-nums')}
            {row('Контактна особа', [customer.firstName, customer.lastName].filter(Boolean).join(' '), 'break-words')}
            {row('Пошта', customer.email, 'break-all')}
            {row('Ціни', pricesText(terms))}
            {row('У борг', creditText)}
            {row('Примітка', customer.note, 'break-words')}
            {row('Партнер з', customer.createdAt ? dateFormat.format(new Date(customer.createdAt)) : '—', 'tabular-nums')}
          </dl>
        </>
      ) : (
      <>
      {/* стиль сайту (варіант «А»): головні числа в ряд, лінія під ними; дані — рядками */}
      <div className={PANEL_STATS}>
        <div className="flex flex-col gap-1.5">
          <span className="text-small text-muted-foreground">Бонуси</span>
          <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatBonus(customer.bonus)}</span>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-right">
          <span className="text-small text-muted-foreground">Покупок</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">{stats.count}</span>
        </div>
      </div>
      <dl className={PANEL_DL}>
        <dt className="text-muted-foreground">Телефон</dt>
        <dd className="tabular-nums">{phoneLabel(customer.phone)}</dd>
        {/* пошта покупця */}
        {customer.email && (
          <>
            <dt className="text-muted-foreground">Пошта</dt>
            <dd className="break-all">{customer.email}</dd>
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
        <dt className="text-muted-foreground">Знижка покупця</dt>
        <dd className="tabular-nums">{customerDiscountOf(customer) ? `${pctText(customerDiscountOf(customer))}% на всі товари` : 'немає'}</dd>
      </dl>
      </>
      )}
      {ledger?.history.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Накладні й оплати</h3>
          <ListBox as="ul" className={PANEL_LIST}>
            {ledger.history.slice(0, PURCHASES_SHOWN).map((h) => (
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
      {stats.receipts.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Покупки</h3>
          <ListBox as="ul" className={PANEL_LIST}>
            {stats.receipts.slice(0, PURCHASES_SHOWN).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-2">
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

/** Умови продажу оптом → поля вікна (числа рядками, з комою). */
function termsForm(customer) {
  const t = wholesaleOf(customer)
  return { prices: t.prices, discount: t.discount ? pctText(t.discount) : '', credit: t.credit, limit: t.limit ? pctText(t.limit) : '', days: String(t.days), stop: t.stop }
}

/** Вікно «Прийняти оплату»: сума (спершу весь борг) → чим платять → дата → коментар. Оплата закриває найстаріші накладні. */
function PayDialog({ open, customer, network, onOpenChange }) {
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
      addCustomerPayment(network.id, customer, { amount: value, method, date, note })
      const left = Math.round(((ledger?.debt ?? 0) - value) * 100) / 100
      showNotice({ title: 'Оплату прийнято', text: left > 0 ? `Борг «${buyerName(customer)}» — ${formatUah(left)}.` : `«${buyerName(customer)}» нічого не винні.` })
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
 * Вікно «Новий покупець» / «Зміна покупця». Угорі тип (власник 2026-12-18): «Покупець» — телефон → ім’я і прізвище → пошта →
 * знижка → примітка; «Партнер» (ФОП, компанія з договором) — код → назва → адреса → телефон → контактна особа → пошта → ціни
 * накладної (одна знижка) і борг → примітка.
 */
function CustomerDialog({ open, customer, network, onOpenChange, onSaved }) {
  const id = useId()
  const [form, setForm] = useState({ kind: 'buyer', phone: '', firstName: '', lastName: '', email: '', note: '', discount: '', taxId: '', legalName: '', address: '', w: termsForm(null) })
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm({ kind: isPartner(customer) ? 'partner' : 'buyer', phone: customer?.phone ?? '', firstName: customer?.firstName ?? '', lastName: customer?.lastName ?? '', email: customer?.email ?? '', note: customer?.note ?? '', discount: customerDiscountOf(customer) ? pctText(customerDiscountOf(customer)) : '', taxId: customer?.taxId ?? '', legalName: customer?.legalName ?? '', address: customer?.address ?? '', w: termsForm(customer) })
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const setW = (patch) => setForm((f) => ({ ...f, w: { ...f.w, ...patch } }))
  const editTerms = canEditCustomers(network)
  const partner = form.kind === 'partner'

  const submit = (event) => {
    event.preventDefault()
    try {
      const { w, ...fields } = form
      const data = { ...fields, wholesale: editTerms && partner ? { ...w, limit: w.credit ? w.limit : '0' } : undefined }
      const saved = customer ? updateCustomer(customer.id, data) : addCustomer(network.id, data)
      showNotice({ title: customer ? 'Збережено' : partner ? 'Партнера додано' : 'Покупця додано' })
      onSaved?.(saved)
      onOpenChange(false)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{customer ? (partner ? 'Зміна партнера' : 'Зміна покупця') : partner ? 'Новий партнер' : 'Новий покупець'}</DialogTitle>
          <DialogDescription className="sr-only">Телефон, ім’я і примітка покупця</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
          <Segmented label="Тип" showLabel options={CUSTOMER_KINDS} value={form.kind} onChange={(kind) => setForm((f) => ({ ...f, kind }))} />
          {partner && (
            <>
              <FormField id={`${id}-tax`} label="ЄДРПОУ або РНОКПП" optional error={errors.taxId} description="ЄДРПОУ — 8 цифр, РНОКПП — 10.">
                {(p) => <Input {...p} inputMode="numeric" value={form.taxId} onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value.replace(/\D/g, '').slice(0, 10) }))} autoComplete="off" />}
              </FormField>
              <FormField id={`${id}-legal`} label="Назва" error={errors.legalName}>
                {(p) => <Input {...p} value={form.legalName} onChange={set('legalName')} maxLength={200} autoComplete="off" placeholder="Напр. ФОП Коваль Петро Іванович" />}
              </FormField>
              <FormField id={`${id}-address`} label="Адреса" optional>
                {(p) => <Input {...p} value={form.address} onChange={set('address')} maxLength={200} autoComplete="off" placeholder="Місто, вулиця, будинок" />}
              </FormField>
            </>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-phone`} className={errors.phone ? 'text-destructive' : 'text-gs-1000'}>
              Номер телефону
            </Label>
            <PhoneInput id={`${id}-phone`} value={form.phone} invalid={Boolean(errors.phone)} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />
            {errors.phone && (
              <p role="alert" className="text-sm text-destructive">
                {errors.phone}
              </p>
            )}
          </div>
          {partner ? (
            <FormField id={`${id}-first`} label="Контактна особа" optional>
              {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} maxLength={60} autoComplete="off" placeholder="Напр. Петро, менеджер" />}
            </FormField>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
              <FormField id={`${id}-first`} label="Ім’я" error={errors.firstName}>
                {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} autoComplete="off" />}
              </FormField>
              <FormField id={`${id}-last`} label="Прізвище" optional>
                {(p) => <Input {...p} value={form.lastName} onChange={set('lastName')} autoComplete="off" />}
              </FormField>
            </div>
          )}
          {/* пошта — для е-чека (рішення власника 2026-12-02); прив’язується й сама, коли касир надсилає чек на пошту */}
          <FormField id={`${id}-email`} label="Пошта" optional error={errors.email}>
            {(p) => <Input {...p} type="email" inputMode="email" value={form.email} onChange={set('email')} autoComplete="off" placeholder="name@example.com" />}
          </FormField>
          {/* знижку покупцю задає лише той, хто змінює покупців (сервер інакше її відкидає); у партнера — одна, в його цінах */}
          {editTerms && !partner && (
            <FormField
              id={`${id}-discount`}
              label="Знижка покупця"
              optional
              error={errors.discount}
              description="На всі товари, щойно касир введе номер покупця. Може бути більшою за обмеження знижок магазину."
            >
              {(p) => (
                <AddonField>
                  <AddonInput {...p} inputMode="decimal" value={form.discount} onChange={(e) => setForm((f) => ({ ...f, discount: e.target.value.replace(/[^\d.,]/g, '') }))} autoComplete="off" placeholder="0" />
                  <AddonText>%</AddonText>
                </AddonField>
              )}
            </FormField>
          )}
          {/* ціни й борг партнера задає лише той, хто змінює покупців; накладна бере їх звідси */}
          {editTerms && partner && (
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
                          <AddonInput {...p} inputMode="decimal" value={form.w.limit} onChange={(e) => setW({ limit: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="0" />
                          <AddonText>₴</AddonText>
                        </AddonField>
                      )}
                    </FormField>
                    <FormField id={`${id}-days`} label="Відстрочка" error={errors.days} description="Скільки днів на оплату після накладної.">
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
            </FormBox>
          )}
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note} onChange={set('note')} autoComplete="off" placeholder={partner ? 'Напр. договір № 12 від 01.12.2026' : 'Напр. постійна покупниця'} />}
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
                {result.bonus > 0 && (
                  <>
                    {' '}
                    · перенесено бонусів: <span className="font-medium tabular-nums">{String(result.bonus).replace('.', ',')}</span>
                  </>
                )}
              </p>
              {result.bonusSkipped > 0 && (
                <p className="text-muted-foreground">У {result.bonusSkipped} покупців, що вже були, бонуси з файлу не змінено — їх дають лише покупки.</p>
              )}
              {result.errors.length > 0 && (
                <ul className="flex max-h-48 flex-col gap-3 overflow-y-auto text-muted-foreground">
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
              Рядків із телефоном: <span className="font-medium tabular-nums">{rows.length}</span>. Нові покупці додадуться разом із бонусами з файлу (перенесений
              залишок з іншої програми — запишеться в «Журнал дій»), у тих, хто вже є, — оновляться ім’я, знижка й примітка, а бонуси не зміняться.
            </p>
          )}
        </div>
        {/* після завантаження чи помилки кнопок немає — закриває × угорі */}
        {!result && !data?.error && (
          <DialogFooter>
            <Button type="button" disabled={!rows.length} onClick={run}>
              <Upload aria-hidden="true" />
              Завантажити
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
