import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AwayPlace, PlaceSelect } from '@/components/networks/place-select'
import { FileText, Printer, QrCode, Undo2 } from 'lucide-react'
import { EReceiptDialog } from '@/components/store/ereceipt-dialog'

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
import { PageHeader } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { ReceiptDialog, ReceiptPreview, titleOf } from '@/components/store/receipt-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useNetwork } from '@/hooks/use-networks'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { usePlaceHere } from '@/hooks/use-place-here'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import { useAuth } from '@/hooks/use-auth'
import { useUrlQuery } from '@/hooks/use-url-action'
import { placesHere, placesWith } from '@/lib/menu'
import { can, canAny, soloOf } from '@/lib/networks'
import { RECEIPT_RULES } from '@/lib/rules'
import { receiptPlace, unitOfStore } from '@/lib/prro'
import { receiptNoOf } from '@/lib/receipt-print'
import { networkPath, networkReceiptsPath, networkSalePath, salePath } from '@/lib/routes'
import { useWorkplace } from '@/lib/workplace'
import { networkEvents, returnsByReceipt, returnState, shiftNumberOf, storeEvents } from '@/lib/shifts'
import { compileQuery, searchText, tokensOf } from '@/lib/smart-search'
import { useVirtualList, useVirtualRows, VirtualGap, VirtualSpacer } from '@/components/virtual-rows'
import { useSidebar } from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'
import { TABLE_FRAME } from '@/components/table-frame'
import { Hint } from '@/components/ui/tooltip'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { PANEL_HEADING } from '@/components/panel-styles'
import { Pill, PillRow } from '@/components/pill'

/** Людина працювала в зміні (як server/access.js workedIn): відкрила чи закрила, продала чи повернула, службова операція. */
const workedIn = (shift, userId) =>
  Boolean(userId) &&
  (shift.openedBy === userId ||
    shift.closedById === userId ||
    (shift.receipts ?? []).some((r) => r.sellerId === userId || r.refundedById === userId) ||
    (shift.service ?? []).some((op) => op.byId === userId))

const EVENT_LABELS = {
  open: 'Відкриття зміни',
  receipt: 'Продаж',
  return: 'Повернення',
  close: 'Закриття зміни',
}
const SERVICE_LABELS = { in: 'Службове внесення', out: 'Службова видача' }
const labelOf = (event) => (event.type === 'service' ? SERVICE_LABELS[event.op.type] : EVENT_LABELS[event.type])
// інші слова, якими шукають подію («z-звіт», «видатковий», «чек»…)
const EVENT_WORDS = {
  open: 'зміна відкрито відкрити',
  receipt: 'чек продаж продано',
  return: 'чек повернення видатковий повернуто',
  close: 'зміна закрито закрити z звіт z-звіт',
  service: 'чек службовий службове внесення видача готівка',
}
const hasReceipt = (event) => event.type === 'receipt' || event.type === 'return'

/** Період списку: «Сьогодні» за замовчуванням (рішення власника 2026-11-17). */
const PERIODS = [
  { value: 'today', label: 'Сьогодні' },
  { value: 'yesterday', label: 'Вчора' },
  { value: 'week', label: '7 днів' },
  { value: 'month', label: '30 днів' },
  { value: 'all', label: 'Усі' },
]
const KINDS = [
  { value: 'all', label: 'Усі події' },
  { value: 'sale', label: 'Продажі' },
  { value: 'return', label: 'Повернення' },
  { value: 'cash', label: 'Готівка' },
  { value: 'card', label: 'Картка' },
]
function periodFrom(period) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  if (period === 'today') return { from: d.getTime(), to: Infinity }
  if (period === 'yesterday') return { from: d.getTime() - 86400000, to: d.getTime() }
  if (period === 'week') return { from: d.getTime() - 6 * 86400000, to: Infinity }
  if (period === 'month') return { from: d.getTime() - 29 * 86400000, to: Infinity }
  return { from: -Infinity, to: Infinity }
}
/** Спосіб оплати чека словами (колонка «Оплата»). */
function paymentOf(receipt) {
  if (!receipt) return '—'
  const cash = receipt.payments?.cash ?? (receipt.method === 'card' ? 0 : receipt.total)
  const card = receipt.payments?.card ?? (receipt.method === 'card' ? receipt.total : 0)
  if (cash > 0 && card > 0) return 'Змішана'
  if (card > 0) return 'Картка'
  if (cash > 0) return 'Готівка'
  return receipt.method === 'bonus' ? 'Бонуси' : '—'
}
function Pills({ label, options, value, onChange }) {
  return (
    <PillRow label={label}>
      {options.map((o) => (
        <Pill key={o.value} selected={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </Pill>
      ))}
    </PillRow>
  )
}
/** Що відкривається праворуч: чек (продаж, повернення), службовий чек або Z-звіт (закриття зміни). */
const hasDocument = (event) => hasReceipt(event) || event.type === 'close' || event.type === 'service'
const documentOf = (event) =>
  event.type === 'close' ? { kind: 'z', shift: event.shift } : event.type === 'service' ? { kind: 'service', op: event.op, shift: event.shift } : { kind: 'receipt', receipt: event.receipt }
/** Чек події (продаж, повернення, службовий) — для номера й пошуку. */
const slipOf = (event) => event.receipt ?? event.op ?? null

/**
 * Назва в клітинці таблиці — не ширша за 128px, довша обрізається «…», повна — у підказці при наведенні
 * (аудит 2026-12-04: довга назва магазину чи ім’я касира виштовхували «Суму» за край таблиці).
 */
function Clip({ children }) {
  return (
    <span className="block max-w-32 truncate" title={typeof children === 'string' ? children : undefined}>
      {children}
    </span>
  )
}

/**
 * Хто саме провів подію (людина, а не касир ДПС): відкрив зміну / закрив (автоматично — «автоматично») / провів чек
 * продажу (продавець) / оформив повернення / провів службовий чек. Старі записи без імені — касир зміни.
 */
function performerOf(event) {
  const shift = event.shift
  if (event.type === 'open') return shift.openedByName ?? shift.cashierName
  if (event.type === 'close') return event.auto || shift.autoClosed ? 'автоматично' : shift.closedByName ?? shift.closedBy ?? shift.openedByName ?? shift.cashierName
  if (event.type === 'return') return event.receipt.refundedBy ?? event.receipt.sellerName ?? shift.cashierName
  if (event.type === 'service') return event.op.byName ?? shift.cashierName
  return event.receipt?.sellerName ?? shift.cashierName
}


/**
 * «Чеки» — окремого магазину або мережі (рішення власника 2026-11-25): «Уся мережа» чи один магазин випадним списком; уся мережа —
 * ще стовпець «Точка». Видно: АБСОЛЮТНО всі чеки й події кас — відкриття зміни (без чека), продажі (чеки), повернення
 * (видаткові чеки, сума з мінусом; і ті, що оформлені за чеками цього магазину в ІНШОМУ магазині мережі — з міткою
 * магазину), службові внесення й видачі (службові чеки) і закриття зміни (Z-звіт), нові зверху.
 * Зверху пошук (номер чека, ФН, касир, каса, подія, товар); вибору дати немає.
 * Колонки: дата, час, подія, каса, «Від імені касира» (чий підпис КЕП), «Хто провів» (людина: відкрив / закрив зміну,
 * продав, оформив повернення, провів службовий чек; автозакриття — «автоматично»), номер чека, сума.
 * Натиснули на чек — праворуч сам чек (як надрукований); на закриття зміни — її Z-звіт;
 * знизу кнопки-іконки праворуч: «Повернення» (лише чек продажу, ще не повернений повністю,
 * правило «Оформлювати повернення» — вікно повернення одразу з цим чеком) → «Друкувати».
 * Після повернення — вікно видаткового чека.
 * Бачать: власник, учасники з налаштуваннями магазину і ті, хто працює тут на касі.
 */
export function ReceiptsPage() {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.stores.find((s) => s.id === itemId)
  const stores = useMemo(() => (store ? [store] : []), [store])
  if (!network || !store) return <NotFound title="Магазин не знайдено" />
  // магазин мережі: «Чеки» — на сторінці мережі (з цим магазином вибраним)
  if (!soloOf(network)) return <Navigate to={networkReceiptsPath(network.id, `stores:${store.id}`)} replace />
  if (!canAny(network, store.id, RECEIPT_RULES)) return <Navigate to={networkPath(network.id)} replace />
  return <Receipts network={network} stores={stores} />
}

/** «Чеки» мережі — магазину, де людина зараз працює (lib/menu placesHere); ще не вибрала — магазини, де має хоч одне правило чеків. */
export function NetworkReceiptsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const workplace = useWorkplace(network)
  const places = useMemo(() => placesWith(network, RECEIPT_RULES, ['stores']), [network])
  const choice = usePlaceHere(`ebox.receiptsAt.${networkId}`, places, placesHere(network, RECEIPT_RULES, workplace.storeId, ['stores']))
  const key = choice.places.map((p) => p.key).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stores = useMemo(() => choice.places.map((p) => p.item), [key, network])
  if (!network) return <NotFound title="Мережу не знайдено" />
  if (soloOf(network) || !places.length) return <Navigate to={networkPath(network.id)} replace />
  const picker = choice.options.length > 1 && !choice.away ? <PlaceSelect label="Магазин" all={choice.whole} allLabel={network.access?.isOwner ? undefined : 'Усі мої магазини'} places={choice.options} value={choice.value} onChange={choice.choose} /> : null
  // повернулись зі «всієї мережі» (чек за номером) — без того пошуку
  return <Receipts key={choice.away ? 'away' : 'here'} network={network} stores={stores} picker={picker} away={<AwayPlace choice={choice} />} />
}

function Receipts({ network, stores, picker = null, away = null }) {
  const many = stores.length > 1
  const workplace = useWorkplace(network)
  const openShifts = useShifts()
  const history = useShiftHistory()
  const { currentUser } = useAuth()
  const [query, setQuery] = useState('')
  // номер чека з пошуку Ctrl+K (?q=…)
  useUrlQuery(setQuery)
  // період («Сьогодні» — за замовчуванням) і вид («Продажі», «Повернення», «Готівка», «Картка»)
  const [period, setPeriod] = useState('today')
  const [kind, setKind] = useState('all')
  const navigate = useNavigate()
  const [selectedId, setSelectedId] = useState(null)
  // «Друкувати» — вікно друку чека (принтер, шаблон, копій; власник 2026-12-09)
  const [printOpen, setPrintOpen] = useState(false)
  const [sharing, setSharing] = useState(false)

  useEffect(() => {
    document.title = `Чеки · ${many ? network.name : stores[0].name} — EBox`
  }, [many, network, stores])

  // події всієї мережі: повернення — з будь-якого її магазину (кнопка «Повернення» на «Касі»)
  const allEvents = useMemo(() => networkEvents(network.id, openShifts, history), [network, openShifts, history])
  const events = useMemo(() => {
    const ids = new Set(stores.map((s) => s.id))
    const own = stores.flatMap((s) => storeEvents(s.id, openShifts, history))
    // службові чеки (внесення / видача готівки) — теж чеки каси
    const service = [...Object.values(openShifts), ...history]
      .filter((shift) => ids.has(shift.storeId))
      .flatMap((shift) => (shift.service ?? []).map((op) => ({ id: op.id, type: 'service', at: op.at, shift, op })))
    // повернення чеків ЦИХ магазинів, оформлені в іншому магазині мережі
    const sales = new Set(own.filter((e) => e.type === 'receipt').map((e) => e.id))
    const elsewhere = allEvents
      .filter((e) => e.type === 'return' && !ids.has(e.shift.storeId) && sales.has(e.receipt.refundOf?.receiptId))
      .map((e) => ({ ...e, elsewhere: network.stores.find((x) => x.id === e.shift.storeId)?.name ?? 'інший магазин' }))
    return [...own, ...service, ...elsewhere].sort((a, b) => String(b.at).localeCompare(String(a.at)))
  }, [network, stores, openShifts, history, allEvents])
  // позначки «повернено» рахуємо по всій мережі
  const returns = useMemo(() => returnsByReceipt(allEvents), [allEvents])

  // ↑ / ↓ — попередній / наступний чек чи Z-звіт (права панель — за ним); список — з цього ж малювання
  const frameRef = useRef(null)
  const arrowIds = useRef([])
  useArrowSelect({ ids: () => arrowIds.current, selectedId, onSelect: setSelectedId, frameRef })
  // правила — магазину події (повернення, оформлене деінде, — магазину чека): усі чеки чи лише свої зміни; виручка; копії
  const placeOf = (event) => (event.elsewhere ? event.receipt.refundOf?.storeId : event.shift.storeId)
  const seesRevenue = (event) => can(network, placeOf(event), 'revenue')
  // «свої» зміни — як рахує сервер (server/access.js workedIn): відкрив чи закрив, продав чи повернув у ній (зокрема продавцем
  // на чужому столі), службова операція; не лише «відкрив» — у спільній зміні каси другий продавець бачив порожні «Чеки»
  const visible = useMemo(
    () => events.filter((event) => workedIn(event.shift, currentUser?.id) || can(network, placeOf(event), 'reportsAll')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, currentUser?.id, network]
  )
  const storeName = (event) => network.stores.find((s) => s.id === event.shift.storeId)?.name ?? '—'
  // Z-звіт (підсумки зміни) — лише з правилом «Бачити виручку й підсумки змін»
  const opensDoc = (event) => hasDocument(event) && (event.type !== 'close' || seesRevenue(event))

  const registrarName = (registrarId, storeId) =>
    unitOfStore(network, storeId)?.registrars.find((r) => r.id === registrarId)?.name ?? 'Каса'
  // сума події — однаково в таблиці (ПК) і в картках (телефон)
  const amountOf = (event) =>
    event.type === 'return'
      ? `−${formatUah(event.receipt.total)}`
      : event.type === 'service'
        ? `${event.op.type === 'out' ? '−' : ''}${formatUah(event.op.amount)}`
        : hasReceipt(event)
          ? formatUah(event.receipt.total)
          : event.type === 'close' && seesRevenue(event)
            ? formatUah(event.totals.total)
            : '—'
  // назва події: чек — «Продаж», «Повернення»…; зміна — з номером
  const eventTitle = (event) => `${labelOf(event)}${slipOf(event) ? '' : ` №${shiftNumberOf(event.shift)}`}`
  // позначки після назви: автоматично, без ДПС / тестовий, деінде, до чека №, повернено
  const badgesOf = (event) => {
    const slip = slipOf(event)
    const state = event.type === 'receipt' ? returnState(event.receipt, returns.get(event.id)?.quantities) : null
    return (
      <>
        {event.type === 'close' && event.auto && <Badge variant="outline">автоматично</Badge>}
        {slip && slip.mode !== 'production' && <Badge variant="outline">{slip.mode === 'off' ? 'без ДПС' : 'тестовий'}</Badge>}
        {event.elsewhere && <Badge variant="secondary">{event.elsewhere}</Badge>}
        {event.type === 'return' && event.receipt.refundOf && (
          <Badge variant="outline">до чека №{event.receipt.refundOf.fiscalNumber || event.receipt.refundOf.number}</Badge>
        )}
        {state && <Badge variant={state === 'full' ? 'secondary' : 'outline'}>{state === 'full' ? 'повернено' : 'частково повернено'}</Badge>}
      </>
    )
  }
  // рядок під назвою в картці телефона: дата, час · магазин · № чека · оплата · касир
  const detailsOf = (event) => {
    const slip = slipOf(event)
    const at = new Date(event.at)
    return [
      `${dateFormat.format(at)}, ${timeFormat.format(at)}`,
      many && storeName(event),
      slip && `№ ${receiptNoOf(slip)}`,
      hasReceipt(event) && paymentOf(event.receipt),
      slip?.cashierName ?? event.shift.cashierName,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  // «Розумний» пошук (lib/smart-search.js): слова в будь-якому порядку — по всіх даних події; відкладено (useDeferredValue) —
  // поле відповідає одразу, тисячі подій фільтруються за ним
  const searchQuery = useDeferredValue(query)
  const trimmed = searchQuery.trim()
  // пошук — по всіх часах; без пошуку — вибраний період
  const range = periodFrom(trimmed ? 'all' : period)
  const inKind = (event) => {
    if (kind === 'all') return true
    if (kind === 'sale') return event.type === 'receipt'
    if (kind === 'return') return event.type === 'return'
    const pay = hasReceipt(event) ? paymentOf(event.receipt) : null
    return kind === 'cash' ? pay === 'Готівка' || pay === 'Змішана' : pay === 'Картка' || pay === 'Змішана'
  }
  // межі періоду рахуються від сьогодні: новий день — перерахувати
  const today = new Date().toDateString()
  const scoped = useMemo(
    () =>
      visible.filter((event) => {
        const t = new Date(event.at).getTime()
        return t >= range.from && t < range.to && inKind(event)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, trimmed ? 'all' : period, kind, today]
  )
  // підсумок вибраного: продажі (кількість і сума), повернення, готівкою й карткою (лише з правилом «Бачити виручку»)
  const summary = scoped.reduce(
    (acc, e) => {
      if (!hasReceipt(e) || !seesRevenue(e)) return acc
      const sign = e.type === 'return' ? -1 : 1
      if (sign > 0) {
        acc.sales += e.receipt.total
        acc.count += 1
      } else acc.returns += e.receipt.total
      const cash = e.receipt.payments?.cash ?? (e.receipt.method === 'card' ? 0 : e.receipt.total)
      const card = e.receipt.payments?.card ?? (e.receipt.method === 'card' ? e.receipt.total : 0)
      acc.cash += sign * cash
      acc.card += sign * card
      return acc
    },
    { sales: 0, count: 0, returns: 0, cash: 0, card: 0 }
  )
  // текст для пошуку — раз на подію (кеш за об’єктом події; назви точок і кас — з мережі, тож новий кеш на нову мережу)
  const searchTexts = useMemo(() => new WeakMap(), [network, many])
  const textOf = (event) => {
    let text = searchTexts.get(event)
    if (text === undefined) {
      const receipt = event.receipt
      const slip = slipOf(event)
      const total = receipt?.total ?? event.op?.amount
      text = searchText([
        labelOf(event),
        EVENT_WORDS[event.type],
        event.elsewhere,
        many ? storeName(event) : null,
        slip?.number,
        slip?.fiscalNumber,
        slip?.localNumber,
        slip?.controlNumber,
        receipt?.refundOf?.fiscalNumber,
        receipt?.refundOf?.number,
        shiftNumberOf(event.shift),
        event.shift.number,
        event.type === 'close' ? event.shift.fiscal?.zFiscalNumber : null,
        slip?.cashierName ?? event.shift.cashierName,
        receipt?.sellerName,
        performerOf(event),
        registrarName(event.shift.registrarId, event.shift.storeId),
        (receipt?.lines ?? []).map((line) => [line.name, line.sku, line.code]),
        receipt?.customer?.name,
        receipt?.customer?.phone,
        total != null ? [String(total), Number(total).toFixed(2), Number(total).toFixed(2).replace('.', ',')] : null,
        receipt?.payments?.cash > 0 ? 'готівка' : null,
        receipt?.payments?.card > 0 ? 'картка безготівкова' : null,
        slip?.offline ? 'офлайн' : null,
        event.at ? dateFormat.format(new Date(event.at)) : null,
      ])
      searchTexts.set(event, text)
    }
    return text
  }
  const shown = useMemo(() => {
    if (!trimmed || !tokensOf(trimmed).length) return scoped
    // запит розбираємо раз, а не на кожну подію
    const test = compileQuery(trimmed)
    return scoped.filter((event) => test(textOf(event)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, trimmed, searchTexts])
  const selected = visible.find((e) => e.id === selectedId && opensDoc(e))
  arrowIds.current = shown.filter(opensDoc).map((e) => e.id)
  // тисячі подій (пошук — за всі часи) — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const selectedIndex = selected ? shown.indexOf(selected) : -1
  const virtual = useVirtualRows({ items: shown, count: shown.length, scrollRef: frameRef, keyOf: (i) => shown[i].id, scrollTo: selectedIndex })
  // телефон — картки замість таблиці з 9 стовпців (аудит 2026-12-04: сума й оплата не вміщались)
  const { isMobile } = useSidebar()
  // коли стовпці ховаються: ширини — з довгими назвами (обрізка 128px); зі стовпцем «Точка» таблиця ширша на 9rem
  const hide = many
    ? { registrar: '@max-[70rem]:hidden', performer: '@max-[61rem]:hidden', cashier: '@max-[52rem]:hidden' }
    : { registrar: '@max-[61rem]:hidden', performer: '@max-[52rem]:hidden', cashier: '@max-[43rem]:hidden' }
  // «Повернути» з чека продажу (не поверненого повністю, правило «Оформлювати повернення») — на «Касу» з вікном повернення
  // повертають на «Касі» робочого магазину: правило потрібне саме там (інакше «Каса» відкривалась без вікна повернення);
  // магазин ще не вибрано — будь-який, де можна (вибере на «Касі»)
  const returnAt = selected ? (soloOf(network) ? selected.shift.storeId : workplace.storeId) : null
  const refundsAt = (id) => can(network, id, 'refund') && can(network, id, 'sell')
  const canReturn =
    selected?.type === 'receipt' &&
    (returnAt ? refundsAt(returnAt) : network.stores.some((s) => refundsAt(s.id))) &&
    returnState(selected.receipt, returns.get(selected.id)?.quantities) !== 'full'
  const selectedReturns = selected?.type === 'receipt' ? returns.get(selected.id) : null
  const doc = selected ? documentOf(selected) : null
  const canReprint = Boolean(selected) && can(network, placeOf(selected), 'reprint')
  // електронний чек — у чеків із секретним посиланням (нові, з 2026-11-18; lib/ereceipt), з правилом друку копій
  const shareable = Boolean(selected?.receipt?.publicId) && canReprint
  const place = selected ? receiptPlace(network, selected.shift.storeId, selected.shift.registrarId, selected.shift.prroId ?? null) : null

  const print = () => setPrintOpen(true)

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={doc ? titleOf(doc) : ''}
          footer={
            selected &&
            (canReprint || canReturn || shareable) && (
              // кнопки-іконки праворуч: «Повернути» (відкриває «Касу» з вікном повернення цього чека) → «Е-чек» → «Друкувати»
              <div className="flex justify-end gap-3">
                {canReturn && (
                  <PanelIconButton label="Повернути" icon={Undo2} onClick={() => navigate(`${soloOf(network) ? salePath(network.id, selected.shift.storeId) : networkSalePath(network.id)}?return=${selected.id}`)} />
                )}
                {shareable && <PanelIconButton label="Електронний чек" icon={QrCode} aria-haspopup="dialog" onClick={() => setSharing(true)} />}
                {canReprint && <PanelIconButton label="Друкувати" icon={Printer} variant="default" aria-haspopup="dialog" onClick={print} />}
              </div>
            )
          }
        >
          {selected && (
            <>
              {/* сам чек / Z-звіт — так, як його надруковано; натиснули — на весь екран (знизу праворуч — дії) */}
              <ReceiptPreview
                key={selected.id}
                doc={doc}
                place={place}
                actions={
                  canReprint && (
                    <Hint label="Друкувати">
                      <Button type="button" aria-haspopup="dialog" onClick={print}>
                        <Printer aria-hidden="true" />
                        Друкувати
                      </Button>
                    </Hint>
                  )
                }
              />
              {selectedReturns && (
                // повернення за цим чеком: натиснули — відкрився видатковий чек
                <section className="flex flex-col gap-3">
                  <h3 className={PANEL_HEADING}>Повернення</h3>
                  <ListBox as="ul">
                    {selectedReturns.receipts.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(r.id)}
                          className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                        >
                          <span>
                            №{receiptNoOf(r)} · {dateFormat.format(new Date(r.createdAt))},{' '}
                            {timeFormat.format(new Date(r.createdAt))}
                          </span>
                          <span className="font-medium text-destructive tabular-nums">
                            −{formatUah(r.total)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ListBox>
                </section>
              )}
            </>
          )}
        </SidePanel>
      }
    >
      <PageHeader title="Чеки" />
      {away}
      {/* [магазин ще не вибрано — список магазинів] → пошук (по всіх часах) → період «пігулками» → вид; під ними — підсумок вибраного; 16px */}
      <div className="flex flex-wrap items-center gap-3">
        {picker}
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Номер чека, касир, каса або товар"
          label="Пошук у звітах"
          className="flex min-w-64 flex-1 items-center gap-2"
        />
        {!trimmed && <Pills label="Період" options={PERIODS} value={period} onChange={setPeriod} />}
      </div>
      <Pills label="Вид" options={KINDS} value={kind} onChange={setKind} />
      {summary.count + (summary.returns > 0 ? 1 : 0) > 0 && (
        <p className="text-sm text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">Продажі {formatUah(summary.sales)}</span> · {summary.count} чек.
          {summary.returns > 0 && <> · повернення −{formatUah(summary.returns)}</>}
          {' · '}готівка {formatUah(Math.round(summary.cash * 100) / 100)} · картка {formatUah(Math.round(summary.card * 100) / 100)}
        </p>
      )}
      <p role="status" className="sr-only">
        {trimmed ? `Знайдено подій: ${shown.length}` : ''}
      </p>

      {isMobile ? (
        <EventCards
          events={shown}
          opens={opensDoc}
          selectedId={selected?.id}
          onOpen={setSelectedId}
          eventTitle={eventTitle}
          badgesOf={badgesOf}
          amountOf={amountOf}
          detailsOf={detailsOf}
          empty={visible.length === 0 ? 'Подій поки немає' : trimmed ? 'Нічого не знайдено' : 'За цей період подій немає'}
        />
      ) : (
      <div ref={frameRef} className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Дата</TableHead>
              {/* вузька рамка (вікно чи відкритий чек праворуч) — спершу ховаються другорядні стовпці, як у «Покупцях»;
                  дата, подія, № чека й сума видно завжди (аудит 2026-12-04: довгі назви виштовхували «Суму» за край) */}
              <TableHead className="@max-[34rem]:hidden">Час</TableHead>
              <TableHead>Подія</TableHead>
              {many && <TableHead className="@max-[43rem]:hidden">Точка</TableHead>}
              <TableHead className={hide.registrar}>Каса</TableHead>
              <TableHead className={hide.cashier}>Від імені касира</TableHead>
              <TableHead className={hide.performer}>Хто провів</TableHead>
              <TableHead>Номер чека</TableHead>
              <TableHead className="@max-[30rem]:hidden">Оплата</TableHead>
              <TableHead className="text-right">Сума</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow
                colSpan={many ? 10 : 9}
                icon={FileText}
                title={visible.length === 0 ? 'Подій поки немає' : trimmed ? 'Нічого не знайдено' : 'За цей період подій немає'}
              />
            ) : (
              <>
              <VirtualSpacer height={virtual.top} colSpan={many ? 10 : 9} />
              {virtual.rows.map(({ index }) => {
                const event = shown[index]
                const isReceipt = hasReceipt(event)
                // службовий чек (внесення / видача готівки)
                const isService = event.type === 'service'
                const slip = slipOf(event)
                // чек і закриття зміни (Z-звіт) відкриваються праворуч
                const opens = opensDoc(event)
                const selectedRow = event.id === selected?.id
                return (
                  <TableRow
                    key={event.id}
                    ref={virtual.virtualizer.measureElement}
                    data-index={index}
                    data-row-id={event.id}
                    tabIndex={opens ? 0 : undefined}
                    aria-label={
                      slip
                        ? `${isService ? labelOf(event) : 'Чек'} №${receiptNoOf(slip)} — показати`
                        : opens
                          ? `Z-звіт зміни №${shiftNumberOf(event.shift)} — показати`
                          : undefined
                    }
                    data-state={selectedRow ? 'selected' : undefined}
                    onClick={opens ? () => setSelectedId(event.id) : undefined}
                    onKeyDown={
                      opens
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setSelectedId(event.id)
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      opens
                        ? 'cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue'
                        : 'text-muted-foreground'
                    )}
                  >
                    <TableCell className="tabular-nums">{dateFormat.format(new Date(event.at))}</TableCell>
                    <TableCell className="tabular-nums @max-[34rem]:hidden">{timeFormat.format(new Date(event.at))}</TableCell>
                    <TableCell className="whitespace-normal">
                      {/* подія → позначки (тестовий, автоматично, до чека, повернено), 8px */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn(opens && 'font-medium text-foreground')}>{eventTitle(event)}</span>
                        {badgesOf(event)}
                      </div>
                    </TableCell>
                    {many && (
                      <TableCell className="font-medium @max-[43rem]:hidden">
                        <Clip>{storeName(event)}</Clip>
                      </TableCell>
                    )}
                    <TableCell className={hide.registrar}>
                      <Clip>{registrarName(event.shift.registrarId, event.shift.storeId)}</Clip>
                    </TableCell>
                    <TableCell className={hide.cashier}>
                      <Clip>{slip?.cashierName ?? event.shift.cashierName}</Clip>
                    </TableCell>
                    <TableCell className={hide.performer}>
                      <Clip>{performerOf(event)}</Clip>
                    </TableCell>
                    <TableCell className="font-mono tabular-nums">
                      {slip ? receiptNoOf(slip) : '—'}
                    </TableCell>
                    <TableCell className="@max-[30rem]:hidden">{isReceipt ? paymentOf(event.receipt) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{amountOf(event)}</TableCell>
                  </TableRow>
                )
              })}
              <VirtualSpacer height={virtual.bottom} colSpan={many ? 10 : 9} />
              </>
            )}
          </TableBody>
        </Table>
      </div>
      )}
      <EReceiptDialog receipt={selected?.receipt} place={place} open={sharing} onOpenChange={setSharing} />
      <ReceiptDialog doc={doc} place={place} open={printOpen && Boolean(doc)} onOpenChange={setPrintOpen} />
    </StoreLayout>
  )
}

/**
 * Чеки на телефоні — картками замість таблиці з 9 стовпців (аудит 2026-12-04), як документи «Обліку»: угорі назва події й
 * позначки, праворуч сума; нижче дрібно сірим — дата, час · магазин · № чека · оплата · касир. Чек і Z-звіт відкриваються
 * (кнопка), інші події (відкриття зміни) — сірі, не натискаються. Між картками 12px; тисячі подій — віртуальний список.
 */
function EventCards({ events, opens, selectedId, onOpen, eventTitle, badgesOf, amountOf, detailsOf, empty }) {
  const listRef = useRef(null)
  const virtual = useVirtualList({ items: events, count: events.length, listRef, keyOf: (i) => events[i].id, estimate: 80 })
  if (events.length === 0) return <EmptyState icon={FileText} title={empty} />
  return (
    <ul ref={listRef} aria-label="Чеки й події" className="flex flex-col">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index, key }) => {
        const event = events[index]
        const open = opens(event)
        const amount = amountOf(event)
        const body = (
          <>
            <span className="flex items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span className={cn('text-base font-medium', !open && 'text-muted-foreground')}>{eventTitle(event)}</span>
                {badgesOf(event)}
              </span>
              {amount !== '—' && <span className="shrink-0 text-base font-semibold tabular-nums">{amount}</span>}
            </span>
            <span className="truncate text-xs text-muted-foreground tabular-nums">{detailsOf(event)}</span>
          </>
        )
        const box = 'surface flex w-full flex-col gap-1 rounded-xl px-3 py-3 text-left'
        return (
          <li key={key} ref={virtual.virtualizer.measureElement} data-index={index} className="pb-3">
            {open ? (
              <button
                type="button"
                aria-current={event.id === selectedId ? 'true' : undefined}
                onClick={() => onOpen(event.id)}
                className={cn(box, 'outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue active:bg-gs-a100')}
              >
                {body}
              </button>
            ) : (
              // не натискається, але виглядає тією самою карткою (data-keep-frame — рамку не прибирає правило блоків у index.css)
              <div className={box} data-keep-frame>
                {body}
              </div>
            )}
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ul>
  )
}
