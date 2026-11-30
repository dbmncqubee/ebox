import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { CircleAlert, CircleCheck, FileSpreadsheet, Landmark, Loader2, Printer } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'
import { PageHeader } from '@/components/page'
import { PANEL_DL, PANEL_HEADING } from '@/components/panel-styles'
import { PeriodPicker, useSharedPeriod } from '@/components/reports/period-picker'
import { StatCard, StatCards, trendOf } from '@/components/stat-card'
import { StoreLayout } from '@/components/store/side-panel'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useNetwork } from '@/hooks/use-networks'
import { useRates } from '@/hooks/use-rates'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { useSuppliers } from '@/hooks/use-suppliers'
import { BASE_CURRENCY, formatUah, resolveRate, toUah } from '@/lib/currencies'
import { dateTimeShort, qtyFormat } from '@/lib/format'
import { reportStores } from '@/lib/menu'
import { canNetwork, placeName } from '@/lib/networks'
import { fopLabel, fopsOf } from '@/lib/fop-core'
import { loadFopTax } from '@/lib/fops'
import { BankStatement } from '@/components/reports/bank-statement'
import { getAuthSnapshot } from '@/lib/auth'
import { printA4 } from '@/lib/printers'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { receiptPlace, unitOfStore } from '@/lib/prro'
import { exportReportXlsx, reportHtml } from '@/lib/report-export'
import { buildReport, docsReport, fromInputDate, periodRange, previousRange, stockMovement, toInputDate } from '@/lib/reports'
import { storeEvents } from '@/lib/shifts'
import { DOC_TYPES, lineDelta } from '@/lib/stock-docs'
import { cn } from '@/lib/utils'

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))
// на сторінці — перші рядки довгих таблиць (швидко й на 20 000 товарів); усе — у файлі Excel
const SHOWN = 50

/** Справжні чеки, якщо хоч одна каса вибраних магазинів робоча чи вимкнена (або кас немає); усі тестові — тестові. */
function fiscalOf(network, storeIds) {
  const registrars = storeIds.flatMap((id) => (unitOfStore(network, id)?.registrars ?? []).filter((r) => !r.closed))
  return registrars.length === 0 || registrars.some((r) => r.mode === 'production' || r.mode === 'off')
}

/**
 * «Звіти» мережі — для бухгалтера (повернуто 2026-11-30, без декларацій і подання в ДПС; правило «Бачити звіти», роль «Бухгалтер»):
 * вид періоду → точка → «Друк / PDF» і «Excel» (головна) праворуч; сам період → головні числа → оплата і ПДВ →
 * Z-звіти → по днях → документи «Облік» → рух товару (оборотна відомість) → товари. Довгі таблиці — перші 50 рядків,
 * повністю — у файлі Excel (аркуші «Підсумок», «По днях», «Z-звіти», «Чеки», «Товари», «Продавці», «Рух товару», «Документи»).
 */
export function ReportsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const openShifts = useShifts()
  const history = useShiftHistory()
  const allDocs = useStockDocs()
  const suppliers = useSuppliers()
  const rates = useRates()
  const allProducts = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const [period, setPeriod] = useSharedPeriod()
  const [place, setPlace] = useState(ALL_PLACES)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = network ? `Звіти · ${placeName(network)} — EBox` : 'Звіти — EBox'
  }, [network])

  const { kind, anchor, custom } = period
  const range = useMemo(() => periodRange(kind, anchor, kind === 'custom' ? { from: fromInputDate(custom.from), to: fromInputDate(custom.to) } : null), [kind, anchor, custom])
  const stores = useMemo(() => reportStores(network), [network])
  const points = useMemo(() => stores.map((item) => ({ key: item.id, kind: 'stores', item })), [stores])
  const ids = useMemo(() => (stores.some((s) => s.id === place) ? [place] : stores.map((s) => s.id)), [stores, place])
  const events = useMemo(() => ids.flatMap((id) => storeEvents(id, openShifts, history)), [ids, openShifts, history])
  const fiscal = network ? fiscalOf(network, ids) : true

  const calc = useMemo(() => {
    if (!network) return null
    const currencies = network.currencies ?? []
    const uah = (amount, code) => (!code || code === BASE_CURRENCY ? amount : toUah(amount, resolveRate(currencies, code, rates)))
    const products = allProducts.filter((p) => p.networkId === network.id)
    const byId = new Map(products.map((p) => [p.id, p]))
    // ціна закупівлі в гривнях (собівартість старих чеків і суми залишку); немає — null
    const priceOf = (p) => (p && Number(p.purchasePrice) > 0 ? uah(Number(p.purchasePrice), p.purchaseCurrency) : null)
    const registrars = new Map(stores.flatMap((s) => (unitOfStore(network, s.id)?.registrars ?? []).map((r) => [r.id, r.name])))
    const opts = { fiscalOnly: fiscal, registrarName: (id) => registrars.get(id) ?? (String(id).startsWith('local:') ? 'Каса без ПРРО' : 'Каса'), costOf: (id) => priceOf(byId.get(id)) }
    const report = buildReport(events, range, opts)
    // той самий відрізок попереднього періоду — для «↑ N %» на картках
    const prevRange = previousRange(kind, range)
    const prev = prevRange ? { ...buildReport(events, prevRange, opts).totals, label: prevRange.label } : null
    const docs = allDocs.filter((d) => d.networkId === network.id)
    const names = new Map([...network.stores, ...network.warehouses].map((x) => [x.id, x.name]))
    const supplierNames = new Map(suppliers.filter((s) => s.networkId === network.id).map((s) => [s.id, s.name]))
    const movement = stockMovement({ products, locationIds: ids, events, docs, range, lineDelta, priceOf })
    const docRows = docsReport({ docs, locationIds: ids, range, placeName: (id) => names.get(id) ?? '—', supplierName: (id) => supplierNames.get(id) ?? '', lineDelta, toUah: uah })
    return { report: { ...report, movement, docs: docRows }, prev }
  }, [network, allProducts, stores, events, range, kind, fiscal, allDocs, suppliers, rates, ids])

  if (!network) return null
  if (!stores.length) return <Navigate to="/" replace />
  const { report, prev } = calc
  const me = getAuthSnapshot()?.currentUser?.id
  const myFop = fopsOf(network).find((f) => (f.own ? network.ownerId : f.userId) === me && (f.own || f.consentAt)) ?? null
  const t = report.totals
  const one = ids.length === 1 ? stores.find((s) => s.id === ids[0]) : null
  const placeLabel = one ? one.name : placeName(network)

  // шапка файлу й друку: суб’єкт (ФОП, ІД / ПН), магазин, період
  const exportCtx = () => {
    const first = receiptPlace(network, ids[0])
    const subjects = new Set(ids.map((id) => receiptPlace(network, id).subject).filter(Boolean))
    return {
      subject: subjects.size <= 1 ? first.subject : [...subjects].join(', '),
      taxLine: subjects.size <= 1 ? first.taxLine : '',
      storeName: placeLabel,
      address: one ? first.address : '',
      period: range.label,
      fiscal,
      bucket: range.bucket,
    }
  }
  const run = async (what, job) => {
    setBusy(what)
    setError('')
    try {
      await job()
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    } finally {
      setBusy('')
    }
  }

  const stockStart = report.movement.reduce((a, m) => a + (m.startSum ?? 0), 0)
  const stockEnd = report.movement.reduce((a, m) => a + (m.endSum ?? 0), 0)
  const noPrice = report.movement.filter((m) => m.price == null && (m.start || m.end)).length
  const days = report.buckets.filter((b) => b.sales || b.returns)
  const bucketName = range.bucket === 'month' ? 'Місяць' : range.bucket === 'hour' ? 'Година' : 'Дата'

  return (
    <StoreLayout>
      <PageHeader title="Звіти" description={placeName(network)} />
      <div className="flex flex-wrap items-center gap-3">
        <PeriodPicker value={period} onChange={setPeriod} className="mr-auto" />
        {points.length > 1 && <PlaceSelect places={points} value={one ? one.id : ALL_PLACES} onChange={setPlace} />}
        <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => run('print', () => printA4(reportHtml(report, exportCtx())))}>
          {busy === 'print' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
          Друк / PDF
        </Button>
        <Button type="button" disabled={Boolean(busy)} onClick={() => run('xlsx', () => exportReportXlsx(report, exportCtx()))}>
          {busy === 'xlsx' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
          Excel
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!fiscal && (
        <p className="flex items-start gap-2 text-sm text-gs-amber-fg">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>Каси тестові — у звіті тестові чеки, для податкової звітності вони не годяться.</span>
        </p>
      )}

      <StatCards>
        <StatCard accent label="Виручка" value={money(t.net)} note="продажі мінус повернення" trend={prev && trendOf(t.net, prev.net, true, `до ${prev.label}`)} />
        <StatCard label="Продажі" value={money(t.sales)} note={`${t.salesCount} чек.`} trend={prev && trendOf(t.sales, prev.sales, true, `до ${prev.label}`)} />
        <StatCard label="Повернення" value={money(-t.returns)} note={`${t.returnsCount} чек.`} trend={prev && trendOf(t.returns, prev.returns, false, `до ${prev.label}`)} />
        <StatCard label="Z-звітів" value={String(report.zReports.length)} note={t.salesCount ? `середній чек ${money(t.average)}` : ''} />
      </StatCards>

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2">
          <h2 className={PANEL_HEADING}>Оплата</h2>
          <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
            <dt>Готівкою</dt>
            <dd>{money(t.cash)}</dd>
            <dt>Карткою</dt>
            <dd>{money(t.card)}</dd>
            {t.discount > 0 && (
              <>
                <dt>Знижка бонусами (не у виручці)</dt>
                <dd>{money(t.discount)}</dd>
              </>
            )}
            <dt className="font-medium text-foreground!">Виручка</dt>
            <dd className="font-semibold">{money(t.net)}</dd>
          </dl>
        </section>
        {report.taxes?.length ? (
          <section className="flex min-w-0 flex-col gap-2">
            <h2 className={PANEL_HEADING}>ПДВ за ставками</h2>
            <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
              {report.taxes.map((tax) => (
                <TaxRow key={tax.key} tax={tax} />
              ))}
            </dl>
          </section>
        ) : (
          <section className="flex min-w-0 flex-col gap-2">
            <h2 className={PANEL_HEADING}>Залишок товару за ціною закупівлі</h2>
            <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
              <dt>На початок періоду</dt>
              <dd>{money(Math.round(stockStart * 100) / 100)}</dd>
              <dt>На кінець періоду</dt>
              <dd>{money(Math.round(stockEnd * 100) / 100)}</dd>
            </dl>
            {noPrice > 0 && <p className="text-xs text-muted-foreground">Без ціни закупівлі: {noPrice} товарів — у сумі не враховано.</p>}
          </section>
        )}
      </div>

      <DpsCheck key={`${network.id}:${range.from.getTime()}:${ids.join(',')}`} network={network} range={range} events={events} storeIds={ids} />

      {/* свій рахунок ФОП (людина — ФОП цієї мережі): повний дохід = чеки + на рахунок; рахунок не ділиться на магазини — лише «Усі місця» */}
      {myFop && ids.length === stores.length && <BankStatement from={range.from} to={range.to} tin={myFop.taxId ?? ''} checks={t.net} />}

      <ReportSection title="Реєстр Z-звітів" note="Для звірки з кабінетом ДПС: фіскальний номер кожного Z-звіту.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Закрито</TableHead>
              <TableHead>Каса</TableHead>
              <TableHead>Зміна</TableHead>
              <TableHead>Фіскальний № Z</TableHead>
              <TableHead className="text-right">Виручка</TableHead>
              <TableHead className="text-right">Готівка</TableHead>
              <TableHead className="text-right">Картка</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.zReports.length === 0 ? (
              <EmptyTableRow colSpan={7} title="За цей період змін не закривали" />
            ) : (
              report.zReports.slice(0, SHOWN).map((z) => (
                <TableRow key={`${z.registrar}:${z.number}:${z.closedAt}`}>
                  <TableCell className="tabular-nums">{dateTimeShort.format(new Date(z.closedAt))}</TableCell>
                  <TableCell>{z.registrar}</TableCell>
                  <TableCell className="tabular-nums">{z.number}</TableCell>
                  <TableCell className="tabular-nums">{z.zFiscalNumber || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(z.net)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(z.cash)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(z.card)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <More count={report.zReports.length} />
      </ReportSection>

      {days.length > 1 && (
        <ReportSection title={range.bucket === 'month' ? 'По місяцях' : range.bucket === 'hour' ? 'По годинах' : 'По днях'}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{bucketName}</TableHead>
                <TableHead className="text-right">Продажі</TableHead>
                <TableHead className="text-right">Повернення</TableHead>
                <TableHead className="text-right">Виручка</TableHead>
                <TableHead className="text-right">Готівка</TableHead>
                <TableHead className="text-right">Картка</TableHead>
                <TableHead className="text-right">Чеків</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map((b) => (
                <TableRow key={b.key}>
                  <TableCell className="tabular-nums">{b.label}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(b.sales)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(-b.returns)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(b.net)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(b.cash)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(b.card)}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ReportSection>
      )}

      <ReportSection title="Документи обліку" note="Проведені прихід, списання, інвентаризація й переміщення за період — за цінами закупівлі.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Дата</TableHead>
              <TableHead>Документ</TableHead>
              <TableHead>Точка</TableHead>
              <TableHead>Постачальник</TableHead>
              <TableHead className="text-right">Сума</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.docs.length === 0 ? (
              <EmptyTableRow colSpan={5} title="За цей період документів немає" />
            ) : (
              report.docs.slice(0, SHOWN).map((d) => (
                <TableRow key={d.key}>
                  <TableCell className="tabular-nums">{dateTimeShort.format(new Date(d.at))}</TableCell>
                  <TableCell>
                    {DOC_TYPES[d.type]?.title ?? d.type}
                    {d.number ? ` № ${d.number}` : ''}
                  </TableCell>
                  <TableCell>{d.place}</TableCell>
                  <TableCell className="text-muted-foreground">{d.supplier || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {d.sum != null ? money(d.sum) : `−${formatUah(d.shortage)} / +${formatUah(d.surplus)}`}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <More count={report.docs.length} />
      </ReportSection>

      <ReportSection title="Рух товару" note="Оборотна відомість у кількості: на початок → прихід → продано → списано → інше (інвентаризація, переміщення) → на кінець.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Товар</TableHead>
              <TableHead className="text-right">На початок</TableHead>
              <TableHead className="text-right">Прихід</TableHead>
              <TableHead className="text-right">Продано</TableHead>
              <TableHead className="text-right">Списано</TableHead>
              <TableHead className="text-right">Інше</TableHead>
              <TableHead className="text-right">На кінець</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.movement.length === 0 ? (
              <EmptyTableRow colSpan={7} title="Руху товару за цей період немає" />
            ) : (
              report.movement.slice(0, SHOWN).map((m) => (
                <TableRow key={m.key}>
                  <TableCell className="min-w-48">
                    <span className="block truncate">{m.name}</span>
                    {m.sku && <span className="block text-xs text-muted-foreground">{m.sku}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{qtyFormat.format(m.start)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qtyFormat.format(m.received)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qtyFormat.format(m.sold)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qtyFormat.format(m.written)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qtyFormat.format(m.other)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {qtyFormat.format(m.end)} {m.unit}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <More count={report.movement.length} />
      </ReportSection>

      <ReportSection title="Продані товари">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Товар</TableHead>
              <TableHead className="text-right">Кількість</TableHead>
              <TableHead className="text-right">Сума</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.products.length === 0 ? (
              <EmptyTableRow colSpan={3} title="За цей період продажів немає" />
            ) : (
              report.products.slice(0, SHOWN).map((p) => (
                <TableRow key={p.key}>
                  <TableCell className="min-w-48">
                    <span className="block truncate">{p.name}</span>
                    {p.sku && <span className="block text-xs text-muted-foreground">{p.sku}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {qtyFormat.format(p.quantity)} {p.unit}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.sum)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <More count={report.products.length} />
      </ReportSection>
    </StoreLayout>
  )
}


function TaxRow({ tax }) {
  return (
    <>
      <dt>
        {tax.letter} · {tax.name}
        {tax.prc ? ` ${tax.prc}%` : ''}
      </dt>
      <dd>
        {money(tax.sum)} <span className="text-muted-foreground">з обігу {money(tax.turnover)}</span>
      </dd>
    </>
  )
}

/** Розділ звіту: назва → пояснення → таблиця в рамці (8px між частинами). */
function ReportSection({ title, note, children }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className={PANEL_HEADING}>{title}</h2>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <div className={TABLE_FRAME}>{children[0] ?? children}</div>
      {children[1]}
    </section>
  )
}

/** Довга таблиця — «Ще N — у файлі Excel». */
function More({ count }) {
  if (count <= SHOWN) return null
  return <p className="text-xs text-muted-foreground">Показано перші {SHOWN} з {count} — усі рядки у файлі Excel.</p>
}

const round2 = (v) => Math.round(v * 100) / 100

/**
 * «Звірка з ДПС» (рішення власника 2026-11-30): виручка EBox по кожній касі ДПС проти Z-звітів у ДПС за той самий період
 * (ключами ФОП мережі — як ліміт ФОП, lib/fops loadFopTax; лише хто керує ФОП). Розходиться — підказка, де шукати.
 * «Каса без ПРРО» й тестові каси в ДПС не йдуть — їх не звіряємо.
 */
function DpsCheck({ network, range, events, storeIds }) {
  const [state, setState] = useState(null) // { rows, dps, ebox, errors } | { loading, progress }
  const registrars = storeIds.flatMap((id) => (unitOfStore(network, id)?.registrars ?? []).filter((r) => r.fiscalNumber && r.mode === 'production'))
  if (!registrars.length || !canNetwork(network, 'fops')) return null
  const names = new Map(registrars.map((r) => [String(r.fiscalNumber), r.name || `Каса ${r.fiscalNumber}`]))
  const fiscalOfId = new Map(registrars.map((r) => [r.id, String(r.fiscalNumber)]))

  const check = async () => {
    setState({ loading: true })
    try {
      const from = range.from.getTime()
      const to = range.to.getTime()
      const inRange = (date) => {
        const t = new Date(`${date}T12:00:00`).getTime()
        return t >= from && t < to
      }
      // ДПС: Z-звіти всіх ФОП мережі за роки періоду (+ відкрита зміна, якщо період сьогоднішній)
      const dps = new Map()
      const errors = []
      const years = [...new Set([range.from.getFullYear(), new Date(to - 1).getFullYear()])]
      const today = Date.now() >= from && Date.now() < to
      for (const fop of fopsOf(network).filter((f) => f.own || f.consentAt)) {
        for (const year of years) {
          try {
            const reply = await loadFopTax(network.id, fop.id, { year, refresh: true, onProgress: (progress) => setState({ loading: true, progress, fop: fopLabel(fop) }) })
            for (const z of reply.zreps ?? []) {
              if (!names.has(String(z.registrar)) || !inRange(z.date)) continue
              dps.set(String(z.registrar), round2((dps.get(String(z.registrar)) ?? 0) + z.realiz - z.ret))
            }
            if (today && year === new Date().getFullYear()) for (const o of reply.open ?? []) if (names.has(String(o.registrar))) dps.set(String(o.registrar), round2((dps.get(String(o.registrar)) ?? 0) + o.realiz - o.ret))
            errors.push(...(reply.errors ?? []))
          } catch (err) {
            errors.push(`${fopLabel(fop)}: ${err?.message || 'ДПС не відповіла'}`)
          }
        }
      }
      // EBox: справжні чеки кас ДПС за період
      const ebox = new Map()
      for (const e of events) {
        if (e.type !== 'receipt' && e.type !== 'return') continue
        const fiscal = fiscalOfId.get(e.shift.registrarId)
        if (!fiscal || e.receipt.mode !== 'production') continue
        const t = new Date(e.at).getTime()
        if (!(t >= from && t < to)) continue
        ebox.set(fiscal, round2((ebox.get(fiscal) ?? 0) + (e.type === 'return' ? -1 : 1) * (e.receipt.total ?? 0)))
      }
      const rows = [...names].map(([fiscal, name]) => ({ fiscal, name, ebox: ebox.get(fiscal) ?? 0, dps: dps.get(fiscal) ?? 0 }))
      setState({ rows, errors })
    } catch (err) {
      setState({ rows: [], errors: [err?.message || 'Не вдалося звірити'] })
    }
  }

  const rows = state?.rows ?? []
  const diff = round2(rows.reduce((a, r) => a + r.ebox - r.dps, 0))
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className={PANEL_HEADING}>Звірка з ДПС</h2>
          <p className="text-xs text-muted-foreground">Виручка EBox по кожній касі проти Z-звітів у кабінеті ДПС за цей самий період.</p>
        </div>
        <Button type="button" variant="secondary" disabled={state?.loading} onClick={check}>
          {state?.loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Landmark aria-hidden="true" />}
          {state?.loading ? (state.progress?.shifts ? `ДПС: ${state.progress.read} з ${state.progress.shifts}` : 'Читаємо ДПС…') : 'Звірити з ДПС'}
        </Button>
      </div>
      {state?.rows && (
        <>
          <div className={TABLE_FRAME}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Каса</TableHead>
                  <TableHead>Фіскальний №</TableHead>
                  <TableHead className="text-right">EBox</TableHead>
                  <TableHead className="text-right">ДПС (Z-звіти)</TableHead>
                  <TableHead className="text-right">Різниця</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const d = round2(r.ebox - r.dps)
                  return (
                    <TableRow key={r.fiscal}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell className="tabular-nums">{r.fiscal}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.ebox)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.dps)}</TableCell>
                      <TableCell className={cn('text-right font-medium tabular-nums', d === 0 ? 'text-gs-green-fg' : 'text-gs-amber-fg')}>{d === 0 ? '✓' : money(d)}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          {diff === 0 && !state.errors.length ? (
            <p className="flex items-center gap-2 text-sm text-gs-green-fg">
              <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
              Виручка EBox і ДПС збігається.
            </p>
          ) : diff !== 0 ? (
            <p className="flex items-start gap-2 text-sm text-gs-amber-fg">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Різниця {money(diff)}. Зазвичай це офлайн-чеки, які каса ще не надіслала в ДПС, або чеки, пробиті на цій касі іншою програмою.
                Перевірте журнал каси за ці дні.
              </span>
            </p>
          ) : null}
          {state.errors.length > 0 && <p className="text-xs text-muted-foreground">Не все прочитано з ДПС: {state.errors.slice(0, 3).join('; ')}</p>}
        </>
      )}
    </section>
  )
}
