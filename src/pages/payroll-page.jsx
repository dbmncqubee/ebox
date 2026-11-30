import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { CircleAlert, FileSpreadsheet, Folder, HandCoins, Loader2, Minus, Package, Plus, X } from 'lucide-react'

import { AddonField, AddonInput, AddonSelect, AddonText } from '@/components/addon-field'
import { EmptyTableRow } from '@/components/empty-state'
import { FIELD_BUTTON } from '@/components/field-button'
import { ListBox } from '@/components/list-box'
import { PageHeader } from '@/components/page'
import { PANEL_DL, PANEL_HEADING } from '@/components/panel-styles'
import { PeriodPicker, useSharedPeriod } from '@/components/reports/period-picker'
import { SearchBox } from '@/components/search-box'
import { Segmented } from '@/components/segmented'
import { StatCard, StatCards } from '@/components/stat-card'
import { StoreLayout } from '@/components/store/side-panel'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useExpenses } from '@/hooks/use-expenses'
import { useNetwork } from '@/hooks/use-networks'
import { useRates } from '@/hooks/use-rates'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { BASE_CURRENCY, formatUah, resolveRate, toUah } from '@/lib/currencies'
import { groupPath, groupsOf } from '@/lib/discounts-core'
import { addExpense, canFinance } from '@/lib/finance'
import { getNetworkPeople, placeName, savePayrollExtras, savePayrollScheme } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { cleanExtra, cleanRule, cleanScheme, esvDue, EXTRA_KINDS, extrasOf, extrasSum, formOf, FORMS, hasScheme, minWage, monthKey, paidFor, payrollFor, RATE_PER, ruleText, RULE_TYPES, schemeOf, schemeText, TAX, taxesFor, taxForPayout } from '@/lib/payroll'
import { productMatcher } from '@/lib/product-search'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { periodRange, toInputDate } from '@/lib/reports'
import { networkEvents } from '@/lib/shifts'
import { formatShortName } from '@/lib/user-name'
import { cn, round2 } from '@/lib/utils'

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))
const monthName = new Intl.DateTimeFormat('uk', { month: 'long', year: 'numeric' })
const dayMonth = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })
const shortDate = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('uk', { day: '2-digit', month: '2-digit' }) : '')
const TYPE_OPTIONS = Object.entries(RULE_TYPES).map(([value, label]) => ({ value, label }))

/** Справжні чеки, якщо хоч одна каса робоча чи вимкнена (або кас немає) — як у «Фінансах» і «Звітах». */
function fiscalOf(network) {
  const registrars = (network.prro?.units ?? []).flatMap((u) => u.registrars ?? []).filter((r) => !r.closed)
  return registrars.length === 0 || registrars.some((r) => r.mode === 'production' || r.mode === 'off')
}

/**
 * «Зарплата» мережі (рішення власника 2026-11-30; власник і правило «Фінанси»; у лівій панелі в групі «Гроші»): місяць →
 * три головні числа (нараховано · виплачено · до виплати) → таблиця людей (схема, днів, продажі, ставка, з продажів, нараховано,
 * виплачено, до виплати). Рядок — вікно людини: «Розрахунок» (звідки сума, «Виплатити») і «Схема» (ставка, відсоток, групи, товари).
 * «Виплатити» — витрата «Зарплата» у «Фінансах» (з позначкою кому й за який місяць), тож чистий прибуток її враховує.
 * Закон (2026-11-30): з нарахованого — ПДФО 18 % і військовий збір 5 % (у бюджет у день виплати, EBox пише їх витратою «Податки»),
 * зверху ЄСВ 22 % (до 20 числа наступного місяця); працівник-ФОП — без утримань. Виплата частинами (аванс і решта, ст. 115 КЗпП).
 */
export function PayrollPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const openShifts = useShifts()
  const history = useShiftHistory()
  const expenses = useExpenses()
  const rates = useRates()
  const allProducts = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const [period, setPeriod] = useSharedPeriod()
  const [openId, setOpenId] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = network ? `Зарплата · ${placeName(network)} — EBox` : 'Зарплата — EBox'
  }, [network])

  const range = useMemo(() => periodRange('month', period.anchor), [period.anchor])
  const month = monthKey(range.from)
  const people = useMemo(() => {
    if (!network) return []
    const { owner, members } = getNetworkPeople(network)
    return [...(owner ? [{ ...owner, owner: true }] : []), ...members].map((p) => ({ id: p.id, name: formatShortName(p) || 'Працівник', owner: Boolean(p.owner) }))
  }, [network])
  const ctx = useMemo(() => {
    if (!network) return null
    const currencies = network.currencies ?? []
    const uah = (amount, code) => (!code || code === BASE_CURRENCY ? amount : toUah(amount, resolveRate(currencies, code, rates)))
    const products = allProducts.filter((p) => p.networkId === network.id)
    const productsById = new Map(products.map((p) => [p.id, p]))
    return {
      products,
      productsById,
      groups: groupsOf(network),
      events: networkEvents(network.id, openShifts, history),
      fiscalOnly: fiscalOf(network),
      costOf: (id) => {
        const p = productsById.get(id)
        return p && Number(p.purchasePrice) > 0 ? uah(Number(p.purchasePrice), p.purchaseCurrency) : null
      },
    }
  }, [network, allProducts, openShifts, history, rates])
  const rows = useMemo(() => {
    if (!ctx) return []
    return people.map((p) => {
      const scheme = schemeOf(network, p.id)
      const calc = payrollFor({ ...ctx, scheme, userId: p.id, range })
      const { form, note: formNote } = formOf(network, p.id)
      // премії — до нарахованого (з них податки); утримання — з виплати на руки, після податків
      const extras = extrasOf(network, p.id, month)
      const bonus = extrasSum(extras, 'bonus')
      const deduction = extrasSum(extras, 'deduction')
      const gross = round2(calc.total + bonus)
      const t = taxesFor(gross, form, range.from.getFullYear())
      const taxes = { ...t, deduction, beforeDeduction: t.net, net: Math.max(0, round2(t.net - deduction)) }
      const paid = paidFor(expenses, network.id, p.id, month)
      return { ...p, scheme, form, formNote, calc, extras, bonus, gross, taxes, paid, due: Math.max(0, round2(taxes.net - paid.paid)) }
    })
  }, [ctx, people, network, range, expenses, month])

  if (!network) return null
  if (!canFinance(network)) return <Navigate to="/" replace />
  const sum = (fn) => round2(rows.reduce((a, r) => a + fn(r), 0))
  const total = sum((r) => r.gross)
  const paid = sum((r) => r.paid.paid)
  const due = sum((r) => r.due)
  const taxes = sum((r) => r.taxes.withheld + r.taxes.esv)
  const open = rows.find((r) => r.id === openId) ?? null

  const exportXlsx = async () => {
    setBusy(true)
    try {
      const XLSX = await import('xlsx')
      const book = XLSX.utils.book_new()
      const head = ['Працівник', 'Оформлення', 'Схема', 'Днів', 'Продажі, грн', 'Ставка, грн', 'З продажів, грн', 'Премії, грн', 'Нараховано, грн', `ПДФО ${TAX.pdfo}%, грн`, `Військовий збір ${TAX.vz}%, грн`, 'Утримання, грн', 'На руки, грн', `ЄСВ ${TAX.esv}%, грн`, 'Виплачено, грн', 'До виплати, грн']
      const body = rows.map((r) => [r.name, FORMS[r.form], schemeText(r.scheme), r.calc.days, r.calc.sales, r.calc.rate, r.calc.commission, r.bonus, r.gross, r.taxes.pdfo, r.taxes.vz, r.taxes.deduction, r.taxes.net, r.taxes.esv, r.paid.paid, r.due])
      const totals = ['Разом', '', '', '', ...[4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((i) => round2(body.reduce((a, b) => a + b[i], 0)))]
      const sheet = XLSX.utils.aoa_to_sheet([[`Зарплата · ${placeName(network)} · ${monthName.format(range.from)}`], [], head, ...body, totals])
      sheet['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 40 }, { wch: 8 }, ...Array(12).fill({ wch: 16 })]
      XLSX.utils.book_append_sheet(book, sheet, 'Зарплата')
      const detail = [['Працівник', 'Правило', 'Звідки', 'Кількість', 'База, грн', 'Нараховано, грн']]
      for (const r of rows) for (const l of r.calc.lines) detail.push([r.name, ruleText(l.rule), KIND_LABEL[l.kind](l.name), l.qty, l.base, l.amount])
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(detail), 'Розшифровка')
      XLSX.writeFile(book, `Зарплата — ${placeName(network).replace(/[\\/:*?"<>|]+/g, ' ')} — ${monthName.format(range.from)}.xlsx`, { compression: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <StoreLayout>
      <PageHeader title="Зарплата" description={placeName(network)} />
      <div className="flex flex-wrap items-center gap-3">
        <PeriodPicker value={{ ...period, kind: 'month' }} kinds={['month']} onChange={(next) => setPeriod({ ...next, kind: 'month' })} className="mr-auto" />
        <Button type="button" variant="secondary" disabled={busy} onClick={exportXlsx}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
          Excel
        </Button>
      </div>

      <StatCards>
        <StatCard accent label="Нараховано" value={money(total)} note={monthName.format(range.from)} />
        <StatCard label="Податки й ЄСВ" value={money(taxes)} note={`ПДФО і ВЗ — у день виплати · ЄСВ — до ${dayMonth.format(esvDue(month))}`} />
        <StatCard label="Виплачено на руки" value={money(paid)} note="витрати «Зарплата» у «Фінансах»" />
        <StatCard label="До виплати" value={money(due)} tone={due > 0 ? 'text-gs-amber-fg' : ''} note="на руки, після податків" />
      </StatCards>

      <section className="flex min-w-0 flex-col gap-2">
        <h2 className={PANEL_HEADING}>Працівники</h2>
        <p className="text-xs text-muted-foreground">Натисніть людину, щоб побачити розрахунок, змінити схему чи виплатити.</p>
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Працівник</TableHead>
                <TableHead>Схема</TableHead>
                <TableHead>Продажі</TableHead>
                <TableHead>Нараховано</TableHead>
                <TableHead>На руки</TableHead>
                <TableHead>Виплачено</TableHead>
                <TableHead>До виплати</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <EmptyTableRow colSpan={7} icon={HandCoins} title="Працівників поки немає" />
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id} className="group/row cursor-pointer" onClick={() => setOpenId(r.id)}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell className={cn('max-w-80 truncate', !hasScheme(r.scheme) && 'text-muted-foreground')}>
                      {hasScheme(r.scheme) ? schemeText(r.scheme) : r.calc.lines.length > 0 ? 'Лише з карток товарів' : schemeText(r.scheme)}
                      {r.form === 'fop' && <span className="text-muted-foreground"> · ФОП</span>}
                    </TableCell>
                    <TableCell>{money(r.calc.sales)}</TableCell>
                    <TableCell className="font-medium">{money(r.gross)}</TableCell>
                    <TableCell>{money(r.taxes.net)}</TableCell>
                    <TableCell>{money(r.paid.paid)}</TableCell>
                    <TableCell className={cn(r.due > 0 && 'font-medium text-gs-amber-fg')}>{money(r.due)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      <PersonDialog network={network} row={open} ctx={ctx} range={range} month={month} monthLabel={monthName.format(range.from)} others={rows} onOpenChange={(v) => !v && setOpenId(null)} />
    </StoreLayout>
  )
}

const KIND_LABEL = { product: (name) => `Товар «${name}»`, card: (name) => `Товар «${name}» (з картки)`, group: (name) => `Група «${name}»`, all: () => 'Усі товари' }


/** Вікно людини: «Розрахунок» (звідки сума, «Виплатити N ₴») і «Схема» (змінити). */
function PersonDialog({ network, row, ctx, range, month, monthLabel, others, onOpenChange }) {
  const [shown, setShown] = useState(row)
  if (row && row !== shown) setShown(row)
  const r = row ?? shown
  return (
    <Dialog open={Boolean(row)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{r ? `${r.name} — зарплата` : 'Зарплата'}</DialogTitle>
        </DialogHeader>
        {r && (
          <Tabs key={r.id} defaultValue={hasScheme(r.scheme) ? 'calc' : 'scheme'} className="flex min-h-0 flex-col gap-4">
            <TabsList className="w-full">
              <TabsTrigger value="calc">Розрахунок</TabsTrigger>
              <TabsTrigger value="scheme">Як рахувати</TabsTrigger>
            </TabsList>
            <TabsContent value="calc" className="flex flex-col gap-4">
              <Calculation network={network} row={r} month={month} monthLabel={monthLabel} />
            </TabsContent>
            <TabsContent value="scheme" className="flex flex-col gap-4">
              <SchemeForm key={JSON.stringify(r.scheme)} network={network} row={r} ctx={ctx} others={others} range={range} monthLabel={monthLabel} />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Calculation({ network, row, month, monthLabel }) {
  const { calc, taxes, paid } = row
  const employee = row.form === 'employee'
  const min = minWage(Number(month.slice(0, 4)))
  const esvLeft = round2(taxes.esv - paid.esv)
  return (
    <>
      <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
        <dt>Ставка{row.scheme.rate.per === 'day' ? ` · ${calc.days} дн. × ${money(row.scheme.rate.amount)}` : ''}</dt>
        <dd>{money(calc.rate)}</dd>
        <dt>З продажів · продав на {money(calc.sales)}</dt>
        <dd>{money(calc.commission)}</dd>
        {row.extras
          .filter((e) => e.kind === 'bonus')
          .map((e) => [
            <dt key={`${e.id}-t`}>Премія{e.note ? ` · ${e.note}` : ''}</dt>,
            <dd key={`${e.id}-d`}>{money(e.amount)}</dd>,
          ])}
        <dt className="font-medium text-foreground!">Нараховано за {monthLabel}</dt>
        <dd className="font-semibold">{money(row.gross)}</dd>
        {employee ? (
          <>
            <dt>ПДФО {TAX.pdfo} %</dt>
            <dd>{money(-taxes.pdfo)}</dd>
            <dt>Військовий збір {TAX.vz} %</dt>
            <dd>{money(-taxes.vz)}</dd>
          </>
        ) : (
          <>
            <dt>{row.form === 'owner' ? 'Податки не утримуємо — власник мережі' : 'Податки — платить сам, ФОП підключено до мережі'}</dt>
            <dd>{money(0)}</dd>
          </>
        )}
        {row.extras
          .filter((e) => e.kind === 'deduction')
          .map((e) => [
            <dt key={`${e.id}-t`}>Утримання{e.note ? ` · ${e.note}` : ''}</dt>,
            <dd key={`${e.id}-d`}>{money(-e.amount)}</dd>,
          ])}
        <dt className="font-medium text-foreground!">На руки</dt>
        <dd className="font-semibold">{money(taxes.net)}</dd>
        <dt>Виплачено{paid.list.length > 0 ? ` · ${paid.list.map((p) => `${shortDate(p.date)} — ${money(p.amount)}`).join(', ')}` : ''}</dt>
        <dd>{money(paid.paid)}</dd>
        <dt className="font-medium text-foreground!">До виплати</dt>
        <dd className={cn('font-semibold', row.due > 0 && 'text-gs-amber-fg')}>{money(row.due)}</dd>
        {employee && (
          <>
            <dt>
              ЄСВ {TAX.esv} % — роботодавець зверху, до {dayMonth.format(esvDue(month))}
              {taxes.esvFromMin ? ` · з мінімальної зарплати ${money(min)}` : ''}
            </dt>
            <dd>{money(taxes.esv)}</dd>
          </>
        )}
      </dl>
      {employee && row.gross > 0 && row.gross < min && (
        <Warn>
          Нараховано менше за мінімальну зарплату ({money(min)}). За повністю відпрацьований місяць роботодавець доплачує до мінімальної (ст. 3¹ Закону
          «Про оплату праці»); за неповний робочий час — пропорційно.
        </Warn>
      )}
      {paid.paid > taxes.net && <Warn>Виплачено на {money(round2(paid.paid - taxes.net))} більше, ніж належить на руки. Перевірте записи «Зарплата» у «Фінансах».</Warn>}
      {calc.noCost > 0 && <Warn>У {calc.noCost} позиціях немає ціни закупівлі — відсоток від націнки з них не пораховано.</Warn>}
      {calc.lines.length > 0 && (
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Звідки</TableHead>
                <TableHead>Правило</TableHead>
                <TableHead>Кількість</TableHead>
                <TableHead>{row.scheme.base === 'margin' ? 'Націнка' : 'Продажі'}</TableHead>
                <TableHead>Нараховано</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {calc.lines.map((l) => (
                <TableRow key={l.key}>
                  <TableCell className="max-w-64 truncate">{KIND_LABEL[l.kind](l.name)}</TableCell>
                  <TableCell>{ruleText(l.rule)}</TableCell>
                  <TableCell>{String(l.qty).replace('.', ',')}</TableCell>
                  <TableCell>{money(l.base)}</TableCell>
                  <TableCell className="font-medium">{money(l.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Extras network={network} row={row} month={month} />
      <Payout key={`${row.id}:${row.due}:${esvLeft}`} network={network} row={row} month={month} monthLabel={monthLabel} esvLeft={esvLeft} />
    </>
  )
}

/**
 * «Премії й утримання» за місяць (рішення власника 2026-11-30): рядок — вид («Премія» / «Утримання») → сума → за що → «Додати»;
 * додані — списком із «×». Премія — до нарахованого (з неї податки), утримання — з виплати на руки. Найманому: штрафів закон не
 * дозволяє (ст. 147 КЗпП), утримання — лише за ст. 127 і разом до 20 % (ст. 128) — підказка й попередження.
 */
function Extras({ network, row, month }) {
  const [open, setOpen] = useState(null) // null | 'bonus' | 'deduction'
  const kind = open
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const employee = row.form === 'employee'
  const save = async (list) => {
    setBusy(true)
    setError('')
    try {
      await savePayrollExtras(network.id, row.id, month, list)
      return true
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
      return false
    } finally {
      setBusy(false)
    }
  }
  const add = async (event) => {
    event.preventDefault()
    const extra = cleanExtra({ kind, amount, note, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` })
    if (!extra) return setError('Впишіть суму більшу за нуль')
    if (kind === 'deduction' && !extra.note) return setError('Напишіть, за що утримання')
    if (await save([...row.extras, extra])) {
      setAmount('')
      setNote('')
      setOpen(null)
    }
  }
  const start = (k) => {
    setOpen(k)
    setError('')
  }
  const share = row.taxes.beforeDeduction > 0 ? row.taxes.deduction / row.taxes.beforeDeduction : 0
  return (
    <section className="flex flex-col gap-3 border-t border-gs-a400 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className={PANEL_HEADING}>Премії й утримання</h3>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" aria-pressed={open === 'bonus'} onClick={() => start('bonus')}>
            <Plus aria-hidden="true" />
            Премія
          </Button>
          <Button type="button" variant="secondary" aria-pressed={open === 'deduction'} onClick={() => start('deduction')}>
            <Minus aria-hidden="true" />
            Утримання
          </Button>
        </div>
      </div>
      {row.extras.length === 0 && !open && <p className="text-xs text-muted-foreground">За цей місяць немає. Премія додається до нарахованого, утримання — з суми на руки.</p>}
      {row.extras.length > 0 && (
        <ul className="flex flex-col gap-2">
          {row.extras.map((e) => (
            <li key={e.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {EXTRA_KINDS[e.kind]}
                {e.note ? <span className="text-muted-foreground"> · {e.note}</span> : null}
              </span>
              <span className={cn('tabular-nums', e.kind === 'bonus' ? 'text-gs-green-fg' : 'text-gs-amber-fg')}>{e.kind === 'bonus' ? `+${money(e.amount)}` : money(-e.amount)}</span>
              <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label={`Прибрати: ${EXTRA_KINDS[e.kind]} ${money(e.amount)}`} disabled={busy} onClick={() => save(row.extras.filter((x) => x.id !== e.id))}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form noValidate onSubmit={add} className="flex flex-col gap-3 rounded-xl bg-gs-100 p-3">
          <div className="flex flex-wrap items-center gap-3">
            <AddonField className="w-40">
              <AddonInput autoFocus aria-label={open === 'bonus' ? 'Сума премії' : 'Сума утримання'} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} />
              <AddonText>₴</AddonText>
            </AddonField>
            <Input aria-label="За що" placeholder={open === 'bonus' ? 'За що, напр. план місяця' : 'За що, напр. неповернутий аванс'} value={note} onChange={(e) => setNote(e.target.value)} className="min-w-48 flex-1" maxLength={120} />
          </div>
          {open === 'deduction' && employee && (
            <p className="text-xs text-muted-foreground">
              Штрафувати найманого працівника закон не дозволяє (ст. 147 КЗпП). Утримати можна неповернутий аванс, завдану шкоду тощо (ст. 127 КЗпП); замість штрафу — зменшіть премію.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(null)}>
              Скасувати
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {open === 'bonus' ? 'Додати премію' : 'Додати утримання'}
            </Button>
          </div>
        </form>
      )}
      {employee && share > 0.2 && <Warn>Утримання — {Math.round(share * 100)} % від суми на руки. Закон дозволяє не більше 20 % (у деяких випадках 50 %, ст. 128 КЗпП).</Warn>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}

function Warn({ children }) {
  return (
    <p className="flex items-start gap-2 text-xs text-gs-amber-fg">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

/**
 * Виплата на руки: сума (за замовчуванням — уся решта; «Аванс» — половина), разом з нею — ПДФО й ВЗ пропорційно (витрата «Податки»).
 * ЄСВ — окремою кнопкою, коли сплатили (строк — до 20 числа наступного місяця).
 */
function Payout({ network, row, month, monthLabel, esvLeft }) {
  const [value, setValue] = useState(row.due > 0 ? String(row.due).replace('.', ',') : '')
  const [busy, setBusy] = useState(false)
  const amount = round2(Number(value.replace(/\s/g, '').replace(',', '.')) || 0)
  const employee = row.form === 'employee'
  const tax = employee ? taxForPayout(amount, row.taxes, row.paid) : 0
  const today = toInputDate(new Date())
  const meta = (kind) => ({ userId: row.id, month, ...(kind ? { kind } : {}) })

  const pay = async () => {
    setBusy(true)
    try {
      await addExpense(network.id, { category: 'Зарплата', amount, date: today, storeId: '', note: `${row.name}, ${monthLabel}`, payroll: meta() })
      if (tax > 0) await addExpense(network.id, { category: 'Податки', amount: tax, date: today, storeId: '', note: `ПДФО і ВЗ з зарплати: ${row.name}, ${monthLabel}`, payroll: meta('tax') })
      showNotice({ title: `Виплачено ${money(amount)}`, text: tax > 0 ? `І ${money(tax)} ПДФО й ВЗ — у «Фінансах»` : `${row.name} · ${monthLabel} — у «Фінансах»` })
    } finally {
      setBusy(false)
    }
  }
  const payEsv = async () => {
    setBusy(true)
    try {
      await addExpense(network.id, { category: 'Податки', amount: esvLeft, date: today, storeId: '', note: `ЄСВ ${TAX.esv}%: ${row.name}, ${monthLabel}`, payroll: meta('esv') })
      showNotice({ title: `ЄСВ ${money(esvLeft)} записано`, text: `${row.name} · ${monthLabel} — у «Фінансах» як «Податки»` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-2 border-t border-gs-a400 pt-4">
      <h3 className={PANEL_HEADING}>Виплата</h3>
      {row.due > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <AddonField className="w-48">
              <AddonInput aria-label="Сума на руки" inputMode="decimal" placeholder="0" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.,\s]/g, ''))} />
              <AddonText>₴ на руки</AddonText>
            </AddonField>
            <Button type="button" variant="secondary" onClick={() => setValue(String(round2(row.due / 2)).replace('.', ','))}>
              Аванс — половина
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {employee && tax > 0 ? `Разом з виплатою EBox запише ПДФО й військовий збір ${money(tax)} — їх сплачують у бюджет у день виплати. ` : ''}
            Зарплату платять не рідше двох разів на місяць, з проміжком до 16 днів (ст. 115 КЗпП).
          </p>
          {amount > row.due && <Warn>Більше, ніж лишилось до виплати ({money(row.due)}).</Warn>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{row.taxes.net > 0 ? 'За цей місяць виплачено все.' : 'Нараховувати поки нічого.'}</p>
      )}
      <DialogFooter split>
        {esvLeft > 0 ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={payEsv}>
            ЄСВ сплачено · {money(esvLeft)}
          </Button>
        ) : (
          <span />
        )}
        <Button type="button" disabled={busy || !(amount > 0) || amount > row.due} onClick={pay}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <HandCoins aria-hidden="true" />}
          {amount > 0 ? `Виплатити ${money(amount)}` : 'Виплатити'}
        </Button>
      </DialogFooter>
    </section>
  )
}

/** Правило винятку: число й «% / ₴ за од.» в одному полі. */
function RuleField({ id, rule, onChange, label, placeholder = '0' }) {
  return (
    <AddonField className="w-52 shrink-0">
      <AddonInput
        id={id}
        aria-label={label}
        inputMode="decimal"
        placeholder={placeholder}
        value={rule.value}
        onChange={(e) => onChange({ ...rule, value: e.target.value.replace(/[^\d.,]/g, '') })}
      />
      <AddonSelect label={`${label}: одиниця`} value={rule.type} onValueChange={(type) => onChange({ ...rule, type })} options={TYPE_OPTIONS} />
    </AddonField>
  )
}

const asText = (v) => (v ? String(v).replace('.', ',') : '')
// «З продажів» — одна відповідь замість «від чого» + «тип правила» (рішення власника 2026-11-30: «заплутано»)
const PAY_MODES = [
  { value: 'none', label: 'Нічого' },
  { value: 'sale', label: '% від продажу' },
  { value: 'margin', label: '% від націнки' },
  { value: 'fixed', label: '₴ за штуку' },
]
const modeOf = (scheme) => (!scheme.all ? 'none' : scheme.all.type === 'fixed' ? 'fixed' : scheme.base)
const exceptionsOf = (scheme) => [
  ...Object.entries(scheme.groups).map(([id, r]) => ({ kind: 'group', id, type: r.type, value: asText(r.value) })),
  ...Object.entries(scheme.products).map(([id, r]) => ({ kind: 'product', id, type: r.type, value: asText(r.value) })),
]

/** Рядок схеми: назва й пояснення → під ними керування (сегменти й поле). */
function SchemeRow({ title, text, children }) {
  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      <span className="flex flex-col gap-1">
        <span className="text-sm font-medium">{title}</span>
        {text && <span className="text-xs text-muted-foreground">{text}</span>}
      </span>
      {children}
    </div>
  )
}

/**
 * «Як рахувати» (рішення власника 2026-11-30, спрощення за прикладом Poster: ставка + відсоток з особистих продажів):
 *   зверху — «За {місяць} вийшло б N ₴» (рахується одразу, поки змінюєте);
 *   «Ставка»: «Без ставки / За місяць / За день» і сума;
 *   «З продажів»: «Нічого / % від продажу / % від націнки / ₴ за штуку» і число;
 *   «Окремо для груп і товарів» — лише ті, що додали (пошук «Додати групу чи товар»), а не поле для кожної групи;
 *     з карток товарів («Зарплата продавцю», для всіх) — підказкою;
 *   унизу — «Як у…» (скопіювати з іншого) і «Зберегти».
 */
function SchemeForm({ network, row, ctx, others, range, monthLabel }) {
  const [per, setPer] = useState(row.scheme.rate.per)
  const [amount, setAmount] = useState(asText(row.scheme.rate.amount))
  const [mode, setMode] = useState(modeOf(row.scheme))
  const [allValue, setAllValue] = useState(asText(row.scheme.all?.value))
  const [exceptions, setExceptions] = useState(() => exceptionsOf(row.scheme))
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const groupList = ctx?.groups ?? []
  const groupsById = useMemo(() => new Map(groupList.map((g) => [g.id, g])), [groupList])
  const draft = cleanScheme({
    rate: { per, amount },
    base: mode === 'margin' ? 'margin' : 'sale',
    all: mode === 'none' ? null : { type: mode === 'fixed' ? 'fixed' : 'percent', value: allValue },
    groups: Object.fromEntries(exceptions.filter((x) => x.kind === 'group' && groupsById.has(x.id)).map((x) => [x.id, x])),
    products: Object.fromEntries(exceptions.filter((x) => x.kind === 'product').map((x) => [x.id, x])),
  })
  const preview = ctx && range ? payrollFor({ ...ctx, scheme: draft, userId: row.id, range }) : null

  const nameOf = (x) => (x.kind === 'group' ? groupPath(groupList, x.id) || 'Група (видалено)' : (ctx?.productsById.get(x.id)?.name ?? 'Товар (видалено)'))
  const found = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('uk')
    if (!q || !ctx) return []
    const taken = new Set(exceptions.map((x) => `${x.kind}:${x.id}`))
    const groups = groupList.filter((g) => !taken.has(`group:${g.id}`) && g.name.toLocaleLowerCase('uk').includes(q)).slice(0, 4).map((g) => ({ kind: 'group', id: g.id, name: groupPath(groupList, g.id) }))
    const match = productMatcher(query.trim())
    const products = []
    for (const p of ctx.products) {
      if (products.length === 6) break
      if (!taken.has(`product:${p.id}`) && match?.(p)) products.push({ kind: 'product', id: p.id, name: p.name, sku: p.sku })
    }
    return [...groups, ...products]
  }, [query, ctx, exceptions, groupList])
  // зарплата з карток товарів (для всіх) — показуємо, щоб було видно, звідки ще гроші
  const cards = useMemo(() => (ctx?.products ?? []).filter((p) => cleanRule(p.payroll) && !exceptions.some((x) => x.kind === 'product' && x.id === p.id)), [ctx, exceptions])

  const copyFrom = (id) => {
    const s = others.find((o) => o.id === id)?.scheme
    if (!s) return
    setPer(s.rate.per)
    setAmount(asText(s.rate.amount))
    setMode(modeOf(s))
    setAllValue(asText(s.all?.value))
    setExceptions(exceptionsOf(s))
  }
  const save = async () => {
    if (per !== 'none' && draft.rate.per === 'none') return setError('Впишіть суму ставки')
    if (mode !== 'none' && !draft.all) return setError(mode === 'fixed' ? 'Впишіть, скільки гривень за проданий товар' : 'Впишіть відсоток від 0 до 100')
    if (exceptions.some((x) => !cleanRule(x))) return setError('У винятках: відсоток — від 0 до 100, сума — більша за нуль')
    setBusy(true)
    setError('')
    try {
      await savePayrollScheme(network.id, row.id, hasScheme(draft) ? draft : null)
      showNotice({ title: 'Збережено', text: schemeText(draft) })
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
    } finally {
      setBusy(false)
    }
  }
  const copyable = others.filter((o) => o.id !== row.id && hasScheme(o.scheme))
  const min = minWage(new Date().getFullYear())
  const monthAmount = Number(String(amount).replace(/\s/g, '').replace(',', '.')) || 0

  return (
    <>
      {preview && (
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl bg-gs-accent/10 px-4 py-3">
          <span className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">За {monthLabel} за цією схемою</span>
            <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{money(preview.total)}</span>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            ставка {money(preview.rate)} + з продажів {money(preview.commission)} · продав на {money(preview.sales)}
          </span>
        </div>
      )}

      <ListBox>
        <SchemeRow title="Ставка" text={per === 'day' ? 'День рахується, коли людина провела хоча б один чек.' : 'Гроші незалежно від продажів.'}>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Ставка" options={Object.entries(RATE_PER).map(([value, label]) => ({ value, label: value === 'day' ? 'За день' : label }))} value={per} onChange={setPer} stretch={false} />
            {per !== 'none' && (
              <AddonField className="w-44">
                <AddonInput aria-label="Сума ставки" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,\s]/g, ''))} />
                <AddonText>{per === 'month' ? '₴ / міс' : '₴ / день'}</AddonText>
              </AddonField>
            )}
          </div>
          {row.form === 'employee' && per === 'month' && monthAmount > 0 && monthAmount < min && (
            <Warn>Менше за мінімальну зарплату ({money(min)}). За повний робочий час підсумок за місяць має бути не менший — інакше доплата до мінімальної.</Warn>
          )}
        </SchemeRow>
        <SchemeRow title="З продажів" text={mode === 'margin' ? 'Націнка — продаж мінус ціна закупівлі.' : 'Від того, що людина продала сама; повернення зменшують.'}>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="З продажів" options={PAY_MODES} value={mode} onChange={setMode} stretch={false} />
            {mode !== 'none' && (
              <AddonField className="w-36">
                <AddonInput aria-label={mode === 'fixed' ? 'Гривень за проданий товар' : 'Відсоток'} inputMode="decimal" placeholder="0" value={allValue} onChange={(e) => setAllValue(e.target.value.replace(/[^\d.,]/g, ''))} />
                <AddonText>{mode === 'fixed' ? '₴ / шт' : '%'}</AddonText>
              </AddonField>
            )}
          </div>
        </SchemeRow>
      </ListBox>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Окремо для груп і товарів</h3>
        <p className="text-xs text-muted-foreground">
          Наприклад, мотоцикли — 500 ₴ за штуку, а решта — 3 %. Діє найточніше: товар, потім його група (і її підгрупи), потім «З продажів».
        </p>
        {exceptions.length > 0 && (
          <ListBox as="ul" aria-label="Окремі правила">
            {exceptions.map((x) => (
              <li key={`${x.kind}:${x.id}`} className="flex items-center gap-3 px-3 py-2">
                {x.kind === 'group' ? <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate text-sm">{nameOf(x)}</span>
                <RuleField id={`pay-${x.kind}-${x.id}`} label={nameOf(x)} rule={x} onChange={(next) => setExceptions(exceptions.map((y) => (y === x ? { ...y, ...next } : y)))} />
                <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label={`Прибрати: ${nameOf(x)}`} onClick={() => setExceptions(exceptions.filter((y) => y !== x))}>
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ListBox>
        )}
        <SearchBox value={query} onChange={setQuery} placeholder={groupList.length ? 'Додати групу чи товар: назва, артикул, штрихкод' : 'Додати товар: назва, артикул, штрихкод'} label="Додати групу чи товар" />
        {found.length > 0 && (
          <ul className="flex flex-col">
            {found.map((f) => (
              <li key={`${f.kind}:${f.id}`}>
                <button
                  type="button"
                  className="flex min-h-9 w-full items-center gap-2 rounded-md px-3 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100"
                  onClick={() => {
                    setExceptions([...exceptions, { kind: f.kind, id: f.id, type: f.kind === 'product' ? 'fixed' : 'percent', value: '' }])
                    setQuery('')
                  }}
                >
                  {f.kind === 'group' ? <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-xs text-muted-foreground">{f.kind === 'group' ? 'група' : f.sku}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {cards.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Ще з карток товарів, для всіх працівників:{' '}
            {cards
              .slice(0, 3)
              .map((p) => `«${p.name}» — ${ruleText(cleanRule(p.payroll))}`)
              .join(', ')}
            {cards.length > 3 ? ` і ще ${cards.length - 3}` : ''}; змінюють у картці товару — «Зарплата продавцю».
          </p>
        )}
      </section>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter split>
        {copyable.length > 0 ? (
          <Select value="" onValueChange={copyFrom}>
            <SelectTrigger className="w-auto" aria-label="Скопіювати схему з іншого працівника">
              <SelectValue placeholder="Як у…" />
            </SelectTrigger>
            <SelectContent>
              {copyable.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span />
        )}
        <Button type="button" disabled={busy} onClick={save}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          Зберегти
        </Button>
      </DialogFooter>
    </>
  )
}
