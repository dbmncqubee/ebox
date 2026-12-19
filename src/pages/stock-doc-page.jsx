import { PageHeader } from '@/components/page'
import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useVirtualRows, VirtualSpacer } from '@/components/virtual-rows'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { hasProductCode, productsByCode } from '@/lib/barcode'
import { ArrowLeftRight, ArrowRight, Check, ChevronLeft, CircleAlert, ListPlus, PackageOpen, PackagePlus, Plus, Send, Store, Tag, Warehouse, X } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { PanelIconButton } from '@/components/panel-icon-button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { NotFound } from '@/components/not-found'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'
import { mainPhotoOf, ProductThumb } from '@/components/product-thumb'
import { SupplierField } from '@/components/store/supplier-field'
import { buyerName, BuyerField } from '@/components/store/buyer-field'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { useCustomerMoney, useCustomers } from '@/hooks/use-customers'
import { addDays, creditCheck, customerLedger, pricesText, saleDebtPart, salePriceFor, wholesaleOf } from '@/lib/customer-debts'
import { ProductDialog } from '@/components/products/product-dialogs'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { Segmented } from '@/components/segmented'
import { SearchField } from '@/components/store/store-header'
import { useWideScreen } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { useNetworkProducts } from '@/hooks/use-products'
import { showNotice } from '@/lib/notices'
import { docSums, lastPaymentMode, PAYMENT_MODES } from '@/lib/suppliers'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { currencySymbol, decimalToField, formatAmount, formatUah, kindOf, priceDecimals } from '@/lib/currencies'
import { can, networkLocationsBrief, stockSight } from '@/lib/networks'
import { getHaveSnapshot, haveAt, subscribeHave } from '@/lib/stock-have'
import { productMatcher, warmProductSearch } from '@/lib/product-search'
import { getProductById, stockAt, UNITS } from '@/lib/products'
import { fitQty, measuredUnit, qtyWithUnit } from '@/lib/units'
import { quoted } from '@/lib/quote'
import { locationStockPath } from '@/lib/routes'
import { playScanSignal, warmScanSound } from '@/lib/scan-sound'
import { MoneyText, repriceUah, totalParts, totalsByCurrency, uahOf } from '@/components/money-text'
import { useRates } from '@/hooks/use-rates'
import { roundingOf } from '@/lib/rounding'
import {
  deleteDraft,
  DOC_TYPES,
  editorOf,
  lineFromProduct,
  postDoc,
  receiveTransfer,
  repriceDiff,
  repriceLine,
  RETURN_MONEY,
  RETURN_REASONS,
  ruleFor,
  rejectRequest,
  sendTransfer,
  submitRequest,
  transferSide,
  updateDraft,
  WRITEOFF_REASONS,
} from '@/lib/stock-docs'
import { cn, round3 } from '@/lib/utils'
import { TABLE_FRAME } from '@/components/table-frame'
import { DOC_ICONS } from '@/pages/stock-page'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { PANEL_DL } from '@/components/panel-styles'
import { RepriceAllDialog } from '@/components/store/reprice-all-dialog'

/** Головна дія документа словами (знахідний відмінок). */
const POST_LABELS = { receipt: 'Провести прихід', writeoff: 'Провести списання', inventory: 'Провести інвентаризацію', order: 'Замовлено', reprice: 'Провести переоцінку', supplierReturn: 'Провести повернення', sale: 'Провести накладну' }

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const toNumber = (text) => Number(String(text).trim().replace(',', '.'))
const fmt = (value) => (value == null ? '' : String(round3(value)).replace('.', ','))

/**
 * Чернетка документа «Облік» (прихід / списання / інвентаризація) — як «Каса»:
 * ліворуч товари мережі (пошук, камера, ручний сканер: 1 скан = +1; натиснули рядок — +1),
 * праворуч на всю висоту документ: шапка (постачальник і № накладної / причина / вид
 * інвентаризації) → позиції (кількість − N +, для приходу — ціна закупівлі; для інвентаризації —
 * облік, факт, різниця) → знизу підсумок і «Провести» (з підтвердженням). Чернетка зберігається сама.
 * Прихід: скан невідомого коду — «Створити товар» з цим кодом. Телефон — нижня смуга документа.
 * Переміщення — чотири режими (усе — у поточній точці):
 *   send    — чернетка відправника: «Куди» (пов’язані точки першими) → позиції («є N» тут) → «Відправити»;
 *   request — чернетка запиту отримувача: «Звідки» → позиції («там є N») → «Надіслати запит»;
 *   approve — запит у відправника: від кого й коли → позиції (кількість можна змінити) → «Відхилити» / «Відправити»;
 *   receive — у дорозі до отримувача: звідки, № → «прийнято» (спершу як надіслали; скан = +1) → «Прийняти».
 */
export function StockDocPage({ kind = 'stores' }) {
  const { networkId, itemId, docId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
  const products = useNetworkProducts(networkId)
  const docs = useStockDocs()
  const navigate = useNavigate()
  const wide = useWideScreen()
  // курси валют — суми в документі показуємо ще й у гривнях (власник 2026-12-12)
  const rates = useRates()
  const [query, setQuery] = useState('')
  const [panelOpen, setPanelOpen] = useState(false)
  const [error, setError] = useState('')
  const [unknownCode, setUnknownCode] = useState(null)
  const [creating, setCreating] = useState(false)
  const [printFor, setPrintFor] = useState(null)
  const [posting, setPosting] = useState(false)
  // щойно провели прихід — після переходу до списку відкрити вікно етикеток (сторінка сама переходить, коли документ
  // перестає бути чернеткою, — тому позначка тут, а не лише в toList)
  const labelsAfter = useRef(false)
  const [rejecting, setRejecting] = useState(false)
  const [bulk, setBulk] = useState(false)
  // видаткова накладна в два кроки, як кошик → «Оплата» на касі (власник 2026-12-19, варіант А): покупець і товари → оплата
  const [payStep, setPayStep] = useState(false)
  // видаткова накладна: покупці й їхні оплати — борг, ліміт
  const customers = useCustomers()
  const customerMoney = useCustomerMoney()

  const doc = docs.find((d) => d.id === docId)
  useEffect(() => {
    if (store && doc) document.title = `${doc.status === 'request-draft' ? 'Запит товару' : DOC_TYPES[doc.type].label} · ${store.name} — EBox`
  }, [store, doc])

  // пошук — відкладено (useDeferredValue): поле й документ відповідають одразу, список товарів фільтрується за ними
  const searchQuery = useDeferredValue(query)
  const trimmed = searchQuery.trim()
  const filtered = useMemo(() => {
    // запит розбираємо раз (lib/product-search), текст товару — з кешу
    const match = productMatcher(trimmed)
    return match ? products.filter(match) : products
  }, [products, trimmed])
  // тексти для пошуку — заздалегідь, у вільний час (перший Enter не будує їх для всіх товарів)
  useEffect(() => warmProductSearch(products), [products])
  // звук сканера — наготові до першого скану (lib/scan-sound)
  useEffect(() => warmScanSound(), [])
  /** Товар цієї мережі за id (покажчик знімка, а не новий Map на кожне перемальовування). */
  const productOf = (id) => {
    const p = id ? getProductById(id) : null
    return p && p.networkId === networkId ? p : undefined
  }
  if (!network || !store) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  const transfer = doc?.type === 'transfer'
  if (!doc || (transfer ? transferSide(doc, store.id) === null : doc.storeId !== store.id)) {
    return <NotFound title="Документ не знайдено" />
  }
  // змінювати документ тут не можна (проведений, у дорозі до іншої точки…) — лише перегляд у списку
  // змінювати тут не можна або немає правила на цю дію — лише перегляд у списку
  if (editorOf(doc) !== store.id || !can(network, store.id, ruleFor(doc))) {
    return <Navigate to={`${locationStockPath(network.id, kind, store.id)}?doc=${doc.id}${labelsAfter.current ? '&labels=1' : ''}`} replace />
  }

  const type = DOC_TYPES[doc.type]
  // режим переміщення: відправити / попросити / схвалити запит / прийняти
  const mode = transfer ? { draft: 'send', 'request-draft': 'request', requested: 'approve', sent: 'receive' }[doc.status] : null
  const receiving = mode === 'receive'
  const inventory = doc.type === 'inventory'
  // переоцінка: рядок — стара й нова ціна продажу, кількість не вводять (залишок тут — для «переоцінки залишку»)
  const reprice = doc.type === 'reprice'
  const currencies = network.currencies ?? []
  const rounding = roundingOf(network)
  const byId = { get: productOf }
  // видаткова накладна: ціна рядка — за цінами покупця (оптові / знижка % / звичайні), у гривнях
  const sale = doc.type === 'sale'
  const saleLineOf = (product, quantity, mode = doc.priceMode, discount = doc.discount) => {
    const raw = salePriceFor(product, mode, discount)
    const price = raw == null ? null : uahOf(raw, product.saleCurrency || 'UAH', currencies, rates)
    return { ...lineFromProduct(product, quantity), price: Number.isFinite(price) ? Math.round(price * 100) / 100 : null, currency: 'UAH' }
  }
  const repriceSale = (mode, discount) => doc.lines.map((l) => (productOf(l.productId) ? { ...l, price: saleLineOf(productOf(l.productId), l.quantity, mode, discount).price } : l))
  const buyer = sale && doc.customerId ? customers.find((c) => c.id === doc.customerId) : null
  const ledger = buyer ? customerLedger(buyer.id, docs.filter((d) => d.networkId === network.id), customerMoney.filter((m) => m.networkId === network.id)) : null
  const debtNow = sale ? saleDebtPart(doc) : 0
  const credit = buyer ? creditCheck(buyer, ledger, debtNow) : null
  // понад ліміт проводить лише власник; без «Можна в борг» і з прострочкою при «Стоп» — ніхто
  const creditBlocked = Boolean(credit && !credit.ok && !(credit.reason === 'limit' && network.access?.isOwner))

  const save = (patch) => {
    setError('')
    try {
      updateDraft(doc.id, patch)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти документ.')
    }
  }
  // ціни накладної — лише з картки партнера (власник 2026-12-18: «из облика удали выбор»): змінили умови в картці — чернетка перераховується
  const buyerTerms = buyer ? wholesaleOf(buyer) : null
  const termsDiffer = Boolean(sale && doc.status === 'draft' && buyerTerms && (buyerTerms.prices !== doc.priceMode || buyerTerms.discount !== (doc.discount ?? 0)))
  useEffect(() => {
    if (termsDiffer) save({ priceMode: buyerTerms.prices, discount: buyerTerms.discount, lines: repriceSale(buyerTerms.prices, buyerTerms.discount) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termsDiffer])
  const setLines = (lines) => save({ lines })
  const add = (product, step = 1) => {
    const existing = doc.lines.find((l) => l.productId === product.id)
    setUnknownCode(null)
    if (receiving) {
      if (!existing) {
        playScanSignal('notFound')
        setError(`«${product.name}» немає в цьому переміщенні`)
        return false
      }
      setLines(
        doc.lines.map((l) =>
          l.productId === product.id ? { ...l, received: round3((l.received ?? l.quantity) + step) } : l
        )
      )
      return
    }
    if (reprice) {
      // уже в переоцінці — нічого не додаємо (ціну змінюють у рядку)
      if (!existing) setLines([...doc.lines, repriceLine(product, store.id)])
      return
    }
    setLines(
      existing
        ? doc.lines.map((l) => (l.productId === product.id ? { ...l, quantity: round3(l.quantity + step) } : l))
        : [...doc.lines, sale ? saleLineOf(product, step) : lineFromProduct(product, step)]
    )
  }
  /** Переоцінка: усі знайдені товари (пошук) — у документ; ті, що вже є, лишаються як були. */
  const addAll = (list) => {
    const have = new Set(doc.lines.map((l) => l.productId))
    setLines([...doc.lines, ...list.filter((p) => !have.has(p.id)).map((p) => repriceLine(p, store.id))])
  }
  const setLine = (productId, patch) => setLines(doc.lines.map((l) => (l.productId === productId ? { ...l, ...patch } : l)))
  const removeLine = (productId) => setLines(doc.lines.filter((l) => l.productId !== productId))

  /** 1 скан / Enter із точним кодом = +1; невідомий — сигнал (для приходу — «Створити товар»). */
  const addByCode = (raw, { camera = false } = {}) => {
    const code = String(raw ?? '').trim()
    if (!code) return
    const found = productsByCode(products, code)
    // артикул у кількох товарів (рішення власника 2026-11-29) — нічого не додаємо: у пошуку всі вони, вибрати потрібний
    if (found.length > 1) {
      setQuery(code)
      if (camera) playScanSignal('found')
      showNotice({ title: `Артикул «${code}» — у ${found.length} товарів`, text: 'Виберіть потрібний у списку.' })
      return false
    }
    const product = found[0]
    if (!product) {
      playScanSignal('notFound')
      setQuery(code)
      if (doc.type === 'receipt') setUnknownCode(code)
      // картка сканера камерою: що не так (у приході — закрити сканер і «Створити товар» з цим кодом)
      return { error: 'Товар не знайдено' }
    }
    const before = doc.lines.find((l) => l.productId === product.id)
    if (add(product) === false) return { error: 'Немає в цьому переміщенні', name: product.name }
    setQuery('')
    if (camera) playScanSignal('found')
    const had = receiving ? (before?.received ?? before?.quantity ?? 0) : (before?.quantity ?? 0)
    if (reprice) return { name: product.name, note: 'у переоцінці' }
    return { name: product.name, note: `${receiving ? 'прийнято' : 'у документі'} ${qtyWithUnit(round3(had + 1), product.unit)}` }
  }

  // проведений прихід (з правилом «Друкувати етикетки») — у списку одразу вікно етикеток на все, що прийшло
  const toList = (id, labels = false) => navigate(`${locationStockPath(network.id, kind, store.id)}?doc=${id}${labels ? '&labels=1' : ''}`)
  const post = async () => {
    // прихід — етикетки на все, що прийшло; переоцінка — цінники з новими цінами
    const labels = !mode && (doc.type === 'receipt' || reprice) && can(network, store.id, 'labelsPrint')
    labelsAfter.current = labels
    const done =
      mode === 'request'
        ? submitRequest(doc.id)
        : mode === 'receive'
          ? receiveTransfer(doc.id)
          : mode
            ? sendTransfer(doc.id)
            : postDoc(doc.id)
    toList(done.id, labels)
    // сповіщення: що сталося і де тепер цей документ (щоб людина не загубилась)
    const where = `«Облік» точки «${store.name}»`
    if (mode === 'request') {
      showNotice({
        title: `Запит надіслано в «${done.fromName}»`,
        text: `Він у ${where} зі статусом «запит надіслано». Коли там відправлять товар — тут з’явиться «прийняти».`,
      })
    } else if (mode === 'receive') {
      showNotice({
        title: `Товар від «${done.fromName}» прийнято`,
        text: `Переміщення № ${done.number} — у ${where} зі статусом «прийнято». Залишки оновлено.`,
      })
    } else if (mode) {
      showNotice({
        title: mode === 'approve' ? `Запит схвалено — товар відправлено в «${done.toName}»` : `Товар відправлено в «${done.toName}»`,
        text: `Переміщення № ${done.number} — у ${where} зі статусом «в дорозі», доки його не приймуть.`,
      })
    } else if (done.type === 'order') {
      showNotice({
        title: `Замовлення № ${done.number} готове`,
        text: 'Скопіюйте список постачальнику. Приїде товар — відкрийте замовлення й натисніть «Прийняти товар».',
      })
    } else if (done.type === 'reprice') {
      showNotice({
        title: `Переоцінка № ${done.number} проведена`,
        text: `Нові ціни діють в усіх точках мережі. Документ у ${where}.`,
      })
    } else {
      showNotice({
        // «Видаткову накладну … проведено» — знахідний відмінок, як «Провести накладну»
        title: `${done.type === 'sale' ? 'Видаткову накладну' : DOC_TYPES[done.type].label} № ${done.number} проведено`,
        text: `Документ у ${where}. Залишки оновлено.${done.type === 'supplierReturn' && done.refund === 'debt' ? ` Борг «${done.supplier}» зменшено.` : ''}${done.type === 'sale' && debtNow > 0 ? ` Борг «${done.customer}» — ${formatUah(credit?.after ?? debtNow)}.` : ''}`,
      })
    }
  }
  const reject = async () => {
    const done = rejectRequest(doc.id)
    toList(done.id)
    showNotice({
      title: `Запит від «${done.toName}» відхилено`,
      text: `Він у «Облік» точки «${store.name}» зі статусом «відхилено».`,
    })
  }

  // підсумки
  const positions = doc.lines.length
  const qtyOf = (l) => (receiving ? (l.received ?? l.quantity) : l.quantity) || 0
  // штучні — штуками, вагові й на метраж — одна позиція (0,75 кг — 1, а не «1,75» з кілограмів і штук разом)
  const totalQty = round3(doc.lines.reduce((acc, l) => acc + (measuredUnit(l.unit) ? (qtyOf(l) > 0 ? 1 : 0) : qtyOf(l)), 0))
  // переоцінка: на скільки змінилась вартість залишку тут (за цінами продажу)
  const changed = reprice ? doc.lines.filter((l) => repriceDiff(l) !== 0) : []
  // підсумок: у валюті товарів і в гривнях (кілька валют — головна гривня)
  const total = inventory
    ? null
    : reprice
      ? totalParts(totalsByCurrency(changed.map((l) => ({ amount: repriceDiff(l) * (l.quantity || 0), currency: l.saleCurrency }))), currencies, rates, { sign: true, uah: repriceUah(changed, currencies, rates, rounding) })
      : totalParts(totalsByCurrency(doc.lines.map((l) => ({ amount: l.price != null ? qtyOf(l) * l.price : null, currency: l.currency }))), currencies, rates)
  // прихід / списання / інвентаризація: провести — окреме правило «Проводити документи»
  const canPost = transfer || doc.type === 'order' || reprice || can(network, store.id, 'stockPost')
  const canCreateProduct = can(network, store.id, 'productsAdd')
  const blocked = sale && (!doc.customerId || creditBlocked || (doc.payment?.mode !== 'paid' && !doc.dueDate) || doc.lines.some((l) => l.quantity > 0 && l.price == null))
    ? true
    : inventory
    ? doc.mode === 'partial' && positions === 0
    : reprice
      ? changed.length === 0
      : doc.type === 'supplierReturn' && !doc.supplierId && !String(doc.supplier ?? '').trim()
        ? true
    : receiving
      ? false
      : !doc.lines.some((l) => l.quantity > 0) || (mode === 'send' && !doc.toId) || (mode === 'request' && !doc.fromId)
  // крок «Оплата» — лише коли є що оплачувати: покупець обраний, товар із кількістю й ціною
  const goodsReady = sale && Boolean(doc.customerId) && doc.lines.some((l) => l.quantity > 0) && !doc.lines.some((l) => l.quantity > 0 && l.price == null)
  const onPay = payStep && goodsReady
  const actionLabel = { send: 'Відправити', request: 'Надіслати запит', approve: 'Відправити', receive: 'Прийняти' }[mode] ?? 'Провести'
  const ActionIcon = mode === 'request' || mode === 'send' || mode === 'approve' ? Send : Check
  // власна чернетка (не чужий запит і не прийом переміщення) — її можна видалити
  const isDraft = !transfer || mode === 'send' || mode === 'request'
  const panelTitle =
    {
      send: 'Переміщення · чернетка',
      request: 'Запит товару · чернетка',
      approve: `Запит від «${doc.toName}»`,
      receive: `Прийняти від «${doc.fromName}»`,
    }[mode] ?? `${type.short ?? type.label} · чернетка`

  const panelBody = (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {sale ? (
        <SaleHeader
          step={onPay ? 'pay' : 'goods'}
          doc={doc}
          network={network}
          buyer={buyer}
          ledger={ledger}
          credit={credit}
          onChange={save}
          onPick={(c) => {
            const terms = wholesaleOf(c)
            save({
              customerId: c.id,
              customer: buyerName(c),
              priceMode: terms.prices,
              discount: terms.discount,
              payment: { mode: terms.credit ? 'debt' : 'paid' },
              dueDate: terms.credit ? addDays(terms.days) : null,
              lines: repriceSale(terms.prices, terms.discount),
            })
          }}
        />
      ) : transfer ? (
        <TransferHeader doc={doc} mode={mode} networkId={network.id} hereId={store.id} onChange={save} />
      ) : (
        <DocHeader doc={doc} network={network} docs={docs} onChange={save} />
      )}
      {onPay ? null : doc.lines.length === 0 ? (
        <EmptyState icon={PackageOpen} title={inventory ? 'Скануйте або оберіть товари' : 'Додайте товари'} />
      ) : (
        <ListBox as="ul" aria-label="Позиції документа">
          {[...doc.lines].reverse().map((line) =>
            reprice ? (
              <RepriceLine
                key={line.productId}
                line={line}
                product={byId.get(line.productId)}
                currencies={currencies}
                rates={rates}
                rounding={rounding}
                onChange={(patch) => setLine(line.productId, patch)}
                onRemove={() => removeLine(line.productId)}
              />
            ) : (
            <DocLine
              key={line.productId}
              network={network}
              doc={doc}
              line={line}
              product={byId.get(line.productId)}
              store={store}
              mode={mode}
              currencies={currencies}
              rates={rates}
              canSetPrice={can(network, store.id, 'productsEdit')}
              showPurchase={can(network, store.id, 'purchasePrice')}
              onChange={(patch) => setLine(line.productId, patch)}
              onRemove={() => removeLine(line.productId)}
            />
            )
          )}
        </ListBox>
      )}
    </>
  )

  const panelFooter = (
    <>
      {/* підсумок: рядки «підпис → значення» по центру */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">{reprice ? 'Позицій · змінено цін' : 'Позицій · кількість'}</span>
          <span className="text-sm font-medium tabular-nums">
            {positions} · {reprice ? changed.length : amount.format(totalQty)}
          </span>
        </div>
        {total && (
          <div className="flex items-start justify-between gap-2">
            <span className="text-sm text-muted-foreground">{reprice ? 'Переоцінка залишку' : 'На суму'}</span>
            <span className="flex flex-col items-end gap-1 text-right">
              <span className="text-2xl font-semibold tracking-tight leading-none tabular-nums">{total.main}</span>
              {total.sub && <span className="text-sm text-muted-foreground tabular-nums">{total.sub}</span>}
            </span>
          </div>
        )}
        {onPay && credit && debtNow > 0 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">Борг стане</span>
            <span className={cn('text-sm font-medium tabular-nums', credit.reason === 'limit' && 'text-destructive')}>{formatUah(credit.after)}</span>
          </div>
        )}
      </div>
      {/* кнопки-іконки праворуч, 16px: «Відхилити» (схвалення запиту) → головна дія
          («Провести» / «Відправити» / «Прийняти»…); назва — підказкою при наведенні */}
      {(mode === 'approve' || canPost) && (
        <div className="flex justify-end gap-3">
          {mode === 'approve' && (
            <PanelIconButton label="Відхилити" icon={X} aria-haspopup="dialog" onClick={() => setRejecting(true)} />
          )}
          {/* головна дія — кнопкою з текстом на всю ширину (рішення власника 2026-11-17: галочку в куті не помічали) */}
          {/* видаткова, крок 1 — «Далі — оплата» (провести — лише з кроку «Оплата») */}
          {canPost && sale && !onPay && (
            <Button type="button" size="xl" className="flex-1" disabled={!goodsReady} onClick={() => setPayStep(true)}>
              Далі — оплата
              <ArrowRight aria-hidden="true" />
            </Button>
          )}
          {canPost && (!sale || onPay) && (
            <Button type="button" size="xl" className="flex-1" aria-haspopup="dialog" disabled={blocked} onClick={() => setPosting(true)}>
              <ActionIcon aria-hidden="true" />
              {mode ? actionLabel : (POST_LABELS[doc.type] ?? actionLabel)}
            </Button>
          )}
        </div>
      )}
    </>
  )

  return (
    <StoreLayout
      hasPanel
      panel={
        <SidePanel
          open={wide || panelOpen}
          onOpenChange={setPanelOpen}
          title={onPay ? 'Оплата' : panelTitle}
          onBack={onPay ? () => setPayStep(false) : undefined}
          backLabel="Назад до товарів"
          closable={!wide}
          footer={panelFooter}
        >
          {panelBody}
        </SidePanel>
      }
    >
      <PageHeader title={type.label} />
      {/* що за документ і чи збережено — угорі, і на телефоні, де сам документ закрито (власник 2026-12-16); «‹» — до списку «Облік»;
          праворуч — видалити чернетку (власник 2026-12-17: «кнопку удаление черновиков перемести сюда в правый угол») */}
      <div className="flex min-h-10 items-center gap-2">
        <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label="Назад до обліку" onClick={() => navigate(locationStockPath(network.id, kind, store.id))}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-base leading-tight font-semibold">{mode ? panelTitle.replace(' · чернетка', '') : type.label}</span>
          <span className="truncate text-xs text-muted-foreground">
            {[doc.supplier || doc.customer, isDraft ? 'чернетку збережено' : null].filter(Boolean).join(' · ')}
          </span>
        </div>
        {isDraft && (
          <ConfirmDeleteButton
            iconOnly
            className="ml-auto shrink-0"
            label="Видалити чернетку"
            title={`Видалити чернетку «${type.label}»?`}
            description="Документ ще не проведено — залишки не змінювались. Цю дію не можна скасувати."
            errorMessage="Не вдалося видалити чернетку."
            onDelete={async () => deleteDraft(doc.id)}
            onDeleted={() => navigate(locationStockPath(network.id, kind, store.id))}
          />
        )}
      </div>
      <div className={cn('flex gap-3 sm:flex-row sm:items-center', doc.type === 'receipt' ? 'items-center' : 'flex-col')}>
        <SearchField
          // телефон: поруч «Новий», повна підказка не вміщається
          placeholder={wide ? undefined : 'Пошук'}
          value={query}
          onChange={(value) => {
            setQuery(value)
            setUnknownCode(null)
          }}
          // Enter: точний збіг коду / артикулу — у документ; схоже на штрихкод — як скан (немає — сигнал, у приході —
          // «створити товар з цим кодом»); інакше — просто пошук за набраним
          onEnter={(text) => {
            if (hasProductCode(products, text) || /^[0-9]{6,}$/.test(text)) addByCode(text)
          }}
          onScan={(code, { source }) => addByCode(code, { camera: source === 'camera' })}
          // сканер камерою не закривається — товар за товаром у документ
          scanContinuous
        />
        {/* переоцінка: усі знайдені — у документ; нова ціна всім рядкам разом (на %, на ₴, від закупівлі) */}
        {reprice && (
          <div className="flex justify-end gap-3 sm:ml-auto">
            <Button type="button" variant="secondary" disabled={filtered.length === 0} onClick={() => addAll(filtered)}>
              <ListPlus aria-hidden="true" />
              {trimmed ? `Додати знайдені · ${filtered.length}` : 'Додати всі'}
            </Button>
            <Button type="button" variant="secondary" aria-haspopup="dialog" disabled={doc.lines.length === 0} onClick={() => setBulk(true)}>
              <Tag aria-hidden="true" />
              Змінити всім
            </Button>
          </div>
        )}
        {/* прихід: новий товар — те саме вікно, що на сторінці «Товари»; тихою кнопкою: головна дія тут — «Провести прихід» (власник 2026-12-16) */}
        {doc.type === 'receipt' && canCreateProduct && (
          <div className="flex shrink-0 justify-end sm:ml-auto">
            <Button
              type="button"
              variant="secondary"
              aria-haspopup="dialog"
              onClick={() => {
                setUnknownCode(null)
                setCreating(true)
              }}
            >
              <Plus aria-hidden="true" />
              {wide ? 'Створити товар' : 'Новий'}
            </Button>
          </div>
        )}
      </div>

      {/* прихід: невідомий штрихкод — створити товар із цим кодом */}
      {unknownCode && canCreateProduct && (
        <Alert>
          <PackagePlus aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>Товару зі штрихкодом «{unknownCode}» немає</span>
            <Button type="button" variant="secondary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Створити товар
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* товари для документа — рядок додає +1 */}
      <PickTable
        products={filtered}
        total={products.length}
        store={store}
        doc={doc}
        receiving={receiving}
        currencies={currencies}
        rates={rates}
        rounding={rounding}
        showPurchase={can(network, store.id, 'purchasePrice')}
        onAdd={(p) => add(p)}
      />

      {!wide && (
        <>
          <div className="h-13" aria-hidden="true" />
          {/* Нижня смуга «Документ · N поз.»: від країв екрана й від вкладок унизу — 12px, як смуга кошика на касі */}
          <div data-phone-dock="" className="fixed inset-x-0 bottom-[calc(var(--phone-bar)+0.75rem+env(safe-area-inset-bottom))] z-20 px-3">
            <Button type="button" className="w-full justify-between" aria-haspopup="dialog" onClick={() => setPanelOpen(true)}>
              <span className="flex items-center gap-2">
                {(() => {
                  const Icon = DOC_ICONS[doc.type]
                  return <Icon aria-hidden="true" />
                })()}
                {type.short ?? type.label}
              </span>
              <span className="tabular-nums">{[`${positions} поз.`, total?.main].filter(Boolean).join(' · ')}</span>
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={posting}
        onOpenChange={setPosting}
        title={
          mode === 'request'
            ? `Надіслати запит у «${doc.fromName}»?`
            : mode === 'receive'
              ? 'Прийняти переміщення?'
              : mode
                ? `Відправити в «${doc.toName}»?`
                : doc.type === 'order'
                  ? `Замовити${doc.supplier ? ` у ${quoted(doc.supplier)}` : ''}?`
                  : sale
                    ? `Провести накладну для ${quoted(doc.customer)}?`
                  : `Провести «${type.label}»?`
        }
        description={
          mode === 'request'
            ? 'Залишки не змінюються, доки там не схвалять і не відправлять товар.'
            : mode === 'receive'
              ? 'Прийняте додасться до залишку тут; розбіжність з надісланим буде видно в документі.'
              : mode
                ? `Товари спишуться із залишку тут і будуть «в дорозі», доки «${doc.toName}» їх не прийме.`
                : inventory
            ? doc.mode === 'full'
              ? 'Залишки всіх товарів тут стануть такими, як пораховано (не пораховані — 0); продане після підрахунку лишиться проданим. Проведений документ не змінюється.'
              : 'Залишки порахованих товарів стануть такими, як пораховано; продане після підрахунку лишиться проданим. Проведений документ не змінюється.'
            : doc.type === 'order'
              ? 'Замовлення отримає номер. Залишки не зміняться, доки товар не приймуть приходом.'
            : reprice
              ? `Нові ціни продажу (${changed.length}) діятимуть в усіх магазинах і складах мережі. Проведений документ не змінюється.`
            : sale
              ? `Товари спишуться із залишку тут.${debtNow > 0 ? ` Борг ${quoted(doc.customer)} збільшиться на ${formatUah(debtNow)}${doc.dueDate ? ` — оплатити до ${dueText(doc.dueDate)}` : ''}.` : ''} Проведений документ не змінюється.`
            : doc.type === 'supplierReturn'
              ? `Товари спишуться із залишку тут.${doc.refund === 'debt' && doc.supplierId ? ` Борг «${doc.supplier}» зменшиться на суму повернення.` : ''} Проведений документ не змінюється.`
            : doc.type === 'receipt'
              ? `Товари додадуться до залишку, ціни закупівлі й продажу оновляться.${doc.payment && doc.payment.mode !== 'paid' && doc.supplierId ? ` Борг «${doc.supplier}» збільшиться.` : ''} Проведений документ не змінюється.`
              : 'Товари спишуться із залишку. Проведений документ не змінюється.'
        }
        confirmLabel={doc.type === 'order' ? 'Замовлено' : actionLabel}
        onConfirm={post}
      />
      {reprice && (
        <RepriceAllDialog open={bulk} onOpenChange={setBulk} network={network} lines={doc.lines} onApply={setLines} />
      )}
      <ConfirmDialog
        open={rejecting}
        onOpenChange={setRejecting}
        title={`Відхилити запит від «${doc.toName}»?`}
        description="Товар не відправлятиметься; у «Обліку» обох точок запит буде позначено «відхилено»."
        confirmLabel="Відхилити"
        onConfirm={reject}
      />

      <ProductDialog
        network={network}
        store={store}
        open={creating}
        onOpenChange={setCreating}
        initialValues={unknownCode ? { code: unknownCode } : undefined}
        toDocument
        onPrintLabel={setPrintFor}
        onSaved={(product, { quantity, all = [{ product, quantity }] }) => {
          // створений товар — одразу в прихід із кількістю з вікна (не вказали — 1); з варіантами — ті, де вказали кількість
          const filled = all.filter((x) => x.quantity > 0)
          setLines([...doc.lines, ...(filled.length ? filled : all).map((x) => lineFromProduct(x.product, x.quantity > 0 ? x.quantity : 1))])
          setUnknownCode(null)
          setQuery('')
        }}
      />
      <PrintLabelDialog
        network={network}
        store={store}
        product={printFor}
        open={Boolean(printFor)}
        onOpenChange={(value) => !value && setPrintFor(null)}
      />
    </StoreLayout>
  )
}

/**
 * Шапка переміщення: відправляємо — «Куди», просимо — «Звідки» (список точок мережі, пов’язані —
 * першими; це єдиний вибір у документі); схвалюємо / приймаємо — рядки «від кого / звідки».
 */
function TransferHeader({ doc, mode, networkId, hereId, onChange }) {
  const options = useMemo(() => networkLocationsBrief(networkId, hereId), [networkId, hereId])
  if (mode === 'send' || mode === 'request') {
    const field = mode === 'send' ? 'toId' : 'fromId'
    const label = mode === 'send' ? 'Куди' : 'Звідки (у кого просимо)'
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor="doc-where">{label}</Label>
        <Select value={doc[field] ?? undefined} onValueChange={(id) => onChange({ [field]: id })}>
          <SelectTrigger id="doc-where" className="w-full">
            <SelectValue placeholder="Оберіть точку" />
          </SelectTrigger>
          <SelectContent position="popper">
            {options.map((l) => {
              const Icon = l.kind === 'stores' ? Store : Warehouse
              return (
                <SelectItem key={l.id} value={l.id}>
                  <Icon aria-hidden="true" />
                  {l.name}
                  {l.linked && <span className="text-xs text-muted-foreground">пов’язаний</span>}
                </SelectItem>
              )
            })}
          </SelectContent>
        </Select>
      </div>
    )
  }
  const at = (iso) => (iso ? new Date(iso).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' }) : '')
  const rows =
    mode === 'approve'
      ? [
          ['Просить', doc.toName],
          ['Запит', [doc.requestedBy, at(doc.requestedAt)].filter(Boolean).join(' · ')],
        ]
      : [
          ['Звідки', doc.fromName],
          ['Документ', [doc.number, doc.sentBy, at(doc.sentAt)].filter(Boolean).join(' · ')],
        ]
  return (
    <dl className={PANEL_DL}>
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="flex items-center gap-2 text-right font-medium break-words justify-self-end">
            {term === 'Звідки' || term === 'Просить' ? <ArrowLeftRight className="size-4 text-muted-foreground" aria-hidden="true" /> : null}
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Шапка документа: прихід — постачальник | № накладної; списання — причина; інвентаризація — вид. */
function DocHeader({ doc, network, docs, onChange }) {
  const pickSupplier = ({ id, name }) =>
    onChange({
      supplierId: id,
      supplier: name,
      // вибрали постачальника — оплата, як у його останньому приході; прибрали — боргу бути не може
      ...(doc.type === 'receipt' ? { payment: { mode: id ? lastPaymentMode(docs, doc.networkId, id) : 'paid' } } : {}),
      // повернення: з карткою — спершу «Зменшити борг»; без картки боргу немає
      ...(doc.type === 'supplierReturn' ? { refund: id ? 'debt' : 'cash' } : {}),
    })
  if (doc.type === 'order') {
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor="doc-supplier">Постачальник</Label>
        <SupplierField id="doc-supplier" network={network} value={{ id: doc.supplierId ?? null, name: doc.supplier }} onChange={pickSupplier} />
      </div>
    )
  }
  if (doc.type === 'receipt') {
    return (
      <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor="doc-supplier">Постачальник</Label>
          <SupplierField id="doc-supplier" network={network} value={{ id: doc.supplierId ?? null, name: doc.supplier }} onChange={pickSupplier} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="doc-invoice">№ накладної</Label>
          <Input
            id="doc-invoice"
            value={doc.invoice}
            onChange={(event) => onChange({ invoice: event.target.value })}
            maxLength={40}
            autoComplete="off"
            className="h-10"
          />
        </div>
      </div>
      {/* борг ведеться за карткою постачальника — без неї прихід вважається оплаченим */}
      {doc.supplierId && <PaymentFields doc={doc} currencies={network.currencies ?? []} onChange={onChange} />}
      </div>
    )
  }
  if (doc.type === 'reprice') {
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor="doc-note">Коментар</Label>
        <Input
          id="doc-note"
          value={doc.note ?? ''}
          onChange={(event) => onChange({ note: event.target.value })}
          maxLength={120}
          autoComplete="off"
          placeholder="Наприклад: новий прайс постачальника"
          className="h-10"
        />
        <p className="text-sm text-muted-foreground">Нові ціни діятимуть в усіх магазинах і складах мережі.</p>
      </div>
    )
  }
  if (doc.type === 'supplierReturn') {
    const refund = doc.refund ?? 'cash'
    return (
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <Label htmlFor="doc-supplier">Постачальник</Label>
          <SupplierField id="doc-supplier" network={network} value={{ id: doc.supplierId ?? null, name: doc.supplier }} onChange={pickSupplier} />
          {!doc.supplierId && !String(doc.supplier ?? '').trim() ? (
            <p className="text-sm text-muted-foreground">Оберіть, кому повертаєте товар</p>
          ) : (
            doc.receiptNumber && <p className="text-sm text-muted-foreground">За приходом {doc.receiptNumber}</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="doc-reason">Причина</Label>
          <Select value={doc.reason} onValueChange={(reason) => onChange({ reason })}>
            <SelectTrigger id="doc-reason" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {RETURN_REASONS.map((reason) => (
                <SelectItem key={reason} value={reason}>
                  {reason}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {/* борг ведеться за карткою постачальника — без неї гроші вважаються поверненими */}
        {doc.supplierId && (
          <div className="flex flex-col gap-2">
            <Segmented label="Гроші" showLabel options={RETURN_MONEY} value={refund} onChange={(next) => onChange({ refund: next })} />
            <p className="text-sm text-muted-foreground">
              {refund === 'debt' ? `Борг ${quoted(doc.supplier)} зменшиться на суму повернення` : 'Борг не зміниться'}
            </p>
          </div>
        )}
      </div>
    )
  }
  if (doc.type === 'writeoff') {
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor="doc-reason">Причина</Label>
        <Select value={doc.reason} onValueChange={(reason) => onChange({ reason })}>
          <SelectTrigger id="doc-reason" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {WRITEOFF_REASONS.map((reason) => (
              <SelectItem key={reason} value={reason}>
                {reason}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }
  // інвентаризація: вид — сегменти 40px
  return (
    <Segmented
      label="Вид"
      showLabel
      options={[
        { value: 'partial', label: 'Часткова' },
        { value: 'full', label: 'Повна' },
      ]}
      value={doc.mode}
      onChange={(mode) => onChange({ mode })}
    />
  )
}

/** «Оплатити до»: 30 грудня. */
const dueText = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })

/**
 * Шапка видаткової накладної (власник 2026-12-18, варіант Б; з 2026-12-19 — два кроки, варіант А, як кошик → «Оплата» на касі).
 * Крок 1 (step 'goods'): Покупець (ціни, борг і умови під полем; ціни — лише з картки партнера, вибору тут немає), товари — під ним.
 * Крок 2 (step 'pay'): коротко, що проводимо → Оплата (у борг — лише з «Можна в борг» у покупця) → «Оплатити до». Не можна в борг,
 * прострочено при «Стоп», більше ліміту — пояснення над підсумком (понад ліміт проводить лише власник).
 */
function SaleHeader({ step, doc, network, buyer, ledger, credit, onChange, onPick }) {
  const terms = buyer ? wholesaleOf(buyer) : null
  const payment = doc.payment ?? { mode: 'paid' }
  const owner = Boolean(network.access?.isOwner)
  const status = !buyer
    ? 'Оберіть, кому продаєте'
    : [
        pricesText(terms),
        ledger?.debt > 0 ? `Борг ${formatUah(ledger.debt)}` : 'Боргу немає',
        ledger?.overdue > 0 && `прострочено ${formatUah(ledger.overdue)}`,
        terms.credit ? (terms.limit ? `ліміт ${formatUah(terms.limit)}` : 'у борг без ліміту') : 'у борг не можна',
      ]
        .filter(Boolean)
        .join(' · ')
  const warning =
    credit && !credit.ok
      ? {
          'no-credit': 'Цьому покупцю в борг не можна. Увімкніть «Можна в борг» у картці покупця або оберіть «Оплачено».',
          overdue: `Є прострочений борг ${formatUah(ledger?.overdue ?? 0)} — у борг не відвантажуємо, доки не сплатять.`,
          limit: `Борг стане ${formatUah(credit.after)} — більше ліміту ${formatUah(credit.limit)}. ${owner ? 'Ви власник — провести можна.' : 'Провести може лише власник.'}`,
        }[credit.reason]
      : null
  // крок 1: лише покупець (товари — під ним); крок 2 «Оплата»: коротко, що проводимо, → оплата → «Оплатити до»
  if (step === 'goods')
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="doc-customer">Покупець</Label>
        <BuyerField id="doc-customer" network={network} value={{ id: doc.customerId ?? null, name: doc.customer }} onChange={onPick} />
        <p className={cn('text-sm', ledger?.overdue > 0 ? 'text-destructive' : 'text-muted-foreground')}>{status}</p>
      </div>
    )
  const rows = [
    ['Покупець', doc.customer],
    ['Ціни', pricesText(terms)],
    ['Борг зараз', ledger?.debt > 0 ? formatUah(ledger.debt) : 'немає'],
    ledger?.overdue > 0 && ['Прострочено', formatUah(ledger.overdue)],
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-3">
      {/* рядки — як підсумок унизу панелі: «підпис → значення», через 8px */}
      <dl className="flex flex-col gap-2 text-sm">
        {rows.map(([term, value]) => (
          <div key={term} className="flex items-center justify-between gap-4">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className={cn('min-w-0 text-right font-medium break-words', term === 'Прострочено' && 'text-destructive')}>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-2">
        <PaymentFields doc={doc} currencies={network.currencies ?? []} allowDebt={Boolean(terms?.credit)} onChange={(patch) => onChange(patch.payment?.mode === 'paid' ? { ...patch, dueDate: null } : { ...patch, dueDate: doc.dueDate ?? addDays(terms?.days ?? 14) })} />
        {/* оплата готівкою чи карткою за накладну — ще й фіскальний чек (ПРРО) */}
        {payment.mode !== 'debt' && <p className="text-sm text-muted-foreground">Готівкою чи карткою — ще й пробийте чек на касі</p>}
      </div>
      {payment.mode !== 'paid' && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="doc-due">Оплатити до</Label>
          <DateField id="doc-due" title="Оплатити до" value={parseIso(doc.dueDate)} min={parseIso(addDays(0))} onChange={(d) => onChange({ dueDate: isoOf(d) || null })} />
          {terms && <p className="text-sm text-muted-foreground">{terms.days ? `Відстрочка покупця — ${terms.days} дн.` : 'Без відстрочки'}</p>}
        </div>
      )}
      {warning && (
        <Alert variant={credit.reason === 'limit' && owner ? 'default' : 'destructive'}>
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/** Оплата приходу: «Оплачено» · «Частково» (сума) · «У борг»; частково — лише коли всі позиції в одній валюті. */
function PaymentFields({ doc, currencies, allowDebt = true, onChange }) {
  const payment = doc.payment ?? { mode: 'paid' }
  const rates = useRates()
  const sums = docSums(doc)
  const currency = sums.size === 1 ? [...sums.keys()][0] : 'UAH'
  const total = sums.get(currency) ?? 0
  const [text, setText] = useState(payment.amount ? fmt(payment.amount) : '')
  // видаткова накладна покупцю без «Можна в борг» — лише «Оплачено»
  const modes = PAYMENT_MODES.map((m) => (m.value !== 'paid' && !allowDebt ? { ...m, disabled: true } : m.value === 'part' ? { ...m, disabled: sums.size > 1 } : m))
  const rest = Math.round((total - (Number(payment.amount) || 0)) * 100) / 100
  // борг в іноземній валюті — ще й у гривнях
  const restUah = currency !== 'UAH' && rest > 0 ? uahOf(rest, currency, currencies, rates) : null
  return (
    <div className="flex flex-col gap-3">
      <Segmented label="Оплата" showLabel options={modes} value={payment.mode} onChange={(mode) => onChange({ payment: mode === 'part' ? { mode, amount: Number(payment.amount) || 0, currency } : { mode } })} />
      {payment.mode === 'part' && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="doc-paid">Оплачено зараз</Label>
          <AddonField>
            <AddonInput
              id="doc-paid"
              value={text}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              onChange={(event) => {
                setText(event.target.value)
                const value = toNumber(event.target.value)
                onChange({ payment: { mode: 'part', amount: Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0, currency } })
              }}
            />
            <AddonText>{currencySymbol(currency, kindOf(currencies, currency))}</AddonText>
          </AddonField>
          <p className="text-sm text-muted-foreground">{rest > 0 ? `Решта в борг: ${formatAmount(rest, currency, kindOf(currencies, currency))}${restUah != null ? ` ≈ ${formatUah(restUah)}` : ''}` : 'Оплачено повністю — боргу не буде'}</p>
        </div>
      )}
    </div>
  )
}

/**
 * Позиція документа: назва → артикул · код → кількість (− поле +, 40px) і для приходу ціна
 * закупівлі (поле з валютою); для списання — «є N»; для інвентаризації — облік і різниця. ✕ — прибрати.
 */
function DocLine({ network, doc, line, product, store, mode, currencies, rates, canSetPrice = false, showPurchase = false, onChange, onRemove }) {
  const unit = UNITS[line.unit]?.short ?? ''
  const stock = product ? stockAt(product, store.id) : 0
  // у прийманні змінюємо «прийнято» (спершу як надіслали), інакше — кількість
  const receiving = mode === 'receive'
  const value = receiving ? (line.received ?? line.quantity) : line.quantity
  // інвентаризація: облік — у мить, коли рядок порахували (lib/stock-docs countedLines); продане після того лишається проданим
  const counted = doc.type === 'inventory' && line.countedAt && Number.isFinite(Number(line.expected))
  const expected = counted ? round3(Number(line.expected)) : stock
  const diff = round3(line.quantity - expected)
  // з підрахунку залишок змінився (продали чи привезли) — тихо кажемо скільки
  const since = counted ? round3(expected - stock) : 0
  const [qtyText, setQtyText] = useState(fmt(value))
  const [priceText, setPriceText] = useState(fmt(line.price))
  // прихід: нова ціна продажу (у валюті товару); не задано — як у товару
  const saleCurrency = product?.saleCurrency || 'UAH'
  const salePrice = line.salePrice ?? (product ? Number(product.salePrice) || null : null)
  const [saleText, setSaleText] = useState(fmt(salePrice))
  const sameCurrency = (line.currency || 'UAH') === saleCurrency
  const markup = sameCurrency && line.price > 0 && salePrice != null ? Math.round(((salePrice - line.price) / line.price) * 1000) / 10 : null
  // ціна закупівлі за одиницю в гривнях — лише для іноземної валюти
  const unitUah = line.price != null && (line.currency || 'UAH') !== 'UAH' ? uahOf(line.price, line.currency, currencies, rates) : null
  // списання: ціна закупівлі — полем лише для читання, сума рядка праворуч (власник 2026-12-12), якщо її можна бачити
  const writeoffPrice = doc.type === 'writeoff' && showPurchase
  const lineSum = line.price != null ? Math.round(line.price * (Number(line.quantity) || 0) * 100) / 100 : null
  // зовні змінилось (скан +1) — оновити поле
  const [lastQty, setLastQty] = useState(value)
  if (value !== lastQty) {
    setLastQty(value)
    setQtyText(fmt(value))
  }
  // ціни змінили на іншому пристрої — нове значення в поле, якщо людина саме його не редагує (фокус у полі — її текст лишається)
  const [editing, setEditing] = useState(null) // 'price' | 'sale' | null
  const [lastPrice, setLastPrice] = useState(line.price)
  if (line.price !== lastPrice) {
    setLastPrice(line.price)
    if (editing !== 'price') setPriceText(fmt(line.price))
  }
  const [lastSale, setLastSale] = useState(salePrice)
  if (salePrice !== lastSale) {
    setLastSale(salePrice)
    if (editing !== 'sale') setSaleText(fmt(salePrice))
  }
  // за точністю одиниці (lib/units): штуки — цілі (дріб — до цілого вгору), кг — до 3 знаків
  const setQty = (next) => onChange({ [receiving ? 'received' : 'quantity']: fitQty(Math.max(0, next), line.unit) })
  // для запиту — скільки є в точці «Звідки» (якщо учаснику можна бачити її залишки)
  const sight = mode === 'request' && doc.fromId && product ? stockSight(network, store.id, doc.fromId) : null
  const sourceStock = sight === 'qty' ? stockAt(product, doc.fromId) : null
  const have = useSyncExternalStore(subscribeHave, getHaveSnapshot)
  const sourceHas = sight === 'have' ? haveAt(have, network.id, product.id, doc.fromId) : null

  const qtyInput = {
    value: qtyText,
    onChange: (event) => {
      setQtyText(event.target.value)
      const value = toNumber(event.target.value)
      if (event.target.value.trim() !== '' && Number.isFinite(value) && value >= 0) setQty(value)
    },
    // у прийманні — «прийнято», а не «надіслано»
    onBlur: () => setQtyText(fmt(value)),
    'aria-label':
      doc.type === 'inventory' ? `Факт «${line.name}»` : receiving ? `Прийнято «${line.name}»` : `Кількість «${line.name}»`,
  }
  const priceField = (
    <AddonField>
      <AddonInput
        value={priceText}
        onChange={(event) => {
          setPriceText(event.target.value)
          const value = toNumber(event.target.value)
          if (event.target.value.trim() === '') onChange({ price: null })
          else if (Number.isFinite(value) && value >= 0) onChange({ price: Math.round(value * 100) / 100 })
        }}
        onFocus={() => setEditing('price')}
        onBlur={() => {
          setEditing(null)
          setPriceText(fmt(line.price))
        }}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        aria-label={`Ціна ${doc.type === 'sale' ? 'продажу' : 'закупівлі'} «${line.name}»`}
      />
      <AddonText>{currencySymbol(line.currency || 'UAH', kindOf(currencies, line.currency))}</AddonText>
    </AddonField>
  )

  // прихід (власник 2026-12-16, варіант А): назва → артикул · націнка → сума; під ними кількість, закупівля й продаж в один ряд.
  // Назви полів — над першою позицією; «Продаж» — з правилом «Змінювати товари»
  if (doc.type === 'receipt') {
    const cols = canSetPrice ? 'grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)] pointer-coarse:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-[7rem_minmax(0,1fr)] pointer-coarse:grid-cols-[8rem_minmax(0,1fr)]'
    return (
      <li className="flex flex-col gap-2 px-3 py-2">
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium break-words">{line.name}</span>
            <span className="text-xs break-words text-muted-foreground tabular-nums">
              {[line.sku ? `Арт. ${line.sku}` : line.code, line.unit !== 'pcs' && unit && `ціна за 1 ${unit}`, unitUah != null && `1 ${unit} ≈ ${formatUah(unitUah)}`, markup >= 0 && markup != null && `націнка ${String(markup).replace('.', ',')}%`].filter(Boolean).join(' · ')}
            </span>
            {markup < 0 && <span className="text-xs font-medium text-destructive">Закупівля дорожча за ціну продажу</span>}
          </div>
          <MoneyText value={lineSum} code={line.currency || 'UAH'} currencies={currencies} rates={rates} strong className="text-sm" />
          <Button type="button" variant="secondary" size="icon-sm" className="shrink-0" aria-label={`Прибрати «${line.name}»`} onClick={onRemove}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <div aria-hidden="true" className={cn('hidden gap-2 text-xs text-muted-foreground [li:first-child>&]:grid', cols)}>
          <span>Кількість</span>
          <span>Закупівля</span>
          {canSetPrice && <span>Продаж</span>}
        </div>
        <div className={cn('grid gap-2', cols)}>
          <QuantityStepper label={line.name} measure={line.unit} compact input={qtyInput} decDisabled={value <= 0} onDec={() => setQty(value - 1)} onInc={() => setQty(value + 1)} />
          {priceField}
          {canSetPrice && (
            <AddonField>
              <AddonInput
                value={saleText}
                onChange={(event) => {
                  setSaleText(event.target.value)
                  const value = toNumber(event.target.value)
                  if (event.target.value.trim() === '') onChange({ salePrice: null })
                  else if (Number.isFinite(value) && value >= 0) onChange({ salePrice: Math.round(value * 100) / 100 })
                }}
                onFocus={() => setEditing('sale')}
                onBlur={() => {
                  setEditing(null)
                  setSaleText(fmt(salePrice))
                }}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                aria-label={`Ціна продажу «${line.name}»`}
              />
              <AddonText>{currencySymbol(saleCurrency, kindOf(currencies, saleCurrency))}</AddonText>
            </AddonField>
          )}
        </div>
      </li>
    )
  }

  return (
    <li className="flex flex-col gap-3 px-3 py-3">
      <div className="flex items-center gap-3">
        {/* мініатюра, як у таблиці товарів документа (власник 2026-12-08); товар видалено — перші літери назви */}
        <ProductThumb product={product} name={line.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{line.name}</span>
          {(line.sku || line.code) && (
            <span className="text-xs break-all text-muted-foreground">
              {[line.sku && `Арт. ${line.sku}`, line.code].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        {!receiving && (
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Прибрати «${line.name}»`}
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* кількість: «− N +» одним полем (число можна ввести), одиниця — за полем */}
        <QuantityStepper
          label={line.name}
          unit={unit}
          measure={line.unit}
          input={qtyInput}
          decDisabled={value <= 0}
          onDec={() => setQty(value - 1)}
          onInc={() => setQty(value + 1)}
        />

        {/* замовлення: сума рядка праворуч; ціни — рядком нижче */}
        {(doc.type === 'order' || doc.type === 'supplierReturn' || doc.type === 'sale' || writeoffPrice) && (
          <MoneyText value={lineSum} code={line.currency || 'UAH'} currencies={currencies} rates={rates} strong className="text-sm" />
        )}
        {/* переміщення: відправляємо — «є N» тут; просимо — «там є N»; приймаємо — «надіслано N» */}
        {(mode === 'send' || mode === 'approve') && (
          <span className="flex flex-col items-end gap-1 text-sm tabular-nums">
            <span className={cn(line.quantity > stock ? 'text-destructive' : 'text-muted-foreground')}>
              є {amount.format(stock)} {unit}
            </span>
            {mode === 'approve' && line.requested != null && line.requested !== line.quantity && (
              <span className="text-xs text-muted-foreground">
                просили {amount.format(line.requested)} {unit}
              </span>
            )}
          </span>
        )}
        {mode === 'request' && sourceStock != null && (
          <span className="text-sm text-muted-foreground tabular-nums">
            там є {amount.format(sourceStock)} {unit}
          </span>
        )}
        {sourceHas != null && <span className="text-sm text-muted-foreground">{sourceHas ? 'там є' : 'там немає'}</span>}
        {receiving && (
          <span
            className={cn(
              'text-sm tabular-nums',
              value !== line.quantity ? 'font-medium text-destructive' : 'text-muted-foreground'
            )}
          >
            надіслано {amount.format(line.quantity)} {unit}
          </span>
        )}
        {((doc.type === 'writeoff' && !writeoffPrice) || doc.type === 'supplierReturn' || doc.type === 'sale') && (
          <span className={cn('text-sm tabular-nums', line.quantity > stock ? 'text-destructive' : 'text-muted-foreground')}>
            є {amount.format(stock)} {unit}
          </span>
        )}
        {doc.type === 'inventory' && (
          <span className="flex flex-col items-end gap-1 text-sm tabular-nums">
            <span className="text-muted-foreground">
              облік {amount.format(expected)} {unit}
            </span>
            {since !== 0 && (
              <span className="text-xs text-muted-foreground">
                після підрахунку залишок {since > 0 ? '−' : '+'}{amount.format(Math.abs(since))} {unit}
              </span>
            )}
            <span
              className={cn(
                'font-medium',
                diff < 0 && 'text-destructive',
                diff > 0 && 'text-gs-green-fg'
              )}
            >
              {diff > 0 ? '+' : diff < 0 ? '−' : ''}
              {amount.format(Math.abs(diff))} {unit}
            </span>
          </span>
        )}
      </div>

      {/* замовлення й повернення постачальнику: «Закупівля» */}
      {(doc.type === 'order' || doc.type === 'supplierReturn' || doc.type === 'sale') && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3">
            <div className="flex min-w-0 flex-col gap-3">
              <span className="text-xs text-muted-foreground">{doc.type === 'sale' ? 'Ціна' : 'Закупівля'}</span>
              {priceField}
            </div>
          </div>
          {/* під полем: ціна за одиницю в гривнях (іноземна валюта) · для замовлення — скільки є тут */}
          {doc.type === 'sale' && product && line.price != null && Number(product.salePrice) > 0 && Math.abs(Number(product.salePrice) - line.price) > 0.004 && (product.saleCurrency || 'UAH') === 'UAH' && (
            <span className="text-xs text-muted-foreground tabular-nums">Звичайна ціна {formatUah(Number(product.salePrice))}</span>
          )}
          {(unitUah != null || doc.type === 'order') && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {[unitUah != null && `1 ${unit} ≈ ${formatUah(unitUah)}`, doc.type === 'order' && `Тут є ${amount.format(stock)} ${unit}`].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
      )}

      {/* списання: «Закупівля» — поле лише для читання (як «Була» в переоцінці); під ним ціна в гривнях і скільки є тут */}
      {writeoffPrice && (
        <div className="flex flex-col gap-3">
          <span className="text-xs text-muted-foreground">Закупівля</span>
          <ReadOnlyPrice value={line.price} code={line.currency || 'UAH'} currencies={currencies} label={`Ціна закупівлі «${line.name}»`} />
          <span className="text-xs text-muted-foreground tabular-nums">
            {unitUah != null && `1 ${unit} ≈ ${formatUah(unitUah)} · `}
            <span className={cn(line.quantity > stock && 'font-medium text-destructive')}>
              є {amount.format(stock)} {unit}
            </span>
          </span>
        </div>
      )}
    </li>
  )
}

/** Ціна полем лише для читання: той самий вигляд, що й поле (40px, знак валюти), текст сірий, ввести не можна. */
function ReadOnlyPrice({ value, code, currencies, label }) {
  const kind = kindOf(currencies, code)
  return (
    <AddonField className="cursor-default hover:bg-gs-field">
      <AddonInput
        value={value == null || value === '' ? '' : decimalToField(value, priceDecimals(kind))}
        placeholder="—"
        readOnly
        tabIndex={-1}
        className="cursor-default text-muted-foreground select-none"
        aria-label={label}
      />
      <AddonText>{currencySymbol(code, kind)}</AddonText>
    </AddonField>
  )
}

/**
 * Рядок переоцінки: назва → «Була» (ціна продажу до переоцінки) · нова ціна (поле з валютою) · різниця в ₴ і %. ✕ — прибрати.
 * Кількість не вводять: переоцінюється ціна товару, а не залишок.
 */
function RepriceLine({ line, product, currencies, rates, rounding, onChange, onRemove }) {
  const currency = line.saleCurrency || 'UAH'
  // ціна — з копійками, як «Була» («9,90», не «9,9»)
  const priceField = (value) => (value == null ? '' : decimalToField(value, priceDecimals(kindOf(currencies, currency))))
  const [text, setText] = useState(priceField(line.salePrice))
  // зовні змінилось («Змінити всім») — оновити поле
  const [last, setLast] = useState(line.salePrice)
  if (line.salePrice !== last) {
    setLast(line.salePrice)
    setText(priceField(line.salePrice))
  }
  const diff = repriceDiff(line)
  const pct = line.oldPrice > 0 && diff !== 0 ? Math.round((diff / line.oldPrice) * 1000) / 10 : null
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : ''
  const symbol = currencySymbol(currency, kindOf(currencies, currency))
  // іноземна валюта — під полями ціна в гривнях (за курсом і заокругленням мережі)
  const foreign = currency !== 'UAH'
  const oldUah = foreign ? uahOf(line.oldPrice, currency, currencies, rates, rounding) : null
  const newUah = foreign ? uahOf(line.salePrice, currency, currencies, rates, rounding) : null
  // різниця в гривнях — між уже показаними під полями сумами (щоб цифри сходились)
  const diffUah = oldUah != null && newUah != null ? Math.round((newUah - oldUah) * 100) / 100 : null
  return (
    <li className="flex flex-col gap-3 px-3 py-3">
      <div className="flex items-center gap-3">
        <ProductThumb product={product} name={line.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{line.name}</span>
          {(line.sku || line.code) && (
            <span className="text-xs break-all text-muted-foreground">{[line.sku && `Арт. ${line.sku}`, line.code].filter(Boolean).join(' · ')}</span>
          )}
        </div>
        <Button type="button" variant="secondary" size="icon-sm" className="shrink-0" aria-label={`Прибрати «${line.name}»`} onClick={onRemove}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {/* «Була» — таке саме поле, але лише для читання (власник 2026-12-12); «Нова ціна» — вводять; праворуч різниця.
          Назви над полями; іноземна валюта — під полем ціна в гривнях */}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <span className="text-xs text-muted-foreground">Була</span>
          <ReadOnlyPrice value={line.oldPrice} code={currency} currencies={currencies} label={`Була ціна «${line.name}»`} />
          {oldUah != null && <span className="text-xs text-muted-foreground tabular-nums">≈ {formatUah(oldUah)}</span>}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <span className="text-xs text-muted-foreground">Нова ціна</span>
          <AddonField>
            <AddonInput
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                const value = toNumber(event.target.value)
                if (event.target.value.trim() === '') onChange({ salePrice: null })
                else if (Number.isFinite(value) && value >= 0) onChange({ salePrice: Math.round(value * 100) / 100 })
              }}
              onBlur={() => setText(priceField(line.salePrice))}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              aria-label={`Нова ціна «${line.name}»`}
            />
            <AddonText>{symbol}</AddonText>
          </AddonField>
          {newUah != null && <span className="text-xs text-muted-foreground tabular-nums">≈ {formatUah(newUah)}</span>}
        </div>
        <div className={cn('flex min-w-20 flex-col items-end gap-3 whitespace-nowrap text-sm tabular-nums', diff === 0 && 'text-muted-foreground')}>
          <span className="text-xs text-muted-foreground">Різниця</span>
          <span className="flex min-h-10 flex-col items-end justify-center gap-1">
            {diff === 0 ? (
              <span>без змін</span>
            ) : (
              <>
                <span className="font-medium">{sign}{formatAmount(Math.abs(diff), currency, kindOf(currencies, currency))}</span>
                {foreign && <span className="text-xs text-muted-foreground">{diffUah == null ? (rates?.loading ? 'курс оновлюється…' : 'курс недоступний') : `≈ ${diffUah > 0 ? '+' : diffUah < 0 ? '−' : ''}${formatUah(Math.abs(diffUah))}`}</span>}
              </>
            )}
            {pct != null && <span className="text-xs text-muted-foreground">{sign}{String(Math.abs(pct)).replace('.', ',')} %</span>}
          </span>
        </div>
      </div>
    </li>
  )
}

/** Закупівля рядком: «12,13 $ ≈ 503,40 ₴» (гривня — одна сума). */
function purchaseText(product, currencies, rates) {
  const code = product.purchaseCurrency || 'UAH'
  const value = Number(product.purchasePrice)
  if (code === 'UAH') return formatUah(value)
  const uah = uahOf(value, code, currencies, rates)
  return `${formatAmount(value, code, kindOf(currencies, code))}${uah != null ? ` ≈\u00a0${formatUah(uah)}` : ''}`
}

/**
 * Товари мережі для документа: товар (мініатюра, назва, під нею «Арт. … · код» — як у «Касі», власник 2026-12-08: «нету
 * фотографий прямо в таблице как на странице товаров»), тут, «у документі»; рядок — +1.
 */
function PickTable({ products, total, store, doc, receiving = false, currencies = [], rates, rounding = null, showPurchase = false, onAdd }) {
  // переоцінка: замість залишку — ціна продажу зараз і нова ціна в документі
  const reprice = doc.type === 'reprice'
  const newPrice = reprice ? new Map(doc.lines.map((l) => [l.productId, l])) : null
  // тисячі товарів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки; фото біля екрана — наперед
  const frame = useRef(null)
  const virtual = useVirtualRows({ items: products, count: products.length, scrollRef: frame, keyOf: (i) => products[i].id, photoOf: (i) => mainPhotoOf(products[i]) })
  // замовлення, прихід, повернення, списання — ще й ціна закупівлі (у валюті товару й у гривнях), якщо її можна бачити
  const purchase = showPurchase && ['order', 'receipt', 'supplierReturn', 'writeoff'].includes(doc.type)
  const cols = purchase ? 4 : 3
  const inDoc = new Map(doc.lines.map((l) => [l.productId, receiving ? (l.received ?? l.quantity) : l.quantity]))
  return (
    <div ref={frame} className={TABLE_FRAME}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead data-align="start">Товар</TableHead>
            {/* вузька таблиця (телефон) — без стовпця: закупівля рядком під назвою */}
            {purchase && <TableHead className="text-right @max-[34rem]:hidden">Закупівля</TableHead>}
            <TableHead className="text-right">{reprice ? 'Ціна' : 'Тут'}</TableHead>
            <TableHead className="text-right">{reprice ? 'Нова ціна' : doc.type === 'inventory' ? 'Пораховано' : receiving ? 'Прийнято' : 'У документі'}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.length === 0 ? (
            <EmptyTableRow colSpan={cols} icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'} />
          ) : (
            <>
              <VirtualSpacer height={virtual.top} colSpan={cols} />
              {virtual.rows.map(({ index, key }) => {
              const product = products[index]
              const measure = { ref: virtual.virtualizer.measureElement, 'data-index': index }
              const unit = UNITS[product.unit]?.short ?? ''
              const count = inDoc.get(product.id)
              return (
                <TableRow
                  key={key}
                  {...measure}
                  tabIndex={0}
                  aria-label={`Додати «${product.name}» у документ`}
                  onClick={() => onAdd(product)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onAdd(product)
                    }
                  }}
                  className="cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                >
                  <TableCell data-align="start" className="min-w-48 whitespace-normal @max-[34rem]:min-w-36">
                    <span className="flex items-center gap-3">
                      <ProductThumb product={product} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="line-clamp-2 font-medium">{product.name}</span>
                        {(product.sku || product.code) && (
                          <span className="truncate text-xs text-muted-foreground">
                            {product.sku && `Арт. ${product.sku}`}
                            {/* вузька таблиця (телефон) — лише артикул, щоб рядок не розтягувався вбік */}
                            {product.code && <span className={cn(product.sku && '@max-[34rem]:hidden')}>{product.sku && ' · '}{product.code}</span>}
                          </span>
                        )}
                        {purchase && product.purchasePrice != null && product.purchasePrice !== '' && (
                          <span className="hidden text-xs text-muted-foreground tabular-nums @max-[34rem]:block">
                            Закупівля {purchaseText(product, currencies, rates)}
                          </span>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  {purchase && (
                    <TableCell className="text-right tabular-nums @max-[34rem]:hidden">
                      <MoneyText value={product.purchasePrice} code={product.purchaseCurrency || 'UAH'} currencies={currencies} rates={rates} />
                    </TableCell>
                  )}
                  <TableCell className="text-right tabular-nums">
                    {reprice ? <MoneyText value={product.salePrice} code={product.saleCurrency || 'UAH'} currencies={currencies} rates={rates} rounding={rounding} /> : `${amount.format(stockAt(product, store.id))} ${unit}`}
                  </TableCell>
                  {reprice ? (
                    <TableCell className={cn('text-right tabular-nums', !newPrice.has(product.id) && 'text-muted-foreground')}>
                      {newPrice.has(product.id) ? <MoneyText value={newPrice.get(product.id).salePrice} code={newPrice.get(product.id).saleCurrency || 'UAH'} currencies={currencies} rates={rates} rounding={rounding} /> : '—'}
                    </TableCell>
                  ) : (
                  <TableCell className={cn('text-right tabular-nums', count == null && 'text-muted-foreground')}>
                    {count == null ? '—' : `${amount.format(count)} ${unit}`}
                  </TableCell>
                  )}
                </TableRow>
              )
              })}
              <VirtualSpacer height={virtual.bottom} colSpan={cols} />
            </>
          )}
        </TableBody>
      </Table>
    </div>
  )
}
