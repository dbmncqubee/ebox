import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Banknote, Building2, ChevronRight, Clock, FileText, HandCoins, PackagePlus, Phone, Plus, Tag, Trash2, Truck, Undo2, Wallet } from 'lucide-react'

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
import { PANEL_ACTIONS, PANEL_DL, PANEL_HEADING, PANEL_LIST, PANEL_STATS } from '@/components/panel-styles'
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
import { COUNTERPARTY_SECTIONS, CounterpartyAddDialog, CounterpartyForm, creditText, PartnerHistory, PartnerPayDialog } from '@/components/counterparties/partner-parts'
import { buyerName } from '@/components/store/buyer-field'
import { canSeePartners, canTakeCustomerPay, customerLedgers, isPartner, pricesText, wholesaleOf } from '@/lib/customer-debts'
import { useNetwork } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSupplierMoney, useSuppliers } from '@/hooks/use-suppliers'
import { canEditCustomers, customerName, deleteCustomer, isFullPhone, phoneLabel } from '@/lib/customers'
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
} from '@/lib/suppliers'
import { quoted } from '@/lib/quote'
import { cn } from '@/lib/utils'

const ENTRIES_SHOWN = 30
const PRODUCTS_SHOWN = 15
const NO_PLACE = '__network' // оплата за всю мережу, не за точкою
const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'owe', label: 'Нам винні', partner: true },
  { value: 'debt', label: 'Ми винні', supplier: true },
  { value: 'late', label: 'Прострочено', partner: true },
  { value: 'orders', label: 'Очікуємо товар', supplier: true },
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
 * «пігулки» Усі · Нам винні · Ми винні · Прострочено · Очікуємо товар.
 * Варіант А (власник 2026-12-20: «сделай А и отгрузка»): «Додати контрагента» — одне поле (код або назва); таблиця
 * Контрагент (код під назвою) · Хто це (з документів) · Останній документ · Баланс («нам …» зеленим / «ми …» червоним).
 * Рядок — права панель: баланс → розділи «Ціни · У борг · Контакти · Реквізити» рядками (› — підсторінка в панелі) → історія.
 * Без поділу на ролі (власник 2026-12-19: «убери переключатель и сделай общие поля просто»): нова картка — і постачальник, і покупець.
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
  // контрагент з пошуку Ctrl+K (?q=…)
  useUrlQuery(setQuery)
  const [dialog, setDialog] = useState(null) // { kind: 'add' } | { kind: 'money', type, supplier } | { kind: 'pay', partner }
  // підсторінка розділу картки в панелі (COUNTERPARTY_SECTIONS) — «Ціни», «У борг», «Контакти», «Реквізити»
  const [section, setSection] = useState(null)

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
      r.late = (r.partner?.debt?.overdue ?? 0) > 0
      // хто це — з документів (власник 2026-12-20, варіант А): були приходи — постачальник, відвантаження — покупець
      r.roles = [(r.supplier?.ledger.entries.length ?? 0) > 0 && 'Постачальник', (r.partner?.debt?.invoices.length ?? 0) > 0 && 'Покупець'].filter(Boolean)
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
    if (filter === 'debt' && !r.weOwe) return false
    if (filter === 'owe' && !r.theyOwe) return false
    if (filter === 'late' && !r.late) return false
    if (filter === 'orders' && !r.supplier?.ledger.orders) return false
    if (!needle && !worked(r)) return false
    return !needle || smartMatch(needle, [r.name, r.phone, phoneText(r.phone), r.supplier?.contact, r.taxId, r.supplier?.note, r.partner?.note, r.partner?.address, r.partner && customerName(r.partner)])
  })
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((r) => r.key), selectedId: selectedKey, onSelect: setSelectedKey, frameRef })

  if (!network || (!seeSuppliers && !seePartners)) return <Navigate to="/" replace />
  const selected = list.find((r) => r.key === selectedKey) ?? null
  const supplier = selected?.supplier ?? null
  const partner = selected?.partner ?? null
  const canEditPartner = canEditCustomers(network)
  const canPay = Boolean(partner && partner.debt?.debt > 0 && canTakeCustomerPay(network))
  // видалити — обидві картки, які дозволяють правила
  const canDelete = Boolean((supplier && seeSuppliers) || (partner && canEditPartner))
  const canEdit = seeSuppliers || canEditPartner
  const sectionForm = `counterparty-${section}`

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
    setSection(null)
  }
  // один «Баланс» (власник 2026-12-20, варіант А): «нам 1 255,00 ₴» зеленим, «ми 3 400,00 ₴» червоним; обидва — двома рядками
  const balance = (r) => {
    const parts = [
      r.theyOwe && (
        <span key="they" className="text-gs-green-fg">
          нам {formatUah(r.partner.debt.debt)}
        </span>
      ),
      r.weOwe && (
        <span key="we" className="text-destructive">
          ми {sums(r.supplier.ledger.debt, currencies, 1)}
        </span>
      ),
      !r.weOwe && r.supplier && overpaid(r.supplier.ledger) && (
        <span key="over" className="text-muted-foreground">
          переплата {sums(r.supplier.ledger.debt, currencies, -1)}
        </span>
      ),
    ].filter(Boolean)
    if (!parts.length) return <span className="text-muted-foreground">0</span>
    return (
      <span className="inline-flex flex-col items-center gap-1">
        {parts}
        {r.late && <span className="text-xs font-normal text-destructive">прострочено</span>}
      </span>
    )
  }
  const codeText = (r) => (r.taxId ? `${r.taxId.length === 8 ? 'ЄДРПОУ' : 'РНОКПП'} ${r.taxId}` : phoneText(r.phone))
  const empty = list.length === 0 ? 'Контрагентів поки немає' : needle || filter !== 'all' ? 'Нічого не знайдено' : 'Ця точка ще нічого не купувала'

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && select(null)}
          title={
            section && selected ? (
              // шлях: «ТОВ Агроопт › Ціни», назва натискається — назад до картки (правило 5)
              <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                <button type="button" className="min-w-0 truncate text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground" onClick={() => setSection(null)}>
                  {selected.name}
                </button>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span>{COUNTERPARTY_SECTIONS[section]}</span>
              </span>
            ) : (
              (selected?.name ?? '')
            )
          }
          label={section && selected ? `${selected.name} › ${COUNTERPARTY_SECTIONS[section]}` : (selected?.name ?? '')}
          onBack={section ? () => setSection(null) : undefined}
          backLabel={selected ? `Назад до ${quoted(selected.name)}` : 'Назад'}
          footer={
            section ? (
              <div className={PANEL_ACTIONS}>
                <Button type="submit" form={sectionForm}>
                  Зберегти
                </Button>
              </div>
            ) : selected && (canDelete || canEdit || supplier || canPay) ? (
              // кнопки з текстом — без значків (власник 2026-12-17); не вміщаються — рядком нижче
              <div className={cn(PANEL_ACTIONS, '[&_button:not([data-size=icon])_svg]:hidden')}>
                {canDelete && (
                  <ConfirmDeleteButton
                    iconOnly
                    look="panelIcon"
                    label="Видалити контрагента"
                    className="mr-auto"
                    title={`Видалити контрагента ${quoted(selected.name)}?`}
                    description={`${supplier ? 'Картка й записані оплати постачальнику зникнуть' : 'Картка зникне'}${supplier && owes(supplier.ledger) ? `, борг ${sums(supplier.ledger.debt, currencies, 1)} більше не рахуватиметься` : ''}. Приходи, відвантаження й оплати покупця лишаться в «Обліку». Цю дію не можна скасувати.`}
                    errorMessage="Не вдалося видалити контрагента. Спробуйте ще раз."
                    onDelete={async () => {
                      if (supplier && seeSuppliers) deleteSupplier(supplier.id)
                      if (partner && canEditPartner) deleteCustomer(partner.id)
                    }}
                    onDeleted={() => setSelectedKey(null)}
                  />
                )}
                {supplier && seeSuppliers && <PanelIconButton label="Додати борг постачальнику" text="Борг" icon={HandCoins} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'debt', supplier })} />}
                {supplier && seeSuppliers && (
                  <Button type="button" variant={canPay ? 'secondary' : 'default'} aria-haspopup="dialog" onClick={() => setDialog({ kind: 'money', type: 'pay', supplier })}>
                    <Wallet aria-hidden="true" />
                    Оплатити
                  </Button>
                )}
                {canPay && (
                  <Button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'pay', partner })}>
                    <Banknote aria-hidden="true" />
                    Прийняти оплату
                  </Button>
                )}
              </div>
            ) : null
          }
        >
          {selected &&
            (section ? (
              <CounterpartyForm key={`${selected.key}-${section}`} formId={sectionForm} row={selected} network={network} section={section} onSaved={(saved) => {
                setSection(null)
                // покупця щойно створено для постачальника — рядок той самий (s:…), ключ не міняється
                if (!selected.supplier && saved.supplier) setSelectedKey(`s:${saved.supplier.id}`)
              }} />
            ) : (
              <CounterpartyDetails
                row={selected}
                network={network}
                currencies={currencies}
                points={points}
                storeId={storeId}
                docs={docs}
                onPlace={setPlace}
                onSection={canEdit ? setSection : null}
                canTerms={canEditPartner}
              />
            ))}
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
          <Button type="button" aria-haspopup="dialog" onClick={() => setDialog({ kind: 'add' })}>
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
            {totalTheyOwe > 0 && (
              <span className="flex items-baseline gap-2">
                Нам винні
                <span className="text-lg font-semibold text-gs-green-fg tabular-nums">{formatUah(totalTheyOwe)}</span>
              </span>
            )}
            {totalWeOwe.size > 0 && (
              <span className="flex items-baseline gap-2">
                {storeId ? 'Винна ця точка' : 'Ми винні'}
                <span className="text-lg font-semibold text-destructive tabular-nums">{sums(totalWeOwe, currencies)}</span>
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
              lead: <Building2 aria-hidden="true" />,
              title: r.name,
              // номер не розривати посередині
              // код (номер) не розривати посередині
              sub: codeText(r).replace(/ /g, '\u00a0'),
              value: r.theyOwe || r.weOwe ? balance(r) : null,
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
              <TableHead className="@max-[40rem]:hidden">Хто це</TableHead>
              <TableHead className="@max-[58rem]:hidden">Останній документ</TableHead>
              <TableHead>Баланс</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={4} icon={Building2} title={empty} />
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
                      {codeText(r) && <span className="text-xs text-muted-foreground tabular-nums">{codeText(r)}</span>}
                    </span>
                  </TableCell>
                  <TableCell className="@max-[40rem]:hidden">
                    {r.roles.length ? (
                      <span className="inline-flex flex-wrap justify-center gap-1">
                        {r.roles.map((role) => (
                          <span key={role} className="rounded-full bg-gs-a100 px-2 py-0.5 text-xs font-medium text-gs-900">
                            {role}
                          </span>
                        ))}
                      </span>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums @max-[58rem]:hidden">{r.last ? dateFormat.format(new Date(r.last)) : '—'}</TableCell>
                  <TableCell className="font-medium tabular-nums">{balance(r)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      )}

      <CounterpartyAddDialog
        open={dialog?.kind === 'add'}
        network={network}
        initial={dialog?.kind === 'add' ? query.trim() : ''}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={(saved) => select(saved.supplier ? `s:${saved.supplier.id}` : `c:${saved.partner.id}`)}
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

/**
 * Права панель контрагента (варіант А, власник 2026-12-20): баланс → розділи рядками «назва · стан · ›» (onSection — відкрити
 * підсторінку; null — змінювати не можна, лише дані) → (постачальник) борг за точками, що беремо, приходи й оплати →
 * (покупець) відвантаження й оплати. canTerms — ціни й борг змінює лише той, хто змінює покупців.
 */
function CounterpartyDetails({ row, network, currencies, points, storeId, docs, onPlace, onSection, canTerms }) {
  const { supplier, partner } = row
  const ledger = supplier?.ledger
  const debt = partner?.debt ?? { debt: 0, overdue: 0, nextDue: null }
  const terms = wholesaleOf(partner)
  const theyOwe = Math.max(0, debt.debt)
  const dueText = debt.overdue > 0 ? formatUah(debt.overdue) : debt.nextDue ? dateFormat.format(parseIso(debt.nextDue)) : ''
  // баланс: сума великим, під нею — що це (власник 2026-12-20, варіант А: «нам винні · до 2 січня»)
  const stat = (key, amount, tone, note) => (
    <div key={key} className={cn('flex flex-col gap-1.5', key === 'we' && theyOwe > 0 && 'items-end text-right')}>
      <span className={cn('text-2xl leading-none font-semibold tracking-tight tabular-nums', tone)}>{amount}</span>
      <span className="text-small text-muted-foreground">{note}</span>
    </div>
  )
  const stats = [
    theyOwe > 0 && stat('they', formatUah(theyOwe), 'text-gs-green-fg', debt.overdue > 0 ? <span className="text-destructive">нам винні · прострочено {dueText}</span> : `нам винні${dueText ? ` · до ${dueText}` : ''}`),
    supplier && owes(ledger) && stat('we', sums(ledger.debt, currencies, 1), 'text-destructive', 'ми винні'),
    supplier && !owes(ledger) && overpaid(ledger) && stat('we', sums(ledger.debt, currencies, -1), '', 'переплата'),
  ].filter(Boolean)
  const contact = supplier?.contact || (partner && [partner.firstName, partner.lastName].filter(Boolean).join(' '))
  const code = row.taxId ? `${row.taxId.length === 8 ? 'ЄДРПОУ' : 'РНОКПП'} ${row.taxId}` : ''
  // розділи картки: стан праворуч, › — підсторінка; ціни й борг — лише тому, хто змінює покупців
  const sections = onSection
    ? [
        canTerms && { key: 'prices', icon: Tag, value: pricesText(terms) },
        canTerms && { key: 'credit', icon: Clock, value: creditText(terms) },
        { key: 'contacts', icon: Phone, value: [contact, phoneText(row.phone)].filter(Boolean).join(' · ') || 'не вказано' },
        { key: 'details', icon: FileText, value: code || partner?.address || 'не вказано' },
      ].filter(Boolean)
    : []
  const shown = (key) => !sections.some((s) => s.key === key)
  const rows = [
    [row.taxId?.length === 8 ? 'ЄДРПОУ' : 'РНОКПП', shown('details') && row.taxId],
    ['Телефон', shown('contacts') && phoneText(row.phone)],
    ['Контакт', shown('contacts') && contact],
    ['Адреса', shown('details') && partner?.address],
    ['Пошта', shown('contacts') && partner?.email],
    ['Ціни', shown('prices') && partner && pricesText(terms)],
    ['У борг', shown('credit') && partner && creditText(terms)],
    ['Куплено в них', ledger && ledger.bought.size > 0 && sums(ledger.bought, currencies)],
    ['Приходів', ledger?.receipts || ''],
    ['Очікуємо товару', ledger?.orders ? sums(ledger.expected, currencies) : ''],
    ['Оплачено без точки', ledger?.loose.size ? `${sums(new Map([...ledger.loose].map(([c, v]) => [c, -v])), currencies)} (тут не враховано)` : ''],
    ['Примітка', supplier?.note || partner?.note],
  ].filter(([, v]) => v)
  return (
    <>
      <div className={PANEL_STATS}>
        {stats.length ? (
          stats
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">0</span>
            <span className="text-small text-muted-foreground">боргів немає</span>
          </div>
        )}
      </div>
      {sections.length > 0 && (
        // pb-3 — лінія під списком на 12px нижче останнього рядка, як під балансом
        <ListBox as="ul" className={cn(PANEL_LIST, 'pb-3')}>
          {sections.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-3 py-2 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100"
                onClick={() => onSection(s.key)}
              >
                <s.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="shrink-0 font-medium">{COUNTERPARTY_SECTIONS[s.key]}</span>
                <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{s.value}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ListBox>
      )}
      {rows.length > 0 && (
        <dl className={PANEL_DL}>
          {rows.map(([term, value]) => (
            <Fragment key={term}>
              <dt>{term}</dt>
              <dd className="tabular-nums [overflow-wrap:anywhere]">{value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {supplier && <SupplierSections supplier={supplier} network={network} currencies={currencies} points={points} storeId={storeId} docs={docs} onPlace={onPlace} />}
      {partner && <PartnerHistory network={network} ledger={partner.debt} />}
    </>
  )
}

/** Частина панелі постачальника: борг за точками → що беремо → приходи й оплати (замовлення, повернення, борги). */
function SupplierSections({ supplier, network, currencies, points, storeId, docs, onPlace }) {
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
      {byPlace.length > 0 && points.length > 1 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>{anyOwed ? 'Борг за точками' : 'Переплата за точками'}</h3>
          <ListBox as="ul" className={PANEL_LIST}>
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
          <ListBox as="ul" className={PANEL_LIST}>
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
          <h3 className={PANEL_HEADING}>Приходи й оплати</h3>
          <ListBox as="ul" className={PANEL_LIST}>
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
