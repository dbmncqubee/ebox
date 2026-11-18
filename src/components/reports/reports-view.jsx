import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Banknote, BarChart3, CircleAlert, CircleCheck, CreditCard, FileSpreadsheet, FileText, Landmark, Loader2, Printer, Send } from 'lucide-react'

import { BarChart, ChartLegend } from '@/components/bar-chart'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { PanelIconButton } from '@/components/panel-icon-button'
import { DeclarationDialog } from '@/components/store/declaration-dialog'
import { DocPreview } from '@/components/store/doc-preview'
import { DeclarationTiles, REJECTED } from '@/components/reports/declaration-tiles'
import { PeriodKinds, PeriodStrip } from '@/components/reports/period-picker'
import { SubmitDialog } from '@/components/reports/submit-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint } from '@/components/ui/tooltip'
import { useKep } from '@/hooks/use-kep'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import { can } from '@/lib/networks'
import { DECLARATION_TYPES, declarationHtml, dpsIncomeFor, fetchDpsIncome, fetchFiledDeclarations, fetchPayerCard } from '@/lib/declaration'
import { regimeOf, saveRegime, savedRegime } from '@/lib/tax-regime'
import { printA4 } from '@/lib/printers'
import { receiptPlace, unitOfStore } from '@/lib/prro'
import { deleteReport, filedFor, getReportsSnapshot, isFiledInDps, mergeCabinetDeclarations, setSubmission, subscribe as subscribeReports } from '@/lib/report-history'
import { exportReportXlsx, reportHtml } from '@/lib/report-export'
import { abcOf, buildReport, fromInputDate, groupsReport, periodRange, previousRange, stockMovement, toInputDate } from '@/lib/reports'
import { groupPath, groupsOf } from '@/lib/discounts'
import { lineDelta } from '@/lib/stock-docs'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { storeEvents } from '@/lib/shifts'
import { cn } from '@/lib/utils'
import { Block, ListBox, ListRow } from '@/components/list-box'
import { BankStatement } from '@/components/reports/bank-statement'

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))
const qty = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const dateTime = new Intl.DateTimeFormat('uk-UA', {
  dateStyle: 'short',
  timeStyle: 'short',
})
const dayFmt = new Intl.DateTimeFormat('uk-UA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
const percent = new Intl.NumberFormat('uk-UA', {
  style: 'percent',
  maximumFractionDigits: 0,
})
const ALL = '__all'

const SERIES = [
  { key: 'cash', label: 'Готівка', className: 'fill-primary' },
  { key: 'card', label: 'Картка', className: 'fill-chart-2' },
]

/** Історія звітів (усі мережі пристрою). */
const useReports = () => useSyncExternalStore(subscribeReports, getReportsSnapshot)

/**
 * Каси вибраних магазинів працюють у бойовому режимі (хоч одна) — звіт за фіскальними чеками;
 * усі в тестовому — за тестовими. Кас немає — фіскальні (звіт порожній). places — [{ network, store }].
 */
function fiscalFor(places) {
  const registrars = places.flatMap(({ network, store }) => (unitOfStore(network, store.id)?.registrars ?? []).filter((r) => !r.closed))
  return registrars.length === 0 || registrars.some((r) => r.mode === 'production')
}

/**
 * Однакові подання з кабінету ДПС (той самий РНОКПП, форма, період, тип, «довідкова» і ті самі рядки — декларацію
 * подали двічі) — одним рядком: лишається остання не відхилена, у неї repeats — скільки ще таких самих подань.
 * Список уже відсортований (новіші вище).
 */
function collapseRepeats(list) {
  const groups = new Map()
  const out = []
  for (const r of list) {
    const d = r.declaration
    if (r.source !== 'cabinet' || !d?.lines || !Object.keys(d.lines).length) {
      out.push(r)
      continue
    }
    const key = JSON.stringify([d.details?.tin, d.form, d.year, d.q, d.type, Boolean(d.reference), d.lines])
    const g = groups.get(key)
    if (!g) {
      const entry = { ...r, repeats: 0 }
      groups.set(key, entry)
      out.push(entry)
    } else {
      g.repeats++
      // показуємо прийняту: перша (новіша) не прийнята, а ця — ні → беремо цю
      if (REJECTED.test(g.dps?.status ?? '') && !REJECTED.test(r.dps?.status ?? '')) Object.assign(g, { ...r, repeats: g.repeats })
    }
  }
  return out
}

/** Запис історії — один раз (звіт по кількох мережах зберігається копією в кожній: groupId). */
const groupOf = (r) => r.groupId ?? r.id

/**
 * «Звіти» на головній — по всіх бізнесах людини: networks — її мережі; магазини — лише ті, де є правило
 * «Бачити звіти». Вибір «Усі бізнеси / мережа / магазин». Зліва: рядок інструментів (магазини → період →
 * вид періоду (PeriodKinds), праворуч «Декларація» (canDeclare), «Документ» → стрічка періодів (PeriodStrip)) → плитки → графік → «Оплата» й «Каси» →
 * «Товари» → «Реєстр Z-звітів» → «ПДВ» → «Історія декларацій». Чеки — за режимом кас.
 * «Документ» — праворуч документ за вибраний період і магазини (A4 на весь екран, «Друкувати» на принтер «Документи A4»,
 * «Excel»), без запису в історію. Декларація з історії — праворуч: A4, «Зберегти XML», «Позначити поданою».
 */
export function ReportsView({ networks, canDeclare = false, title }) {
  const openShifts = useShifts()
  const history = useShiftHistory()
  const allReports = useReports()

  // вид періоду: останній вибраний на цьому пристрої, спершу — «День» (рішення власника 2026-11-17)
  const [kind, setKind] = useState(() => {
    try {
      return localStorage.getItem(KIND_KEY) || 'day'
    } catch {
      return 'day'
    }
  })
  const [anchor, setAnchor] = useState(() => new Date())
  const [custom, setCustom] = useState(() => {
    const today = new Date()
    return {
      from: toInputDate(new Date(today.getFullYear(), today.getMonth(), 1)),
      to: toInputDate(today),
    }
  })
  const [filter, setFilter] = useState(ALL) // ALL | 'net:<id>' | 'store:<id>'
  const [selectedId, setSelectedId] = useState(null) // декларація з історії праворуч
  const [docOpen, setDocOpen] = useState(false) // документ за вибраний період праворуч (живий, без історії)
  const [declaring, setDeclaring] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  // усі магазини людини зі звітами: [{ network, store }]
  const allPlaces = useMemo(
    () => networks.flatMap((network) => network.stores.filter((store) => can(network, store.id, 'reportsView')).map((store) => ({ network, store }))),
    [networks]
  )
  const reportNetworks = networks.filter((n) => allPlaces.some((p) => p.network.id === n.id))
  const places = useMemo(
    () =>
      filter === ALL
        ? allPlaces
        : filter.startsWith('net:')
          ? allPlaces.filter((p) => p.network.id === filter.slice(4))
          : allPlaces.filter((p) => p.store.id === filter.slice(6)),
    [allPlaces, filter]
  )
  const placeOf = (storeId) => allPlaces.find((p) => p.store.id === storeId)
  const eventsOf = (ids) => ids.flatMap((id) => storeEvents(id, openShifts, history))
  const events = useMemo(() => eventsOf(places.map((p) => p.store.id)), [places, openShifts, history])
  const fiscal = fiscalFor(places)
  const range = useMemo(
    () => periodRange(kind, anchor, kind === 'custom' ? { from: fromInputDate(custom.from), to: fromInputDate(custom.to) } : null),
    [kind, anchor, custom]
  )
  const registrars = useMemo(
    () => new Map(networks.flatMap((n) => n.stores.flatMap((s) => (unitOfStore(n, s.id)?.registrars ?? []).map((r) => [r.id, r.name])))),
    [networks]
  )
  const registrarName = (id) => registrars.get(id) ?? 'Каса'
  // собівартість: з чека (на момент продажу), для старих чеків — поточна ціна закупівлі товару (гривнева)
  const allProducts = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const costOf = useMemo(() => {
    const map = new Map(allProducts.map((p) => [p.id, p]))
    return (id) => {
      const p = map.get(id)
      if (!p || !(Number(p.purchasePrice) > 0) || (p.purchaseCurrency && p.purchaseCurrency !== 'UAH')) return null
      return Number(p.purchasePrice)
    }
  }, [allProducts])
  const report = useMemo(() => buildReport(events, range, { fiscalOnly: fiscal, registrarName, costOf }), [events, range, fiscal, registrars, costOf])
  // той самий звіт за попередній період — стрілка «до попереднього» під виручкою, прибутком і середнім чеком
  const prevReport = useMemo(
    () => (kind === 'custom' && !custom.from ? null : buildReport(events, previousRange(kind, anchor, range), { fiscalOnly: fiscal, registrarName, costOf })),
    [events, kind, anchor, range, fiscal, registrars, costOf, custom]
  )
  // залишки на суму (за ціною закупівлі, гривневі) у вибраних магазинах — зараз
  const stockValue = useMemo(() => {
    let sum = 0
    for (const { network, store } of places) {
      for (const p of allProducts) {
        if (p.networkId !== network.id) continue
        const q = Number(p.stock?.[store.id] ?? 0)
        if (q > 0 && Number(p.purchasePrice) > 0 && (!p.purchaseCurrency || p.purchaseCurrency === 'UAH')) sum += q * Number(p.purchasePrice)
      }
    }
    return Math.round(sum * 100) / 100
  }, [places, allProducts])

  // ABC за виручкою і продажі за групами товарів (поточна група товару)
  const abc = useMemo(() => abcOf(report.products), [report.products])
  const groups = useMemo(() => {
    const byId = new Map(allProducts.map((p) => [p.id, p]))
    const nets = new Map(networks.map((n) => [n.id, groupsOf(n)]))
    if (![...nets.values()].some((g) => g.length)) return null
    return groupsReport(report.products, (id) => {
      const p = byId.get(id)
      const list = p && nets.get(p.networkId)
      return p?.groupId && list ? { id: `${p.networkId}:${p.groupId}`, name: groupPath(list, p.groupId) || 'Без групи' } : null
    })
  }, [report.products, allProducts, networks])
  // рух товару за період у вибраних магазинах (оборотна відомість)
  const docs = useStockDocs()
  const movement = useMemo(() => {
    const nets = new Set(places.map((p) => p.network.id))
    return stockMovement({
      products: allProducts.filter((p) => nets.has(p.networkId)),
      locationIds: places.map((p) => p.store.id),
      events,
      docs,
      range,
      lineDelta,
    })
  }, [places, allProducts, events, docs, range])

  // історія — декларації (кожна один раз, хоч і лежить копією в кожній мережі ФОП) і ЛИШЕ платника з поточного ключа КЕП
  // (замінили ключ на іншу людину — декларації попереднього платника не показуємо; рішення власника 2026-11-18)
  const kep = useKep()
  const keyTin = String(kep?.taxId ?? '').trim()
  const seen = new Set()
  const reports = collapseRepeats(allReports
    .filter((r) => {
      if (r.kind !== 'declaration' || !reportNetworks.some((n) => n.id === r.networkId) || seen.has(groupOf(r))) return false
      const tin = String(r.declaration?.details?.tin ?? '').trim()
      if (canDeclare && keyTin && tin && tin !== keyTin) return false
      seen.add(groupOf(r))
      return true
    })
    .sort(
      (a, b) =>
        (b.declaration?.year ?? 0) - (a.declaration?.year ?? 0) ||
        (b.declaration?.q ?? 0) - (a.declaration?.q ?? 0) ||
        String(b.filedAt ?? b.createdAt).localeCompare(String(a.filedAt ?? a.createdAt))
    ))

  // подані декларації з кабінету ДПС — у історію (раз на 10 хв); лише власник, своїм ключем КЕП
  const ownerNetwork = networks.find((n) => n.access.isOwner) ?? null
  // бойові чеки EBox за період по касах (ідентифікатор каси — «prro-<фіскальний номер>»): { fiscal → { income, cash, card } }
  const eboxSales = useMemo(() => {
    const out = new Map()
    for (const s of [...history, ...Object.values(openShifts ?? {})]) {
      const fiscal = String(s?.registrarId ?? '').replace(/^prro-/, '')
      if (!fiscal) continue
      for (const r of s.receipts ?? []) {
        if ((r.mode ?? s.mode) !== 'production') continue
        const at = new Date(r.createdAt ?? r.at ?? 0)
        if (at < range.from || at >= range.to) continue
        const sign = r.type === 'return' ? -1 : 1
        const parts = r.payments ? r.payments : r.method === 'card' ? { cash: 0, card: r.total } : { cash: r.total, card: 0 }
        const e = out.get(fiscal) ?? { income: 0, cash: 0, card: 0 }
        e.income = Math.round((e.income + sign * r.total) * 100) / 100
        e.cash = Math.round((e.cash + sign * (parts.cash ?? 0)) * 100) / 100
        e.card = Math.round((e.card + sign * (parts.card ?? 0)) * 100) / 100
        out.set(fiscal, e)
      }
    }
    return out
  }, [history, openShifts, range.from.getTime(), range.to.getTime()])
  const eboxNet = Math.round([...eboxSales.values()].reduce((a, e) => a + e.income, 0) * 100) / 100
  // офіційні продажі всіх кас за Z-звітами ДПС — для «Усі бізнеси» у власника (ключ КЕП власника)
  // ключ КЕП замінили (тут чи на іншому пристрої) — Z-звіти й подані декларації з ДПС беремо заново
  const kepStamp = kep?.uploadedAt ?? null
  syncDpsKey(kepStamp)
  const dpsState = useDpsData(canDeclare && filter === ALL && Boolean(ownerNetwork), ownerNetwork?.id, range.from.getFullYear(), new Date(range.to.getTime() - 1).getFullYear(), kepStamp)
  const dpsView = dpsState.status === 'ok' ? dpsOverview(dpsState.data, range, report.buckets) : null
  const [cabinet, setCabinet] = useState({ state: 'idle', message: '' })
  useEffect(() => {
    if (!canDeclare || !ownerNetwork || Date.now() - cabinetLoadedAt < 10 * 60000) return
    let alive = true
    setCabinet({ state: 'loading', message: '' })
    // декларації, XML яких уже є в історії, сервер не качає вдруге (швидше)
    const cabinetRecords = getReportsSnapshot().filter((r) => r.source === 'cabinet' && r.declaration?.xml && r.dps?.id)
    // і Додатки 1 (ЄСВ), які вже є в історії
    const known = [...cabinetRecords.map((r) => r.dps.id), ...cabinetRecords.map((r) => r.declaration.annex?.id).filter(Boolean)]
    fetchFiledDeclarations(ownerNetwork.id, known)
      .then((filed) => {
        cabinetLoadedAt = Date.now()
        mergeCabinetDeclarations(ownerNetwork.id, filed)
        if (alive) setCabinet({ state: 'ok', message: '' })
      })
      .catch((err) => alive && setCabinet({ state: 'error', message: err?.message || 'Не вдалося отримати подані декларації з кабінету ДПС' }))
    return () => {
      alive = false
    }
  }, [canDeclare, ownerNetwork?.id, kepStamp])
  // хто платник (ФОП 1–2 / 3 група, юрособа, загальна система) — з облікової картки кабінету ДПС ключем власника;
  // від нього — які декларації й строки показуємо і чи EBox її формує (lib/tax-regime.js)
  const [regime, setRegime] = useState(() => (ownerNetwork ? savedRegime(ownerNetwork.id) : null))
  const [regimeLoading, setRegimeLoading] = useState(false)
  useEffect(() => {
    if (!canDeclare || !ownerNetwork) return
    let alive = true
    setRegime(savedRegime(ownerNetwork.id))
    setRegimeLoading(true)
    fetchPayerCard(ownerNetwork.id)
      .then((card) => {
        const next = regimeOf(card)
        saveRegime(ownerNetwork.id, next)
        if (alive) setRegime(next)
      })
      .catch(() => {}) // кабінет не відповів — лишається останній відомий тип
      .finally(() => alive && setRegimeLoading(false))
    return () => {
      alive = false
    }
  }, [canDeclare, ownerNetwork?.id, kepStamp])
  // дані з ДПС ще йдуть — сторінку не показуємо, лише кроки з поступом (рішення власника 2026-11-18)
  const loadingSteps = [
    { key: 'card', label: 'Хто платник — облікова картка в кабінеті ДПС', state: regimeLoading ? 'loading' : 'done' },
    { key: 'filed', label: 'Подані декларації з кабінету ДПС', state: cabinet.state === 'loading' ? 'loading' : cabinet.state === 'error' ? 'error' : 'done' },
    ...(dpsState.status === 'idle'
      ? []
      : [{
          key: 'z',
          label: 'Z-звіти всіх ваших кас з ДПС',
          note: dpsState.progress?.shifts ? `${dpsState.progress.read} з ${dpsState.progress.shifts} змін` : null,
          progress: dpsState.progress?.shifts ? dpsState.progress.read / dpsState.progress.shifts : null,
          state: dpsState.status === 'loading' ? 'loading' : dpsState.status === 'error' ? 'error' : 'done',
        }]),
  ]
  const dpsLoading = canDeclare && Boolean(ownerNetwork) && loadingSteps.some((s) => s.state === 'loading')
  const declares = canDeclare && (regime?.builds ?? true)
  // «Історія декларацій» — лише за рік вибраного періоду (рішення власника 2026-11-18), не всі роки
  const historyYear = range.from.getFullYear()
  const yearReports = reports.filter((r) => r.declaration?.year === historyYear)
  const selected = reports.find((r) => r.id === selectedId) ?? null
  const ownsSelected = Boolean(selected && networks.find((n) => n.id === selected.networkId)?.access.isOwner)
  // подана декларація (позначена, надіслана з EBox або з кабінету ДПС) — назавжди в історії
  const selectedInDps = isFiledInDps(selected)
  const canRemove = ownsSelected && !selected?.filedAt && !selectedInDps

  const t = report.totals
  const empty = t.salesCount === 0 && t.returnsCount === 0
  const filterLabel = () => {
    if (filter === ALL) return reportNetworks.length > 1 ? 'Усі бізнеси' : allPlaces.length > 1 ? 'Усі магазини' : (allPlaces[0]?.store.name ?? '')
    if (filter.startsWith('net:')) return `Мережа «${reportNetworks.find((n) => n.id === filter.slice(4))?.name ?? ''}»`
    return placeOf(filter.slice(6))?.store.name ?? 'Магазин'
  }

  // дії з записом — з усіма його копіями (у кожній мережі)
  const copiesOf = (record) => allReports.filter((r) => groupOf(r) === groupOf(record))
  const submittedAll = (reply) => copiesOf(selected).forEach((r) => setSubmission(r.id, reply))
  // «Подати в ДПС» — лише власник і лише ще не подану (подану з EBox або позначену вручну вдруге не подаємо)
  // і лише якщо за цей період ще немає поданої (інакше вийде друга «звітна», як подали двічі в лютому 2026)
  const filedSame = selected?.kind === 'declaration' ? filedFor(reports, { tin: selected.declaration?.details?.tin, year: selected.declaration?.year, q: selected.declaration?.q, except: selected.id }) : null
  const canSubmit = Boolean(selected?.kind === 'declaration' && ownsSelected && !selected.filedAt && !selectedInDps && !filedSame)
  const [submitting, setSubmitting] = useState(false)
  const removeAll = async () => {
    for (const r of copiesOf(selected)) await deleteReport(r.id)
    setSelectedId(null)
  }

  // праворуч: документ за вибраний період (той самий звіт, що на сторінці) або вибрана декларація
  const doc = useMemo(() => {
    if (selected)
      return {
        html: declarationHtml(selected),
        title: `Декларація · ${selected.period.label}`,
      }
    if (!docOpen) return null
    const ids = places.map((p) => p.store.id)
    const firstPlace = placeOf(ids[0])
    const place = firstPlace ? receiptPlace(firstPlace.network, firstPlace.store.id) : {}
    const subjects = new Set(ids.map((id) => receiptPlace(placeOf(id).network, id).subject).filter(Boolean))
    const ctx = {
      subject: subjects.size <= 1 ? place.subject : [...subjects].join(', '),
      taxLine: place.taxLine,
      storeName: filterLabel(),
      address: ids.length === 1 ? place.address : '',
      period: range.label,
      fiscal,
      bucket: range.bucket,
    }
    return {
      html: reportHtml(report, ctx),
      title: `Звіт · ${range.label}`,
      report: { ...report, movement },
      ctx,
    }
  }, [selected, docOpen, places, report, range, fiscal, movement])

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
  const print = () => run('print', () => printA4(doc.html))
  const excel = () => run('xlsx', () => exportReportXlsx(doc.report, doc.ctx))

  const docActions = doc && (
    <>
      {selected ? (
        <>
          {canSubmit && (
            <Button type="button" aria-haspopup="dialog" onClick={() => setSubmitting(true)}>
              <Send aria-hidden="true" />
              Подати в ДПС
            </Button>
          )}
        </>
      ) : (
        <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={excel}>
          {busy === 'xlsx' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
          Excel
        </Button>
      )}
      <Hint label="Друкувати">
        <Button type="button" variant={canSubmit ? 'secondary' : 'default'} disabled={Boolean(busy)} onClick={print}>
          {busy === 'print' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
          Друкувати
        </Button>
      </Hint>
    </>
  )

  // дії сторінки — завжди праворуч угорі одною групою; вузький рядок інструментів — іконки з підказками:
  // кнопки завжди з назвами; у вузькому рядку (менше 576px) — окремим рядком під фільтрами, порівну на всю ширину
  const period = { kind, anchor, custom }
  const setPeriod = (next) => {
    setKind(next.kind)
    try {
      localStorage.setItem(KIND_KEY, next.kind)
    } catch {
      // не запам’ятали — наступного разу «День»
    }
    setAnchor(next.anchor)
    setCustom(next.custom)
  }
  const actions = (
    <div className="flex shrink-0 items-center gap-2 max-lg:-order-3 sm:max-lg:justify-end max-sm:*:flex-1">
      {declares && (
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setDeclaring(true)}>
          <Landmark aria-hidden="true" />
          Декларація
        </Button>
      )}
      <Hint label="Документ за період: перегляд, друк, Excel">
        <Button
          type="button"
          disabled={empty}
          aria-label="Документ"
          onClick={() => {
            setSelectedId(null)
            setDocOpen(true)
          }}
        >
          <FileText aria-hidden="true" />
          Документ
        </Button>
      </Hint>
    </div>
  )

  const toolbar = (
    <>
      {/*
        Верх сторінки.
        ПК (від 1024px) — два рядки через 12px НА МІСЦІ, над колонкою, що прокручується (StoreLayout header; тло сторінки, без окремої смуги — прокрутка починається під ними):
          1) ліворуч фільтри: що показано (усі бізнеси / мережа / магазин; лише коли є з чого вибирати) і вид періоду
             «пігулками» (PeriodKinds) → праворуч, на тій самій лінії по центру, дії «Декларація», «Документ»;
          2) сам період — стрічка (PeriodStrip).
        Телефон і планшет — стовпчиком: список магазинів, кнопки (на телефоні порівну), далі вид періоду і стрічка;
        закріплені вгорі лише останні два (кожен своїм рядком: «пігулки» — від верху, стрічка — одразу під ними).
      */}
      <div className="z-20 flex flex-col gap-3 max-lg:contents">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 max-lg:contents">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 max-lg:contents">
            {/* видимої назви сторінки немає (вона в лівій панелі) — лише для читачів екрана */}
            <h1 className="sr-only">{title}</h1>
            {allPlaces.length > 1 && (
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger aria-label="Магазини" className="w-60 max-lg:-order-4 max-sm:w-full">
                  <SelectValue>{filterLabel()}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-80">
                  <SelectItem value={ALL} className="min-h-10">
                    {reportNetworks.length > 1 ? 'Усі бізнеси' : 'Усі магазини'}
                  </SelectItem>
                  {reportNetworks.map((n) => {
                    const own = allPlaces.filter((p) => p.network.id === n.id)
                    const grouped = reportNetworks.length > 1 && own.length > 1
                    return (
                      <SelectGroup key={n.id}>
                        <SelectSeparator />
                        {grouped && (
                          <SelectItem value={`net:${n.id}`} className="min-h-10 font-medium">
                            {`Мережа «${n.name}»`}
                          </SelectItem>
                        )}
                        {own.map((p) => (
                          <SelectItem key={p.store.id} value={`store:${p.store.id}`} className={cn('min-h-10', grouped && 'pl-6')}>
                            {p.store.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )
                  })}
                </SelectContent>
              </Select>
            )}
            {/* поля з боків не чіпаємо: сторінка прокручується у своїй рамці, вихід за неї дав би прокрутку вбік;
                shrink-0: рядок, що прокручується вбік, у стовпчику сторінки інакше стискається по висоті */}
            <PeriodKinds className="max-lg:shrink-0 lg:min-w-0 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:-order-2 max-lg:-my-2 max-lg:glass-bar max-lg:py-2" value={period} onChange={setPeriod} />
          </div>
          {actions}
        </div>
        {/* телефон і планшет: стрічка прилипає одразу під «пігулками» (їхня висота 32px, на сенсорному екрані 40px, + поля 2×8px) */}
        <PeriodStrip
          className="shrink-0 max-lg:sticky max-lg:top-14 max-lg:z-20 max-lg:-order-1 max-lg:-my-2 max-lg:glass-bar max-lg:py-2 max-lg:pointer-coarse:top-15"
          value={period}
          onChange={setPeriod}
        />
      </div>
    </>
  )

  return (
    <StoreLayout
      header={toolbar}
      hasPanel={Boolean(doc)}
      panel={
        <SidePanel
          open={Boolean(doc)}
          onOpenChange={(value) => {
            if (value) return
            setSelectedId(null)
            setDocOpen(false)
          }}
          title={doc?.title ?? ''}
          footer={
            doc && (
              <div className="flex items-center justify-between gap-4">
                <div className="flex gap-4">
                  {canRemove && (
                    <ConfirmDeleteButton
                      iconOnly
                      look="panelIcon"
                      label="Видалити з історії"
                      title="Видалити декларацію з історії?"
                      description="Чернетка зникне з історії. Сформувати її можна знову."
                      onDelete={removeAll}
                    />
                  )}
                </div>
                <div className="flex gap-4">
                  {selected ? (
                    <>
                      {canSubmit && (
                        <PanelIconButton label="Подати в ДПС" icon={Send} variant="default" aria-haspopup="dialog" onClick={() => setSubmitting(true)} />
                      )}
                    </>
                  ) : (
                    <PanelIconButton label="Excel" icon={FileSpreadsheet} busy={busy === 'xlsx'} onClick={excel} />
                  )}
                  <PanelIconButton
                    label="Друкувати"
                    icon={Printer}
                    variant={canSubmit ? 'secondary' : 'default'}
                    busy={busy === 'print'}
                    onClick={print}
                  />
                </div>
              </div>
            )
          }
        >
          {doc && <DocPreview key={selected?.id ?? 'period'} html={doc.html} title={doc.title} actions={docActions} />}
        </SidePanel>
      }
    >
      {/* поки беремо дані з ДПС (тип платника, подані декларації, Z-звіти) — замість сторінки лише завантаження з поступом */}
      {dpsLoading ? (
        <DpsLoading steps={loadingSteps} />
      ) : (
      <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {/* продажі за даними ДПС: каси EBox і інші сервіси (термінал банку тощо), готівка / картка — для всіх бізнесів ФОП */}
      {/* «Усі бізнеси» у власника: плитки й графік — офіційні продажі всіх кас за Z-звітами ДПС, далі таблиця по касах */}
      {dpsView && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              title="Виручка"
              value={money(dpsView.totals.net)}
              note={[
                `готівка ${money(dpsView.totals.cash)}`,
                `картка ${money(dpsView.totals.card)}`,
                // інші форми оплати в чеках (переказ на рахунок тощо) — окремо, не в готівці й картці
                ...(Math.abs(dpsView.totals.net - dpsView.totals.cash - dpsView.totals.card) >= 0.01 ? [`інше ${money(Math.round((dpsView.totals.net - dpsView.totals.cash - dpsView.totals.card) * 100) / 100)}`] : []),
              ].join(' · ')}
            />
            <StatTile title="Продажі" value={money(dpsView.totals.sales)} note="усі каси, Z-звіти ДПС" />
            <StatTile title="Повернення" value={money(-dpsView.totals.returns)} note="усі каси, Z-звіти ДПС" />
            <StatTile title="Через EBox" value={money(eboxNet)} note={`інші сервіси ${money(Math.round((dpsView.totals.net - eboxNet) * 100) / 100)}`} />
          </div>
          {dpsView.buckets && (
            <Card title={range.bucket === 'day' ? 'Виручка за днями' : 'Виручка за місяцями'} actions={<ChartLegend series={SERIES} />}>
              <BarChart
                data={dpsView.buckets}
                series={SERIES}
                format={money}
                label={`Виручка за період ${range.label}: ${money(dpsView.totals.net)}`}
                details={(b) => [
                  ['Виручка', money(b.net)],
                  ['Готівка', money(b.cash)],
                  ['Картка', money(b.card)],
                  ...(b.returns ? [['Повернення', money(-b.returns)]] : []),
                ]}
              />
            </Card>
          )}
        </>
      )}
      {dpsState.status !== 'idle' && <DpsSales state={dpsState} range={range} eboxSales={eboxSales} />}
      {/* виписка ПриватБанку за період — тут; у декларації лише сума (рішення власника 2026-11-19) */}
      {canDeclare && filter === ALL && Boolean(ownerNetwork) && <BankStatement from={range.from} to={range.to} tin={keyTin} />}

      {empty ? (
        dpsState.status === 'idle' ? (
          <EmptyState icon={BarChart3} title={fiscal ? 'За цей період продажів немає' : 'За цей період тестових чеків немає'} />
        ) : null
      ) : (
        <>
          {!fiscal && (
            <p role="status" className="rounded-lg border border-amber-500/50 px-4 py-3 text-sm text-amber-600 dark:text-amber-400">
              {dpsView ? 'Нижче — каси EBox у тестовому режимі: тестові чеки, не для податкової звітності' : 'Каси в тестовому режимі — звіт за тестовими чеками, не для податкової звітності'}
            </p>
          )}

          {!dpsView && (
            <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatTile title="Виручка" value={money(t.net)} note={`готівка ${money(t.cash)} · картка ${money(t.card)}`} delta={change(t.net, prevReport?.totals.net)} />
            <StatTile
              title="Прибуток"
              value={money(t.profit)}
              note={t.net > 0 ? `націнка в продажах ${String(Math.round((t.profit / t.net) * 1000) / 10).replace('.', ',')}%${t.profitKnown ? '' : ' · не в усіх товарів є закупівля'}` : 'виручка мінус закупівля'}
              delta={change(t.profit, prevReport?.totals.profit)}
            />
            <StatTile title="Середній чек" value={money(t.average)} note={t.discount ? `знижки ${money(t.discount)}` : 'без знижок'} delta={change(t.average, prevReport?.totals.average)} />
            <StatTile title="Продажі" value={money(t.sales)} note={`${t.salesCount} чек.`} />
            <StatTile title="Повернення" value={money(-t.returns)} note={`${t.returnsCount} чек.`} />
            <StatTile title="Залишки на суму" value={money(stockValue)} note="зараз, за ціною закупівлі" />
          </div>

          <Card
            title={range.bucket === 'hour' ? 'Виручка за годинами' : range.bucket === 'day' ? 'Виручка за днями' : 'Виручка за місяцями'}
            actions={<ChartLegend series={SERIES} />}
          >
            <BarChart
              data={report.buckets}
              series={SERIES}
              format={money}
              label={`Виручка за період ${range.label}: ${money(t.net)}`}
              details={(b) => [
                ['Виручка', money(b.net)],
                ['Готівка', money(b.cash)],
                ['Картка', money(b.card)],
                ['Чеків', String(b.count)],
                ...(b.returns ? [['Повернення', money(-b.returns)]] : []),
              ]}
            />
          </Card>
            </>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <Card title={dpsView ? 'Оплата через EBox' : 'Оплата'}>
              <ShareRow icon={Banknote} label="Готівка" value={t.cash} total={t.cash + t.card} className="bg-primary" />
              <ShareRow icon={CreditCard} label="Картка" value={t.card} total={t.cash + t.card} className="bg-chart-2" />
            </Card>
            <Card title={dpsView ? 'Каси EBox' : 'Каси'}>
              <ListBox as="ul">
                {report.registrars.map((r) => (
                  <li key={r.id} className="flex items-center gap-4 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                    <span className="text-muted-foreground tabular-nums">{r.count} чек.</span>
                    <span className="font-medium tabular-nums">{money(r.net)}</span>
                  </li>
                ))}
              </ListBox>
            </Card>
          </div>

          {/* знижки: на касі (за продавцями — хто скільки дав) і бонусами */}
          {!dpsView && (report.discounts.manual > 0 || report.discounts.customer > 0 || report.discounts.bonus > 0) && (
            <Card title="Знижки">
              <ListBox as="ul">
                {report.discounts.manual > 0 && (
                  <li className="flex items-center gap-4 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">На касі</span>
                    <span className="font-medium tabular-nums">{money(report.discounts.manual)}</span>
                  </li>
                )}
                {report.discounts.sellers.map((p) => (
                  <li key={p.name} className="flex items-center gap-4 px-4 py-3 text-sm text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">· {p.name}</span>
                    <span className="text-muted-foreground tabular-nums">{p.count} чек.</span>
                    <span className="tabular-nums">{money(p.sum)}</span>
                  </li>
                ))}
                {report.discounts.customer > 0 && (
                  <li className="flex items-center gap-4 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">Знижки покупців</span>
                    <span className="font-medium tabular-nums">{money(report.discounts.customer)}</span>
                  </li>
                )}
                {report.discounts.bonus > 0 && (
                  <li className="flex items-center gap-4 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">Бонусами</span>
                    <span className="font-medium tabular-nums">{money(report.discounts.bonus)}</span>
                  </li>
                )}
              </ListBox>
            </Card>
          )}

          {!dpsView && report.sellers.length > 0 && (
            <Card title="Продавці">
              <ReportTable
                head={['Продавець', 'Чеків', 'Виручка', 'Середній чек', 'Повернення']}
                align={['left', 'right', 'right', 'right', 'right']}
                rows={report.sellers.map((s) => [
                  <span key="n" className="font-medium whitespace-normal">{s.name}</span>,
                  String(s.count),
                  money(s.net),
                  money(s.average),
                  s.returnsCount ? `${money(-s.returns)} · ${s.returnsCount}` : '—',
                ])}
              />
            </Card>
          )}

          {!dpsView && groups && (
            <Card title="Групи товарів">
              <ReportTable
                head={['Група', 'Товарів', 'Сума', 'Прибуток', 'Частка']}
                align={['left', 'right', 'right', 'right', 'right']}
                rows={groups.map((g) => [
                  <span key="n" className="font-medium whitespace-normal">{g.name}</span>,
                  String(g.count),
                  money(g.sum),
                  g.profit == null ? '—' : money(g.profit),
                  `${String(Math.round(g.share * 1000) / 10).replace('.', ',')}%`,
                ])}
              />
            </Card>
          )}

          <Card title="Товари">
            <ReportTable
              head={['Назва', 'ABC', 'Кількість', 'Сума', 'Прибуток']}
              align={['left', 'left', 'right', 'right', 'right']}
              rows={report.products.slice(0, 50).map((p) => [
                <span key="n" className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium whitespace-normal">{p.name}</span>
                  {p.sku && <span className="font-mono text-xs text-muted-foreground">{p.sku}</span>}
                </span>,
                <Hint key="abc" label={ABC_HINT[abc.get(p.key) ?? 'C']}>
                  <Badge variant="secondary" className={ABC_TONE[abc.get(p.key) ?? 'C']}>
                    {abc.get(p.key) ?? 'C'}
                  </Badge>
                </Hint>,
                `${qty.format(p.quantity)} ${p.unit}`,
                money(p.sum),
                p.profit == null ? '—' : money(p.profit),
              ])}
              more={report.products.length > 50 ? `Ще ${report.products.length - 50} — у сформованому звіті (Excel)` : ''}
            />
          </Card>

          <Card title={dpsView ? 'Реєстр Z-звітів EBox' : 'Реєстр Z-звітів'}>
            {report.zReports.length === 0 ? (
              <EmptyState title="За цей період змін не закривали" plain />
            ) : (
              <ReportTable
                head={['Закрито', 'Каса', 'Зміна', 'Фіскальний № Z', 'Виручка', 'Готівка', 'Картка']}
                align={['left', 'left', 'left', 'left', 'right', 'right', 'right']}
                rows={report.zReports.map((z) => [
                  dateTime.format(new Date(z.closedAt)),
                  z.registrar,
                  `№${z.number}`,
                  <span key="f" className="font-mono">
                    {z.zFiscalNumber || '—'}
                  </span>,
                  money(z.net),
                  money(z.cash),
                  money(z.card),
                ])}
              />
            )}
          </Card>

          {report.taxes?.length > 0 && (
            <Card title="ПДВ за ставками">
              <ReportTable
                head={['Ставка', 'Обіг', 'База', 'Податок']}
                align={['left', 'right', 'right', 'right']}
                rows={report.taxes.map((tax) => [
                  `${tax.letter} · ${tax.name}${tax.prc ? ` ${tax.prc}%` : ''}`,
                  money(tax.turnover),
                  money(tax.sourceSum),
                  money(tax.sum),
                ])}
              />
            </Card>
          )}
        </>
      )}

      {!dpsView && movement.length > 0 && (
        <Card title="Рух товару">
          <ReportTable
            head={['Назва', 'На початок', 'Прихід', 'Продано', 'Списано', 'Інше', 'На кінець']}
            align={['left', 'right', 'right', 'right', 'right', 'right', 'right']}
            rows={movement.slice(0, 50).map((m) => [
              <span key="n" className="flex min-w-0 flex-col gap-1">
                <span className="font-medium whitespace-normal">{m.name}</span>
                {m.sku && <span className="font-mono text-xs text-muted-foreground">{m.sku}</span>}
              </span>,
              qty.format(m.start),
              m.received ? `+${qty.format(m.received)}` : '—',
              m.sold ? qty.format(m.sold) : '—',
              m.written ? qty.format(m.written) : '—',
              m.other ? `${m.other > 0 ? '+' : '−'}${qty.format(Math.abs(m.other))}` : '—',
              <span key="e" className="font-medium">{`${qty.format(m.end)} ${m.unit}`}</span>,
            ])}
            more={movement.length > 50 ? `Ще ${movement.length - 50} — у сформованому звіті (Excel)` : 'Інше — інвентаризація й переміщення між точками.'}
          />
        </Card>
      )}

      {canDeclare && (
        <Card title="Історія декларацій" actions={regime && <span className="text-xs text-muted-foreground">{regime.title}{regime.vat ? ' · платник ПДВ' : ''}</span>}>
          {regime?.key === 'general' ? (
            <p className="text-sm text-muted-foreground">
              Ви на загальній системі оподаткування: декларацію про доходи (чи податок на прибуток) і ПДВ EBox не формує — для бухгалтера є документ за період з продажами по касах (кнопка «Документ», Excel).
            </p>
          ) : (
            <DeclarationYears year={historyYear} reports={reports} periods={regime?.periods} onSelect={(id) => {
              setDocOpen(false)
              setSelectedId(id)
            }} />
          )}
          {regime && !regime.builds && regime.key !== 'general' && (
            <p className="text-sm text-muted-foreground">Строки й подані декларації — з кабінету ДПС. Формувати декларацію «{regime.title}» в EBox ще не можна — готуємо.</p>
          )}
          {cabinet.state === 'loading' && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              Беремо подані декларації з Електронного кабінету ДПС…
            </p>
          )}
          {cabinet.state === 'error' && <p className="text-sm text-muted-foreground">Подані декларації з кабінету ДПС зараз не отримати: {cabinet.message.replace(/[.\s]+$/, '')}.</p>}
          {yearReports.length === 0 ? (
            <EmptyState icon={Landmark} title={`За ${historyYear} рік декларацій немає`} plain />
          ) : (
            <div className="overflow-hidden surface rounded-2xl">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Період</TableHead>
                    <TableHead>Дата</TableHead>
                    <TableHead className="text-right">Дохід</TableHead>
                    <TableHead className="text-right">До сплати</TableHead>
                    <TableHead>Стан</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {yearReports.map((r) => (
                    <TableRow
                      key={r.id}
                      tabIndex={0}
                      aria-selected={r.id === selectedId}
                      onClick={() => {
                        setDocOpen(false)
                        setSelectedId(r.id)
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' && e.key !== ' ') return
                        e.preventDefault()
                        setDocOpen(false)
                        setSelectedId(r.id)
                      }}
                      className={cn(
                        'cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                        r.id === selectedId && 'bg-accent hover:bg-accent'
                      )}
                    >
                      <TableCell className="font-medium whitespace-normal tabular-nums">
                        <span className="flex flex-col gap-1">
                          <span>{r.period.label}</span>
                          {(r.declaration?.type > 0 || r.declaration?.reference) && (
                            <span className="text-xs font-normal text-muted-foreground">
                              {[r.declaration.type > 0 && DECLARATION_TYPES[r.declaration.type], r.declaration.reference && 'Довідкова'].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        <span className="flex flex-col gap-1">
                          <span>{dateTime.format(new Date(r.filedAt ?? r.createdAt))}</span>
                          {r.createdBy && <span className="text-xs text-muted-foreground">{r.createdBy}</span>}
                          {r.repeats > 0 && <span className="text-xs text-muted-foreground">{`подано ще ${r.repeats} раз${r.repeats === 1 ? '' : 'и'} — ті самі цифри`}</span>}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span className="flex flex-col gap-1">
                          <span>{money(r.totals?.net ?? 0)}</span>
                          {r.declaration?.income?.account > 0 && <span className="text-xs text-muted-foreground">на рахунок {money(r.declaration.income.account)}</span>}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money((r.totals?.tax ?? 0) + (r.totals?.levy ?? 0))}</TableCell>
                      <TableCell>
                        {r.dps ? (
                          <DpsBadge dps={r.dps} />
                        ) : r.filedAt ? (
                          <Badge variant="secondary">
                            {r.submission?.status === 'OK' ? 'Надіслано з EBox' : 'Подано'} {dayFmt.format(new Date(r.filedAt))}
                          </Badge>
                        ) : r.submission ? (
                          <Badge variant="destructive">Не прийнято</Badge>
                        ) : (
                          <Badge variant="outline">Не подано</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>
      )}
      </>
      )}

      {canDeclare && declaring && (
        <DeclarationDialog
          networks={networks.filter((n) => n.access.isOwner)}
          reports={reports}
          regime={regime}
          open={declaring}
          onOpenChange={setDeclaring}
          onFormed={(r) => setSelectedId(r.id)}
        />
      )}
      {canSubmit && submitting && <SubmitDialog record={selected} open={submitting} onOpenChange={setSubmitting} onResult={submittedAll} />}
    </StoreLayout>
  )
}

let cabinetLoadedAt = 0
// Z-звіти ДПС за рік (на 10 хв): { [рік]: { data, at } }
const dpsYears = new Map()
// ключ КЕП, яким узято дані вище (uploadedAt); ключ замінили / видалили — усе з ДПС беремо заново
let dpsKeyStamp
function syncDpsKey(stamp) {
  if (stamp === dpsKeyStamp) return
  dpsKeyStamp = stamp
  dpsYears.clear()
  cabinetLoadedAt = 0
}

/**
 * «Продажі за даними ДПС»: офіційні продажі всіх кас ФОП за вибраний період (Z-звіти фіскального сервера ДПС).
 * По кожній касі: «Каса · EBox» — бойові чеки, проведені через EBox; «Каса · інші сервіси» — решта її Z-звітів
 * (до EBox, термінал банку, інша програма). Унизу — «Разом — дохід для податкової» (сума Z-звітів ДПС).
 * «Разом» може бути більшим за готівку + картку: інші форми оплати (переказ тощо).
 */
function DpsSales({ state, range, eboxSales }) {
  const agg = state.data ? dpsIncomeFor(state.data, range.from, range.to) : null
  // рядки: по кожній касі — продажі через EBox (бойові чеки EBox цієї каси) і решта її Z-звітів ДПС («інші сервіси»)
  const r2 = (n) => Math.round(n * 100) / 100
  const rows = (agg?.registrars ?? []).flatMap((r) => {
    const e = eboxSales.get(r.fiscal)
    const out = []
    if (e && (e.income || e.cash || e.card)) out.push({ key: `${r.fiscal}-ebox`, reg: r, via: 'EBox', cash: e.cash, card: e.card, income: e.income })
    const rest = { cash: r2(r.cash - (e?.cash ?? 0)), card: r2(r.card - (e?.card ?? 0)), income: r2(r.income - (e?.income ?? 0)) }
    if (Math.abs(rest.income) >= 0.01 || Math.abs(rest.cash) >= 0.01 || Math.abs(rest.card) >= 0.01) out.push({ key: `${r.fiscal}-other`, reg: r, via: 'інші сервіси', ...rest })
    return out
  })
  // «Інше» — форми оплати Z-звіту, крім готівки й картки (переказ на рахунок тощо): разом − готівка − картка
  for (const x of rows) x.other = r2(x.income - x.cash - x.card)
  const total = { cash: r2(rows.reduce((a, x) => a + x.cash, 0)), card: r2(rows.reduce((a, x) => a + x.card, 0)), income: agg?.total ?? 0 }
  total.other = r2(total.income - total.cash - total.card)
  const errors = state.data?.errors ?? []
  return <DpsSalesTable state={state} rows={rows} total={total} errors={errors} />
}

/**
 * Z-звіти ДПС усіх кас ФОП за роки вибраного періоду (кеш на 10 хв): { status: idle|loading|ok|error, progress, data, message }.
 * data — { registrars, zreps, open, errors } (fetchDpsIncome, кілька років — разом).
 */
function useDpsData(enabled, networkId, firstYear, lastYear, kepStamp) {
  const [state, setState] = useState({ status: 'idle', progress: null, data: null, message: '' })
  useEffect(() => {
    if (!enabled || !networkId) {
      setState({ status: 'idle', progress: null, data: null, message: '' })
      return
    }
    let alive = true
    const load = async () => {
      setState((s) => ({ ...s, status: 'loading', progress: null, message: '' }))
      const parts = []
      for (let y = firstYear; y <= lastYear; y++) {
        const hit = dpsYears.get(y)
        if (hit && Date.now() - hit.at < 10 * 60000) parts.push(hit.data)
        else {
          const data = await fetchDpsIncome(networkId, y, (progress) => alive && setState((s) => ({ ...s, progress })))
          dpsYears.set(y, { data, at: Date.now() })
          parts.push(data)
        }
      }
      const registrars = new Map()
      for (const p of parts) for (const r of p.registrars) registrars.set(r.fiscal, r)
      return { registrars: [...registrars.values()], zreps: parts.flatMap((p) => p.zreps), open: parts.at(-1)?.open ?? [], errors: parts.flatMap((p) => p.errors ?? []) }
    }
    load()
      .then((data) => alive && setState({ status: 'ok', progress: null, data, message: '' }))
      .catch((err) => alive && setState({ status: 'error', progress: null, data: null, message: err?.message || 'Не вдалося отримати Z-звіти з ДПС' }))
    return () => {
      alive = false
    }
  }, [enabled, networkId, firstYear, lastYear, kepStamp])
  return state
}

/**
 * Огляд за даними ДПС для плиток і графіка: підсумки й кошики графіка (ключі — як у buildReport: день 'YYYY-MM-DD',
 * місяць 'YYYY-M'). Z-звіт — за день, тож для одного дня (кошики-години) графіка немає (buckets: null).
 */
function dpsOverview(data, range, reportBuckets) {
  const r2 = (n) => Math.round(n * 100) / 100
  const key = (date) => (range.bucket === 'month' ? `${Number(date.slice(0, 4))}-${Number(date.slice(5, 7))}` : date)
  const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const f = day(range.from)
  const t = day(range.to)
  const totals = { net: 0, sales: 0, returns: 0, cash: 0, card: 0 }
  const byKey = new Map()
  const add = (date, z) => {
    totals.net += z.realiz - z.ret
    totals.sales += z.realiz
    totals.returns += z.ret
    totals.cash += z.cash ?? 0
    totals.card += z.card ?? 0
    const b = byKey.get(key(date)) ?? { net: 0, sales: 0, returns: 0, cash: 0, card: 0 }
    b.net += z.realiz - z.ret
    b.sales += z.realiz
    b.returns += z.ret
    b.cash += z.cash ?? 0
    b.card += z.card ?? 0
    byKey.set(key(date), b)
  }
  for (const z of data.zreps) if (z.date >= f && z.date < t) add(z.date, z)
  const today = day(new Date())
  if (today >= f && today < t) for (const o of data.open ?? []) add(today, o)
  for (const k of Object.keys(totals)) totals[k] = r2(totals[k])
  const buckets =
    range.bucket === 'hour'
      ? null
      : reportBuckets.map((b) => {
          const v = byKey.get(b.key) ?? { net: 0, sales: 0, returns: 0, cash: 0, card: 0 }
          return { ...b, net: r2(v.net), sales: r2(v.sales), returns: r2(v.returns), cash: r2(v.cash), card: r2(v.card), count: null }
        })
  return { totals, buckets }
}

/**
 * Завантаження даних ДПС замість сторінки «Звітів»: по центру колонки блок (до 480px) — назва з колесом → кроки
 * рядками ListRow (значок стану: колесо — іде, зелена галочка — готово, червоний знак — не вдалося; праворуч — «N з M змін»),
 * під кроком Z-звітів — смужка поступу 4px.
 */
function DpsLoading({ steps }) {
  const ICON = { loading: Loader2, done: CircleCheck, error: CircleAlert }
  const TONE = { loading: 'default', done: 'success', error: 'danger' }
  return (
    <div role="status" aria-live="polite" className="flex flex-1 items-center justify-center py-10">
      <Block title="Беремо дані з ДПС" className="w-full max-w-120">
        <ListBox as="ul">
          {steps.map((s) => (
            <ListRow
              key={s.key}
              as="li"
              icon={ICON[s.state]}
              iconTone={TONE[s.state]}
              className={s.state === 'loading' ? '[&_svg]:animate-spin' : undefined}
              title={s.label}
              end={s.note && <span className="text-xs text-muted-foreground tabular-nums">{s.note}</span>}
            >
              {s.state === 'loading' && s.progress != null && (
                <span aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-control">
                  <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(s.progress * 100)}%` }} />
                </span>
              )}
            </ListRow>
          ))}
        </ListBox>
      </Block>
    </div>
  )
}

/** Таблиця «Продажі за даними ДПС» (стан завантаження, рядки по касах, підсумок для податкової). */
function DpsSalesTable({ state, rows, total, errors }) {
  const hasOther = rows.some((x) => Math.abs(x.other) >= 0.01)
  return (
    <Card title="Продажі за даними ДПС" actions={<span className="text-xs text-muted-foreground">усі ваші каси, Z-звіти ДПС</span>}>
      {state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
          Беремо Z-звіти ваших кас з ДПС{state.progress?.shifts ? `: ${state.progress.read} з ${state.progress.shifts} змін` : '…'}
        </p>
      )}
      {state.status === 'error' && <p className="text-sm text-muted-foreground">Дані ДПС зараз не отримати: {state.message.replace(/[.\s]+$/, '')}.</p>}
      {state.status === 'ok' &&
        (rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">За цей період у ДПС продажів немає</p>
        ) : (
          <div className="overflow-hidden surface rounded-2xl">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Каса</TableHead>
                  <TableHead className="text-right">Готівка</TableHead>
                  <TableHead className="text-right">Картка</TableHead>
                  {hasOther && (
                    <TableHead className="text-right">
                      <Hint label="Інші форми оплати в Z-звітах: переказ на рахунок, сертифікат тощо">
                        <span>Інше</span>
                      </Hint>
                    </TableHead>
                  )}
                  <TableHead className="text-right">Разом</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((x) => (
                  <TableRow key={x.key} className="hover:bg-transparent">
                    <TableCell className="whitespace-normal">
                      <span className="flex flex-col gap-1">
                        <span>
                          {x.reg.name} · {x.via}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          ПРРО {x.reg.fiscal}
                          {x.reg.object ? ` · ${x.reg.object}` : ''}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(x.cash)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(x.card)}</TableCell>
                    {hasOther && <TableCell className="text-right tabular-nums">{money(x.other)}</TableCell>}
                    <TableCell className="text-right tabular-nums">{money(x.income)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-accent/60 font-medium hover:bg-accent/60">
                  <TableCell className="font-medium whitespace-normal">Разом — дохід для податкової</TableCell>
                  <TableCell className="text-right tabular-nums">{money(total.cash)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(total.card)}</TableCell>
                  {hasOther && <TableCell className="text-right tabular-nums">{money(total.other)}</TableCell>}
                  <TableCell className="text-right tabular-nums">{money(total.income)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        ))}
      {state.status === 'ok' && errors.length > 0 && (
        <div className="flex flex-col gap-1 text-sm text-destructive">
          <p>Не всі Z-звіти вдалося прочитати з ДПС — сума може бути неповною. Спробуйте відкрити звіт пізніше.</p>
          {/* що саме: каса й місяць / зміна і відповідь ДПС — щоб було видно, чого бракує */}
          <ul className="flex flex-col gap-0.5 text-xs">
            {errors.slice(0, 5).map((e) => (
              <li key={e} className="break-words">
                ПРРО {e}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

/** Стан поданої декларації за даними ДПС (текст статусу з кабінету — у підказці). */
function DpsBadge({ dps }) {
  const text = dps.status || 'Подано'
  const rejected = REJECTED.test(text)
  const accepted = !rejected && /прийнят|зареєстр/i.test(text)
  return (
    <Hint label={text}>
      <Badge variant={rejected ? 'destructive' : accepted ? 'secondary' : 'outline'}>{rejected ? 'Не прийнято' : accepted ? 'Прийнято' : 'Подано'}</Badge>
    </Hint>
  )
}

/**
 * Огляд року: чотири декларації (I квартал, півріччя, 9 місяців, рік) — що подано, а чого ще немає, і до якого
 * числа подати. Цей рік, а до кінця строку річної — ще й минулий. Подана — натиснути, щоб відкрити.
 */
/** Плитки декларацій ВИБРАНОГО року (рік періоду сторінки). */
function DeclarationYears({ year: selectedYear, reports, periods, onSelect }) {
  const years = [selectedYear]
  return (
    <div className="flex flex-col gap-2">
      {years.map((year) => (
        <div key={year} className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground tabular-nums">{year}</span>
          <DeclarationTiles year={year} reports={reports} periods={periods} canPick={(info) => Boolean(info.shown)} onPick={(info) => onSelect(info.shown.id)} />
        </div>
      ))}
    </div>
  )
}

/** Плитка показника: назва → сума (24px) → примітка; край → вміст 16px, між рядками 6px. */
function StatTile({ title, value, note, delta }) {
  return (
    <div className="flex flex-col gap-1.5 surface rounded-2xl p-4">
      <span className="text-sm text-muted-foreground">{title}</span>
      <span className="flex flex-wrap items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        {/* до попереднього періоду: зелена стрілка вгору / червона вниз */}
        {delta != null && (
          <span className={cn('text-xs font-medium tabular-nums', delta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>
            {delta >= 0 ? '↑' : '↓'} {String(Math.abs(delta)).replace('.', ',')}%
          </span>
        )}
      </span>
      {note && <span className="text-xs text-muted-foreground tabular-nums">{note}</span>}
    </div>
  )
}

/** Зміна до попереднього періоду, % (з одним знаком); немає з чим порівняти — null. */
function change(now, before) {
  if (before == null || !(Math.abs(before) > 0)) return null
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10
}

const KIND_KEY = 'ebox.reportsKind'

/** Розділ звіту: заголовок (і дії праворуч) → вміст, 16px; рамка, край → вміст 16px. */
/** Блок звіту — спільний Block (назва → дії праворуч → вміст). */
const Card = Block

/** Частка способу оплати: іконка → назва → сума і відсоток; смуга під ними (8px). */
function ShareRow({ icon: Icon, label, value, total, className }) {
  const share = total > 0 ? Math.max(0, value) / total : 0
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm">
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">{label}</span>
        <span className="font-medium tabular-nums">{money(value)}</span>
        <span className="w-12 text-right text-muted-foreground tabular-nums">{percent.format(share)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-control" aria-hidden="true">
        <div className={cn('h-full rounded-full', className)} style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  )
}

/** Таблиця звіту в рамці (шапка 40px, рядки від 40px — як усі таблиці). */
/** ABC: A — перші 80% виручки, B — наступні 15%, C — решта. */
const ABC_HINT = { A: 'A — дає основну виручку (перші 80%)', B: 'B — середня виручка (наступні 15%)', C: 'C — мала виручка (останні 5%)' }
const ABC_TONE = { A: 'text-emerald-600 dark:text-emerald-400', B: '', C: 'text-muted-foreground' }

function ReportTable({ head, align, rows, more }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden surface rounded-2xl">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {head.map((h, i) => (
                <TableHead key={h} className={align[i] === 'right' ? 'text-right' : undefined}>
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((cells, r) => (
              <TableRow key={r} className="hover:bg-transparent">
                {cells.map((cell, i) => (
                  <TableCell key={i} className={cn('tabular-nums', align[i] === 'right' && 'text-right')}>
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {more && <p className="text-sm text-muted-foreground">{more}</p>}
    </div>
  )
}
