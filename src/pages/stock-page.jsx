import { PageHeader, TOOLBAR, TOOLBAR_ACTIONS, TOOLBAR_SEARCH } from '@/components/page'
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, ChevronDown, ClipboardList, Copy, FileOutput, Inbox, PackageMinus, PackagePlus, Plus, Printer, ScanLine, Store, Tag, TriangleAlert, Truck, Undo2, Warehouse, X } from 'lucide-react'
import { AwayPlace, PlaceSelect } from '@/components/networks/place-select'
import { Pill, PillRow } from '@/components/pill'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { OrderDialog } from '@/components/store/order-dialog'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { NotFound } from '@/components/not-found'
import { PanelIconButton } from '@/components/panel-icon-button'
import { LIST_ROW, PANEL_ACTIONS } from '@/components/panel-styles'
import { DocPreview } from '@/components/store/doc-preview'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useNetwork } from '@/hooks/use-networks'
import { usePlaceHere } from '@/hooks/use-place-here'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { compileQuery, searchText, tokensOf } from '@/lib/smart-search'
import { useVirtualList, useVirtualRows, VirtualGap, VirtualSpacer } from '@/components/virtual-rows'
import { showNotice } from '@/lib/notices'
import { placesHere, placesWith } from '@/lib/menu'
import { can, canAny, networkLocationsBrief, soloOf } from '@/lib/networks'
import { useWorkplace } from '@/lib/workplace'
import { STOCK_RULES } from '@/lib/rules'
import { receiptPlace } from '@/lib/prro'
import { locationStockPath, networkPath } from '@/lib/routes'
import { orderText, stockDocHtml, sumByCurrency } from '@/lib/stock-doc-print'
import { repriceUah, totalParts, totalsByCurrency } from '@/components/money-text'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatUah } from '@/lib/currencies'
import { DocPrintDialog } from '@/components/print/doc-print-dialog'
import { lastPaymentMode } from '@/lib/suppliers'
import { roundingOf, roundPrice } from '@/lib/rounding'
import {
  cancelRequest,
  cancelTransfer,
  closeOrder,
  createDraft,
  docDate,
  DOC_TYPES,
  docsOfStore,
  editorOf,
  lineDelta,
  lineFromProduct,
  needsAction,
  onOrderAt,
  orderStatus,
  pricesToReview,
  receiveOrder,
  repriceFromReceipt,
  returnFromReceipt,
  ruleFor,
  TRANSFER_STATUS,
  transferSide,
} from '@/lib/stock-docs'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { cn } from '@/lib/utils'
import { TABLE_FRAME } from '@/components/table-frame'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { useSidebar } from '@/components/ui/sidebar'
import { useNetworkProducts } from '@/hooks/use-products'
import { isLowAt, minStockAt, stockAt } from '@/lib/products'
import { fitQty, unitDecimals, wholeUnit } from '@/lib/units'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { IconBox } from '@/components/list-box'

/** Скільки докупити до мінімального залишку (штуки, упаковки, грами… — цілими вгору; кг — до 3 знаків; lib/units). */
const toMinimum = (product, locationId) => {
  const need = minStockAt(product, locationId) - stockAt(product, locationId)
  return wholeUnit(product.unit) ? Math.max(1, Math.ceil(need - 1e-9)) : Math.max(1 / 10 ** unitDecimals(product.unit), fitQty(need, product.unit))
}

export const DOC_ICONS = { receipt: PackagePlus, writeoff: PackageMinus, inventory: ScanLine, transfer: ArrowLeftRight, request: Inbox, order: Truck, reprice: Tag, supplierReturn: Undo2, sale: FileOutput }

/** Сума документа: прихід / списання — за цінами закупівлі; інвентаризація — нестача й надлишок. */
export function docTotal(doc, currencies) {
  if (doc.type === 'transfer') {
    // переміщення — за цінами закупівлі; прийняте — те, що прийшло
    const qty = (l) => (doc.status === 'received' ? (l.received ?? l.quantity) : l.quantity)
    return sumByCurrency(
      doc.lines.map((l) => ({ amount: l.price != null ? qty(l) * l.price : null, currency: l.currency })),
      currencies
    )
  }
  if (doc.type === 'reprice') {
    // переоцінка — на скільки змінилась вартість залишку за цінами продажу (зі знаком)
    const items = doc.lines.map((l) => ({ amount: l.salePrice != null && l.oldPrice != null ? (l.salePrice - l.oldPrice) * (l.quantity || 0) : null, currency: l.saleCurrency }))
    const up = items.filter((x) => x.amount > 0)
    const down = items.filter((x) => x.amount < 0).map((x) => ({ ...x, amount: -x.amount }))
    if (!up.length && !down.length) return '—'
    return [up.length && `+${sumByCurrency(up, currencies)}`, down.length && `−${sumByCurrency(down, currencies)}`].filter(Boolean).join(' / ')
  }
  if (doc.type === 'inventory') {
    if (doc.status !== 'posted') return '—'
    const diffs = doc.lines.map((l) => ({ amount: lineDelta(doc, l) * (l.price ?? 0), currency: l.currency }))
    const short = diffs.filter((d) => d.amount < 0).map((d) => ({ ...d, amount: -d.amount }))
    const over = diffs.filter((d) => d.amount > 0)
    if (!short.length && !over.length) return 'Без різниці'
    return [over.length && `+${sumByCurrency(over, currencies)}`, short.length && `−${sumByCurrency(short, currencies)}`].filter(Boolean).join(' / ')
  }
  return sumByCurrency(
    doc.lines.map((l) => ({ amount: l.price != null ? l.quantity * l.price : null, currency: l.currency })),
    currencies
  )
}

/**
 * Сума документа для списку: у валюті товарів і в гривнях за курсом мережі (власник 2026-12-12: «конвертацию в гривну … везде»).
 * → { main, sub }: одна іноземна валюта — main у ній, sub «≈ … ₴»; кілька валют — main у гривнях, sub валюти;
 * переоцінка й інвентаризація — main як docTotal, sub — те саме в гривнях. Усе в гривнях — sub немає.
 */
export function docMoney(doc, currencies, rates, rounding = null) {
  const main = docTotal(doc, currencies)
  const priced = (l) => l.price != null
  if (doc.type === 'reprice' || doc.type === 'inventory') {
    const items =
      doc.type === 'reprice'
        ? doc.lines.map((l) => ({ amount: l.salePrice != null && l.oldPrice != null ? (l.salePrice - l.oldPrice) * (l.quantity || 0) : null, currency: l.saleCurrency }))
        : doc.status === 'posted'
          ? doc.lines.map((l) => ({ amount: lineDelta(doc, l) * (l.price ?? 0), currency: l.currency }))
          : []
    if (!items.some((x) => x.amount && (x.currency || BASE_CURRENCY) !== BASE_CURRENCY)) return { main, sub: null }
    const up = items.filter((x) => x.amount > 0)
    const down = items.filter((x) => x.amount < 0).map((x) => ({ ...x, amount: -x.amount }))
    // переоцінка — як у документі: різниця цін, кожна в гривнях за заокругленням мережі
    const repriceSide = (positive) => {
      const parts = doc.lines.filter((l) => l.salePrice != null && l.oldPrice != null && (positive ? l.salePrice > l.oldPrice : l.salePrice < l.oldPrice)).map((l) => repriceUah([l], currencies, rates, rounding))
      return parts.includes(null) ? null : Math.abs(parts.reduce((a, v) => a + v, 0))
    }
    const uahOfGroup = (group) => totalParts(totalsByCurrency(group), currencies, rates).uah
    const upUah = doc.type === 'reprice' ? repriceSide(true) : uahOfGroup(up)
    const downUah = doc.type === 'reprice' ? repriceSide(false) : uahOfGroup(down)
    if (upUah == null || downUah == null) return { main, sub: rates?.loading ? 'курс оновлюється…' : 'курс недоступний' }
    const parts = [up.length && `+${formatUah(upUah)}`, down.length && `−${formatUah(downUah)}`].filter(Boolean)
    return { main, sub: `≈ ${parts.join(' / ')}` }
  }
  const qty = (l) => (doc.type === 'transfer' && doc.status === 'received' ? (l.received ?? l.quantity) : l.quantity)
  const parts = totalParts(totalsByCurrency(doc.lines.map((l) => ({ amount: priced(l) ? qty(l) * l.price : null, currency: l.currency }))), currencies, rates)
  return parts.foreign ? { main: parts.main, sub: parts.sub } : { main, sub: null }
}

/** Контекст друкованої форми: суб’єкт, магазин, адреса, валюти. */
export function docContext(network, store) {
  const place = receiptPlace(network, store.id, null)
  return {
    subject: place.subject,
    storeName: store.name,
    address: place.address || store.address,
    currencies: network.currencies ?? [],
  }
}

/**
 * «Облік» — окремої точки або мережі (рішення власника 2026-11-25): «Уся мережа» чи одна точка випадним списком; уся мережа —
 * ще стовпець «Точка», а новий документ питає, у якій точці. Документи прихід / списання / інвентаризація, нові зверху.
 * Пошук (номер, постачальник, причина, товар) → «Створити документ» праворуч (вибір типу).
 * Таблиця: дата, час, номер, тип, постачальник / причина, позицій, сума, автор; чернетки —
 * позначка «чернетка», натиснули — відкривається редактор; проведений — праворуч сам документ
 * (A4, як надрукований) і «Друкувати». Лише для «Редагування» магазину та власника.
 */
export function StockPage({ kind = 'stores' }) {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const [search] = useSearchParams()
  const item = network?.[kind].find((s) => s.id === itemId)
  const points = useMemo(() => (item ? [{ key: `${kind}:${item.id}`, kind, item }] : []), [kind, item])
  if (!network || !item) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  // точка мережі: «Облік» — на сторінці мережі (з цією точкою вибраною; документ і етикетки з адреси лишаються)
  if (!soloOf(network)) {
    const next = new URLSearchParams(search)
    next.set('at', `${kind}:${item.id}`)
    return <Navigate to={`/networks/${network.id}/stock?${next}`} replace />
  }
  if (!canAny(network, item.id, STOCK_RULES)) return <Navigate to={networkPath(network.id)} replace />
  return <StockDocs network={network} points={points} />
}

/** «Облік» мережі — магазину, де людина зараз працює (lib/menu placesHere); ще не вибрала — точки, де має хоч одне правило обліку. */
export function NetworkStockPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const workplace = useWorkplace(network)
  const places = useMemo(() => placesWith(network, STOCK_RULES), [network])
  const choice = usePlaceHere(`ebox.stockAt.${networkId}`, places, placesHere(network, STOCK_RULES, workplace.storeId))
  const key = choice.places.map((p) => p.key).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const points = useMemo(() => choice.places, [key, network])
  if (!network) return <NotFound title="Мережу не знайдено" />
  if (soloOf(network) || !places.length) return <Navigate to={networkPath(network.id)} replace />
  const picker = choice.options.length > 1 && !choice.away ? <PlaceSelect label="Точка" all={choice.whole} allLabel={network.access?.isOwner ? undefined : 'Усі мої точки'} places={choice.options} value={choice.value} onChange={choice.choose} /> : null
  return <StockDocs network={network} points={points} picker={picker} away={<AwayPlace choice={choice} />} onPoint={choice.choose} />
}

/** Чи документ стосується точки (переміщення — обидві сторони, чужі чернетки — ні). */
const concerns = (doc, locationId) => (doc.type === 'transfer' ? transferSide(doc, locationId) !== null : doc.storeId === locationId)

/** Фільтр списку «пігулками»; «Чекають на вас» — запити на схвалення й переміщення, які треба прийняти. */
const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'action', label: 'Чекають на вас' },
  { value: 'receipt', label: 'Приходи' },
  { value: 'sale', label: 'Відвантаження' },
  { value: 'transfer', label: 'Переміщення' },
  { value: 'writeoff', label: 'Списання' },
  { value: 'inventory', label: 'Інвентаризації' },
  { value: 'order', label: 'Замовлення' },
  { value: 'reprice', label: 'Переоцінки' },
  { value: 'supplierReturn', label: 'Повернення' },
]

/**
 * «Створити документ» (власник 2026-12-16: «1 кнопку создать документ с правой стороны от поля поиска, при нажатии выпадающий список
 * со всеми функциями»): одна кнопка замість ряду; у списку — лише те, що людині тут можна, групами через лінію. Точок кілька (магазин
 * ще не вибрано) — після документа той самий список питає, де. Телефон — кнопка-значок «+» праворуч від пошуку.
 */
function CreateMenu({ groups }) {
  const [asked, setAsked] = useState(null) // документ, для якого ще треба вибрати точку
  const listRef = useRef(null)
  // список змінився на місці — фокус на перший пункт, щоб стрілки й Enter працювали далі
  useEffect(() => {
    if (asked) listRef.current?.querySelector('[role="menuitem"]')?.focus()
  }, [asked])
  if (!groups.length) return null
  const pick = (event, c) => {
    if (c.places.length === 1) return c.run(c.places[0])
    event.preventDefault()
    setAsked(c)
  }
  return (
    <DropdownMenu onOpenChange={(open) => open && setAsked(null)}>
      <DropdownMenuTrigger asChild>
        <Button type="button">
          <Plus aria-hidden="true" />
          Створити<span className="max-sm:hidden"> документ</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={listRef} side="bottom" align="end" className="w-64">
        {asked ? (
          <>
            <DropdownMenuLabel>{asked.label}: де?</DropdownMenuLabel>
            {asked.places.map((p) => {
              const PlaceIcon = p.kind === 'warehouses' ? Warehouse : Store
              return (
                <DropdownMenuItem key={p.key} onSelect={() => asked.run(p)}>
                  <PlaceIcon aria-hidden="true" />
                  <span className="min-w-0 truncate">{p.item.name}</span>
                </DropdownMenuItem>
              )
            })}
          </>
        ) : (
          groups.map((group, i) => (
            <Fragment key={group[0].key}>
              {i > 0 && <DropdownMenuSeparator />}
              {group.map((c) => (
                <DropdownMenuItem key={c.key} onSelect={(event) => pick(event, c)}>
                  <c.icon aria-hidden="true" />
                  <span className="min-w-0 truncate">{c.label}</span>
                </DropdownMenuItem>
              ))}
            </Fragment>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StockDocs({ network, points, picker = null, away = null, onPoint = null }) {
  const networkId = network.id
  const many = points.length > 1
  // одна вибрана точка — її «Що закінчується» і замовлення; уся мережа — лише скільки де
  const point = many ? null : points[0]
  const allDocs = useStockDocs()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(() => searchParams.get('doc'))
  // перейшли сюди з ?doc= (сповіщення, щойно проведений документ), коли сторінка вже відкрита
  const docParam = searchParams.get('doc')
  // етикетки після приходу (рішення власника 2026-11-22): щойно провели прихід (?labels=1) — вікно друку відкривається саме
  const labelsParam = searchParams.get('labels') ? docParam : null
  const [labelsFor, setLabelsFor] = useState(labelsParam)
  const [shownParam, setShownParam] = useState(`${docParam}|${labelsParam}`)
  if (`${docParam}|${labelsParam}` !== shownParam) {
    setShownParam(`${docParam}|${labelsParam}`)
    if (docParam) setSelectedId(docParam)
    if (labelsParam) setLabelsFor(labelsParam)
  }
  // «Друкувати» — вікно друку документа: принтер, копій (власник 2026-12-09)
  const [printOpen, setPrintOpen] = useState(false)
  const [error, setError] = useState('')
  const [cancelOpen, setCancelOpen] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false) // «Скасувати переміщення» (у дорозі)
  const [orderOpen, setOrderOpen] = useState(false) // «Замовити» те, що закінчується
  const [closeOpen, setCloseOpen] = useState(false) // «Закрити / скасувати замовлення»

  const [filter, setFilter] = useState('all')

  useEffect(() => {
    document.title = `Облік · ${many ? network.name : points[0].item.name} — EBox`
  }, [many, network, points])

  // документи вибраних точок; те, що чекає дії тут, — першими (переміщення між двома моїми точками — один раз)
  const docs = useMemo(() => {
    if (points.length === 1) return docsOfStore(allDocs, points[0].item.id)
    const ids = points.map((p) => p.item.id)
    const waits = (d) => ids.some((id) => needsAction(d, id))
    return allDocs
      .filter((d) => ids.some((id) => concerns(d, id)))
      .sort((a, b) => Number(waits(b)) - Number(waits(a)) || String(docDate(b)).localeCompare(String(docDate(a))))
  }, [allDocs, points])
  // товари з залишком на мінімумі чи нижче тут — для «Що закінчується»
  const products = useNetworkProducts(networkId)
  const low = useMemo(() => (point ? products.filter((p) => isLowAt(p, point.item.id)) : []), [products, point])
  const lowByPoint = useMemo(
    () => (many ? points.filter((x) => can(network, x.item.id, 'receipt')).map((x) => ({ ...x, count: products.filter((p) => isLowAt(p, x.item.id)).length })).filter((x) => x.count > 0) : []),
    [many, points, products, network]
  )
  // уже замовлене й ще не прийшло — того, чого з ним вистачить до мінімуму, замовляти не треба
  const onOrder = useMemo(() => (point ? onOrderAt(allDocs, point.item.id) : new Map()), [allDocs, point])
  const ordered = point ? low.filter((p) => onOrder.get(p.id) > 0 && stockAt(p, point.item.id) + onOrder.get(p.id) >= minStockAt(p, point.item.id)).length : 0
  const toOrder = useMemo(() => (point ? low.filter((p) => stockAt(p, point.item.id) + (onOrder.get(p.id) ?? 0) < minStockAt(p, point.item.id)) : []), [low, onOrder, point])

  const ruleAt = (p, key) => Boolean(p) && can(network, p.item.id, key)
  // де людина може змінювати документ у його стані (чернетка, запит на схвалення, приймання); ніде — лише перегляд
  const actorOf = (d) => points.find((p) => editorOf(d) === p.item.id && ruleAt(p, ruleFor(d))) ?? null
  // чиїми очима показуємо: де чекає дії → де можна працювати → відправник чи точка документа → отримувач
  const viewOf = (d) =>
    points.find((p) => needsAction(d, p.item.id)) ?? actorOf(d) ?? points.find((p) => p.item.id === d.storeId && concerns(d, p.item.id)) ?? points.find((p) => concerns(d, p.item.id)) ?? points[0]
  const waitsHere = (d) => points.some((p) => needsAction(d, p.item.id) && Boolean(actorOf(d)))
  // без правила «Бачити документи» — лише чернетки й те, що чекає дії тут
  const listed = useMemo(
    () => docs.filter((d) => points.some((p) => concerns(d, p.item.id) && (ruleAt(p, 'stockView') || d.status === 'draft' || d.status === 'request-draft' || needsAction(d, p.item.id)))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docs, points, network]
  )
  const waiting = listed.filter(waitsHere).length
  const inFilter = (d) => (filter === 'all' ? true : filter === 'action' ? waitsHere(d) : d.type === filter)

  const currencies = network.currencies ?? []
  // курси валют — суми документів ще й у гривнях
  const rates = useRates()
  // «Розумний» пошук (lib/smart-search.js): слова в будь-якому порядку — по всіх даних документа; відкладено
  // (useDeferredValue) — поле відповідає одразу, документи фільтруються за ним
  const searchQuery = useDeferredValue(query)
  const needle = searchQuery.trim()
  const placeText = (d) => (d.type === 'transfer' ? `${d.fromName || '—'} → ${d.toName || '—'}` : (viewOf(d)?.item.name ?? '—'))
  // текст для пошуку — раз на документ (кеш за об’єктом документа; назва точки — з вибраних точок, тож новий кеш на нові точки)
  const searchTexts = useMemo(() => new WeakMap(), [many, points, network])
  const textOf = (d) => {
    let text = searchTexts.get(d)
    if (text === undefined) {
      text = searchText([
        d.number,
        many ? placeText(d) : null,
        DOC_TYPES[d.type].label,
        d.supplier,
        d.customer,
        d.invoice,
        d.reason,
        d.authorName,
        d.fromName,
        d.toName,
        d.lines.map((l) => [l.name, l.sku, l.code]),
        (d.postedAt ?? d.createdAt) ? dateFormat.format(new Date(d.postedAt ?? d.createdAt)) : null,
      ])
      searchTexts.set(d, text)
    }
    return text
  }
  const shown = useMemo(() => {
    if (!needle) return listed.filter(inFilter)
    if (!tokensOf(needle).length) return listed
    // запит розбираємо раз, а не на кожен документ
    const test = compileQuery(needle)
    return listed.filter((d) => test(textOf(d)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, needle, filter, searchTexts])
  // сотні й тисячі документів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const frameRef = useRef(null)
  // ↑ / ↓ — попередній / наступний документ праворуч, як у «Товарах» (власник 2026-12-04: «стрілочки — так само, як на сторінці
  // товарів»); чернетки й документи, що відкриваються окремою сторінкою, пропускаємо
  const arrowIds = shown.filter((d) => d.status !== 'draft' && !actorOf(d)).map((d) => d.id)
  useArrowSelect({ ids: arrowIds, selectedId, onSelect: setSelectedId, frameRef })
  const selectedIndex = selectedId ? shown.findIndex((d) => d.id === selectedId) : -1
  const virtual = useVirtualRows({ items: shown, count: shown.length, scrollRef: frameRef, keyOf: (i) => shown[i].id, scrollTo: selectedIndex })
  // телефон — документи картками (рішення власника 2026-12-02), віртуальним списком, як плитки каси
  const { isMobile } = useSidebar()
  /** Що показати про документ — однаково в рядку таблиці й у картці. */
  const infoOf = (doc) => {
    const here = viewOf(doc).item.id
    const side = transferSide(doc, here)
    const draft = doc.status === 'draft' || doc.status === 'request-draft'
    return {
      side,
      Icon: DOC_ICONS[side === 'in' && !['sent', 'received', 'cancelled'].includes(doc.status) ? 'request' : doc.type],
      at: new Date(docDate(doc)),
      action: waitsHere(doc),
      status: side ? TRANSFER_STATUS[doc.status]?.[side] : doc.type === 'order' ? orderStatus(doc) : draft ? 'чернетка' : null,
      // «Контрагент / причина»: постачальник, покупець (видаткова), причина
      who: side
        ? many
          ? '—'
          : side === 'out'
            ? `→ ${doc.toName || '—'}`
            : `← ${doc.fromName || '—'}`
        : doc.type === 'receipt' || doc.type === 'order' || doc.type === 'supplierReturn'
          ? doc.supplier || '—'
          : doc.type === 'sale'
            ? doc.customer || '—'
          : doc.type === 'reprice'
            ? doc.note || '—'
          : doc.type === 'writeoff'
            ? doc.reason || '—'
            : doc.mode === 'full'
              ? 'повна'
              : 'часткова',
    }
  }
  // праворуч — документ, який тут лише переглядають (проведений, у дорозі до іншої точки, запит…)
  // змінювати тут можна, коли документ чекає цю точку і в учасника є відповідне правило
  const selected = listed.find((d) => d.id === selectedId && d.status !== 'draft' && !actorOf(d))
  // точка, у якій показуємо вибраний документ (правила й реквізити — її)
  const at = selected ? viewOf(selected) : (point ?? points[0])
  const store = at.item
  const kind = at.kind
  const rule = (key) => ruleAt(at, key)

  const create = (p, type, extra) => {
    setError('')
    try {
      const doc = createDraft(network.id, p.item.id, type, extra)
      navigate(locationStockPath(network.id, p.kind, p.item.id, doc.id))
    } catch (err) {
      setError(err?.message || 'Не вдалося створити документ. Спробуйте ще раз.')
    }
  }
  // змінювати тут (чернетка, запит на схвалення, приймання) — редактор; інакше — перегляд праворуч
  const open = (doc) => {
    const p = actorOf(doc)
    if (p) navigate(locationStockPath(network.id, p.kind, p.item.id, doc.id))
    else setSelectedId(doc.id)
  }
  // що й де можна створити (за правилами); переміщення — коли в мережі є ще точки
  const others = networkLocationsBrief(network.id, null).length > 1
  const canAt = (key) => points.filter((p) => ruleAt(p, key))
  const creators = [
    [
      { key: 'receipt', icon: PackagePlus, label: DOC_TYPES.receipt.label, places: canAt('receipt'), run: (p) => create(p, 'receipt') },
      { key: 'order', icon: Truck, label: DOC_TYPES.order.title, places: canAt('receipt'), run: (p) => create(p, 'order') },
      { key: 'supplierReturn', icon: Undo2, label: DOC_TYPES.supplierReturn.label, places: canAt('supplierReturn'), run: (p) => create(p, 'supplierReturn') },
    ],
    // продаж оптом: видаткова накладна покупцю (власник 2026-12-18, варіант Б)
    [{ key: 'sale', icon: FileOutput, label: DOC_TYPES.sale.label, places: canAt('invoice'), run: (p) => create(p, 'sale') }],
    [
      { key: 'transfer', icon: ArrowLeftRight, label: 'Переміщення', places: others ? canAt('transferSend') : [], run: (p) => create(p, 'transfer') },
      { key: 'request', icon: Inbox, label: 'Запит товару', places: others ? canAt('transferRequest') : [], run: (p) => create(p, 'transfer', { request: true }) },
    ],
    [
      { key: 'writeoff', icon: DOC_ICONS.writeoff, label: DOC_TYPES.writeoff.label, places: canAt('writeoff'), run: (p) => create(p, 'writeoff') },
      { key: 'inventory', icon: DOC_ICONS.inventory, label: DOC_TYPES.inventory.label, places: canAt('inventory'), run: (p) => create(p, 'inventory') },
      { key: 'reprice', icon: Tag, label: DOC_TYPES.reprice.label, places: canAt('priceChange'), run: (p) => create(p, 'reprice') },
    ],
  ]
    .map((group) => group.filter((c) => c.places.length > 0))
    .filter((group) => group.length > 0)
  const receive = () => {
    setError('')
    try {
      const doc = receiveOrder(selected.id, { payment: { mode: selected.supplierId ? lastPaymentMode(allDocs, network.id, selected.supplierId) : 'paid' } })
      navigate(locationStockPath(network.id, kind, store.id, doc.id))
    } catch (err) {
      setError(err?.message || 'Не вдалося створити прихід. Спробуйте ще раз.')
    }
  }
  const copyOrder = async () => {
    try {
      await navigator.clipboard.writeText(orderText(selected, { storeName: store.name }))
      showNotice({ title: 'Список скопійовано', text: 'Вставте його в месенджер або лист постачальнику.' })
    } catch {
      setError('Не вдалося скопіювати. Надрукуйте замовлення.')
    }
  }
  // проведений прихід: повернути постачальнику (чернетка з цього приходу); закупівля подорожчала — «Переоцінити»
  const fromReceipt = (make) => {
    setError('')
    try {
      const doc = make(selected.id)
      navigate(locationStockPath(network.id, kind, store.id, doc.id))
    } catch (err) {
      setError(err?.message || 'Не вдалося створити документ. Спробуйте ще раз.')
    }
  }
  const postedReceipt = selected?.type === 'receipt' && selected.status === 'posted'
  const pricier = postedReceipt && rule('priceChange') && !allDocs.some((d) => d.type === 'reprice' && d.receiptId === selected.id && d.status === 'posted') ? pricesToReview(selected) : []
  const openOrder = selected?.type === 'order' && selected.status === 'ordered' && rule('receipt')
  // переміщення «в дорозі» скасовує відправник (правило «Відправляти» в точці «звідки») і власник — товар повертається відправнику
  const onTheWay = selected?.type === 'transfer' && selected.status === 'sent' && can(network, selected.fromId, 'transferSend')
  const orderPartly = openOrder && selected.lines.some((l) => l.received > 0)
  const print = () => setPrintOpen(true)

  // вузька таблиця (документ відкрито праворуч): з «Точкою» місця менше — інші стовпці ховаються раніше
  const hidePlace = '@max-[40rem]:hidden'
  const hideWho = many ? '@max-[53rem]:hidden' : '@max-[46rem]:hidden'
  const hideTime = many ? '@max-[57rem]:hidden' : '@max-[50rem]:hidden'
  const hideCount = many ? '@max-[62rem]:hidden' : '@max-[54rem]:hidden'
  const hideAuthor = many ? '@max-[67rem]:hidden' : '@max-[58rem]:hidden'

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(value) => !value && setSelectedId(null)}
          title={selected ? docTitle(selected) : ''}
          footer={
            selected && (
              // кнопки праворуч, значок зі словом: «Скасувати …» → «Друк»; не вміщаються — другим рядком
              <div className={PANEL_ACTIONS}>
                {/* у дорозі — скасувати (товар повертається відправнику); кнопка з назвою, на виду */}
                {onTheWay && (
                  <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setUndoOpen(true)}>
                    <X aria-hidden="true" />
                    Скасувати переміщення
                  </Button>
                )}
                {/* надісланий запит — його можна скасувати, поки не відправили */}
                {selected.type === 'transfer' && selected.status === 'requested' && transferSide(selected, store.id) === 'in' && rule('transferRequest') && (
                  <PanelIconButton label="Скасувати запит" text="Скасувати запит" icon={X} aria-haspopup="dialog" onClick={() => setCancelOpen(true)} />
                )}
                {/* проведений прихід — етикетки на все, що прийшло (кожному товару — скільки прийшло) */}
                {postedReceipt && rule('receipt') && (
                  <PanelIconButton label="Повернути постачальнику" text="Повернути" icon={Undo2} onClick={() => fromReceipt(returnFromReceipt)} />
                )}
                {selected.type === 'reprice' && selected.status === 'posted' && rule('labelsPrint') && (
                  <PanelIconButton label="Цінники з новими цінами" text="Цінники" icon={Tag} aria-haspopup="dialog" onClick={() => setLabelsFor(selected.id)} />
                )}
                {selected.type === 'receipt' && selected.status === 'posted' && rule('labelsPrint') && (
                  <PanelIconButton label="Етикетки на прихід" text="Етикетки" icon={Tag} aria-haspopup="dialog" onClick={() => setLabelsFor(selected.id)} />
                )}
                {openOrder && <PanelIconButton label={orderPartly ? 'Закрити замовлення' : 'Скасувати замовлення'} text={orderPartly ? 'Закрити замовлення' : 'Скасувати замовлення'} icon={X} aria-haspopup="dialog" onClick={() => setCloseOpen(true)} />}
                {selected.type === 'order' && <PanelIconButton label="Скопіювати список" text="Копіювати" icon={Copy} onClick={copyOrder} />}
                <PanelIconButton label="Друк" icon={Printer} variant={openOrder ? 'secondary' : 'default'} aria-haspopup="dialog" onClick={print} />
                {openOrder && (
                  <Button type="button" onClick={receive}>
                    <PackagePlus aria-hidden="true" />
                    Прийняти товар
                  </Button>
                )}
              </div>
            )
          }
        >
          {/* закупівля подорожчала, а ціну продажу в приході не міняли — запропонувати переоцінку (власник 2026-12-12) */}
          {pricier.length > 0 && (
            <Alert className="py-3">
              <Tag aria-hidden="true" />
              {/* текст угорі, кнопка під ним праворуч (власник 2026-12-09: кнопки — праворуч) */}
              <AlertDescription className="flex flex-col gap-3">
                <span>Закупівля подорожчала: {plural(pricier.length, PRODUCT_FORMS)}. Ціни продажу ті самі.</span>
                <Button type="button" variant="secondary" className="self-end" onClick={() => fromReceipt((id) => repriceFromReceipt(id, (v) => roundPrice(v, roundingOf(network))))}>
                  <Tag aria-hidden="true" />
                  Переоцінити
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {selected && (
            <DocPreview
              key={selected.id}
              html={stockDocHtml(selected, docContext(network, store))}
              title={docTitle(selected)}
              actions={
                <Button type="button" aria-haspopup="dialog" onClick={print}>
                  <Printer aria-hidden="true" />
                  Друк
                </Button>
              }
            />
          )}
        </SidePanel>
      }
    >
      <PageHeader title="Облік" />
      {away}
      {/* [магазин ще не вибрано — список точок] → пошук → «Створити документ» праворуч */}
      <div className={TOOLBAR}>
        {picker}
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={isMobile ? 'Номер або товар' : 'Номер, постачальник, товар'}
          label="Пошук документів"
          className={TOOLBAR_SEARCH}
        />
        <div className={TOOLBAR_ACTIONS}>
          <CreateMenu groups={creators} />
        </div>
      </div>
      <PillRow label="Які документи">
        {FILTERS.filter((f) => f.value !== 'action' || waiting > 0 || filter === 'action').map((f) => (
          <Pill key={f.value} selected={filter === f.value} tone={f.value === 'action' ? 'warning' : undefined} onClick={() => setFilter(f.value)}>
            {f.label}
            {f.value === 'action' && waiting > 0 ? ` ${waiting}` : ''}
          </Pill>
        ))}
      </PillRow>
      {/* уся мережа: де що закінчується — натиснули точку, і там «Замовити» та «Створити прихід» */}
      {lowByPoint.length > 0 && (
        <section aria-label="Що закінчується" className="surface flex flex-wrap items-center gap-3 rounded-xl p-2">
          <IconBox tone="warning">
            <TriangleAlert className="size-4" />
          </IconBox>
          <span className="min-w-0 flex-1 text-sm font-medium">Товари закінчуються</span>
          {lowByPoint.map((x) => (
            <Button key={x.key} type="button" variant="secondary" onClick={() => onPoint?.(x.key)}>
              {x.item.name} · {x.count}
            </Button>
          ))}
        </section>
      )}
      {/* «Що закінчується»: товари нижче мінімального залишку тут → «Створити прихід» (чернетка з ними, кількість — до мінімуму) */}
      {point && low.length > 0 && ruleAt(point, 'receipt') && (
        <section aria-label="Що закінчується" className="surface flex flex-wrap items-center gap-3 rounded-xl p-2">
          <IconBox tone="warning">
            <TriangleAlert className="size-4" />
          </IconBox>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">{low.length === 1 ? 'Закінчується' : 'Закінчуються'} {plural(low.length, PRODUCT_FORMS)}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">
              {low.slice(0, 3).map((p) => p.name).join(', ')}
              {low.length > 3 ? ` і ще ${low.length - 3}` : ''}
              {ordered > 0 ? ` · уже замовлено: ${ordered}` : ''}
            </span>
          </span>
          {/* телефон — обидві кнопки в один ряд на всю ширину (рішення власника 2026-12-02) */}
          <span className="flex gap-3 max-sm:w-full max-[359px]:[&_svg]:hidden">
            {toOrder.length > 0 && (
              <Button type="button" variant="secondary" className="max-sm:min-w-0 max-sm:flex-1" aria-haspopup="dialog" onClick={() => setOrderOpen(true)}>
                <Truck aria-hidden="true" />
                Замовити
              </Button>
            )}
            <Button type="button" variant="secondary" className="max-sm:min-w-0 max-sm:flex-1" onClick={() => create(point, 'receipt', { lines: low.map((p) => lineFromProduct(p, toMinimum(p, point.item.id))) })}>
              <PackagePlus aria-hidden="true" />
              Створити прихід
            </Button>
          </span>
        </section>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="sr-only">
        {needle ? `Знайдено документів: ${shown.length}` : ''}
      </p>

      {(() => {
        // етикетки на проведений прихід: свіжі дані товарів (ціна після приходу), кількість — як у документі
        // переоцінка — по одному цінику на товар (нова ціна на полицю)
        const doc = labelsFor ? allDocs.find((d) => d.id === labelsFor && (d.type === 'receipt' || d.type === 'reprice') && d.status === 'posted') : null
        const place = doc ? viewOf(doc) : null
        const items = doc && ruleAt(place, 'labelsPrint') ? doc.lines.map((l) => products.find((p) => p.id === l.productId)).filter(Boolean) : []
        return (
          <PrintLabelDialog
            network={network}
            store={place?.item ?? store}
            products={items}
            quantities={doc && doc.type !== 'reprice' ? new Map(doc.lines.map((l) => [l.productId, l.quantity])) : null}
            open={items.length > 0}
            onOpenChange={(open) => {
              if (open) return
              setLabelsFor(null)
              // закрили — щоб після оновлення сторінки вікно не відкривалось знову
              if (searchParams.get('labels')) {
                const next = new URLSearchParams(searchParams)
                next.delete('labels')
                setSearchParams(next, { replace: true })
              }
            }}
          />
        )
      })()}

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={selected ? `Скасувати запит у «${selected.fromName}»?` : ''}
        description="Запит зникне в обох точках. Залишки не змінювались."
        confirmLabel="Скасувати запит"
        onConfirm={async () => {
          const from = selected.fromName
          cancelRequest(selected.id)
          setSelectedId(null)
          showNotice({ title: `Запит у «${from}» скасовано`, text: 'Його більше немає ні тут, ні там. Залишки не змінювались.' })
        }}
      />

      <ConfirmDialog
        open={undoOpen}
        onOpenChange={setUndoOpen}
        title={selected ? `Скасувати переміщення № ${selected.number}?` : ''}
        description={selected ? `Товар повернеться в залишок «${selected.fromName}», «${selected.toName}» його вже не прийме. Документ лишиться в «Обліку» зі статусом «скасовано».` : ''}
        confirmLabel="Скасувати переміщення"
        onConfirm={async () => {
          const done = cancelTransfer(selected.id)
          showNotice({ title: `Переміщення № ${done.number} скасовано`, text: `Товар знову в залишку «${done.fromName}».` })
        }}
      />

      {point && (
      <OrderDialog
        network={network}
        store={point.item}
        products={toOrder}
        onOrder={onOrder}
        open={orderOpen}
        onOpenChange={setOrderOpen}
        onCreated={(docs) => {
          // одне — одразу відкрити; кілька — чернетками у списку
          if (docs.length === 1) navigate(locationStockPath(network.id, point.kind, point.item.id, docs[0].id))
          else showNotice({ title: `Замовлень створено: ${docs.length}`, text: 'Вони у списку чернетками: перевірте кількість і натисніть «Замовлено».' })
        }}
      />
      )}
      <ConfirmDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title={orderPartly ? 'Закрити замовлення?' : 'Скасувати замовлення?'}
        description={orderPartly ? 'Решта товару вже не очікується. Те, що прийшло, лишається в обліку.' : 'Товар більше не очікується. Залишки не змінювались.'}
        confirmLabel={orderPartly ? 'Закрити замовлення' : 'Скасувати замовлення'}
        onConfirm={async () => {
          closeOrder(selected.id)
        }}
      />

      {isMobile ? (
        <DocCards
          docs={shown}
          infoOf={infoOf}
          placeOf={many ? placeText : null}
          currencies={currencies}
          rates={rates}
          rounding={roundingOf(network)}
          empty={listed.length === 0 ? 'Документів поки немає' : 'Нічого не знайдено'}
          onOpen={open}
        />
      ) : (
      <div ref={frameRef} className={`${TABLE_FRAME} rows-clip`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Дата</TableHead>
              {/* праворуч відкрито документ — таблиця вужча: спершу ховаються другорядні стовпці, як у «Чеках» (усе вміщується) */}
              <TableHead className={hideTime}>Час</TableHead>
              <TableHead>Номер</TableHead>
              <TableHead data-align="start">Документ</TableHead>
              {many && <TableHead className={hidePlace}>Точка</TableHead>}
              <TableHead className={hideWho}>Контрагент / причина</TableHead>
              <TableHead className={cn('text-right', hideCount)}>Позицій</TableHead>
              <TableHead className="text-right">Сума</TableHead>
              <TableHead className={hideAuthor}>Склав</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={many ? 9 : 8} icon={ClipboardList} title={listed.length === 0 ? 'Документів поки немає' : 'Нічого не знайдено'} />
            ) : (
              <>
              <VirtualSpacer height={virtual.top} colSpan={many ? 9 : 8} />
              {virtual.rows.map(({ index }) => {
                const doc = shown[index]
                const { side, Icon, at, action, status, who } = infoOf(doc)
                return (
                  <TableRow
                    key={doc.id}
                    ref={virtual.virtualizer.measureElement}
                    data-index={index}
                    data-row-id={doc.id}
                    tabIndex={0}
                    aria-label={`${docLabel(doc, side)} ${doc.number ?? status ?? ''} — відкрити`}
                    data-state={doc.id === selected?.id ? 'selected' : undefined}
                    onClick={() => open(doc)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        open(doc)
                      }
                    }}
                    className="cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <TableCell className="tabular-nums">{dateFormat.format(at)}</TableCell>
                    <TableCell className={cn('tabular-nums', hideTime)}>{timeFormat.format(at)}</TableCell>
                    <TableCell className="font-mono tabular-nums">{doc.number ?? '—'}</TableCell>
                    {/* від лівого краю: по центру значки стояли «драбинкою» (власник 2026-12-17) */}
                    <TableCell data-align="start">
                      {/* іконка → тип → «чернетка», 8px */}
                      <div className="flex items-center gap-2">
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="flex items-center gap-2">
                            <span className="font-medium">{docLabel(doc, side)}</span>
                            {status && <Badge variant={action ? 'default' : 'outline'}>{status}</Badge>}
                          </span>
                          {/* стовпці «Точка» й «Контрагент / причина» сховано — те саме дрібно під назвою */}
                          <span className={cn('hidden text-xs whitespace-normal text-muted-foreground', many ? '@max-[53rem]:block' : '@max-[46rem]:block')}>
                            {many && <span className="hidden @max-[40rem]:inline">{placeText(doc)} · </span>}
                            {who}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    {many && <TableCell className={cn('font-medium', hidePlace)}>{placeText(doc)}</TableCell>}
                    <TableCell className={cn('whitespace-normal', hideWho, !(doc.supplier || doc.reason || side) && 'text-muted-foreground')}>{who}</TableCell>
                    <TableCell className={cn('text-right tabular-nums', hideCount)}>{doc.lines.length}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <DocSum money={docMoney(doc, currencies, rates, roundingOf(network))} />
                    </TableCell>
                    <TableCell className={hideAuthor}>{doc.authorName}</TableCell>
                  </TableRow>
                )
              })}
              <VirtualSpacer height={virtual.bottom} colSpan={many ? 9 : 8} />
              </>
            )}
          </TableBody>
        </Table>
      </div>
      )}
      <DocPrintDialog
        html={printOpen && selected ? stockDocHtml(selected, docContext(network, store)) : ''}
        title={selected ? docTitle(selected) : ''}
        open={printOpen && Boolean(selected)}
        onOpenChange={setPrintOpen}
      />
    </StoreLayout>
  )
}

const POSITION_FORMS = ['позиція', 'позиції', 'позицій']

/** Сума в рядку списку: головна, під нею дрібно сірим — у гривнях (або валюти, якщо головна — гривня). */
function DocSum({ money }) {
  if (!money.sub) return money.main
  return (
    <span className="flex flex-col items-end gap-1">
      <span>{money.main}</span>
      <span className="text-xs text-muted-foreground">{money.sub}</span>
    </span>
  )
}

/**
 * Документи на телефоні — картками замість широкої таблиці (рішення власника 2026-12-02): угорі «значок · Документ · номер ·
 * стан» і праворуч сума (інвентаризація — «+надлишок» і під ним дрібно «−нестача»); нижче дрібно сірим — дата, час · точка ·
 * постачальник / причина · позицій · хто склав. Картка — як плитка каси (surface, 12px, поле 12px), між картками 12px.
 */
function DocCards({ docs, infoOf, placeOf, currencies, rates, rounding, empty, onOpen }) {
  // сотні й тисячі документів — віртуальний список (components/virtual-rows): лише видимі картки й запас, без «Ще N…»
  // (рішення власника 2026-12-02); проміжок 12px між картками — відступом знизу картки, щоб висота рядка була точна
  const listRef = useRef(null)
  const virtual = useVirtualList({ items: docs, count: docs.length, listRef, keyOf: (i) => docs[i].id, estimate: 92 })
  if (docs.length === 0) return <EmptyState icon={ClipboardList} title={empty} />
  return (
    <ul ref={listRef} aria-label="Документи" className="flex flex-col">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index, key }) => {
        const doc = docs[index]
        const { side, Icon, at, action, status, who } = infoOf(doc)
        const money = docMoney(doc, currencies, rates, rounding)
        const total = money.main
        const [minus, plus] = doc.type === 'inventory' && total.includes(' / ') ? total.split(' / ') : [null, total]
        const details = [`${dateFormat.format(at)}, ${timeFormat.format(at)}`, placeOf?.(doc), who !== '—' && who, plural(doc.lines.length, POSITION_FORMS), doc.authorName]
        return (
          <li key={key} ref={virtual.virtualizer.measureElement} data-index={index} className="pb-3">
            <button
              type="button"
              aria-label={`${docLabel(doc, side)} ${doc.number ?? status ?? ''} — відкрити`}
              onClick={() => onOpen(doc)}
              className={LIST_ROW}
            >
              <span className="flex items-start gap-2">
                <Icon className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden="true" />
                {/* назва документа — завжди повністю: номер і стан, що не вміщаються, переходять під неї */}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-base font-medium">{docLabel(doc, side)}</span>
                  {doc.number && <span className="shrink-0 font-mono text-sm text-muted-foreground tabular-nums">{doc.number}</span>}
                  {status && <Badge variant={action ? 'default' : 'outline'}>{status}</Badge>}
                </span>
                <span className="flex shrink-0 flex-col items-end tabular-nums">
                  <span className="text-base font-semibold">{plus}</span>
                  {minus && <span className="text-xs text-muted-foreground">{minus}</span>}
                  {money.sub && <span className="text-xs text-muted-foreground">{money.sub}</span>}
                </span>
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground tabular-nums">{details.filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ul>
  )
}

/** Назва документа в списку: переміщення — «Переміщення» / «Запит товару» (запити й чернетки запитів). */
function docLabel(doc, side) {
  if (doc.type !== 'transfer') return DOC_TYPES[doc.type].short ?? DOC_TYPES[doc.type].label
  const request = ['request-draft', 'requested', 'rejected'].includes(doc.status) || (doc.requestedAt && side === 'in' && !['sent', 'received', 'cancelled'].includes(doc.status))
  return request ? 'Запит товару' : 'Переміщення'
}

/** Заголовок панелі документа: «Накладна на переміщення № ПМ-3» / «Запит товару від …». */
function docTitle(doc) {
  if (doc.type === 'transfer' && !doc.number) return `Запит товару: ${doc.fromName} → ${doc.toName}`
  // heading — назва на екрані, коли друкована інша (відвантаження = «Видаткова накладна» на папері)
  return `${DOC_TYPES[doc.type].heading ?? DOC_TYPES[doc.type].title} № ${doc.number}`
}
