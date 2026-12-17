import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight, BarChart3, CalendarDays, ReceiptText } from 'lucide-react'

import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'
import { NotFound } from '@/components/not-found'
import { RangeCalendar, dateText, dayStart, shortDateText } from '@/components/date-picker'
import { Pill, PillRow } from '@/components/pill'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint } from '@/components/ui/tooltip'
import { useWideScreen } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { usePlaceChoice } from '@/hooks/use-place-choice'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { groupsOf } from '@/lib/discounts-core'
import { qtyFormat } from '@/lib/format'
import { placesWith } from '@/lib/menu'
import { can, soloOf } from '@/lib/networks'
import { pluralWord, PRODUCT_FORMS } from '@/lib/plural'
import {
  REPORT_PERIODS, addPrevious, buildReport, dayText, periodRange, productDetails, receiptsIn, totalsOf, trimHours,
} from '@/lib/reports'
import { networkPath, networkReceiptsPath, receiptsPath } from '@/lib/routes'
import { cn } from '@/lib/utils'

/* ───────────── формати ───────────── */

const uah0 = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 })
const money0 = (v) => uah0.format(Math.round(v) || 0)
const pct = (v) => `${qtyFormat.format(Math.round(v * 10) / 10)}%`
const qtyText = (x) => `${qtyFormat.format(x.qty)} ${x.unit}`.trim()
const change = (cur, prev) => (prev > 0 ? ((cur - prev) / prev) * 100 : null)
const checksText = (n) => `${qtyFormat.format(n)} ${pluralWord(n, ['чек', 'чеки', 'чеків'])}`

/** Скільки товарів показати в рейтингу (решта — одним рядком «Інші товари»). */
const TOP = 50

/**
 * «Звіти» (власник 2026-12-12, варіант A «Огляд на одній сторінці»): угорі точка й період → підсумки (виручка, прибуток, чеки,
 * середній чек, повернення — зі зміною до попереднього періоду) → виручка по днях / годинах (поточний період — акцентом,
 * попередній — блідим стовпчиком позаду) → рейтинг: товари, продавці, групи, оплати. Товар відкриває праву панель: продано,
 * виручка, прибуток, націнка, по днях, хто продав, повернення, «Чеки з товаром».
 * Бачать: точки з правилом «Бачити виручку й підсумки змін» (revenue); прибуток і собівартість — лише з «Бачити ціну закупівлі»
 * (purchasePrice) у кожній вибраній точці. Склади не продають — у виборі лише магазини.
 */
export function ReportsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const places = useMemo(() => placesWith(network, ['revenue'], ['stores']), [network])
  const choice = usePlaceChoice(`ebox.reportsAt.${networkId}`, places, ALL_PLACES)
  const key = choice.places.map((p) => p.key).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stores = useMemo(() => choice.places.map((p) => p.item), [key, network])
  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!places.length) return <Navigate to={networkPath(network.id)} replace />
  const picker = places.length > 1 && !soloOf(network) ? <PlaceSelect label="Магазин" allLabel={network.access?.isOwner ? undefined : 'Усі мої магазини'} places={places} value={choice.value} onChange={choice.choose} /> : null
  return <Reports network={network} stores={stores} at={choice.all ? null : choice.value} picker={picker} />
}

/** «Зараз», що оновлюється раз на хвилину: «Сьогодні» й межі періодів переходять через північ самі. */
function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(id)
  }, [])
  return now
}

const TABS = [
  { value: 'products', label: 'Товари' },
  { value: 'sellers', label: 'Продавці' },
  { value: 'groups', label: 'Групи' },
  { value: 'payments', label: 'Оплати' },
  // фіскальні, не фіскальні й тестові чеки — окремо (власник 2026-12-12: «отображай все … пометки», варіант 2)
  { value: 'kinds', label: 'Чеки' },
]

function Reports({ network, stores, at, picker }) {
  const wide = useWideScreen()
  const navigate = useNavigate()
  const now = useNow()
  const openShifts = useShifts()
  const history = useShiftHistory()
  const [period, setPeriod] = useState('week')
  const [custom, setCustom] = useState(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [tab, setTab] = useState('products')
  const [selectedId, setSelectedId] = useState(null)

  const many = stores.length > 1
  useEffect(() => {
    document.title = `Звіти · ${many ? network.name : (stores[0]?.name ?? network.name)} — EBox`
  }, [many, network, stores])

  // прибуток і собівартість — лише з правилом «Бачити ціну закупівлі» в кожній вибраній точці
  const seesProfit = stores.length > 0 && stores.every((s) => can(network, s.id, 'purchasePrice'))
  const hasGroups = groupsOf(network).length > 0
  const tabs = TABS.filter((t) => (t.value !== 'groups' || hasGroups))
  const shownTab = tabs.some((t) => t.value === tab) ? tab : 'products'

  const minute = Math.floor(now.getTime() / 60000)
  const r = useMemo(() => {
    const shifts = [...Object.values(openShifts), ...history]
    const ids = stores.map((s) => s.id)
    const range = periodRange(period, custom, now)
    const cur = receiptsIn(shifts, ids, range.from, range.to)
    const prev = receiptsIn(shifts, ids, range.prevFrom, range.prevTo)
    const report = buildReport(cur, range, network)
    addPrevious(report.chart, prev, range)
    const chart = range.unit === 'hour' ? trimHours(report.chart, now) : report.chart
    const empty = cur.length === 0 && prev.length === 0
    return { range, report, chart, p: totalsOf(prev), empty }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openShifts, history, stores, period, custom, network, minute])

  const t = r.report.totals
  const selected = useMemo(() => (selectedId ? productDetails(r.report, selectedId) : null), [r.report, selectedId])
  // товар зник із періоду (змінили період чи точку) — панель закривається
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null)
  }, [selectedId, selected])

  const noCostAll = seesProfit && r.report.products.length > 0 && r.report.noCost === r.report.products.length
  const figures = [
    { label: 'Виручка', value: money0(t.revenue), d: change(t.revenue, r.p.revenue) },
    seesProfit && {
      label: 'Прибуток',
      value: noCostAll ? '—' : money0(t.profit),
      d: change(t.profit, r.p.profit),
      // без ціни закупівлі прибуток товару невідомий — кажемо, скільки таких
      note: r.report.noCost > 0 ? `${qtyFormat.format(r.report.noCost)} ${pluralWord(r.report.noCost, PRODUCT_FORMS)} без ціни закупівлі` : null,
    },
    { label: 'Чеків', value: qtyFormat.format(t.count), d: change(t.count, r.p.count) },
    { label: 'Середній чек', value: money0(t.avg), d: change(t.avg, r.p.avg) },
    { label: 'Повернення', value: t.returns ? `−${money0(t.returns)}` : money0(0), d: change(t.returns, r.p.returns), invert: true },
  ].filter(Boolean)

  const choosePeriod = (value) => {
    if (value === 'custom') setCustomOpen((v) => !v)
    else setPeriod(value)
  }
  const receiptsOf = (product) => {
    const base = soloOf(network) ? receiptsPath(network.id, stores[0].id) : networkReceiptsPath(network.id, at ?? ALL_PLACES)
    navigate(`${base}${base.includes('?') ? '&' : '?'}q=${encodeURIComponent(product.name)}`)
  }

  const { head, rows } = rankedRows(shownTab, r.report, seesProfit)
  const everyLabel = r.chart.length > 16 ? (wide ? 2 : 5) : !wide && r.chart.length > 8 ? 2 : 1

  return (
    <StoreLayout
      // кнопки періоду прикріплені вгорі (власник 2026-12-12: «закрепи верхние кнопки»): на ПК — рядок над колонкою, що
      // прокручується; на телефоні — скло вгорі прикріплює все над [data-glass-body]
      header={
        <>
          <Popover open={wide && customOpen} onOpenChange={(v) => !v && setCustomOpen(false)}>
          <div className="flex flex-wrap items-center gap-3">
            {picker}
            <PillRow label="Період" className="max-lg:basis-full">
              {REPORT_PERIODS.map((o) => {
                const pill = (
                  <Pill key={o.value} selected={period === o.value} onClick={() => choosePeriod(o.value)} data-custom-period={o.value === 'custom' || undefined}>
                    {o.value === 'custom' && <CalendarDays aria-hidden="true" className="max-sm:hidden" />}
                    {o.value === 'custom' && period === 'custom' ? r.range.label : o.label}
                  </Pill>
                )
                return o.value === 'custom' && wide ? <PopoverAnchor key={o.value} asChild>{pill}</PopoverAnchor> : pill
              })}
            </PillRow>
          </div>
          {wide && (
            <PopoverContent
              className="w-[22.5rem] p-3"
              // натиск на саму «Свій період» закриває список кнопкою, а не як «натиск поза»
              onInteractOutside={(e) => e.target.closest?.('[data-custom-period]') && e.preventDefault()}
            >
              <PeriodForm
                key={String(customOpen)}
                wide
                value={custom}
                now={now}
                onApply={(value) => {
                  setCustom(value)
                  setPeriod('custom')
                  setCustomOpen(false)
                }}
              />
            </PopoverContent>
          )}
          </Popover>
        </>
      }
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(v) => !v && setSelectedId(null)}
          title={selected?.product.name ?? ''}
          footer={
            selected && (
              <div className="flex flex-wrap justify-end gap-3">
                <Button type="button" variant="secondary" onClick={() => receiptsOf(selected.product)}>
                  <ReceiptText aria-hidden="true" />
                  Чеки з товаром
                </Button>
              </div>
            )
          }
        >
          {selected && <ProductDetails details={selected} seesProfit={seesProfit} unit={r.range.unit} />}
        </SidePanel>
      }
    >
      <h1 className="sr-only">Звіти</h1>
      <CustomPeriodDialog
        open={!wide && customOpen}
        onOpenChange={setCustomOpen}
        value={custom}
        now={now}
        onApply={(value) => {
          setCustom(value)
          setPeriod('custom')
          setCustomOpen(false)
        }}
      />
      <div data-glass-body className="flex flex-1 flex-col gap-3">
      {r.empty ? (
        <EmptyState icon={BarChart3} title={period === 'today' ? 'Сьогодні продажів ще немає' : 'За цей період продажів немає'} />
      ) : (
        <>
          {/* праворуч відкрито товар — місця менше: підсумки в два ряди, суми видно повністю */}
          <section aria-label="Підсумки" className="@container">
            <div className={cn('grid grid-cols-2 gap-3', figures.length === 5 ? 'lg:@min-[34rem]:grid-cols-3 lg:@min-[54rem]:grid-cols-5' : 'lg:@min-[44rem]:grid-cols-4')}>
            {figures.map((f, i) => (
              <div key={f.label} className={cn('flex min-w-0 flex-col gap-1', i === 0 && figures.length % 2 === 1 && 'max-lg:col-span-2 lg:@max-[34rem]:col-span-2')}>
                <span className="text-sm text-muted-foreground">{f.label}</span>
                <span className="truncate text-2xl leading-tight font-semibold tracking-tight tabular-nums lg:text-3xl">{f.value}</span>
                {f.note ? (
                  <span className="text-xs text-muted-foreground">{f.note}</span>
                ) : (
                  <Delta value={f.d} vs={r.range.vs} invert={f.invert} />
                )}
              </div>
            ))}
            </div>
          </section>
          <section aria-label="Виручка" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold">{r.range.unit === 'hour' ? 'Виручка по годинах' : r.range.unit === 'week' ? 'Виручка по тижнях' : 'Виручка по днях'}{inThousands(r.chart) ? ', тис. ₴' : ''}</h2>
              <Legend cur={r.range.label} prev={r.range.prevLabel} />
            </div>
            <BarChart points={r.chart} height={wide ? 192 : 144} everyLabel={everyLabel} unit={r.range.unit} />
          </section>
          <section aria-label="Рейтинг" className="flex flex-col gap-3">
            {/* ПК: «Рейтинг» ліворуч, кнопки праворуч — як «Виручка по днях» і легенда (власник 2026-12-12, варіант C);
                телефон: кнопки звичайні, зайві гортаються вбік (власник 2026-12-17) */}
            <div className="flex items-center justify-between gap-3">
              {wide && <h2 className="text-base font-semibold">Рейтинг</h2>}
              <PillRow label="Що показати" className="max-lg:flex-1 lg:justify-end">
                {tabs.map((o) => (
                  <Pill key={o.value} selected={shownTab === o.value} onClick={() => setTab(o.value)}>
                    {o.label}
                  </Pill>
                ))}
              </PillRow>
            </div>
            {wide ? (
              <div className={`${TABLE_FRAME} rows-clip`}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">№</TableHead>
                      {head.map((h, i) => (
                        <TableHead key={h.label} data-align={h.start ? 'start' : undefined} className={narrowHide(head, i)}>
                          {h.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 && <EmptyTableRow colSpan={head.length + 1} icon={BarChart3} title="Продажів немає" />}
                    {rows.map((row, i) => {
                      const open = row.opens ? () => setSelectedId(row.id) : null
                      return (
                        <TableRow
                          key={row.id}
                          tabIndex={open ? 0 : undefined}
                          data-state={row.id === selectedId ? 'selected' : undefined}
                          onClick={open ?? undefined}
                          onKeyDown={
                            open
                              ? (e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    open()
                                  }
                                }
                              : undefined
                          }
                          className={cn(open && 'cursor-pointer outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue')}
                        >
                          <TableCell className="text-muted-foreground tabular-nums">{row.muted ? '' : i + 1}</TableCell>
                          <TableCell data-align={row.start ? 'start' : undefined} className={cn('min-w-56 @max-[34rem]:min-w-36 font-medium whitespace-normal', row.muted && 'text-muted-foreground')}>
                            <span className="line-clamp-2 [overflow-wrap:anywhere]">{row.name}</span>
                          </TableCell>
                          {row.cells.map((c, j) => (
                            <TableCell key={j} className={cn('tabular-nums', narrowHide(head, j + 1))}>
                              {c}
                            </TableCell>
                          ))}
                          <TableCell className={narrowHide(head, head.length - 1)}>
                            <Share value={row.share} fill={(row.share / (rows[0]?.share || 1)) * 100} />
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : rows.length === 0 ? (
              <EmptyState icon={BarChart3} title="Продажів немає" />
            ) : (
              <RankList rows={rows} selectedId={selectedId} onOpen={setSelectedId} />
            )}
          </section>
        </>
      )}
      </div>
    </StoreLayout>
  )
}

/* ───────────── рейтинг ───────────── */

/** Дуже вузька таблиця (малий екран і відкритий товар праворуч): лишаються назва й гроші, решта стовпців ховається. */
const narrowHide = (head, i) => (i === 0 || ['Виручка', 'Сума'].includes(head[i].label) ? undefined : '@max-[34rem]:hidden')

/** Рядки вкладки: { head, rows: [{ id, name, start?, cells, share, sub, value, opens?, muted? }] }. Частка — від виручки. */
function rankedRows(tab, report, seesProfit) {
  const profit = (x) => (x.profit == null || x.noCost ? '—' : money0(x.profit))
  if (tab === 'products') {
    const R = report.goodsRevenue || 1
    const top = report.products.slice(0, TOP)
    const rest = report.products.slice(TOP)
    const rows = top.map((x) => ({
      id: x.id,
      name: x.name,
      start: true,
      opens: true,
      cells: [qtyText(x), money0(x.revenue), ...(seesProfit ? [profit(x)] : [])],
      share: (x.revenue / R) * 100,
      sub: [qtyText(x), seesProfit && x.profit != null && !x.noCost && `прибуток ${money0(x.profit)}`].filter(Boolean).join(' · '),
      value: money0(x.revenue),
    }))
    if (rest.length) {
      const revenue = rest.reduce((s, x) => s + x.revenue, 0)
      const known = rest.every((x) => !x.noCost)
      const p = rest.reduce((s, x) => s + (x.profit ?? 0), 0)
      rows.push({
        id: 'other',
        name: `Інші товари (${qtyFormat.format(rest.length)})`,
        start: true,
        muted: true,
        cells: ['—', money0(revenue), ...(seesProfit ? [known ? money0(p) : '—'] : [])],
        share: (revenue / R) * 100,
        sub: `${qtyFormat.format(rest.length)} тов.`,
        value: money0(revenue),
      })
    }
    return {
      head: [{ label: 'Товар', start: true }, { label: 'Продано' }, { label: 'Виручка' }, ...(seesProfit ? [{ label: 'Прибуток' }] : []), { label: 'Частка' }],
      rows,
    }
  }
  if (tab === 'sellers') {
    const R = report.sellers.reduce((s, x) => s + Math.max(0, x.revenue), 0) || 1
    return {
      head: [{ label: 'Продавець' }, { label: 'Чеків' }, { label: 'Виручка' }, { label: 'Середній чек' }, ...(seesProfit ? [{ label: 'Прибуток' }] : []), { label: 'Частка' }],
      rows: report.sellers.map((s) => ({
        id: s.id,
        name: s.name,
        cells: [qtyFormat.format(s.count), money0(s.revenue), money0(s.avg), ...(seesProfit ? [profit(s)] : [])],
        share: (Math.max(0, s.revenue) / R) * 100,
        sub: `${checksText(s.count)} · середній ${money0(s.avg)}`,
        value: money0(s.revenue),
      })),
    }
  }
  if (tab === 'groups') {
    const R = report.goodsRevenue || 1
    return {
      head: [{ label: 'Група' }, { label: 'Товарів' }, { label: 'Виручка' }, ...(seesProfit ? [{ label: 'Прибуток' }] : []), { label: 'Частка' }],
      rows: report.groups.map((g) => ({
        id: g.id,
        name: g.name,
        muted: g.muted,
        cells: [qtyFormat.format(g.count), money0(g.revenue), ...(seesProfit ? [profit(g)] : [])],
        share: (g.revenue / R) * 100,
        sub: [`${qtyFormat.format(g.count)} тов.`, seesProfit && g.profit != null && `прибуток ${money0(g.profit)}`].filter(Boolean).join(' · '),
        value: money0(g.revenue),
      })),
    }
  }
  if (tab === 'kinds') {
    const K = report.kinds.reduce((s, x) => s + Math.max(0, x.revenue), 0) || 1
    return {
      head: [{ label: 'Чеки' }, { label: 'Чеків' }, { label: 'Сума' }, { label: 'Середній чек' }, { label: 'Частка' }],
      rows: report.kinds.map((x) => ({
        id: x.id,
        name: x.name,
        cells: [qtyFormat.format(x.count), money0(x.revenue), money0(x.avg)],
        share: (Math.max(0, x.revenue) / K) * 100,
        sub: `${checksText(x.count)} · середній ${money0(x.avg)}`,
        value: money0(x.revenue),
      })),
    }
  }
  const R = report.payments.reduce((s, x) => s + Math.max(0, x.revenue), 0) || 1
  return {
    head: [{ label: 'Оплата' }, { label: 'Чеків' }, { label: 'Сума' }, { label: 'Середній чек' }, { label: 'Частка' }],
    rows: report.payments.map((x) => ({
      id: x.id,
      name: x.name,
      cells: [qtyFormat.format(x.count), money0(x.revenue), money0(x.avg)],
      share: (Math.max(0, x.revenue) / R) * 100,
      sub: `${checksText(x.count)} · середній ${money0(x.avg)}`,
      value: money0(x.revenue),
    })),
  }
}

/** Рейтинг на телефоні: № · назва й підпис · сума праворуч; під ними — смужка частки. Без ліній. */
function RankList({ rows, selectedId, onOpen }) {
  const max = Math.max(...rows.map((r) => r.share), 1)
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row, i) => {
        const body = (
          <>
            <span className="flex w-full min-w-0 items-start gap-3">
              <span className="w-5 shrink-0 pt-px text-sm text-muted-foreground tabular-nums">{row.muted ? '' : i + 1}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn('text-sm font-medium [overflow-wrap:anywhere]', row.muted && 'text-muted-foreground')}>{row.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{row.sub}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{row.value}</span>
            </span>
            <span className="flex items-center gap-3 pl-8">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-gs-100">
                <span className="block h-full rounded-full bg-gs-accent" style={{ width: `${Math.max(2, (row.share / max) * 100)}%` }} />
              </span>
              <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{pct(row.share)}</span>
            </span>
          </>
        )
        const cls = 'flex w-full flex-col gap-2 rounded-md px-3 py-3 text-left'
        return (
          <li key={row.id}>
            {row.opens ? (
              <button
                type="button"
                onClick={() => onOpen(row.id)}
                className={cn(cls, 'outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', row.id === selectedId && 'bg-gs-a100')}
              >
                {body}
              </button>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/* ───────────── дрібниці ───────────── */

function Delta({ value, vs, invert = false }) {
  // попереднього періоду немає — порівнювати ні з чим; рядок лишається (нічого не стрибає)
  if (value == null) return <span aria-hidden="true" className="h-4" />
  // без змін — сіро, без стрілки
  if (Math.abs(value) < 0.05) return <span className="flex min-w-0 flex-wrap gap-x-1 text-xs text-muted-foreground tabular-nums">0%<span className="max-xl:hidden">{vs}</span></span>
  const up = value >= 0
  const good = invert ? !up : up
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground tabular-nums">
      <span className={cn('inline-flex shrink-0 items-center font-medium', good ? 'text-gs-green-fg' : 'text-destructive')}>
        <Icon aria-hidden="true" className="size-3.5" />
        {up ? '+' : '−'}
        {pct(Math.abs(value))}
      </span>
      {/* «до минулого тижня» — на ПК від 1280px; не вміщається поруч — другим рядком, а не обрізано */}
      <span className="max-xl:hidden">{vs}</span>
    </span>
  )
}

/** Частка: тонка смужка (довжина — відносно лідера, fill) + відсоток. */
function Share({ value, fill = value }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1.5 w-20 @max-[42rem]:hidden overflow-hidden rounded-full bg-gs-100">
        <span className="block h-full rounded-full bg-gs-accent" style={{ width: `${Math.max(2, Math.min(100, fill))}%` }} />
      </span>
      <span className="w-12 text-right text-muted-foreground tabular-nums">{pct(value)}</span>
    </span>
  )
}

function niceScale(max) {
  const steps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000, 1000000]
  const step = steps.find((s) => Math.ceil(max / s) <= 5) ?? 2000000
  const n = Math.max(1, Math.ceil(max / step))
  return { top: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) }
}
const chartMax = (points) => Math.max(1, ...points.flatMap((p) => [p.value, p.prev]))
/** Шкала в тисячах (тоді «тис. ₴» — раз у заголовку, а не біля кожного числа) — коли верх від 1 000 ₴. */
const inThousands = (points) => niceScale(chartMax(points)).top >= 1000
const tickText = (v, thousands) => qtyFormat.format(thousands ? v / 1000 : v)

/** Стовпчики: поточний період — акцентом, попередній — блідий стовпчик позаду. Наведення — сума словами. */
function BarChart({ points, height = 192, everyLabel = 1, unit }) {
  const { top, ticks } = niceScale(chartMax(points))
  const h = (v) => `${(Math.max(0, v) / top) * 100}%`
  const titleOf = (p) => (unit === 'hour' ? `${p.label}:00–${Number(p.label) + 1}:00` : (p.title ?? p.label))
  return (
    <div className="flex gap-3">
      <div className="relative w-14 shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums" style={{ height }} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
            {tickText(t, top >= 1000)}
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="relative" style={{ height }}>
          {ticks.map((t) => (
            <span key={t} aria-hidden="true" className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-gs-400' : 'border-gs-line')} style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <ul className="absolute inset-0 flex items-end gap-1">
            {points.map((p) => (
              <Hint key={p.key} label={`${titleOf(p)}: ${money0(p.value)}${p.prev ? ` · було ${money0(p.prev)}` : ""}`}>
                <li aria-label={`${titleOf(p)}: ${money0(p.value)}`} className="relative flex h-full min-w-0 flex-1 items-end justify-center">
                  <span className="absolute bottom-0 w-[72%] max-w-16 rounded-t-[4px] bg-gs-200" style={{ height: h(p.prev) }} />
                  <span className="relative w-[44%] max-w-10 min-w-1 rounded-t-[4px] bg-gs-accent" style={{ height: h(p.value) }} />
                </li>
              </Hint>
            ))}
          </ul>
        </div>
        {/* підпис — над серединою свого стовпчика й ширший за нього (на телефоні стовпчик місяця ~9px — «13» різалось до «1»);
            останній — завжди, а сусідній з ним звичайний ховаємо, щоб не налазили */}
        <div className="flex h-4 gap-1" aria-hidden="true">
          {points.map((p, i) => {
            const last = points.length - 1
            const shown = i === last || (i % everyLabel === 0 && last - i >= Math.ceil(everyLabel / 2))
            return (
              <span key={p.key} className="relative min-w-0 flex-1">
                {shown && <span className={cn('absolute text-xs whitespace-nowrap text-muted-foreground tabular-nums', i === last && points.length > 10 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>{p.label}</span>}
              </span>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function Legend({ cur, prev }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-gs-accent" />
        {cur}
      </span>
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-gs-200" />
        {prev}
      </span>
    </span>
  )
}

/* ───────────── права панель товару ───────────── */

function ProductDetails({ details, seesProfit, unit }) {
  const { product, chart, sellers, returns } = details
  const known = !product.noCost && product.profit != null
  const facts = [
    ['Продано', qtyText(product)],
    ['Виручка', money0(product.revenue)],
    ...(seesProfit ? [['Прибуток', known ? money0(product.profit) : '—'], ['Націнка', known && product.markup != null ? pct(product.markup) : '—']] : []),
  ]
  const points = unit === 'hour' ? trimHours(chart) : chart
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
        {facts.map(([k, v]) => (
          <div key={k} className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="truncate text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {seesProfit && !known && <p className="text-xs text-muted-foreground">Ціни закупівлі в чеках немає — прибуток невідомий</p>}
      <section aria-label={unit === 'hour' ? 'По годинах' : 'По днях'} className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">{unit === 'hour' ? 'По годинах' : unit === 'week' ? 'По тижнях' : 'По днях'}</h3>
        <BarChart points={points.map((p) => ({ ...p, prev: 0 }))} height={112} everyLabel={points.length > 8 ? Math.ceil(points.length / 7) : 1} unit={unit} />
      </section>
      {sellers.length > 0 && (
        <section aria-label="Хто продав" className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Хто продав</h3>
          {sellers.map((s) => (
            <div key={s.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="text-muted-foreground tabular-nums">{qtyFormat.format(Math.round(s.qty * 1000) / 1000)} {product.unit}</span>
              <span className="w-24 text-right font-medium tabular-nums">{money0(s.money)}</span>
            </div>
          ))}
        </section>
      )}
      {returns.length > 0 && (
        <section aria-label="Повернення" className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">Повернення</h3>
          {returns.map((x) => (
            <div key={x.id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {dayText(x.at)} · {x.who}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {qtyFormat.format(x.qty)} {product.unit}
              </span>
              <span className="w-24 text-right font-medium tabular-nums">−{money0(x.money)}</span>
            </div>
          ))}
        </section>
      )}
    </>
  )
}

/* ───────────── «Свій період» ───────────── */

/**
 * «Свій період»: один календар — перший натиск ставить початок, другий кінець; помилились — натискаєте інший день, календар
 * не закривається, доки не натиснете «Показати» (власник 2026-12-12: «если человек ошибся … снова открывать календарь?!
 * … с кнопкой сделай в стиле сайта»). Назва місяця відкриває список місяців.
 * ПК — випадає під кнопкою «Свій період», унизу рядок: вибраний період і скільки днів ліворуч, «Показати» праворуч.
 * Телефон — вікно на весь екран: період угорі, «Показати» внизу на всю ширину, як в інших вікнах.
 */
const daysBetween = (a, b) => Math.round((dayStart(b) - dayStart(a)) / 86400000) + 1
function periodText(range, short) {
  const fmt = short ? shortDateText : dateText
  if (!range.from) return <span className="text-gs-1000">Оберіть перший день</span>
  if (!range.to) return <>{fmt(range.from)} — <span className="text-gs-1000">оберіть останній день</span></>
  const n = daysBetween(range.from, range.to)
  return <>{fmt(range.from)} — {fmt(range.to)} · {qtyFormat.format(n)} {pluralWord(n, ['день', 'дні', 'днів'])}</>
}

function PeriodForm({ value, now, onApply, formId, wide }) {
  const today = dayStart(now)
  const [range, setRange] = useState(() => (value ? { from: dayStart(value.from), to: dayStart(value.to) } : { from: null, to: null }))
  const ready = Boolean(range.from && range.to)
  const submit = (e) => {
    e.preventDefault()
    if (ready) onApply(range)
  }
  const text = (
    <p className="min-w-0 text-sm text-muted-foreground tabular-nums" aria-live="polite">
      {periodText(range, wide)}
    </p>
  )
  return (
    <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-3">
      {!wide && text}
      <RangeCalendar value={range} onChange={setRange} max={today} today={today} />
      {wide && (
        <div className="flex items-center justify-between gap-3">
          {text}
          <Button type="submit" disabled={!ready} className="shrink-0">
            Показати
          </Button>
        </div>
      )}
    </form>
  )
}

function CustomPeriodDialog({ open, onOpenChange, value, now, onApply }) {
  const formId = "custom-period-form"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Свій період</DialogTitle>
          <DialogDescription className="sr-only">Оберіть на календарі перший і останній день звіту</DialogDescription>
        </DialogHeader>
        {open && <PeriodForm formId={formId} value={value} now={now} onApply={onApply} />}
        <DialogFooter>
          <Button type="submit" form={formId}>
            Показати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

