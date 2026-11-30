import { Fragment, useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { CircleAlert, Plus, Repeat, Wallet } from 'lucide-react'

import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'
import { EmptyTableRow } from '@/components/empty-state'
import { FormField } from '@/components/form-field'
import { SwitchRow } from '@/components/list-box'
import { PageHeader } from '@/components/page'
import { PANEL_DL, PANEL_HEADING } from '@/components/panel-styles'
import { Pill, PillRow } from '@/components/pill'
import { PeriodPicker, useSharedPeriod } from '@/components/reports/period-picker'
import { dateFormat } from '@/components/store/receipt-details'
import { StatCard, StatCards, trendOf } from '@/components/stat-card'
import { StoreLayout } from '@/components/store/side-panel'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint } from '@/components/ui/tooltip'
import { useExpenses } from '@/hooks/use-expenses'
import { useUrlAction } from '@/hooks/use-url-action'
import { useNetwork } from '@/hooks/use-networks'
import { useRates } from '@/hooks/use-rates'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSupplierMoney, useSuppliers } from '@/hooks/use-suppliers'
import { BASE_CURRENCY, formatUah, resolveRate, toUah } from '@/lib/currencies'
import { addExpense, canFinance, deleteExpense, EXPENSE_CATEGORIES, expensesIn, financeReport, updateExpense } from '@/lib/finance'
import { placeName, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { fromInputDate, periodRange, previousRange, toInputDate } from '@/lib/reports'
import { suppliersPath } from '@/lib/routes'
import { networkEvents, storeEvents } from '@/lib/shifts'
import { sumByCurrency } from '@/lib/stock-doc-print'
import { canSuppliers, supplierLedgers, supplierTurnover } from '@/lib/suppliers'
import { cn } from '@/lib/utils'

const NETWORK = '__network' // витрата всієї мережі
const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))
const percent = new Intl.NumberFormat('uk-UA', { style: 'percent', maximumFractionDigits: 1 })
const monthName = new Intl.DateTimeFormat('uk', { month: 'long', year: 'numeric' })

/** Справжні чеки, якщо хоч одна каса робоча чи вимкнена (або кас немає); усі каси тестові — тестові (як у звітах). */
function fiscalOf(network, storeId) {
  const units = network.prro?.units ?? []
  const registrars = (storeId ? units.filter((u) => u.storeId === storeId) : units).flatMap((u) => u.registrars ?? []).filter((r) => !r.closed)
  return registrars.length === 0 || registrars.some((r) => r.mode === 'production' || r.mode === 'off')
}

/**
 * «Фінанси» мережі чи окремого магазину (правило мережі «Фінанси: витрати й чистий прибуток»):
 * вид періоду → «Додати витрату» → сам період → точка; чотири головні числа (Виручка · Прибуток з продажів · Витрати ·
 * Чистий прибуток) → розрахунок рядками й витрати за категоріями → (квартал, рік — по місяцях) → таблиця витрат.
 * Точка: уся мережа — разом із витратами, що не належать жодній точці; окрема — лише її чеки, списання й витрати.
 */
export function FinancePage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const allExpenses = useExpenses()
  const openShifts = useShifts()
  const history = useShiftHistory()
  const docs = useStockDocs()
  const rates = useRates()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const [period, setPeriod] = useSharedPeriod()
  const suppliers = useSuppliers()
  const supplierMoney = useSupplierMoney()
  const [place, setPlace] = useState(ALL_PLACES)
  const [category, setCategory] = useState('')
  const [dialog, setDialog] = useState(null) // {} — нова; { expense } — змінити
  // «Нова витрата» з пошуку Ctrl+K (?new=expense)
  useUrlAction('expense', () => setDialog({}))

  useEffect(() => {
    document.title = network ? `Фінанси · ${placeName(network)} — EBox` : 'Фінанси — EBox'
  }, [network])

  const { kind, anchor, custom } = period
  const range = useMemo(() => periodRange(kind, anchor, kind === 'custom' ? { from: fromInputDate(custom.from), to: fromInputDate(custom.to) } : null), [kind, anchor, custom])

  const points = useMemo(() => (network ? ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => ({ key: item.id, kind, item }))) : []), [network])
  const storeId = points.some((p) => p.key === place) ? place : null
  const expenses = useMemo(() => allExpenses.filter((e) => e.networkId === networkId && (!storeId || e.storeId === storeId)), [allExpenses, networkId, storeId])
  const events = useMemo(() => (storeId ? storeEvents(storeId, openShifts, history) : networkEvents(networkId, openShifts, history)), [networkId, storeId, openShifts, history])
  const calc = useMemo(() => {
    if (!network) return null
    const currencies = network.currencies ?? []
    const uah = (amount, code) => (code === BASE_CURRENCY ? amount : toUah(amount, resolveRate(currencies, code, rates)))
    const byId = new Map(products.filter((p) => p.networkId === networkId).map((p) => [p.id, p]))
    const common = {
      events,
      fiscalOnly: fiscalOf(network, storeId),
      docs: docs.filter((d) => d.networkId === networkId && (!storeId || d.storeId === storeId)),
      expenses,
      // чек без собівартості (старий) — за ціною закупівлі зараз
      costOf: (id) => {
        const p = byId.get(id)
        const price = Number(p?.purchasePrice)
        return price > 0 ? uah(price, p.purchaseCurrency || BASE_CURRENCY) : null
      },
      toUah: uah,
    }
    return (r) => financeReport({ ...common, range: r })
  }, [network, networkId, storeId, events, docs, expenses, products, rates])
  const report = useMemo(() => calc?.(range), [calc, range])
  // з чим порівнюємо (той самий відрізок попереднього періоду)
  const prevRange = useMemo(() => previousRange(kind, range), [kind, range])
  const prev = useMemo(() => (prevRange ? calc?.(prevRange) : null), [calc, prevRange])
  // квартал, рік, довгий свій період — по місяцях
  const months = useMemo(() => {
    if (!calc || range.bucket !== 'month') return []
    const out = []
    for (let d = new Date(range.from.getFullYear(), range.from.getMonth(), 1); d < range.to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 1)
      const r = { from: d < range.from ? range.from : d, to: end > range.to ? range.to : end }
      if (r.from > new Date()) break
      out.push({ key: toInputDate(d), label: monthName.format(d), ...calc(r) })
    }
    return out.reverse()
  }, [calc, range])
  const rows = useMemo(() => expensesIn(expenses, range), [expenses, range])
  // товар у постачальників: прийняли й заплатили за період, винні зараз (оплати бачить лише правило «Постачальники»)
  const supply = useMemo(() => {
    if (!network || !canSuppliers(network)) return null
    const debt = new Map()
    for (const ledger of supplierLedgers(networkId, suppliers, docs, supplierMoney, storeId).values()) {
      for (const [code, v] of ledger.debt) if (v > 0) debt.set(code, (debt.get(code) ?? 0) + v)
    }
    return { ...supplierTurnover(networkId, docs, supplierMoney, range, storeId), debt }
  }, [network, networkId, suppliers, docs, supplierMoney, storeId, range])

  if (!network || !canFinance(network)) return <Navigate to="/" replace />
  const solo = Boolean(soloOf(network))
  const items = points.map((p) => p.item)
  const pointName = (id) => items.find((p) => p.id === id)?.name ?? (id ? '—' : 'Уся мережа')
  const sums = (map) => sumByCurrency([...map].map(([currency, amount]) => ({ currency, amount })), network.currencies ?? [])
  const categories = report.byCategory.map((c) => c.name)
  const picked = categories.includes(category) ? category : ''
  const shown = picked ? rows.filter((e) => e.category === picked) : rows

  return (
    <StoreLayout>
      <PageHeader title="Фінанси" description={placeName(network)} />
      <div className="flex flex-wrap items-center gap-3">
        <PeriodPicker value={period} onChange={setPeriod} className="mr-auto" />
        {!solo && points.length > 1 && <PlaceSelect places={points} value={storeId ?? ALL_PLACES} onChange={setPlace} />}
        <Button type="button" aria-haspopup="dialog" className="max-sm:w-full" onClick={() => setDialog({})}>
          <Plus aria-hidden="true" />
          Додати витрату
        </Button>
      </div>

      <StatCards>
        <StatCard accent label="Виручка" value={money(report.revenue)} trend={prev && trendOf(report.revenue, prev.revenue, true, `до ${prevRange.label}`)} />
        <StatCard label="Прибуток з продажів" value={money(report.gross)} trend={prev && trendOf(report.gross, prev.gross, true, `до ${prevRange.label}`)} />
        <StatCard label="Витрати" value={money(report.expenses)} trend={prev && trendOf(report.expenses, prev.expenses, false, `до ${prevRange.label}`)} />
        <StatCard
          label="Чистий прибуток"
          value={money(report.net)}
          tone={report.net < 0 ? 'text-destructive' : report.net > 0 ? 'text-gs-green-fg' : ''}
          trend={prev && trendOf(report.net, prev.net, true, `до ${prevRange.label}`)}
          note={report.margin != null ? `${percent.format(report.margin).replace('-', '−')} виручки` : ''}
        />
      </StatCards>

      {report.unknown !== 0 && (
        <p className="flex items-start gap-2 text-sm text-gs-amber-fg">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            У товарах на {money(report.unknown)} немає ціни закупівлі — їхній прибуток не враховано. Вкажіть ціну закупівлі в картці товару.
          </span>
        </p>
      )}

      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className={PANEL_HEADING}>Розрахунок</h2>
          <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
            <dt>Продажі</dt>
            <dd>{money(report.sales)}</dd>
            {report.returns > 0 && (
              <>
                <dt>Повернення</dt>
                <dd>{money(-report.returns)}</dd>
              </>
            )}
            <dt>Собівартість проданого</dt>
            <dd>{money(-report.cost)}</dd>
            {report.unknown !== 0 && (
              <>
                <dt>Без ціни закупівлі</dt>
                <dd>{money(-report.unknown)}</dd>
              </>
            )}
            <dt className="font-medium text-foreground!">Прибуток з продажів</dt>
            <dd className="font-medium">{money(report.gross)}</dd>
            {report.writeoffs > 0 && (
              <>
                <dt>Списаний товар</dt>
                <dd>{money(-report.writeoffs)}</dd>
              </>
            )}
            <dt>Витрати</dt>
            <dd>{money(-report.expenses)}</dd>
            <dt className="font-medium text-foreground!">Чистий прибуток</dt>
            <dd className="font-semibold">{money(report.net)}</dd>
          </dl>
        </section>
        <div className="flex min-w-0 flex-col gap-6">
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className={PANEL_HEADING}>Витрати за категоріями</h2>
          {report.byCategory.length === 0 ? (
            <p className="py-2.5 text-sm text-muted-foreground">За цей період витрат немає</p>
          ) : (
            <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
              {report.byCategory.map((c) => (
                <Fragment key={c.name}>
                  <dt className="break-words">{c.name}</dt>
                  <dd>
                    {money(c.sum)} <span className="text-muted-foreground">· {percent.format(c.sum / report.expenses)}</span>
                  </dd>
                </Fragment>
              ))}
            </dl>
          )}
        </section>
        {supply && (supply.bought.size > 0 || supply.paid.size > 0 || supply.debt.size > 0) && (
          <section className="flex min-w-0 flex-col gap-2">
            <h2 className={PANEL_HEADING}>Товар у постачальників</h2>
            <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
              <dt>Прийняли за період</dt>
              <dd>{sums(supply.bought)}</dd>
              <dt>Заплатили за період</dt>
              <dd>{sums(supply.paid)}</dd>
              <dt>Винні зараз</dt>
              <dd className={cn('font-medium', supply.debt.size > 0 && 'text-destructive')}>{sums(supply.debt)}</dd>
            </dl>
            <p className="text-xs text-muted-foreground">
              На чистий прибуток не впливає: товар рахується, коли його продали.{' '}
              <Link to={suppliersPath(network.id)} className="underline underline-offset-2 hover:text-foreground">
                Постачальники
              </Link>
            </p>
          </section>
        )}
        </div>
      </div>

      {months.length > 1 && (
        <section className="flex flex-col gap-2">
          <h2 className={PANEL_HEADING}>По місяцях</h2>
          <div className={TABLE_FRAME}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Місяць</TableHead>
                  <TableHead className="text-right">Виручка</TableHead>
                  <TableHead className="text-right @max-[36rem]:hidden">Прибуток з продажів</TableHead>
                  <TableHead className="text-right @max-[28rem]:hidden">Витрати</TableHead>
                  <TableHead className="text-right">Чистий прибуток</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {months.map((m) => (
                  <TableRow key={m.key}>
                    <TableCell className="font-medium first-letter:uppercase">{m.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(m.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums @max-[36rem]:hidden">{money(m.gross)}</TableCell>
                    <TableCell className="text-right tabular-nums @max-[28rem]:hidden">{money(m.expenses)}</TableCell>
                    <TableCell className={cn('text-right font-medium tabular-nums', m.net < 0 && 'text-destructive')}>{money(m.net)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className={PANEL_HEADING}>Витрати</h2>
        {categories.length > 1 && (
          <PillRow label="Категорія витрат">
            <Pill selected={!picked} onClick={() => setCategory('')}>
              Усі
            </Pill>
            {categories.map((c) => (
              <Pill key={c} selected={picked === c} onClick={() => setCategory(c)}>
                {c}
              </Pill>
            ))}
          </PillRow>
        )}
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Дата</TableHead>
                <TableHead>Категорія</TableHead>
                {!solo && <TableHead className="@max-[40rem]:hidden">Точка</TableHead>}
                <TableHead className="@max-[48rem]:hidden">Примітка</TableHead>
                <TableHead className="@max-[56rem]:hidden">Додав</TableHead>
                <TableHead className="text-right">Сума</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 ? (
                <EmptyTableRow colSpan={solo ? 5 : 6} icon={Wallet} title="Витрат за цей період немає" />
              ) : (
                shown.map((e) => {
                  const expense = expenses.find((x) => x.id === e.id)
                  const open = () => setDialog({ expense })
                  return (
                    <TableRow
                      key={e.key}
                      tabIndex={0}
                      aria-haspopup="dialog"
                      aria-label={`${e.category} ${money(e.amount)} — змінити`}
                      className="cursor-pointer"
                      onClick={open}
                      onKeyDown={(event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), open())}
                    >
                      <TableCell className="tabular-nums">{dateFormat.format(e.at)}</TableCell>
                      <TableCell className="whitespace-normal">
                        <span className="flex items-center gap-2 font-medium">
                          {e.category}
                          {e.monthly && (
                            <Hint label="Щомісяця">
                              <Repeat className="size-3.5 text-muted-foreground" aria-label="Щомісяця" />
                            </Hint>
                          )}
                        </span>
                      </TableCell>
                      {!solo && <TableCell className="@max-[40rem]:hidden">{pointName(e.storeId)}</TableCell>}
                      <TableCell className="whitespace-normal @max-[48rem]:hidden">{e.note || '—'}</TableCell>
                      <TableCell className="@max-[56rem]:hidden">{e.authorName || '—'}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{money(e.amount)}</TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      <ExpenseDialog
        open={Boolean(dialog)}
        expense={dialog?.expense ?? null}
        network={network}
        points={solo ? [] : items}
        defaultPlace={storeId ?? ''}
        known={allExpenses.filter((e) => e.networkId === networkId).map((e) => e.category)}
        onOpenChange={(open) => !open && setDialog(null)}
      />
    </StoreLayout>
  )
}

/** Вікно витрати: категорія (готова «пігулкою» чи своя) → сума й дата → точка → «Щомісяця» → примітка. */
function ExpenseDialog({ open, expense, network, points, defaultPlace, known, onOpenChange }) {
  const id = useId()
  const [form, setForm] = useState({})
  const [errors, setErrors] = useState({})
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm(
        expense
          ? { ...expense, amount: String(expense.amount).replace('.', ',') }
          : { category: '', amount: '', date: toInputDate(new Date()), monthly: false, until: '', storeId: defaultPlace, note: '' }
      )
      setErrors({})
    }
  }
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  // готові категорії + свої, якими вже користувались
  const suggestions = [...new Set([...EXPENSE_CATEGORIES.slice(0, -1), ...known, EXPENSE_CATEGORIES.at(-1)])]
  const submit = (event) => {
    event.preventDefault()
    try {
      if (expense) updateExpense(expense.id, form)
      else addExpense(network.id, form)
      showNotice({ title: expense ? 'Збережено' : 'Витрату додано' })
      onOpenChange(false)
    } catch (err) {
      setErrors({ [err.field ?? 'root']: err.message })
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{expense ? 'Зміна витрати' : 'Нова витрата'}</DialogTitle>
          <DialogDescription className="sr-only">Категорія, сума й дата витрати</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-3">
          <FormField id={`${id}-category`} label="Категорія" error={errors.category}>
            {(p) => <Input {...p} value={form.category ?? ''} onChange={set('category')} maxLength={60} autoComplete="off" placeholder="Виберіть нижче або введіть свою" />}
          </FormField>
          <PillRow label="Категорії" wrap className="gap-1">
            {suggestions.map((c) => (
              <Pill key={c} selected={form.category === c} onClick={() => setForm((f) => ({ ...f, category: c }))}>
                {c}
              </Pill>
            ))}
          </PillRow>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id={`${id}-amount`} label="Сума" error={errors.amount}>
              {(p) => (
                <AddonField>
                  <AddonInput {...p} inputMode="decimal" value={form.amount ?? ''} onChange={set('amount')} autoComplete="off" placeholder="0,00" />
                  <AddonText>₴</AddonText>
                </AddonField>
              )}
            </FormField>
            <FormField id={`${id}-date`} label={form.monthly ? 'Перший раз' : 'Дата'} error={errors.date}>
              {(p) => <Input {...p} type="date" value={form.date ?? ''} onChange={set('date')} />}
            </FormField>
          </div>
          {points.length > 0 && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-place`}>Точка</Label>
              <Select value={form.storeId || NETWORK} onValueChange={(value) => setForm((f) => ({ ...f, storeId: value === NETWORK ? '' : value }))}>
                <SelectTrigger id={`${id}-place`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value={NETWORK}>Уся мережа</SelectItem>
                  {points.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="-mx-3">
            <SwitchRow
              id={`${id}-monthly`}
              label="Щомісяця"
              description="Рахується кожного місяця того самого числа"
              checked={Boolean(form.monthly)}
              onChange={(monthly) => setForm((f) => ({ ...f, monthly }))}
            >
              {form.monthly && (
                <FormField id={`${id}-until`} label="Останній день" optional error={errors.until} description="Порожньо — без кінця. Змінилася сума — вкажіть тут останній день і додайте нову витрату.">
                  {(p) => <Input {...p} type="date" value={form.until ?? ''} min={form.date || undefined} onChange={set('until')} />}
                </FormField>
              )}
            </SwitchRow>
          </div>
          <FormField id={`${id}-note`} label="Примітка" optional>
            {(p) => <Input {...p} value={form.note ?? ''} onChange={set('note')} maxLength={200} autoComplete="off" />}
          </FormField>
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          {expense && (
            <ConfirmDeleteButton
              label="Видалити"
              className="mr-auto"
              title={`Видалити витрату «${expense.category}»?`}
              description={expense.monthly ? 'Вона зникне з усіх місяців. Щоб лишити минулі — вкажіть «Останній день».' : 'Чистий прибуток перерахується. Цю дію не можна скасувати.'}
              errorMessage="Не вдалося видалити витрату. Спробуйте ще раз."
              onDelete={async () => deleteExpense(expense.id)}
              onDeleted={() => onOpenChange(false)}
            />
          )}
          <Button type="submit" form={`${id}-form`}>
            {expense ? 'Зберегти' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FinancePage
