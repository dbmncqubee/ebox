import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Banknote, Building2, HandCoins, PackagePlus, Pencil, Plus, Trash2, Truck, Undo2, Wallet } from 'lucide-react'

import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { PhoneRows } from '@/components/phone-rows'
import { useSidebar } from '@/components/ui/sidebar'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { FormField } from '@/components/form-field'
import { IconBox, ListBox } from '@/components/list-box'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'
import { PageHeader, PHONE_HIDE, TOOLBAR, TOOLBAR_ACTIONS, TOOLBAR_SEARCH } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { PhoneInput } from '@/components/phone-input'
import { PANEL_ACTIONS, PANEL_DL, PANEL_HEADING, PANEL_STATS } from '@/components/panel-styles'
import { Pill, PillRow } from '@/components/pill'
import { Segmented } from '@/components/segmented'
import { dateFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useUrlQuery } from '@/hooks/use-url-action'
import { useCustomerMoney, useCustomers } from '@/hooks/use-customers'
import { PartnerDetails, PartnerDialog, PartnerForm, PartnerPayDialog } from '@/components/counterparties/partner-parts'
import { buyerName } from '@/components/store/buyer-field'
import { canSeePartners, canTakeCustomerPay, customerLedgers, isPartner } from '@/lib/customer-debts'
import { useNetwork } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSupplierMoney, useSuppliers } from '@/hooks/use-suppliers'
import { canEditCustomers, customerName, deleteCustomer, isFullPhone, phoneDigits, phoneLabel } from '@/lib/customers'
import { currencyChoices, currencySymbol, formatAmount, formatUah, kindOf } from '@/lib/currencies'
import { kindOfLocation, placeName, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { toInputDate } from '@/lib/format'
import { locationStockPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { sumByCurrency } from '@/lib/stock-doc-print'
import { orderStatus } from '@/lib/stock-docs'
import {
  addSupplierMoney,
  canSuppliers,
  createSupplier,
  deleteSupplier,
  deleteSupplierMoney,
  nameKey,
  namesWithoutCard,
  PAY_METHODS,
  supplierLedgers,
  supplierProducts,
  updateSupplier,
} from '@/lib/suppliers'
import { quoted } from '@/lib/quote'
import { cn } from '@/lib/utils'

const ENTRIES_SHOWN = 30
const PRODUCTS_SHOWN = 15
const NO_PLACE = '__network' // оплата за всю мережу, не за точкою
const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'suppliers', label: 'Постачальники', supplier: true, partner: true },
  { value: 'buyers', label: 'Покупці', supplier: true, partner: true },
  { value: 'debt', label: 'Винні ми', supplier: true },
  { value: 'owe', label: 'Винні нам', partner: true },
  { value: 'orders', label: 'Очікуємо товар', supplier: true },
]
const ROLES = [
  { value: 'supplier', label: 'Постачальник' },
  { value: 'partner', label: 'Покупець' },
]
const METHOD = Object.fromEntries(PAY_METHODS.map((m) => [m.value, m.label.toLocaleLowerCase('uk')]))

/** Map(код → сума) словами; лише суми потрібного знака (sign 1 — борг, −1 — переплата). */
const sums = (map, currencies, sign = 0) =>
  sumByCurrency(
    [...map].filter(([, v]) => !sign || v * sign > 0).map(([currency, v]) => ({ amount: sign ? Math.abs(v) : v, currency })),
    currencies
  )
/** Точка з найбільшим боргом постачальнику ('' — боргів за точками немає). */
function placeOwing(supplier) {
  let best = ''
  let max = 0
  for (const [id, debt] of supplier?.ledger.byPlace ?? []) {
    const sum = Math.max(0, ...debt.values())
    if (id && sum > max) [best, max] = [id, sum]
  }
  return best
}
const owes = (ledger) => [...ledger.debt.values()].some((v) => v > 0)
const overpaid = (ledger) => [...ledger.debt.values()].some((v) => v < 0)

/**
 * «Контрагенти» (власник 2026-12-18: «Контрагенти давай так и сделаем», як у 1С): постачальники й покупці-підприємці (ФОП,
 * компанії — видаткові накладні) одним списком. Одна фірма з тим самим кодом (ЄДРПОУ / РНОКПП) чи назвою — один рядок з
 * обома ролями. Картки й гроші лишаються своїми: постачальник — ebox.mock.suppliers (правило мережі «Постачальники»),
 * покупець — ebox.mock.customers kind 'partner' (правила покупців / «Видаткові накладні»).
 * У мережі — «Уся мережа» чи точка (борг постачальнику — за точками, рішення власника 2026-11-24); пошук → «Додати контрагента»;
 * «пігулки» Усі · Постачальники · Покупці · Винні ми · Винні нам · Очікуємо товар (прострочене — червоним, переплата — сірим у «Винні ми»).
 * Таблиця: Контрагент · Телефон · Хто · Останній документ · Ми винні · Нам винні. Рядок — права панель; у фірми з обома
 * ролями вгорі «Постачальник | Покупець».
 */
export function CounterpartiesPage() {
  const { isMobile } = useSidebar()
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const suppliers = useSuppliers()
  const money = useSupplierMoney()
  const docs = useStockDocs()
  const customers = useCustomers()
  const customerMoney = useCustomerMoney()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [place, setPlace] = useState(ALL_PLACES)
  const [selectedKey, setSelectedKey] = useState(null)
  const [role, setRole] = useState('supplier') // яку роль показує панель фірми з обома ролями
  // контрагент з пошуку Ctrl+K (?q=…)
  useUrlQuery(setQuery)
  const [dialog, setDialog] = useState(null) // { kind: 'new' } | { kind: 'card', supplier } | { kind: 'partner', partner?, prefill? } | { kind: 'money', type, supplier } | { kind: 'pay', partner }

  useEffect(() => {
    document.title = network ? `Контрагенти · ${placeName(network)} — EBox` : 'Контрагенти — EBox'
  }, [network])

  const seeSuppliers = Boolean(network && canSuppliers(network))
  const seePartners = Boolean(network && canSeePartners(network))
  const currencies = network?.currencies ?? []
  const solo = Boolean(network && soloOf(network))
  const points = useMemo(
    () => (network && !solo ? ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: item.id, kind, item }))) : []),
    [network, solo]
  )
  // точку прибрали — знову вся мережа
  const storeId = points.some((p) => p.key === place) ? place : null
  const list = useMemo(() => {
    const rows = []
    if (seeSuppliers) {
      const ledgers = supplierLedgers(networkId, suppliers, docs, money, storeId)
      for (const s of suppliers) if (s.networkId === networkId) rows.push({ key: `s:${s.id}`, supplier: { ...s, ledger: ledgers.get(s.id) }, partner: null })
    }
    if (seePartners) {
      const ledgers = customerLedgers(networkId, docs, customerMoney)
      for (const c of customers) {
        if (c.networkId !== networkId || !isPartner(c)) continue
        const partner = { ...c, debt: ledgers.get(c.id) ?? null }
        // та сама фірма — за кодом, без коду — за назвою
        const same = rows.find((r) => r.supplier && !r.partner && (c.taxId && r.supplier.taxId ? c.taxId === r.supplier.taxId : nameKey(r.supplier.name) === nameKey(buyerName(c))))
        if (same) same.partner = partner
        else rows.push({ key: `c:${c.id}`, supplier: null, partner })
      }
    }
    for (const r of rows) {
      r.name = r.supplier?.name || buyerName(r.partner)
      r.phone = r.supplier?.phone || r.partner?.phone || ''
      r.taxId = r.supplier?.taxId || r.partner?.taxId || ''
      r.weOwe = Boolean(r.supplier && owes(r.supplier.ledger))
      r.theyOwe = (r.partner?.debt?.debt ?? 0) > 0
      r.last = [r.supplier?.ledger.last, ...(r.partner?.debt?.invoices ?? []).map((i) => i.doc.postedAt)].filter(Boolean).sort().at(-1) ?? null
    }
    return rows.sort((a, b) => Number(b.weOwe || b.theyOwe) - Number(a.weOwe || a.theyOwe) || String(b.last ?? '').localeCompare(String(a.last ?? '')) || a.name.localeCompare(b.name, 'uk'))
  }, [networkId, suppliers, docs, money, storeId, customers, customerMoney, seeSuppliers, seePartners])
  // у точці — лише ті, з ким вона працювала (пошук — по всіх)
  const worked = (r) => !storeId || (r.supplier?.ledger.entries.length ?? 0) > 0 || (r.partner?.debt?.invoices ?? []).some((i) => i.doc.storeId === storeId)
  const totalWeOwe = useMemo(() => {
    const map = new Map()
    for (const r of list) for (const [code, v] of r.supplier?.ledger.debt ?? []) if (v > 0) map.set(code, (map.get(code) ?? 0) + v)
    return map
  }, [list])
  const totalTheyOwe = list.reduce((sum, r) => sum + Math.max(0, r.partner?.debt?.debt ?? 0), 0)
  const fromDocs = useMemo(() => (seeSuppliers ? namesWithoutCard(suppliers, docs, networkId) : []), [suppliers, docs, networkId, seeSuppliers])

  const filters = FILTERS.filter((f) => (!f.supplier || seeSuppliers) && (!f.partner || seePartners))
  const needle = query.trim()
  const shown = list.filter((r) => {
    if (filter === 'suppliers' && !r.supplier) return false
    if (filter === 'buyers' && !r.partner) return false
    if (filter === 'debt' && !r.weOwe) return false
    if (filter === 'owe' && !r.theyOwe) return false
    if (filter === 'orders' && !r.supplier?.ledger.orders) return false
    if (!needle && !worked(r)) return false
    return !needle || smartMatch(needle, [r.name, r.phone, phoneText(r.phone), r.supplier?.contact, r.taxId, r.supplier?.note, r.partner?.note, r.partner?.address, r.partner && customerName(r.partner)])
  })
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((r) => r.key), selectedId: selectedKey, onSelect: setSelectedKey, frameRef })

  if (!network || (!seeSuppliers && !seePartners)) return <Navigate to="/" replace />
  const selected = list.find((r) => r.key === selectedKey) ?? null
  // фірма з обома ролями — панель за вибраною роллю; з однією — за нею
  const panelRole = selected ? (selected.supplier && selected.partner ? role : selected.supplier ? 'supplier' : 'partner') : null
  const supplier = panelRole === 'supplier' ? selected.supplier : null
  const partner = panelRole === 'partner' ? selected.partner : null
  const canEditPartner = canEditCustomers(network)
  const canPay = Boolean(partner && partner.debt?.debt > 0 && canTakeCustomerPay(network))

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
  const select = (key) => {
    setSelectedKey(key)
    setRole(key.startsWith('c:') ? 'partner' : 'supplier')
  }
  const roleText = (r) => [r.supplier && 'Постачальник', r.partner && 'Покупець'].filter(Boolean).join(' · ')
  const weOweText = (r) =>
    r.weOwe ? <span className="text-destructive">{sums(r.supplier.ledger.debt, currencies, 1)}</span> : r.supplier && overpaid(r.supplier.ledger) ? <span className="text-muted-foreground">переплата {sums(r.supplier.ledger.debt, currencies, -1)}</span> : '—'
  const theyOweText = (r) => (r.theyOwe ? <span className={cn(r.partner.debt.overdue > 0 && 'text-destructive')}>{formatUah(r.partner.debt.debt)}</span> : '—')
  const empty = list.length === 0 ? 'Контрагентів поки немає' : needle || filter !== 'all' ? 'Нічого не знайдено' : 'Ця точка ще нічого не купувала'

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedKey(null)}
          title={selected?.name ?? ''}
          footer={
            supplier ? (
              // чотири дії в один ряд — без значків, інакше «Оплатити» падала на другий (власник 2026-12-17)
              <div className={cn(PANEL_ACTIONS, '[&_button:not([data-size=icon])_svg]:hidden')}>
                <ConfirmDeleteButton
                  iconOnly
                  look="panelIcon"
                  label="Видалити постачальника"
                  className="mr-auto"
                  title={`Видалити постачальника ${quoted(supplier.name)}?`}
                  description={`Картка й записані оплати зникнуть${owes(supplier.ledger) ? `, борг ${sums(supplier.ledger.debt, currencies, 1)} більше не рахуватиметься` : ''}. Приходи лишаться. Цю дію не можна скасувати.`}
                  errorMessage="Не вдалося видалити постачальника. Спробуйте ще раз."
                  onDelete={async () => deleteSupplier(supplier.id)}
                  onDeleted={() => setSelectedKey(null)}
                />
                <PanelIconButton label="Змінити" icon={Pencil} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'card', supplier })} />
                <PanelIconButton label="Додати борг" text="Борг" icon={HandCoins} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'debt', supplier })} />
                <Button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'pay', supplier })}>
                  <Wallet aria-hidden="true" />
                  Оплатити
                </Button>
              </div>
            ) : partner && (canEditPartner || canPay) ? (
              <div className="flex items-center justify-end gap-3">
                {canEditPartner && (
                  <ConfirmDeleteButton
                    iconOnly
                    look="panelIcon"
                    label="Видалити покупця"
                    className="mr-auto"
                    title={`Видалити покупця ${quoted(buyerName(partner))}?`}
                    description="Картка зникне. Накладні й оплати лишаться в «Обліку». Цю дію не можна скасувати."
                    errorMessage="Не вдалося видалити покупця. Спробуйте ще раз."
                    onDelete={() => deleteCustomer(partner.id)}
                    onDeleted={() => setSelectedKey(null)}
                  />
                )}
                {canEditPartner && <PanelIconButton label="Змінити" icon={Pencil} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'partner', partner })} />}
                {canPay && (
                  <Button type="button" className="flex-1" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'pay', partner })}>
                    <Banknote aria-hidden="true" />
                    Прийняти оплату
                  </Button>
                )}
              </div>
            ) : null
          }
        >
          {selected && (
            <>
              {selected.supplier && selected.partner && <Segmented label="Роль" options={ROLES} value={panelRole} onChange={setRole} />}
              {supplier && <SupplierDetails supplier={supplier} network={network} currencies={currencies} points={points} storeId={storeId} docs={docs} onPlace={setPlace} />}
              {partner && <PartnerDetails partner={partner} network={network} ledger={partner.debt} />}
            </>
          )}
        </SidePanel>
      }
    >
      <div className={TOOLBAR}>
        {points.length > 1 && <PlaceSelect places={points} value={storeId ?? ALL_PLACES} onChange={setPlace} />}
        <SearchField value={query} onChange={setQuery} placeholder="Назва, телефон або код" label="Пошук контрагента" className={TOOLBAR_SEARCH} />
        <div className={TOOLBAR_ACTIONS}>
          {fromDocs.length > 0 && (
            <Button type="button" variant="secondary" onClick={addFromDocs}>
              <PackagePlus aria-hidden="true" />
              <span className="sm:hidden">З приходів</span>
              <span className={PHONE_HIDE}>Додати з приходів</span> ({fromDocs.length})
            </Button>
          )}
          <Button type="button" aria-haspopup="dialog" onClick={() => setDialog(seeSuppliers && seePartners ? { kind: 'new' } : seeSuppliers ? { kind: 'card' } : { kind: 'partner' })}>
            <Plus aria-hidden="true" />
            Додати<span className={PHONE_HIDE}> контрагента</span>
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillRow label="Контрагенти">
          {filters.map((f) => (
            <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </Pill>
          ))}
        </PillRow>
        {(totalWeOwe.size > 0 || totalTheyOwe > 0) && (
          <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {totalWeOwe.size > 0 && (
              <span className="flex items-baseline gap-2">
                {storeId ? 'Винна ця точка' : 'Винні ми'}
                <span className="text-lg font-semibold text-foreground tabular-nums">{sums(totalWeOwe, currencies)}</span>
              </span>
            )}
            {totalTheyOwe > 0 && (
              <span className="flex items-baseline gap-2">
                Винні нам
                <span className="text-lg font-semibold text-foreground tabular-nums">{formatUah(totalTheyOwe)}</span>
              </span>
            )}
          </span>
        )}
      </div>

      {/* телефон — рядками-картками, як усі списки (власник 2026-12-18, варіант А) */}
      {isMobile ? (
        shown.length === 0 ? (
          <EmptyState icon={Building2} title={empty} />
        ) : (
          <PhoneRows
            items={shown}
            label="Контрагенти"
            keyOf={(r) => r.key}
            row={(r) => ({
              lead: r.partner && !r.supplier ? <Building2 aria-hidden="true" /> : <Truck aria-hidden="true" />,
              title: r.name,
              // номер не розривати посередині
              sub: [roleText(r), phoneText(r.phone).replace(/ /g, '\u00a0')].filter(Boolean).join(' · '),
              value: r.weOwe ? <span className="text-destructive">{sums(r.supplier.ledger.debt, currencies, 1)}</span> : r.theyOwe ? theyOweText(r) : null,
              valueSub: r.weOwe ? 'винні ми' : r.theyOwe ? (r.partner.debt.overdue > 0 ? 'прострочено' : 'винні нам') : null,
              label: `${r.name} — показати`,
              selected: r.key === selectedKey,
              onClick: () => select(r.key),
            })}
          />
        )
      ) : (
      <div ref={frameRef} className={`${TABLE_FRAME} rows-clip`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Контрагент</TableHead>
              <TableHead className="@max-[40rem]:hidden">Телефон</TableHead>
              <TableHead className="@max-[34rem]:hidden">Хто</TableHead>
              <TableHead className="@max-[58rem]:hidden">Останній документ</TableHead>
              {seeSuppliers && <TableHead className="text-right">Винні ми</TableHead>}
              {seePartners && <TableHead className="text-right">Винні нам</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={4 + Number(seeSuppliers) + Number(seePartners)} icon={Building2} title={empty} />
            ) : (
              shown.map((r) => (
                <TableRow
                  key={r.key}
                  data-row-id={r.key}
                  tabIndex={0}
                  aria-label={`${r.name} — показати`}
                  data-state={r.key === selectedKey ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => select(r.key)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), select(r.key))}
                >
                  <TableCell className="whitespace-normal">
                    <span className="flex flex-col gap-1">
                      <span className="font-medium [overflow-wrap:anywhere]">{r.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums @min-[34rem]:hidden">{roleText(r)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums @max-[40rem]:hidden">{phoneText(r.phone) || '—'}</TableCell>
                  <TableCell className="@max-[34rem]:hidden">{roleText(r)}</TableCell>
                  <TableCell className="tabular-nums @max-[58rem]:hidden">{r.last ? dateFormat.format(new Date(r.last)) : '—'}</TableCell>
                  {seeSuppliers && <TableCell className="text-right font-medium tabular-nums">{weOweText(r)}</TableCell>}
                  {seePartners && <TableCell className="text-right font-medium tabular-nums">{theyOweText(r)}</TableCell>}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      )}

      <NewCounterpartyDialog
        open={dialog?.kind === 'new'}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(kind, saved) => select(`${kind === 'supplier' ? 's' : 'c'}:${saved.id}`)}
      />
      <SupplierDialog
        open={dialog?.kind === 'card'}
        supplier={dialog?.supplier ?? null}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(s) => select(`s:${s.id}`)}
      />
      <PartnerDialog
        open={dialog?.kind === 'partner'}
        partner={dialog?.partner ?? null}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(c) => !dialog?.partner && select(`c:${c.id}`)}
      />
      <MoneyDialog
        open={dialog?.kind === 'money'}
        type={dialog?.type ?? 'pay'}
        supplier={dialog?.supplier ?? null}
        network={network}
        points={points}
        defaultPlace={storeId}
        onOpenChange={(open) => !open && setDialog(null)}
      />
      <PartnerPayDialog
        open={dialog?.kind === 'pay'}
        customer={dialog?.kind === 'pay' ? (list.find((r) => r.partner?.id === dialog.partner.id)?.partner ?? dialog.partner) : null}
        network={network}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </StoreLayout>
  )
}

/** Вікно «Новий контрагент»: угорі «Постачальник | Покупець», нижче — поля вибраного (одне вікно, без перескоку). */
function NewCounterpartyDialog({ open, network, onOpenChange, onSaved }) {
  const id = useId()
  const [kind, setKind] = useState('supplier')
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setKind('supplier')
  }
  const done = (saved) => {
    onSaved?.(kind, saved)
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Новий контрагент</DialogTitle>
          <DialogDescription className="sr-only">Постачальник чи покупець-підприємець</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-6">
          <Segmented label="Хто" showLabel options={ROLES} value={kind} onChange={setKind} />
          {kind === 'supplier' ? <SupplierForm formId={`${id}-form`} supplier={null} network={network} onSaved={done} /> : <PartnerForm formId={`${id}-form`} partner={null} network={network} onSaved={done} />}
        </div>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            Додати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Права панель: борг → за точками → дані → що беремо → історія (приходи, замовлення, оплати, борги). */
function SupplierDetails({ supplier, network, currencies, points, storeId, docs, onPlace }) {
  const { ledger } = supplier
  const products = useMemo(() => supplierProducts(network.id, supplier, docs, storeId), [network.id, supplier, docs, storeId])
  // борг кожної точки (лише «Уся мережа»); '' — оплати й борги без точки
  // хоч десь винні — «Борг за точками», а переплати в ньому з мінусом; лише переплати — «Переплата за точками»
  const anyOwed = [...ledger.byPlace.values()].some((debt) => [...debt.values()].some((v) => v > 0))
  const byPlace = storeId ? [] : [...points.map((p) => [p.key, p.item.name]), ['', 'Без точки']].filter(([id]) => ledger.byPlace.get(id)?.size)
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
          <span className="text-small text-muted-foreground">{overpaid(ledger) && !owes(ledger) ? 'Переплата' : 'Борг'}</span>
          <span className={cn('text-2xl leading-none font-semibold tracking-tight tabular-nums', owes(ledger) && 'text-destructive')}>
            {owes(ledger) ? sums(ledger.debt, currencies, 1) : overpaid(ledger) ? sums(ledger.debt, currencies, -1) : 'немає'}
          </span>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-right">
          <span className="text-small text-muted-foreground">Куплено</span>
          <span className="text-lg leading-tight font-semibold tabular-nums">{sums(ledger.bought, currencies)}</span>
        </div>
      </div>
      <dl className={PANEL_DL}>
        {[
          ['Телефон', phoneText(supplier.phone)],
          ['Контакт', supplier.contact],
          ['ЄДРПОУ / РНОКПП', supplier.taxId],
          ['Примітка', supplier.note],
          ['Приходів', ledger.receipts || ''],
          ['Очікуємо товару', ledger.orders ? sums(ledger.expected, currencies) : ''],
          ['Оплачено без точки', ledger.loose.size ? `${sums(new Map([...ledger.loose].map(([c, v]) => [c, -v])), currencies)} (тут не враховано)` : ''],
        ]
          .filter(([, v]) => v)
          .map(([term, value]) => (
            <Fragment key={term}>
              <dt>{term}</dt>
              <dd className="tabular-nums">{value}</dd>
            </Fragment>
          ))}
      </dl>
      {byPlace.length > 0 && points.length > 1 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>{anyOwed ? 'Борг за точками' : 'Переплата за точками'}</h3>
          <ListBox as="ul">
            {byPlace.map(([id, name]) => {
              const debt = ledger.byPlace.get(id)
              const owed = [...debt.values()].some((v) => v > 0)
              return (
                <li key={id || NO_PLACE}>
                  <button
                    type="button"
                    disabled={!id}
                    className="flex min-h-10 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm outline-none enabled:hover:bg-gs-a100 focus-visible:bg-gs-a100"
                    onClick={() => onPlace(id)}
                  >
                    <span className="min-w-0 truncate">{name}</span>
                    <span className={cn('shrink-0 font-medium tabular-nums', owed && 'text-destructive')}>{owed ? sums(debt, currencies, 1) : `${anyOwed ? '−' : ''}${sums(debt, currencies, -1)}`}</span>
                  </button>
                </li>
              )
            })}
          </ListBox>
        </section>
      )}
      {products.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Що беремо · {products.length}</h3>
          <ListBox as="ul">
            {products.slice(0, PRODUCTS_SHOWN).map((p) => (
              <li key={p.productId} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-sm">{p.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {[p.sku, dateFormat.format(new Date(p.at)), p.times > 1 ? `разів: ${p.times}` : ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-medium tabular-nums">{p.price != null ? formatAmount(p.price, p.currency, kindOf(currencies, p.currency)) : '—'}</span>
              </li>
            ))}
          </ListBox>
        </section>
      )}
      {ledger.entries.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Історія</h3>
          <ListBox as="ul">
            {ledger.entries.slice(0, ENTRIES_SHOWN).map((e) => {
              const order = e.type === 'order'
              const back = e.type === 'return'
              // повернення постачальнику — теж документ (відкривається, як прихід)
              const receipt = e.type === 'receipt' || order || back
              const title = order ? `Замовлення ${e.doc.number ?? ''}` : back ? `Повернення ${e.doc.number ?? ''}` : receipt ? `Прихід ${e.doc.number ?? ''}` : e.type === 'pay' ? 'Оплата' : 'Борг без приходу'
              const note = order
                ? [place(e.doc.storeId), orderStatus(e.doc)]
                : back
                ? [place(e.doc.storeId), e.debt.size ? 'борг зменшено' : 'гроші повернули']
                : receipt
                ? [place(e.doc.storeId), e.debt.size ? `у борг ${sums(e.debt, currencies)}` : 'оплачено']
                : [place(e.money.storeId), METHOD[e.type === 'pay' ? e.money.method : ''], e.money.note, e.money.authorName]
              const body = (
                <>
                  <IconBox icon={order ? Truck : back ? Undo2 : receipt ? PackagePlus : e.type === 'pay' ? Wallet : HandCoins} tone={e.type === 'pay' || back ? 'success' : order && e.doc.status === 'ordered' ? 'warning' : 'default'} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm">{title}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{[dateFormat.format(new Date(e.at)), ...note].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={cn('shrink-0 text-sm font-medium tabular-nums', (e.type === 'pay' || back) && 'text-gs-green-fg', order && 'font-normal text-muted-foreground')}>
                    {e.type === 'pay' || back ? '−' : ''}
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
                      <Button type="button" variant="danger" size="icon-sm" className="mr-1 shrink-0" aria-label={`Видалити: ${title}`} aria-haspopup="dialog" onClick={() => setRemoving(e)}>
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

/** Телефон для показу: «+38 067 123 45 67»; старий неповний — як записано. */
const phoneText = (phone) => (isFullPhone(phone) ? phoneLabel(phone) : (phone ?? ''))

/** Вікно «Новий постачальник» / «Зміна постачальника». */
function SupplierDialog({ open, supplier, network, onOpenChange, onSaved }) {
  const id = useId()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{supplier ? 'Зміна постачальника' : 'Новий постачальник'}</DialogTitle>
          <DialogDescription className="sr-only">Назва й контакти постачальника</DialogDescription>
        </DialogHeader>
        {open && (
          <SupplierForm
            formId={`${id}-form`}
            supplier={supplier}
            network={network}
            onSaved={(saved) => {
              onSaved?.(saved)
              onOpenChange(false)
            }}
          />
        )}
        <DialogFooter>
          <Button type="submit" form={`${id}-form`}>
            {supplier ? 'Зберегти' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Поля постачальника: назва → ЄДРПОУ / РНОКПП → телефон → контакт → примітка (кнопка — у вікні, form={formId}). */
function SupplierForm({ formId, supplier, network, onSaved }) {
  const id = useId()
  const [form, setForm] = useState(() => ({ name: supplier?.name ?? '', phone: phoneDigits(supplier?.phone), contact: supplier?.contact ?? '', taxId: supplier?.taxId ?? '', note: supplier?.note ?? '' }))
  const [errors, setErrors] = useState({})
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const submit = (event) => {
    event.preventDefault()
    try {
      const saved = supplier ? updateSupplier(supplier.id, form) : createSupplier(network.id, form)
      showNotice({ title: supplier ? 'Збережено' : 'Постачальника додано' })
      onSaved?.(saved)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }
  return (
    <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-6">
      <FormField id={`${id}-name`} label="Назва" error={errors.name}>
        {(p) => <Input {...p} value={form.name ?? ''} onChange={set('name')} maxLength={100} autoComplete="off" />}
      </FormField>
      <FormField id={`${id}-tax`} label="ЄДРПОУ або РНОКПП" optional error={errors.taxId}>
        {(p) => <Input {...p} inputMode="numeric" value={form.taxId ?? ''} onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value.replace(/\D/g, '').slice(0, 10) }))} autoComplete="off" />}
      </FormField>
      <FormField id={`${id}-phone`} label="Телефон" optional error={errors.phone}>
        {(p) => <PhoneInput {...p} value={form.phone ?? ''} invalid={Boolean(errors.phone)} onChange={(phone) => setForm((f) => ({ ...f, phone }))} />}
      </FormField>
      <FormField id={`${id}-contact`} label="Контакт" optional>
        {(p) => <Input {...p} value={form.contact ?? ''} onChange={set('contact')} maxLength={100} autoComplete="off" placeholder="Ім’я менеджера" />}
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
  )
}

/** Вікно «Оплата постачальнику» / «Борг без приходу»: точка (у мережі) → сума з валютою → дата → чим → примітка. */
function MoneyDialog({ open, type, supplier, network, points, defaultPlace, onOpenChange }) {
  const id = useId()
  const pay = type === 'pay'
  const currencies = network.currencies ?? []
  const [form, setForm] = useState({})
  const [errors, setErrors] = useState({})
  // скільки винна вибрана точка (без точки — уся мережа): сума й валюта для поля
  const owedAt = (storeId) => {
    const debt = storeId && supplier ? supplier.ledger.byPlace.get(storeId) : supplier?.ledger.debt
    const owed = [...(debt ?? [])].find(([, v]) => v > 0)
    return { amount: pay && owed ? String(owed[1]).replace('.', ',') : '', currency: owed?.[0] ?? 'UAH' }
  }
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      // оплата — одразу весь борг у його валюті (можна змінити); у мережі — точки з найбільшим боргом
      const storeId = defaultPlace ?? (pay && points.length > 1 ? placeOwing(supplier) : '')
      setForm({ ...owedAt(storeId), storeId, date: toInputDate(new Date()), method: 'cash', note: '' })
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const choices = currencyChoices(currencies)
  const submit = (event) => {
    event.preventDefault()
    try {
      addSupplierMoney(supplier.id, type, form)
      showNotice({ title: pay ? `Оплату ${quoted(supplier.name)} записано` : `Борг ${quoted(supplier.name)} додано` })
      onOpenChange(false)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pay ? `Оплата ${quoted(supplier?.name)}` : `Борг ${quoted(supplier?.name)} без приходу`}</DialogTitle>
          <DialogDescription className="sr-only">{pay ? 'Сума, дата і спосіб оплати' : 'Борг, якого немає в приходах'}</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
          {points.length > 1 && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-place`}>За яку точку</Label>
              <Select
                value={form.storeId || NO_PLACE}
                onValueChange={(value) => {
                  const storeId = value === NO_PLACE ? '' : value
                  setForm((f) => ({ ...f, storeId, ...(pay ? owedAt(storeId) : {}) }))
                }}
              >
                <SelectTrigger id={`${id}-place`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {points.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.item.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NO_PLACE}>Уся мережа (без точки)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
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
            {(p) => <DateField {...p} value={parseIso(form.date)} onChange={(d) => setForm((f) => ({ ...f, date: isoOf(d) }))} />}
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
