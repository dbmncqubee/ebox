import { PageHeader } from '@/components/page'
import { Activity, memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { WorkplacePicker } from '@/components/app/workplace'
import { useVirtualList, useVirtualRows, VirtualGap, VirtualSpacer } from '@/components/virtual-rows'
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { hasProductSku, productsByBarcode } from '@/lib/barcode'
import {
  Archive,
  BadgePercent,
  Banknote,
  Coins,
  CreditCard,
  Loader2,
  ArrowRight,
  ChevronRight,
  PackageOpen,
  Inbox,
  Plus,
  Printer,
  ShoppingCart,
  Undo2,
  Trash2,
  X,
  QrCode,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { usePrinterSettings } from '@/hooks/use-printers'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { getPrinterSettings, RECEIPT_WIDTHS, savePrinterSettings } from '@/lib/printers'
import { printDocument } from '@/lib/receipt-print'
import { showNotice } from '@/lib/notices'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Label } from '@/components/ui/label'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { NotFound } from '@/components/not-found'
import { Segmented } from '@/components/segmented'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { CustomerField, formatBonus, useCartCustomer } from '@/components/store/customer-field'
import { useCart, useCartDesks } from '@/hooks/use-cart'
import { chooseSeller, clearCart, getCartSnapshot, openSavedOnDesk, resetSeller, setCartCustomer, setCartDiscount, setCartLines } from '@/lib/carts'
import { cancelSavedCart, issueSavedCart, partOf, saveCart, savedCartsOf, useAllSavedCarts } from '@/lib/saved-carts'
import { pickupLabel, SaveCartForm, SavedCartActions, SavedCartsBody } from '@/components/store/saved-carts'
import { DeskBar } from '@/components/store/desk-bar'
import { sellersHere } from '@/lib/sellers'
import { allocateDiscounts, autoPart, groupsOf, lineCap, memberLimitOf, withDescendants } from '@/lib/discounts'
import { DiscountDialog } from '@/components/store/discount-dialog'
import { ReceiptDialog, ReceiptPreview, TillPrinterText, titleOf } from '@/components/store/receipt-dialog'
import { PanelIconButton } from '@/components/panel-icon-button'
import { tillInfoFor } from '@/lib/till-info'
import { ShiftBar } from '@/components/store/shift-bar'
import { RemoteTerminalButton } from '@/components/store/terminal-button'
import { TillPicker, TillSheet, useAsksTill, useTillSwitch } from '@/components/store/till-picker'
import { terminalsHere } from '@/lib/terminal'
import { getTillChoiceSnapshot, subscribeTillChoice } from '@/lib/till-choice'
import { printTillId, useTillPrinter } from '@/lib/till-print'
import { ReturnDialog } from '@/components/store/return-dialog'
import { SearchField } from '@/components/store/store-header'
import { useAuth } from '@/hooks/use-auth'
import { useSidebar } from '@/components/ui/sidebar'
import { useWideScreen } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { usePointProducts } from '@/hooks/use-products'
import { useElsewhere } from '@/hooks/use-elsewhere'
import { useStockHere } from '@/hooks/use-stock-here'
import { useRates } from '@/hooks/use-rates'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import {
  BASE_CURRENCY,
  formatAmount,
  formatUah,
  kindOf,
  parseDecimal,
  resolveRate,
  toUah,
} from '@/lib/currencies'
import { bonusFor, bonusProgramOf } from '@/lib/bonuses'
import { EReceiptDialog } from '@/components/store/ereceipt-dialog'
import { RequestStockDialog } from '@/components/products/stock-elsewhere'
import { createCustomer, customerDiscountOf, findCustomer, formatPhone, phoneDigits } from '@/lib/customers'
import { useCustomers } from '@/hooks/use-customers'
import { can, canSellIn, sellsAtZero } from '@/lib/networks'
import { kasaPrro } from '@/lib/kasy-core'
import { licenseCheck, licenseNotice } from '@/lib/licenses'
import { exciseOf, exciseProblem, isStampCode, normalizeStamp, stampsMissing, uktzedDigits } from '@/lib/excise'
import { isFiscalMode } from '@/lib/fiscal/docs'
import { productMatcher, warmProductSearch } from '@/lib/product-search'
import { playScanSignal, warmScanSound } from '@/lib/scan-sound'
import { getProductById, UNITS } from '@/lib/products'
import { fitQty, floorQty, measuredUnit, qtyWithUnit } from '@/lib/units'
import { receiptPlace, registrarsHere } from '@/lib/prro'
import { deviceTerminalFor } from '@/lib/device-terminals'
import { attemptFor, attemptKey, cardFor, cardOfCart, dropAttempt, forgetCard, rememberCard } from '@/lib/pay-attempts'
import { clearPendingPayment, isRemote, pendingPayment, recoverPending, remoteTerminalFor } from '@/lib/terminal-remote'
import { NOT_PAID, PAID_MANUALLY, useTerminalPay } from '@/components/store/terminal-pay'
import { networkPath, productsPath, salePath } from '@/lib/routes'
import { usesWorkplace, useWorkplace } from '@/lib/workplace'
import { addReceiptJob, cartsInJobs, jobsHere, soldInJobs, takeBackJob, useReadyReceipt, useReceiptJobs } from '@/lib/receipt-jobs'
import { networkEvents, openShift, quoteSale, returnsByReceipt, roundCash, saleDraft } from '@/lib/shifts'
import { linesGross, roundingOf, roundOffOf, roundPrice } from '@/lib/rounding'
import { autoOpenRegistrar, myShiftOf, pickRegistrar, useCashStatus, useServerOnline } from '@/lib/cash'
import { noDpsParts } from '@/lib/kasy-core'
import { getPublicProfile } from '@/lib/auth'
import { cn, newId } from '@/lib/utils'
import { StockBadge } from '@/components/stock-badge'
import { mainPhotoOf, ProductThumb } from '@/components/product-thumb'
import { blockCard, blockRow, countText, groupPriceText, groupState, RowChevron, useVariantList, useVariantRows } from '@/components/products/variant-row'
import { optionLabel, rowFace, rowKey } from '@/lib/variants'
import { plural } from '@/lib/plural'
import { ProductDetails } from '@/components/products/product-details'
import { Hint } from '@/components/ui/tooltip'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TABLE_FRAME } from '@/components/table-frame'
import { GroupPills } from '@/components/products/group-pills'

/** Ключ рядка кошика — товар. */
const lineKey = (line) => line.productId

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
// мережа без валют — той самий порожній список (рядки memo не перемальовуються через новий [])
const NO_CURRENCIES = []

/**
 * «Каса» — окрема сторінка магазину: товари (лише перегляд) — «+» у рядку додає товар у кошик праворуч (кошик на всю висоту
 * сторінки), натиснули сам рядок — на місці кошика картка товару, як на «Товарах» (власник 2026-12-03). Поки зміну не відкрито, кошик ПОРОЖНІЙ — по центру
 * «Відкрити зміну» (додавати товар не можна); відкрили — у шапці кошика кнопка «● Зміна №…» з меню (касові
 * операції, закриття), далі столи → товари → разом і оплата.
 * На телефоні кошик виїжджає справа з нижньої смуги «Кошик · N · сума».
 */
export function SalePage() {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const { search } = useLocation()
  const workplace = useWorkplace(network)
  const asksTill = useAsksTill(network, itemId)
  const [switching, setSwitching] = useTillSwitch()
  // поки вибирали, настав новий день чи зміну закрили — питає вже початок роботи, вдруге не питаємо
  useEffect(() => {
    if (asksTill) setSwitching(false)
  }, [asksTill, setSwitching])
  if (!network) return <NotFound title="Магазин не знайдено" />
  // мережа: каса — лише в робочому місці людини (lib/workplace); ще не вибрано — «Де ви сьогодні працюєте?»
  if (usesWorkplace(network)) {
    if (!workplace.storeId) return <WorkplacePicker network={network} />
    if (workplace.storeId !== itemId) return <Navigate to={`${salePath(network.id, workplace.storeId)}${search}`} replace />
  }
  // кас кілька, зміну не відкрито — спершу «На якій касі працюєте?» (власник 2026-12-16)
  if (asksTill && canSellIn(network, itemId)) return <TillPicker key={itemId} network={network} storeId={itemId} />
  return <SaleOrTill key={itemId} network={network} storeId={itemId} switching={switching} onSwitching={setSwitching} />
}

/**
 * Каса і «Змінити касу» (власник 2026-12-16): ПК — вибір на всю сторінку, телефон — шторка над касою (у StoreSale). Каса під
 * вибором лише прихована (Activity: стан цілий, а сканер і клавіші вимкнено) — повернулись до тих самих кошика, оплати й пошуку.
 */
function SaleOrTill({ network, storeId, switching, onSwitching }) {
  const { isMobile } = useSidebar()
  const picking = switching && !isMobile
  // закрили касу (будь-як: кнопкою, вкладкою внизу, «Назад») — продавцем знову той, хто ввійшов (рішення власника 2026-12-01)
  useEffect(() => () => resetSeller(storeId), [storeId])
  return (
    <>
      {picking && <TillPicker network={network} storeId={storeId} onDone={() => onSwitching(false)} />}
      <Activity mode={picking ? 'hidden' : 'visible'}>
        <StoreSale networkId={network.id} itemId={storeId} switching={switching} onSwitching={onSwitching} />
      </Activity>
    </>
  )
}

// switching — натиснули «Змінити касу» (onSwitching)
function StoreSale({ networkId, itemId, switching, onSwitching }) {
  const network = useNetwork(networkId)
  const store = network?.stores.find((s) => s.id === itemId)
  // каса показує й продає лише товари свого магазину (власник 2026-12-16); catalogue — увесь каталог: сказати, де товар є
  const { catalogue, products } = usePointProducts(network, networkId, itemId)
  const own = useMemo(() => (products === catalogue ? null : new Set(products.map((p) => p.id))), [products, catalogue])
  const isOwn = useCallback((id) => !own || own.has(id), [own])
  // немає тут — видно, де є, і можна попросити (правила «Бачити залишки в інших точках», «Просити товар в інших точок»)
  const elsewhere = useElsewhere(network, itemId)
  const rates = useRates()
  const wide = useWideScreen()
  // ліва панель на касі прихована (вона на весь екран) — меню кнопкою біля пошуку; телефон — як завжди
  const [query, setQuery] = useState('')
  // група товарів («пігулки» над списком): null — усі; id — група разом із підгрупами
  const [groupId, setGroupId] = useState(null)
  // кошик — профілю (не пристрою): наповнили на ПК — на телефоні той самий, одразу (lib/carts.js)
  const cartState = useCart(itemId)
  // робочі столи (кошики — кілька покупців разом; спершу один): вибраний стіл і скільки на кожному
  const desks = useCartDesks(itemId)
  const cart = cartState.lines // [{ productId, quantity }]
  const setCart = (next) => setCartLines(itemId, next)
  // марка акцизу: { id — товар, чию марку зараз сканують (поле в кошику з фокусом), n — щоразу новий }; після марки — фокус у пошук
  const [stampFor, setStampFor] = useState(null)
  const searchRef = useRef(null)
  const [cartOpen, setCartOpen] = useState(false)
  // звук сканера — наготові до першого скану (lib/scan-sound)
  useEffect(() => warmScanSound(), [])
  // картка товару праворуч замість кошика (рішення власника 2026-12-03, варіант «Б»): { id } — товар; натиснули рядок товару (чи його фото) — відкрилась, «Додати в кошик» чи × — закрилась, кошик знову на місці
  const [card, setCard] = useState(null)
  const cardAt = useRef(0)
  const openCard = useCallback((next) => {
    cardAt.current = Date.now()
    setSavedView(null)
    setCard(next)
  }, [])
  // гортають таблицю чи натиснули «+» у рядку — картка ховається сама, кошик знову на місці (власник 2026-12-03); прокрутку
  // одразу після відкриття (браузер докручує рядок, на який натиснули) не рахуємо
  const closeCardOnScroll = useCallback(() => {
    if (Date.now() - cardAt.current > 400) setCard((c) => (c ? null : c))
  }, [])
  const onListAdd = useCallback((productId, n) => {
    setCard(null)
    addRef.current?.(productId, n)
  }, [])
  // проведений чек: після оплати — у кошику (рішення власника 2026-11-17: без вікна, решта великим), вікно — за «Відкрити чек»
  // чек іде в ДПС у фоні (lib/receipt-jobs): поки його немає, receipt — null, draft — сума й решта для касира
  const [lastSaleJob, setLastSale] = useState(null) // { jobId, draft, place, phone }
  const readyReceipt = useReadyReceipt(lastSaleJob?.jobId ?? null)
  const lastSale = useMemo(() => lastSaleJob && { ...lastSaleJob, receipt: readyReceipt }, [lastSaleJob, readyReceipt])
  const allJobs = useReceiptJobs()
  const [receiptDoc, setReceiptDoc] = useState(null)

  const [receiptOpen, setReceiptOpen] = useState(false)
  const [lastPrinting, setLastPrinting] = useState(false)
  const [clearing, setClearing] = useState(false)
  // схвалена банком картка без чека для цього кошика (lib/pay-attempts): кошик не очищаємо, не відкладаємо й стіл не закриваємо —
  // інакше гроші загубились би (аудит 2026-12-13). → true — зупинились і показали, що робити
  const [heldCard, setHeldCard] = useState(null) // { amount }
  const holdCard = () => {
    const card = cardOfCart(getCartSnapshot(itemId).nonce)
    if (card) setHeldCard(card)
    return Boolean(card)
  }
  // відкладені кошики (власник 2026-12-03, варіант «К»): вікно «Відкласти кошик», панель «Відкладені кошики» (null | 'list' | id) на
  // місці кошика, і «оплатити й відкласти» — після чека кошик цього столу відкладається оплаченим ({ desk, name, phone, pickup })
  const allSaved = useAllSavedCarts()
  const [savedView, setSavedView] = useState(null)
  const [pendingSave, setPendingSave] = useState(null)
  // «Повернення» (кнопка праворуч від пошуку): чеки всієї мережі; видатковий чек — потім у вікні чека.
  // «Повернути» в «Чеках» веде сюди з ?return=<id чека> — вікно відкривається одразу з цим чеком
  const [searchParams, setSearchParams] = useSearchParams()
  const returnParam = searchParams.get('return')
  const [returnSaleId, setReturnSaleId] = useState(null)
  const [returning, setReturning] = useState(false)
  useEffect(() => {
    if (!returnParam) return
    setReturnSaleId(returnParam)
    setReturning(true)
    setSearchParams({}, { replace: true })
  }, [returnParam, setSearchParams])
  // вікно знижки: id товару (знижка на позицію) або 'receipt' (на весь чек)
  const [discountFor, setDiscountFor] = useState(null)
  const shifts = useShifts()
  const { currentUser } = useAuth()
  // покупець у кошику: телефон (+38), для нового — ім’я (теж у кошику профілю)
  const customerDraft = cartState.customer
  const setCustomerDraft = (next) => setCartCustomer(itemId, next)

  useEffect(() => {
    if (store) document.title = `Каса · ${store.name} — EBox`
  }, [store])

  // пошук — відкладено (useDeferredValue): каса відповідає одразу, список 20 000 товарів фільтрується за нею
  const searchQuery = useDeferredValue(query)
  const trimmed = searchQuery.trim()
  const groupList = useMemo(() => groupsOf(network), [network])
  const activeGroup = groupId && groupList.some((g) => g.id === groupId) ? groupId : null
  const filtered = useMemo(() => {
    const ids = activeGroup ? withDescendants(groupList, activeGroup) : null
    // запит розбираємо раз (lib/product-search), текст товару — з кешу
    const match = productMatcher(trimmed)
    const here = ids || match ? products.filter((p) => (!ids || ids.has(p.groupId)) && (!match || match(p))) : products
    // шукали, а в цьому магазині такого немає — товари інших точок, де вони є: «Немає» і «Є: …» (продати не можна, попросити — так)
    // (є тут, але в іншій групі, ніж вибрана «пігулка», — це «Нічого не знайдено», а не чужий товар)
    if (!match || here.length || (ids && products.some(match))) return here
    return catalogue.filter((p) => !isOwn(p.id) && match(p) && elsewhere.points.some((x) => elsewhere.has(p, x)))
  }, [products, catalogue, isOwn, elsewhere, trimmed, groupList, activeGroup])
  // товар з варіантами — одним рядком, варіанти — під ним, коли натиснули чи шукають (components/products/variant-row)
  // групи — з усього каталогу: товар з варіантами іншої точки (знайшли пошуком) — теж одним рядком
  const variants = useVariantList(catalogue)
  const rows = useVariantRows(filtered, variants, Boolean(trimmed))

  // тексти для пошуку — заздалегідь, у вільний час (перший Enter не будує їх для всіх товарів)
  useEffect(() => warmProductSearch(products), [products])
  // товар цієї мережі за id — покажчик знімка (lib/products getProductById), а не новий Map на кожну зміну товарів
  const productById = {
    get: (id) => {
      const p = id ? getProductById(id) : null
      return p && p.networkId === networkId ? p : undefined
    },
  }
  // «+1 у кошик» для рядків і плиток — та сама функція (рядки memo не перемальовуються), всередині — свіжа add
  const addRef = useRef(null)

  // каса, вибрана на початку роботи (lib/till-choice): продаж, термінал і принтер — її
  useSyncExternalStore(subscribeTillChoice, getTillChoiceSnapshot, getTillChoiceSnapshot)
  // телефон і сайт: принтер каси — для щойно проведеного чека
  const atTill = useTillPrinter(lastSale?.place ?? null)
  const cash = useCashStatus(network?.id, store?.id, shifts)
  const serverOnline = useServerOnline(cash)
  const customers = useCustomers()
  if (!network || !store) return <NotFound title="Магазин не знайдено" />
  // продавати можуть власник і учасники з позначкою «Каса» в цьому магазині
  if (!canSellIn(network, store.id)) return <Navigate to={networkPath(network.id)} replace />

  // продавати можна лише з моєю відкритою зміною (і ключем КЕП касира); до того кошик порожній —
  // по центру лише «Відкрити зміну» (ShiftBar layout="center")
  const registrars = registrarsHere(network, store.id, cash)
  // моя зміна: касир зміни = мій касир (з будь-якого пристрою, ключ касира — на сервері)
  // без зв’язку із сервером EBox кошик блокується, як без відкритої зміни (позиції лишаються — з’являться, щойно зв’язок повернеться)
  // каса для мене (lib/cash pickRegistrar): на ній моя зміна чи вона відкриється сама
  const here = myShiftOf(registrars, shifts, cash)
  const autoKasa = autoOpenRegistrar(registrars, shifts, cash, { online: serverOnline })
  const selling = (Boolean(here) && serverOnline && Boolean(cash.cashier?.hasKey)) ||
    // зміни ще немає — вона відкриється сама з першим чеком (lib/cash autoOpenRegistrar): кошик працює одразу
    Boolean(autoKasa)
  // каса без ДПС (власник 2026-12-12): зміна не відкриється — у кошику й підказках причина, а не «Зміну не відкрито»
  const blockedKasa = here ? null : pickRegistrar(registrars, shifts)
  const closedText =
    (blockedKasa?.noDps && noDpsParts(blockedKasa.noDps, cash.registers?.find((r) => r.registrarId === blockedKasa.id)?.cashier?.cashierName)?.title) || 'Зміну не відкрито'
  // у вузькій смузі кошика на телефоні — коротко
  const closedShort = !blockedKasa?.noDps ? 'Зміну не відкрито' : blockedKasa.noDps === 'no-key' ? 'Немає ключа КЕП' : 'Каса без ДПС'
  // фіскальний номер каси, з якої продаємо (null — каса без ПРРО): підакцизне — лише з каси, що є в ліцензії (lib/licenses)
  const sellKasa = registrars.find((k) => k.id === (here?.registrarId ?? autoKasa?.id)) ?? null
  const sellFiscal = sellKasa ? (kasaPrro(network, sellKasa)?.fiscalNumber ?? null) : null

  // продавці на касі (lib/sellers): хто може продавати тут; продає зараз — хазяїн вибраного столу (немає вже права — той, хто ввійшов)
  const sellerIds = sellersHere(network, store.id, currentUser?.id)
  const sellerOk = (id) => (sellerIds.includes(id) ? id : currentUser?.id)
  const sellerId = sellerOk(desks.seller)
  const sellerPeople = sellerIds.map((id) => (id === currentUser?.id ? currentUser : getPublicProfile(id))).filter(Boolean)
  const manySellers = sellerPeople.length > 1
  const personOf = (id) => sellerPeople.find((p) => p.id === sellerOk(id)) ?? null
  const seller = personOf(sellerId)
  // у списку продавців — номер першого столу кожного (видно, в кого вже щось є)
  const sellerDesks = {}
  for (const d of desks.desks) {
    const who = sellerOk(d.seller)
    if (!(who in sellerDesks)) sellerDesks[who] = d.number
  }

  const currencies = network.currencies ?? NO_CURRENCIES
  const rounding = roundingOf(network)
  /** Ціна продажу в гривнях (за курсом, заокруглена за налаштуванням мережі) або null, якщо курсу немає. */
  const priceUah = (product) =>
    product.saleCurrency && product.saleCurrency !== BASE_CURRENCY
      ? roundPrice(toUah(product.salePrice, resolveRate(currencies, product.saleCurrency, rates)), rounding)
      : roundPrice(Number(product.salePrice ?? 0), rounding)

  // Знижки (lib/discounts): право «Давати знижку», особистий максимум, правила товару / групи / мережі
  const canDiscount = can(network, store.id, 'discount')
  // ціна в кошику вручну (рішення власника 2026-12-03): поле ціни ліворуч від кількості — лише з правилом; на таку позицію не діє
  // жодна знижка — ні покупця, ні акції, ні своя, ні на весь чек
  const canPrice = can(network, store.id, 'priceEdit')
  const memberLimit = memberLimitOf(network, store.id)
  const groups = groupsOf(network)
  /** Ціна закупівлі в гривнях (для «Не нижче ціни закупівлі») або null — невідома. */
  const costUah = (product) => {
    const n = Number(product.purchasePrice)
    if (!(n > 0)) return null
    return product.purchaseCurrency && product.purchaseCurrency !== BASE_CURRENCY
      ? toUah(n, resolveRate(currencies, product.purchaseCurrency, rates))
      : n
  }
  // знижка покупця (його номер у кошику): сама на всі позиції, понад правила магазину (lib/discounts customerPart)
  const cartBuyer = can(network, store.id, 'customersView') ? findCustomer(customers, network.id, phoneDigits(customerDraft?.phone)) : null
  const buyerPct = customerDiscountOf(cartBuyer)
  // товар за id (productById вище) і кількість у кошику — один прохід, а не пошук по всьому каталогу на кожну позицію й кожен рядок списку
  // скільки товару в кошику
  const cartQty = new Map()
  for (const l of cart) cartQty.set(l.productId, (cartQty.get(l.productId) ?? 0) + l.quantity)
  const rawLines = cart
    .map((line) => {
      const product = productById.get(line.productId)
      if (!product) return null
      // рядок екземпляра (унікальні номери прибрано 2026-12-01) зі старого кошика — геть
      if (line.instanceId) return null
      const listPrice = priceUah(product)
      const priceManual = canPrice && listPrice != null && Number(line.manualPrice) > 0 && Math.abs(line.manualPrice - listPrice) > 0.004
      const price = priceManual ? line.manualPrice : listPrice
      if (priceManual) {
        const gross = Math.round(price * line.quantity * 100) / 100
        return { ...line, key: lineKey(line), product, price, listPrice, priceManual, entry: null, gross, buyer: 0, promo: 0, promoName: null, cap: 0, blocked: 'Ціну змінено вручну — знижки не діють' }
      }
      const limit = lineCap({ network, product, price: price ?? 0, quantity: line.quantity, cost: costUah(product), memberLimit, groups })
      // автоматична частина: акція чи знижка покупця — більша (lib/discounts autoPart, не сумуються)
      const part = price != null ? autoPart({ network, product, gross: limit.gross, quantity: line.quantity, storeId: store.id, groups, buyerPct }) : { auto: 0, promo: 0, promoName: null }
      const buyer = part.auto
      // знижка касира — лише в межах, що лишились після автоматичної
      const cap = canDiscount && price != null ? Math.max(0, Math.round((limit.cap - buyer) * 100) / 100) : 0
      return { ...line, key: lineKey(line), product, price, listPrice, priceManual, entry: line.discount ?? null, gross: limit.gross, buyer, promo: part.promo, promoName: part.promoName, cap, blocked: limit.blocked }
    })
    .filter(Boolean)
  // позиція з ручною ціною для знижок не існує: знижка на чек не рахує її ні у відсотках, ні в сумі
  const discountItems = rawLines.map((l) => (l.priceManual ? { gross: 0, cap: 0, discount: null } : { gross: Math.round((l.gross - l.buyer) * 100) / 100, cap: l.cap, discount: l.entry }))
  const alloc = allocateDiscounts(discountItems, cartState.discount)
  // discount — уся знижка позиції (покупця + своя + її частка знижки на чек), ₴. Суму чека не заокруглюємо (власник 2026-12-06);
  // «Ціна зі знижкою — теж за правилом цін» (власник 2026-12-12, варіант D): ціна одиниці після знижки — вниз до кроку цін,
  // roundOff — скільки це додало до знижки (без правил і меж касира; сервер перераховує сам)
  const lines = rawLines.map((l, i) => {
    const own = alloc.lines[i].total
    const before = Math.round((l.buyer + own) * 100) / 100
    const roundOff = l.priceManual ? 0 : roundOffOf({ gross: l.gross, quantity: l.quantity, discount: before, rounding })
    return { ...l, discount: Math.round((before + roundOff) * 100) / 100, roundOff, own: alloc.lines[i].own }
  })
  // сума позицій — кожна до копійки, як у чеку й у ДПС (lib/rounding-core linesGross)
  const total = linesGross(lines)
  // знижка покупця й акції — окремо (у кошику — окремими рядками)
  const promoTotal = Math.round(rawLines.reduce((acc, l) => acc + l.promo, 0) * 100) / 100
  const buyerTotal = Math.round(rawLines.reduce((acc, l) => acc + l.buyer - l.promo, 0) * 100) / 100
  const discountTotal = Math.round(lines.reduce((acc, l) => acc + l.discount, 0) * 100) / 100
  // скільки товарів: штучні — штуками, вагові й на метраж — одна позиція (0,75 кг сиру — 1 товар, а не «0,75»)
  const count = lines.reduce((acc, l) => acc + (measured(productById.get(l.productId)) ? 1 : l.quantity), 0)
  const setLineDiscount = (key, entry) =>
    setCart((prev) =>
      prev.map((l) => {
        if (lineKey(l) !== key) return l
        const { discount: _old, ...rest } = l
        return entry ? { ...rest, discount: entry } : rest
      })
    )
  // ціна вручну: value — ₴ або null (повернути ціну з картки); своя знижка позиції при цьому знімається
  const setLinePrice = (key, value) =>
    setCart((prev) =>
      prev.map((l) => {
        if (lineKey(l) !== key) return l
        const { manualPrice: _old, discount, ...rest } = l
        const list = productById.get(l.productId) ? priceUah(productById.get(l.productId)) : null
        const manual = value > 0 && list != null && Math.abs(value - list) > 0.004
        return manual ? { ...rest, manualPrice: Math.round(value * 100) / 100 } : discount ? { ...rest, discount } : rest
      })
    )
  // почали наступний чек — попередній з кошика зникає
  if (lastSale && lines.length > 0) setLastSale(null)
  // чек панелі: у дорозі чи з відмовою — job; готовий — lastSale.receipt
  const lastJob = lastSale && !lastSale.receipt ? (allJobs.find((j) => j.id === lastSale.jobId) ?? null) : null
  // товар повернули в кошик — панелі чека більше немає
  if (lastSale && !lastSale.receipt && !lastJob) setLastSale(null)
  // кошик порожній після оплати — у панелі лише проведений чек (без «Кошика», значків, «Разом» і «Провести оплату»)
  const showLast = Boolean(selling && lines.length === 0 && lastSale)
  // «Друкувати» після продажу: увімкнено «Друкувати одразу» — одразу на принтер, без вікна, з принтером і шириною
  // стрічки з останнього друку (власник 2026-12-10); вимкнено — вікно друку (принтер, ширина стрічки)
  const lastPrint = {
    busy: lastPrinting,
    print: () => {
      if (!lastSale?.receipt) return
      const doc = { kind: 'receipt', receipt: lastSale.receipt }
      // телефон і сайт, комп’ютер каси на зв’язку — вибирати нічого, одразу на її принтер (власник 2026-12-16)
      if (!getPrinterSettings(printTillId(lastSale.place)).receiptOnSale && !atTill?.checking && !atTill?.printer) {
        setReceiptDoc({ doc, place: lastSale.place })
        setReceiptOpen(true)
        return
      }
      setLastPrinting(true)
      printDocument(doc, lastSale.place)
        .then((done) => done?.tillName && showNotice({ title: 'Чек надруковано', text: `${done.tillName} · ${done.printerName || 'принтер чеків'}` }))
        .catch((err) => showNotice({ title: 'Чек не надруковано', text: err?.message || 'Перевірте принтер і спробуйте ще раз.', tone: 'error' }))
        .finally(() => setLastPrinting(false))
    },
  }
  const discountLine = discountFor && discountFor !== 'receipt' ? lines.find((l) => l.key === discountFor) : null
  const toPayNow = Math.round((total - discountTotal) * 100) / 100

  // Відкладені кошики магазину; кошик столу, відкритий з відкладеного (cartState.saved), і «оплатити й відкласти» цього столу
  // ті, що вже продаються чеком у дорозі, не показуємо: відкрили б на іншому столі — гроші взяли б двічі
  const soldCarts = cartsInJobs(allJobs)
  const openSaved = soldCarts.size ? allSaved.filter((c) => !soldCarts.has(c.id)) : allSaved
  const savedHere = savedCartsOf(openSaved, store.id)
  const linkedSaved = cartState.saved?.id ? (allSaved.find((c) => c.id === cartState.saved.id) ?? null) : null
  // передоплата (власник 2026-12-04): які чеки вже повернули — внесене за ними не рахуємо (лише коли є кошики з передоплатою)
  // і оплачені повністю: їх чек теж могли повернути — тоді «Видати» немає, лише «Скасувати»
  const anyPart = allSaved.some((c) => c.status === 'waiting' && (c.payment === 'part' || c.paid))
  // закриті зміни з чеками — лише для цього й для вікна «Повернення»: за рік їх десятки МБ, на старті каси не читаємо
  const shiftHistory = useShiftHistory(anyPart || returning)
  const returnEvents = useMemo(() => (returning ? networkEvents(network.id, shifts, shiftHistory) : []), [returning, network.id, shifts, shiftHistory])
  const returnedIds = useMemo(() => (anyPart ? new Set(returnsByReceipt(networkEvents(network.id, shifts, shiftHistory)).keys()) : null), [anyPart, network.id, shifts, shiftHistory])
  // стіл з кошика з передоплатою: склад — з чека передоплати (не змінюють), оплата — доплата (або ще частина, «Внести ще…»)
  const linkedPart = linkedSaved?.status === 'waiting' ? partOf(linkedSaved, returnedIds) : null
  const savingHere = pendingSave && pendingSave.desk === desks.active ? pendingSave : null
  // стіл спорожнів (очистили, прибрали товар) — «відкласти після оплати» більше не діє
  if (savingHere && lines.length === 0) setPendingSave(null)
  // Кошик у дві сторінки (власник 2026-12-04: «как раньше была разделена на 2 вкладки с товаром и оплата»): «Кошик» — товари,
  // знижки, «Провести оплату →»; «Оплата» — на місці кошика. Для кожного столу своя; порожній стіл чи новий товар — знову «Кошик»
  const [payDesk, setPayDesk] = useState(null)
  // термінал каси проводить картку (його стан — у панелі «Оплата») — «‹ Назад» у шапці сховано, поки не закінчиться
  const [terminalBusy, setTerminalBusy] = useState(false)
  // чек саме проводиться (і готівкою) — касу не міняють
  const [paying, setPaying] = useState(false)
  const payBusy = terminalBusy || paying
  const tillSwitch = { onSwitchTill: () => onSwitching(true), switchDisabled: payBusy }
  // почалась оплата — вибір каси закрито і не вискочить після неї
  useEffect(() => {
    if (switching && payBusy) onSwitching(false)
  }, [payBusy, switching, onSwitching])
  // оплата йде (термінал чекає картку, чек проводиться) — панель «Оплата» лишається, навіть якщо на мить пропав зв’язок
  // із сервером (selling) — інакше панель зникала разом з очікуванням термінала (власник 2026-12-10)
  const payStep = (selling || terminalBusy) && lines.length > 0 && payDesk != null && payDesk === desks.active
  if (payDesk != null && lines.length === 0) setPayDesk(null)
  // «Відкласти кошик» — теж сторінка в панелі кошика, не вікно (власник 2026-12-04: «вместо окна… прямо в ней — удобнее»):
  // «‹ Відкласти кошик», поля, кнопка внизу. Поверх «Кошика» чи «Оплати» («Змінити» передоплату) — «‹» повертає туди ж
  const [saveDesk, setSaveDesk] = useState(null)
  const saveStep = selling && lines.length > 0 && saveDesk != null && saveDesk === desks.active
  if (saveDesk != null && lines.length === 0) setSaveDesk(null)
  const [saveLabelNow, setSaveLabelNow] = useState('Відкласти')
  // «Відкласти кошик» з оплатою — ОДНА сторінка (власник 2026-12-04): форма звітує поля одразу (SaveCartForm onDraft), під нею —
  // спосіб оплати, «Отримано» й «Прийняти передоплату … і відкласти» (CartFooter step 'save'); другої сторінки «Оплата» немає
  const [saveDraft, setSaveDraft] = useState(null)
  const savePays = saveDraft?.payment === 'part' || saveDraft?.payment === 'full'
  const closeSave = () => {
    setSaveDesk(null)
    setSaveDraft(null)
    setPendingSave(null)
  }
  const saveFormId = useId()
  // вікно «Відкласти кошик»: дані відкладеного / того, що відкладається, або телефон з кошика; ім’я нового клієнта — з кошика
  // (якщо номер той самий); спосіб оплати — обраний раніше або останній на цьому пристрої
  const saveBase = linkedSaved ?? (savingHere ? { name: savingHere.name, phone: savingHere.phone, pickup: savingHere.pickup, payment: savingHere.mode, amount: savingHere.amount } : { phone: customerDraft?.phone ?? '' })
  const sameBuyer = phoneDigits(saveBase.phone ?? '') === phoneDigits(customerDraft?.phone ?? '')
  const saveInitial = {
    ...saveBase,
    firstName: sameBuyer ? (customerDraft?.firstName ?? '') : '',
    lastName: sameBuyer ? (customerDraft?.lastName ?? '') : '',
    method: savingHere?.method ?? lastPayMethod(),
  }
  const onSaveDraft = (draft) => {
    setSaveDraft(draft)
    if (draft.payment !== 'part' && draft.payment !== 'full') {
      setPendingSave(null)
      return
    }
    // клієнт із форми — у кошик (чек на нього; новий — створиться під час оплати)
    const { buyer } = draft
    if (buyer?.phone) setCustomerDraft((current) => ({ ...current, phone: buyer.phone, firstName: buyer.firstName, lastName: buyer.lastName }))
    setPendingSave((prev) => ({
      desk: desks.active,
      name: draft.name,
      phone: draft.phone,
      pickup: draft.pickup,
      mode: draft.payment,
      // id запису — одразу: чек посилається на свій відкладений кошик (partPay.savedCartId / savedCartId)
      id: linkedSaved?.id ?? (prev?.desk === desks.active ? prev.id : null) ?? newId(),
      ...(draft.payment === 'part' ? { amount: draft.amount ?? 0 } : {}),
    }))
  }
  const onSaveCart = ({ name, phone, pickup, payment, amount, method, buyer }) => {
    // клієнт із вікна — і в кошик («Номер телефону» на «Оплаті»): новий — з ім’ям і прізвищем
    if (buyer) setCustomerDraft((current) => ({ ...current, phone: buyer.phone, firstName: buyer.firstName, lastName: buyer.lastName }))
    if (payment === 'full' || payment === 'part') {
      // id запису — одразу: чек посилається на свій відкладений кошик (partPay.savedCartId / savedCartId)
      const id = linkedSaved?.id ?? newId()
      // новий клієнт буде створений під час оплати (як звичайний покупець кошика)
      setPendingSave({ desk: desks.active, name, phone, pickup, mode: payment, method, methodKey: Date.now(), id, ...(payment === 'part' ? { amount } : {}) })
      setPayDesk(desks.active) // одразу «Оплата» зі способом оплати з вікна: «Прийняти передоплату» / «Оплатити й відкласти»
      return
    }
    if (holdCard()) return
    // без оплати — новий клієнт створюється одразу, щоб у «Відкладених кошиках» було видно ім’я
    if (buyer?.isNew && buyer.firstName) {
      try {
        createCustomer(network.id, buyer, store.id)
      } catch {
        // не вийшло (немає правила, номер уже є) — кошик відкладається з номером
      }
    }
    if (linkedPart) {
      // склад після передоплати не змінюють — лише назва, телефон і дата
      saveCart({ id: linkedSaved.id, networkId: network.id, storeId: store.id, name, phone, pickup, cart: cartState, total: linkedSaved.total })
      return
    }
    const record = saveCart({ id: linkedSaved?.id ?? null, networkId: network.id, storeId: store.id, name, phone, pickup, cart: cartState, total: toPayNow })
    clearCart(store.id)
    setPendingSave(null)
    showNotice({ title: `Кошик відкладено · ${record.number}`, text: wide ? `«${record.name}» — значок архіву вгорі кошика.` : `«${record.name}» — кнопка «Відкладені кошики» внизу каси.` })
  }
  const openSavedList = () => {
    setCard(null)
    if (!wide) setCartOpen(false)
    setSavedView('list')
  }

  // залишок цього магазину: кількість або лише «є / немає» (правило працівника, lib/rules stockMode)
  const stockBase = useStockHere(network, store.id)
  // продане чеками, що ще йдуть у ДПС, на полиці вже немає (залишок із сервера — ще старий)
  const stockView = useMemo(() => {
    const sold = soldInJobs(allJobs, store.id)
    return sold.size ? { ...stockBase, qty: (product) => Math.max(0, Math.round((stockBase.qty(product) - (sold.get(product.id) ?? 0)) * 1000) / 1000) } : stockBase
  }, [stockBase, allJobs, store.id])
  // «Продавати товар, якого немає (залишок 0)» (налаштування магазину, власник 2026-12-05): у кошик — без меж залишку; залишок
  // не йде в мінус — списується лише те, що є (рахує сервер, server/stock.js). cap — скільки можна в кошик; zero — налаштування,
  // zeroFor(товар) — і лише для товарів цього магазину.
  const zero = sellsAtZero(network, store.id)
  const stockHere = useMemo(() => {
    const zeroFor = (product) => zero && Boolean(product) && isOwn(product.id)
    return { ...stockView, zeroFor, cap: (product) => (zeroFor(product) ? Infinity : stockView.qty(product)) }
  }, [stockView, zero, isOwn])
  const [asking, setAsking] = useState(null) // { product, points }
  // ціна ще й у валюті товару (5,50 $) — якщо власник дозволив продавцям (lib/till-info; власник бачить завжди)
  const showForeign = tillInfoFor(network).foreignPrice
  // У кошику — не більше, ніж є в цьому магазині (видно лише «є» чи магазин продає товар, якого немає, — без обмеження)
  const available = (productId) => stockHere.cap(productById.get(productId))
  // false — не додано (сканер камерою показує причину, а не «у кошику»); quiet — причину покаже сам сканер
  const add = (productId, n = 1, { quiet = false } = {}) => {
    if (!selling) return false
    setPayDesk(null)
    if (saveDesk != null) closeSave()
    if (linkedPart) {
      showNotice({ title: `${linkedSaved.number}: склад не змінюють`, text: 'Після передоплати товар у замовлення не додають. Новий кошик — на іншому столі.' })
      return false
    }
    // алкоголь і тютюн без коду УКТЗЕД — не продаються (власник 2026-12-12; сервер відмовить так само — BAD_EXCISE)
    const excise = exciseProblem(productById.get(productId))
    if (excise) {
      playScanSignal('notFound')
      showNotice({ title: 'Неповний код УКТЗЕД', text: excise, tone: 'error' })
      return false
    }
    // підакцизний без ліцензії магазину — не пробиваємо (закон № 3817-IX; власник 2026-12-09: «касса не даст пробить»)
    const license = licenseCheck(store, productById.get(productId), sellFiscal)
    if (!license.ok) {
      showNotice(licenseNotice(license, { store, fiscal: sellFiscal, kasaName: sellKasa?.name, product: productById.get(productId) }))
      return false
    }
    // скільки вже в кошику — з самого кошика (а не з останнього малювання сторінки): два скани поспіль не проходять повз залишок
    const have = qtyInCart(productId)
    const cap = available(productId)
    if (have + n > cap) {
      // ваговий чи мірний товар (кг, л, м…; власник 2026-12-12: «исправь весовой остаток»): лишилось менше, ніж просять
      // (0,75 кг), — у кошик решта; штучний — як і було, нічого
      const rest = floorQty(cap - have, productById.get(productId)?.unit)
      if (measured(productById.get(productId)) && rest > 0) n = rest
      else {
        // не мовчки: те саме, що каже сканер
        if (!quiet) {
          playScanSignal('notFound')
          showNotice({ title: 'Більше немає в наявності', text: `«${productById.get(productId)?.name ?? 'Товар'}» — у кошику вже все, що є в магазині.`, tone: 'error' })
        }
        return false
      }
    }
    setCart((prev) =>
      prev.some((l) => l.productId === productId)
        ? prev.map((l) => (l.productId === productId ? { ...l, quantity: Math.round((l.quantity + n) * 1000) / 1000 } : l))
        : [...prev, { productId, quantity: n }]
    )
    // товар з маркою акцизу — у кошику одразу поле марки з фокусом (власник 2026-12-10)
    if (exciseOf(productById.get(productId))?.stamps) setStampFor({ id: productId, n: Date.now() })
  }
  addRef.current = add
  /**
   * Марка акцизу до позиції кошика (key — lineKey): перевіряємо, що це марка й що її ще немає в кошику (та сама пляшка двічі);
   * дописуємо; фокус — знову в пошук. Повертає текст помилки або null. Чи продавали марку раніше, EBox не перевіряє (власник
   * 2026-12-12: «это не наши проблемы что владелец покупает не у надежного поставщика»).
   */
  const addStamp = (key, raw) => {
    const code = normalizeStamp(raw)
    if (!isStampCode(code)) return 'Це не марка акцизу — відскануйте марку на пляшці чи пачці'
    const all = getCartSnapshot(itemId).lines
    if (all.some((l) => (l.stamps ?? []).includes(code))) return 'Ця марка вже в кошику'
    const line = all.find((l) => lineKey(l) === key)
    if (!line) return 'Позиції вже немає в кошику'
    if (!stampsMissing(productById.get(line.productId), line)) return 'Марки вже є на всі одиниці'
    setCart((prev) => prev.map((l) => (lineKey(l) === key ? withStamps(l, [...(l.stamps ?? []), code]) : l)))
    setStampFor(null)
    playScanSignal('found')
    requestAnimationFrame(() => searchRef.current?.focus())
    return null
  }
  // марки рядка (stampsAnyway — «Продати все одно» з відкладених до 2026-12-12 кошиків — геть)
  const withStamps = (l, stamps) => {
    const { stampsAnyway: _a, ...rest } = l
    return { ...rest, stamps }
  }
  const removeStamp = (key, code) =>
    setCart((prev) => prev.map((l) => (lineKey(l) === key ? withStamps(l, (l.stamps ?? []).filter((s) => s !== code)) : l)))
  // key — рядок кошика (lineKey)
  const setQuantity = (key, quantity) => {
    // останній товар кошика, за який уже сплачено карткою, не прибираємо (holdCard)
    if (quantity <= 0 && lines.length <= 1 && holdCard()) return
    setCart((prev) =>
      quantity <= 0
        ? prev.filter((l) => lineKey(l) !== key)
        : prev.map((l) => {
            if (lineKey(l) !== key) return l
            // за точністю одиниці (штуки — цілі, кг — до грама; lib/units) і не більше, ніж є
            const unit = productById.get(l.productId)?.unit
            const cap = available(l.productId)
            const fit = fitQty(quantity, unit)
            const next = fit > cap ? floorQty(cap, unit) || l.quantity : fit
            // менше одиниць — менше марок (останні відскановані — геть)
            return l.stamps?.length ? withStamps({ ...l, quantity: next }, l.stamps.slice(0, Math.ceil(next))) : { ...l, quantity: next }
          })
    )
  }

  const inCart = (id) => cartQty.get(id) ?? 0
  // чи ще щось додасться в кошик: штучного — ціла одиниця, вагового — будь-яка решта (0,75 кг)
  const roomFor = (product) => {
    const room = available(product.id) - qtyInCart(product.id)
    return measured(product) ? floorQty(room, product.unit) > 0 : room >= 1 - 1e-6
  }
  // кількість у кошику просто зараз (кошик пишеться одразу, сторінка перемальовується трохи пізніше)
  const qtyInCart = (id) => getCartSnapshot(itemId).lines.reduce((acc, l) => (l.productId === id ? acc + l.quantity : acc), 0)

  /**
   * Сканер штрихкодів (або Enter у пошуку): штрихкод («Штрихкод» чи EAN-13 етикетки) — товар одразу в кошик, пошук
   * очищається. Артикул — лише пошук: товари з ним у списку, вибрати (рішення власника 2026-12-02).
   * Не знайдено або більше немає в наявності — низький сигнал (див. «Звук»).
   */
  const addByCode = (raw, { camera = false } = {}) => {
    const code = String(raw ?? '').trim()
    if (!code) return
    const found = productsByBarcode(products, code)
    // не товар, а марка акцизу — до позиції, якій її бракує (спершу та, чию марку чекаємо)
    if (!found.length && isStampCode(code)) {
      const waiting = getCartSnapshot(itemId).lines.filter((l) => stampsMissing(productById.get(l.productId), l) > 0)
      const line = waiting.find((l) => l.productId === stampFor?.id) ?? waiting[0]
      if (line) {
        const error = addStamp(lineKey(line), code)
        if (error) {
          playScanSignal('notFound')
          setStampFor({ id: line.productId, n: Date.now(), note: error })
          return { error, name: productById.get(line.productId)?.name }
        }
        return { name: productById.get(line.productId)?.name, note: 'марку акцизу додано' }
      }
    }
    // товар є в каталозі, але не цього магазину — не продаємо й кажемо, де він
    const other = found.length || hasProductSku(products, code) ? null : productsByBarcode(catalogue, code)[0]
    if (other) {
      const why = `Немає в «${store.name}»`
      const points = elsewhere.points.filter((x) => elsewhere.has(other, x)).map((x) => x.name)
      playScanSignal('notFound')
      setQuery(code)
      if (!camera) showNotice({ title: why, text: `«${other.name}» — товар не цього магазину.${points.length ? ` Є: ${points.join(', ')}.` : ''}`, tone: 'error' })
      return { error: why, name: other.name }
    }
    if (!found.length && hasProductSku(catalogue, code)) {
      setQuery(code)
      if (camera) playScanSignal('found')
      return false
    }
    // той самий штрихкод у кількох товарів — нічого не додаємо: у пошуку всі вони, вибрати потрібний
    if (found.length > 1) {
      setQuery(code)
      if (camera) playScanSignal('found')
      showNotice({ title: `Штрихкод «${code}» — у ${found.length} товарів`, text: 'Виберіть потрібний у списку.' })
      return false
    }
    const product = found[0]
    // що показати в картці сканера камерою (що додано чи чому ні)
    const why = !product ? 'Товар не знайдено' : !selling ? (serverOnline ? closedText : 'Немає зв’язку') : 'Більше немає в наявності'
    if (!selling || !product || !roomFor(product)) {
      playScanSignal('notFound')
      setQuery(code) // видно, що відскановано
      // ручний сканер чи Enter — картки сканера камерою немає: причину показуємо сповіщенням, а не лише звуком
      if (!camera && product && selling) {
        showNotice({ title: why, text: `«${product.name}» — у кошику вже все, що є в магазині.`, tone: 'error' })
      }
      return { error: why, name: product?.name }
    }
    const before = qtyInCart(product.id)
    const added = add(product.id, 1, { quiet: true })
    const now = qtyInCart(product.id)
    if (added === false || now <= before) {
      playScanSignal('notFound')
      setQuery(code)
      return { error: exciseProblem(product) ? 'Неповний код УКТЗЕД' : !roomFor(product) ? 'Більше немає в наявності' : 'Не додано в кошик', name: product.name }
    }
    setQuery('')
    // сканер камерою ще й коротко пищить, коли товар знайдено (ручний сканер пищить сам)
    if (camera) playScanSignal('found')
    const uah = priceUah(product)
    return { name: product.name, price: uah == null ? null : formatUah(uah), note: `у кошику ${qtyWithUnit(now, product.unit)}` }
  }
  // Enter у пошуку: точний збіг штрихкоду — одразу в кошик; схоже на штрихкод (лише цифри, від 6) і не артикул — як скан
  // (не знайдено — сигнал); артикул чи інше — просто пошук за набраним, без сигналу
  const onScan = (text) => {
    if (productsByBarcode(catalogue, text).length || (/^[0-9]{6,}$/.test(text) && !hasProductSku(catalogue, text))) addByCode(text)
  }
  // у мережі товари є, а в цьому магазині ще ні — так і кажемо
  const emptyTitle = products.length ? 'Нічого не знайдено' : catalogue.length ? `У «${store.name}» товарів поки немає` : 'Товарів поки немає'
  // товарів ще немає — кнопка на сторінку «Товари» (там додати вручну чи з Excel)
  const emptyAction = can(network, store.id, 'productsAdd') && (
    <Button type="button" asChild>
      <Link to={productsPath(network.id, store.id)}>
        <Plus aria-hidden="true" />
        Додати товари
      </Link>
    </Button>
  )
  // чек, якого не провели, — товар назад у кошик (lib/receipt-jobs takeBackJob)
  const takeBack = (id) => {
    if (!takeBackJob(id)) return
    setCard(null)
    setSavedView(null)
    if (!wide) setCartOpen(true)
  }
  const cartContent =
    showLast ? (
      <LastSaleBody sale={lastSale} job={lastJob} onTakeBack={takeBack} printing={lastPrint.busy} onPrint={lastPrint.print} />
    ) : (
    <>
      {/* стіл з відкладеного кошика: який (номер, назва, клієнт, коли забрати); оплатили — кошик виданий.
          × праворуч — швидко закрити: стіл порожніє, відкладений кошик лишається відкладеним, як був (власник 2026-12-04:
          «сделай просто крестик с правой стороны… корзина очистится, с отложенной корзиной ничего не случится») */}
      {linkedSaved && lines.length > 0 && (
        <div className="flex w-full items-center gap-1 rounded-md border border-gs-line pr-2">
        <button
          type="button"
          onClick={() => {
            setCard(null)
            setSavedView(linkedSaved.id)
          }}
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-ctl px-3 py-2 text-left text-sm transition-colors outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue"
        >
          <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">
              <span className="text-muted-foreground">{linkedSaved.number}</span> · {linkedSaved.name}
            </span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              +38 {formatPhone(linkedSaved.phone)}
              {linkedSaved.pickup ? ` · забрати ${pickupLabel(linkedSaved.pickup)}` : ''}
              {linkedSaved.status !== 'waiting' ? ` · ${linkedSaved.status === 'issued' ? 'вже видано' : 'скасовано'}` : ''}
            </span>
          </span>
        </button>
        <Hint label={`Закрити — ${linkedSaved.number} лишиться у відкладених`}>
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Закрити ${linkedSaved.number} на цьому столі — кошик лишиться у відкладених`}
            onClick={() => {
              if (holdCard()) return
              setPayDesk(null)
              clearCart(store.id)
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </Hint>
        </div>
      )}
      {linkedPart ? (
        <OrderLines
          lines={linkedSaved.order.lines}
          // «Доплатити» (товар видають) — марки акцизу тут же, як у кошику; «Внести частину» — без марок
          cartLines={cartState.saved?.next ? null : lines}
          stampFor={stampFor}
          onStamp={addStamp}
          onStampRemove={removeStamp}
        />
      ) : (
      <CartLines
        lines={lines}
        currencies={currencies}
        showForeign={showForeign}
        maxOf={stockHere.cap}
        onQuantity={setQuantity}
        canRemove={can(network, store.id, 'cartRemove')}
        canDiscount={canDiscount}
        onDiscount={(key) => setDiscountFor(key)}
        canPrice={canPrice}
        onPrice={setLinePrice}
        stampFor={stampFor}
        onStamp={addStamp}
        onStampRemove={removeStamp}
      />
      )}
    </>
    )
  const cartFooter = (
    <CartFooter
      // інший стіл — свої «Списати бонуси» / «Отримано» (поля оплати — з нуля)
      key={desks.active}
      network={network}
      store={store}
      lines={lines}
      // мітка цього кошика (lib/carts): новий кошик з тим самим вмістом — новий чек, а не id минулого (lib/pay-attempts)
      cartNonce={cartState.nonce ?? null}
      total={total}
      discount={discountTotal}
      buyerDiscount={buyerTotal}
      promoDiscount={promoTotal}
      buyerPct={buyerPct}
      receiptDiscount={cartState.discount}
      // знижка на чек: є право і хоч одна позиція, де ще можна (або вже задано — щоб прибрати)
      onReceiptDiscount={canDiscount && (alloc.room > 0 || cartState.discount) ? () => setDiscountFor('receipt') : null}
      customerDraft={customerDraft}
      sellerId={sellerId}
      onCustomerChange={(patch) => setCustomerDraft((current) => ({ ...current, ...patch }))}
      costOf={costUah}
      savingAs={savingHere?.name ?? null}
      onCancelSaving={() => setPendingSave(null)}
      presetMethod={savingHere?.method ? { method: savingHere.method, key: savingHere.methodKey } : null}
      onSave={() => setSaveDesk(desks.active)}
      saveLabel={linkedSaved ? 'Відкласти знову' : 'Відкласти'}
      onChangePart={() => setSaveDesk(desks.active)}
      step={saveStep ? 'save' : payStep ? 'pay' : 'cart'}
      // одна сторінка «Відкласти кошик»: оплату проводимо, лише коли поля форми в порядку (ні — форма показує, що не так)
      onBeforePay={saveStep ? () => saveDraft?.valid || (document.getElementById(saveFormId)?.requestSubmit(), false) : null}
      onStep={(step) => {
        // перед оплатою — ще раз ліцензії: товар міг потрапити в кошик раніше (відкладений кошик, код УКТЗЕД додали потім)
        if (step === 'pay') {
          // алкоголь і тютюн без коду УКТЗЕД (у картці товару код прибрали чи позначили «Підакцизний» уже після кошика)
          const noCode = lines.map((l) => exciseProblem(productById.get(l.productId))).find(Boolean)
          if (noCode) {
            showNotice({ title: 'Неповний код УКТЗЕД', text: `${noCode} Або приберіть товар з кошика.`, tone: 'error' })
            return
          }
          // кожна одиниця з маркою акцизу — з відсканованою маркою (номер іде в чек ДПС). Лише в чеку, яким товар видають:
          // передоплата й «Внести частину» марок не беруть (сервер їх однаково відкидає; аудит 2026-12-13 — раніше кнопки мовчали)
          const stampsNow = !(savingHere?.mode === 'part' || (linkedPart && cartState.saved?.next))
          const unstamped = stampsNow ? lines.find((l) => stampsMissing(l.product, l) > 0) : null
          if (unstamped) {
            const left = stampsMissing(unstamped.product, unstamped)
            const note = `Без марки оплата не пройде — бракує ${plural(left, ['марки', 'марок', 'марок'])}`
            // не сповіщенням, а червоним під полем марки в кошику (власник 2026-12-10); у замовленні — під позицією замовлення
            setStampFor({ id: unstamped.productId, n: Date.now(), note })
            // позиції немає серед показаних у замовленні (склад розійшовся) — поля марки не видно: тоді сповіщенням, щоб не мовчати
            if (linkedPart && !linkedSaved.order.lines.some((l) => l.productId === unstamped.productId)) {
              showNotice({ title: 'Бракує марки акцизу', text: `«${unstamped.product.name}»: ${note.charAt(0).toLowerCase()}${note.slice(1)}.`, tone: 'error' })
            }
            return
          }
          const blocked = lines.map((l) => ({ l, check: licenseCheck(store, productById.get(l.productId), sellFiscal) })).find((x) => !x.check.ok)
          if (blocked) {
            const notice = licenseNotice(blocked.check, { store, fiscal: sellFiscal, kasaName: sellKasa?.name, product: productById.get(blocked.l.productId) })
            showNotice({ ...notice, text: `${notice.text} Приберіть товар з кошика.` })
            return
          }
        }
        setPayDesk(step === 'pay' ? desks.active : null)
      }}
      onTerminal={setTerminalBusy}
      onPaying={setPaying}
      part={
        savingHere?.mode === 'part'
          ? { kind: 'prepay', amount: savingHere.amount, savedCartId: savingHere.id }
          : linkedPart
            ? {
                kind: cartState.saved?.next ? 'next' : 'final',
                order: linkedSaved.order,
                paid: linkedPart.paid,
                left: linkedPart.left,
                savedCartId: linkedSaved.id,
                prepayReceiptId: linkedSaved.order.prepayReceiptId,
                prepayNum: linkedSaved.order.prepayNum,
                prepayNumber: linkedSaved.payments?.[0]?.number ?? null,
              }
            : null
      }
      savedCartId={savingHere?.mode === 'full' ? savingHere.id : linkedSaved?.status === 'waiting' && !linkedPart ? linkedSaved.id : null}
      onSold={(sale) => {
        // продаж прийнято: чек іде в ДПС у фоні (lib/receipt-jobs), кошик вільний одразу (власник 2026-12-16)
        const save = savingHere && { id: savingHere.id, name: savingHere.name, phone: savingHere.phone, pickup: savingHere.pickup }
        addReceiptJob({
          ...sale,
          networkId: network.id,
          storeId: store.id,
          nonce: cartState.nonce ?? null,
          cart: cartState,
          // що буде з відкладеним кошиком, коли чек готовий: «Прийняти передоплату», доплата, «Оплатити й відкласти», видача
          after:
            savingHere?.mode === 'part'
              ? { kind: 'prepay', save }
              : linkedPart
                ? { kind: 'part', savedId: linkedSaved.id, left: linkedPart.left }
                : savingHere
                  ? { kind: 'paid', save }
                  : linkedSaved?.status === 'waiting'
                    ? { kind: 'issue', savedId: linkedSaved.id }
                    : null,
        })
        if (savingHere) setPendingSave(null)
        clearCart(store.id)
        setLastSale({ jobId: sale.receipt.id, draft: sale.receipt, place: receiptPlace(network, store.id, sale.registrarId), phone: sale.phone })
      }}
    />
  )
  // «Повернення» — першим у меню відкритої зміни (власник 2026-12-16: «возврат только в открытой смене»); правило «Оформлювати повернення»
  const onReturn = can(network, store.id, 'refund') ? () => setReturning(true) : null
  const showDesks = selling || terminalBusy
  // телефон: смуга «До оплати» — з першим товаром (власник 2026-12-17); порожній кошик, а продавати не можна — вона ж каже чому;
  // порожній, але є відкладені кошики — тиха кнопка до них (інакше їх нема звідки відкрити)
  const phoneBar = count > 0 || !selling ? 'pay' : savedHere.waiting.length > 0 ? 'saved' : null
  // телефон і сайт: термінал каси — лише стан (власник 2026-12-16)
  const remoteTerminal = terminalsHere() ? null : <RemoteTerminalButton network={network} store={store} till={pickRegistrar(registrars, shifts)} />
  const productsArea = (
    <>
      <PageHeader title="Каса" description={store.name} />
      {/* Пошук → «Повернення» праворуч (правило «Оформлювати повернення»; чек — з будь-якого магазину мережі);
          зміна — у кошику (відкрити — по центру кошика, кнопка відкритої зміни — у його шапці) */}
      <div className={cn('flex items-center', wide ? 'flex-wrap gap-3' : 'gap-3')}>
        {/* «Вийти з каси» прибрано (власник 2026-12-03): каса — звичайна сторінка, ліва панель завжди ліворуч.
            Продавця вибирають у кошику («Продає … ⌄») */}
        <SearchField
          fieldRef={searchRef}
          // телефон: поруч «Зміна», повна підказка не вміщається
          placeholder={wide ? undefined : 'Пошук'}
          value={query}
          onChange={setQuery}
          onEnter={onScan}
          // 1 скан (ручний сканер або камера) = +1 у кошик; поле після скану порожнє
          onScan={(code, { source }) => addByCode(code, { camera: source === 'camera' })}
          // сканер камерою не закривається: скануємо товар за товаром; внизу — «Кошик · N · сума» (відкриває кошик)
          scanContinuous
          scanBottom={(close) => (
            <Button
              type="button"
              size="xl"
              className="justify-between"
              onClick={() => {
                close()
                setCartOpen(true)
              }}
            >
              <span className="flex items-center gap-2">
                <ShoppingCart aria-hidden="true" />
                Кошик{count > 0 ? ` · ${amount.format(count)}` : ''}
              </span>
              <span className="tabular-nums">{formatUah(Math.round((total - discountTotal) * 100) / 100)}</span>
            </Button>
          )}
          // телефон і планшет (плитки) — на всю ширину, як сітка товарів; ПК (таблиця) — до 384px
          className={wide ? 'flex min-w-64 flex-1 items-center gap-2' : 'flex min-w-0 flex-1 items-center gap-2'}
        />
        {/* на телефоні — у ряду столів, праворуч під «Зміною» (нижче); столів немає — тут */}
        {(wide || !showDesks) && remoteTerminal}
        {/* лише з відкритою зміною (є каса, зміна моя, ключ КЕП) — інакше повертати нема де */}
        {/* видно завжди (правило «Оформлювати повернення»); без каси чи відкритої зміни — недоступна, причина в підказці */}
        {/* телефон: зміна — праворуч від поля пошуку, столи й термінал — рядком нижче (власник 2026-12-17: «кнопку смены… в правый
            угол от поля, а не под полем») */}
        {!wide && <ShiftBar network={network} store={store} layout="header" {...tillSwitch} onReturn={onReturn} />}
        {/* ПК: значок термінала → «Повернення» → зміна (відкрити / касові операції й закриття) (власник 2026-12-03: «поміняй місцями»
            — термінал був праворуч від «Повернення»); «Очистити кошик» — у шапці кошика */}
        {wide && (
          <div className="flex shrink-0 items-center gap-3 lg:ml-auto">
            <ShiftBar network={network} store={store} layout="header" onReturn={onReturn} {...tillSwitch} />
          </div>
        )}
      </div>
      <ReceiptJobs jobs={jobsHere(allJobs, store.id).filter((j) => !(wide && showLast && j.id === lastSale.jobId))} onTakeBack={takeBack} />
      {/* робочі столи — під пошуком на всю ширину, гортаються вбік, «+ Новий стіл» — останньою в тому ж ряду (рішення власника 2026-12-01 і 2026-12-17) */}
      {/* поки йде оплата — столи не перемикаються (інший стіл — інша панель «Оплата», очікування термінала зникло б) */}
      {showDesks && (
        <div className="flex min-w-0 items-center gap-3">
          <DeskBar
            compact={!wide}
            meId={currentUser?.id}
            locked={terminalBusy}
            storeId={store.id}
            desks={desks}
            canClear={can(network, store.id, 'cartRemove')}
            onHeld={setHeldCard}
            sellerOf={personOf}
            // кілька продавців — хто продає, вибирають на «пігулці» вибраного столу (власник 2026-12-04; раніше — кнопкою в шапці кошика)
            sellers={manySellers && seller ? { people: sellerPeople, current: sellerId, desks: sellerDesks, meId: currentUser?.id, onChoose: (id) => chooseSeller(store.id, id) } : null}
          />
          {/* телефон: термінал — праворуч від столів, під кнопкою зміни (власник 2026-12-17: «под кнопку смены с правой стороны… напротив столов») */}
          {!wide && remoteTerminal}
        </div>
      )}
      <GroupPills groups={groupList} products={products} value={activeGroup} onChange={setGroupId} />
      <p role="status" className="sr-only">
        {trimmed || activeGroup ? `Знайдено: ${filtered.length}${filtered.length && !isOwn(filtered[0].id) ? ' в інших точках' : ` з ${products.length}`}` : ''}
      </p>
      {!wide && (
        <SaleTiles rows={rows} onToggle={variants.toggle} total={products.length} emptyTitle={emptyTitle} stockHere={stockHere} priceUah={priceUah} inCart={inCart} onAdd={onListAdd} canAdd={selling} emptyAction={emptyAction} elsewhere={elsewhere} onAsk={setAsking} onOpen={openCard} />
      )}
      {wide && (
        <SaleList
          rows={rows}
          onToggle={variants.toggle}
          total={products.length}
          emptyTitle={emptyTitle}
          stockHere={stockHere}
          currencies={currencies}
          priceUah={priceUah}
          inCart={inCart}
          onAdd={onListAdd}
          onScroll={closeCardOnScroll}
          canAdd={selling}
          emptyAction={emptyAction}
          elsewhere={elsewhere}
          onAsk={setAsking}
          onOpen={openCard}
          selected={card}
          showForeign={showForeign}
        />
      )}
      <RequestStockDialog network={network} targets={[store]} points={asking?.points ?? []} products={asking ? [asking.product] : []} open={Boolean(asking)} onClose={() => setAsking(null)} />
    </>
  )

  // Картка товару (рішення власника 2026-12-03, варіант «Б»): та сама, що на «Товарах» (ProductDetails), у
  // правій панелі на місці кошика; угорі лише × (назад до кошика), унизу ОДНА кнопка на всю ширину «Додати в кошик» — +1 і
  // панель закривається (кількість — у кошику або ще раз «Додати»). Видалили товар — картки немає.
  const cardProduct = card?.id ? productById.get(card.id) : undefined
  let cardFooter
  if (cardProduct) {
    const here = stockHere.qty(cardProduct)
    const taken = inCart(cardProduct.id)
    const { full, ask } = addState({ product: cardProduct, here, taken, canAdd: selling, elsewhere, zero: stockHere.zeroFor(cardProduct) })
    cardFooter = (
      <Button
        type="button"
        className="ml-auto flex"
        disabled={full && !ask}
        aria-haspopup={ask ? 'dialog' : undefined}
        onClick={() => {
          if (ask) setAsking({ product: cardProduct, points: ask })
          else add(cardProduct.id)
          setCard(null)
        }}
      >
        {ask ? <Inbox aria-hidden="true" /> : !full && <Plus aria-hidden="true" />}
        {ask ? 'Попросити в іншій точці' : selling && !stockHere.zeroFor(cardProduct) && here > 0 && taken >= here ? 'Уже весь у кошику' : selling && !stockHere.zeroFor(cardProduct) && !(here > 0) ? 'Немає в наявності' : 'Додати в кошик'}
      </Button>
    )
  }
  // «Відкладені кошики» — та сама права панель, що й картка товару (поверх кошика на ПК, своя панель на телефоні)
  const savedCurrent = savedView && savedView !== 'list' ? (openSaved.find((c) => c.id === savedView) ?? null) : null
  const savedPanel = savedView && (
    <SidePanel
      open
      onOpenChange={(open) => !open && setSavedView(null)}
      title="Відкладені кошики"
      footer={
        savedCurrent?.status === 'waiting' ? (
          <SavedCartActions
            key={savedCurrent.id}
            cart={savedCurrent}
            selling={selling}
            returned={returnedIds}
            onOpen={({ next = false } = {}) => {
              const opened = openSavedOnDesk(store.id, {
                lines: savedCurrent.lines,
                customer: savedCurrent.customer ?? {},
                discount: savedCurrent.discount,
                // next — «Внести ще…» (чергова частина замість остаточного розрахунку)
                saved: { id: savedCurrent.id, number: savedCurrent.number, name: savedCurrent.name, ...(next ? { next: true } : {}) },
              })
              if (!opened) {
                showNotice({ title: 'Немає вільного столу', text: 'Оплатіть або очистіть один зі столів і спробуйте ще раз.' })
                return
              }
              setSavedView(null)
              if (!wide) setCartOpen(true)
            }}
            onIssue={() => {
              issueSavedCart(savedCurrent.id)
              showNotice({ title: `Видано · ${savedCurrent.number}`, text: `«${savedCurrent.name}»` })
              setSavedView('list')
            }}
            onCancel={() => {
              try {
                cancelSavedCart(savedCurrent.id, returnedIds)
                setSavedView('list')
              } catch (err) {
                showNotice({ title: 'Кошик не скасовано', text: err?.message || 'Спробуйте ще раз.' })
              }
            }}
            onRefund={(receiptId) => {
              // повернення чека передоплати — звичайне вікно повернення з цим чеком (уся сума)
              setReturnSaleId(receiptId)
              setReturning(true)
            }}
          />
        ) : undefined
      }
    >
      <SavedCartsBody network={network} store={store} list={openSaved} customers={customers} productById={productById} view={savedView} onView={setSavedView} returned={returnedIds} />
    </SidePanel>
  )
  const cardPanel = cardProduct && (
    <SidePanel open onOpenChange={(open) => !open && setCard(null)} title={cardProduct.name} footer={cardFooter}>
      <ProductDetails key={cardProduct.id} network={network} store={store} product={cardProduct} showPurchase={can(network, store.id, 'purchasePrice')} />
    </SidePanel>
  )
  // ПК: картка лягає поверх кошика, кошик лишається змонтованим (набране «Отримано», бонуси не губляться);
  // телефон і планшет: картка — своя панель знизу, кошик — як був (з нижньої смуги)
  // «Відкладені кошики» — так само (відкрили картку товару — список закрився, і навпаки)
  const overlayPanel = cardPanel || savedPanel
  const withCard = (cartPanel) =>
    wide ? (
      <div className="relative min-h-0 min-w-0">
        <div className={cn('absolute inset-0', overlayPanel && 'hidden')}>{cartPanel}</div>
        {overlayPanel && <div className="absolute inset-0">{overlayPanel}</div>}
      </div>
    ) : (
      <>
        {cartPanel}
        {overlayPanel}
      </>
    )

  // Окрема сторінка-каса. ПК: товари ліворуч, кошик праворуч на всю висоту вікна.
  // Телефон: товари на всю ширину, кошик — на весь екран з нижньої смуги.
  return (
    <StoreLayout
      hasPanel
      panel={withCard(
        <SidePanel
          open={wide || cartOpen}
          onOpenChange={(open) => {
            // термінал чекає картку чи чек проводиться — шторку не закрити (ні ×, ні свайпом, ні Escape), доки термінал не відповість
            if (!open && terminalBusy) return
            setCartOpen(open)
            // телефон / планшет: закрили панель з проведеним чеком — наступного разу знову кошик
            if (!open && showLast) setLastSale(null)
          }}
          title={showLast ? (lastSale.receipt ? titleOf({ kind: 'receipt', receipt: lastSale.receipt }) : lastJob?.state === 'refused' ? 'Чек не проведено' : 'Оплачено') : saveStep ? (linkedSaved ? `Відкласти знову ${linkedSaved.number ?? ''}`.trim() : 'Відкласти кошик') : payStep ? 'Оплата' : 'Кошик'}
          onBack={terminalBusy ? undefined : saveStep ? closeSave : payStep ? () => setPayDesk(null) : undefined}
          backLabel={saveStep && payStep ? 'Назад до оплати' : 'Назад до кошика'}
          closable={false}
          locked={terminalBusy}
          // телефон і планшет: зміна — рядком під назвою (у шапці поруч зі значками й × вона не вміщається, 2026-12-04)
          // (з проведеним чеком — лише чек, без рядка зміни: власник 2026-12-05)
          actions={
            <>
              {/* ПК: × — закрити чек, далі порожній кошик (телефон і планшет — × самої панелі) */}
              {showLast && wide && <PanelIconButton label="Закрити чек" iconOnly icon={X} onClick={() => setLastSale(null)} />}
              {/* праворуч угорі кошика — значки без тексту (власник 2026-12-04): «Очистити кошик» (видно завжди; порожній кошик чи
                  немає правила «Прибирати товар з кошика» — неактивна) і праворуч від неї «Відкладені кошики» з числом тих, що чекають.
                  Продавець — на «пігулці» вибраного столу; «Відкласти» — кнопкою внизу */}
              {!payStep && !saveStep && !showLast && selling && (
                <Hint label={can(network, store.id, 'cartRemove') ? 'Очистити кошик' : 'Очистити кошик — немає права прибирати товар'}>
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      className="shrink-0"
                      aria-label="Очистити кошик"
                      aria-haspopup="dialog"
                      disabled={lines.length === 0 || !can(network, store.id, 'cartRemove')}
                      onClick={() => holdCard() || setClearing(true)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </span>
                </Hint>
              )}
              {!payStep && !saveStep && !showLast && (
                <Hint label={savedHere.waiting.length ? `Відкладені кошики · ${savedHere.waiting.length}` : 'Відкладені кошики'}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="relative shrink-0"
                    aria-label={savedHere.waiting.length ? `Відкладені кошики: ${savedHere.waiting.length}` : 'Відкладені кошики'}
                    onClick={openSavedList}
                  >
                    {/* лише значок архіву, число — у куті, як на дзвіночку (власник 2026-12-17: «сделать только иконкой») */}
                    <Archive aria-hidden="true" />
                    {savedHere.waiting.length > 0 && (
                      <span aria-hidden="true" className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-gs-accent px-1 text-2xs leading-none font-semibold text-gs-accent-fg tabular-nums">
                        {savedHere.waiting.length}
                      </span>
                    )}
                  </Button>
                </Hint>
              )}
            </>
          }
          footer={
            showLast ? (
              <LastSaleFooter sale={lastSale} atTill={atTill} printing={lastPrint.busy} onPrint={lastPrint.print} />
            ) : saveStep && savePays ? (
              cartFooter
            ) : saveStep ? (
              <Button type="submit" form={saveFormId} size="xl">
                {saveLabelNow}
              </Button>
            ) : selling || terminalBusy ? (
              cartFooter
            ) : undefined
          }
        >
          {saveStep ? (
            <SaveCartForm
              key={desks.active}
              formId={saveFormId}
              onLabel={setSaveLabelNow}
              // телефон — з кошика (якщо ввели) або з відкладеного, з якого відкрили цей стіл
              initial={saveInitial}
              update={Boolean(linkedSaved)}
              paidAlready={linkedSaved?.paid ? 'full' : linkedPart ? 'part' : false}
              total={toPayNow}
              customers={{ network, canSee: can(network, store.id, 'customersView'), canCreate: can(network, store.id, 'customersCreate') }}
              payMethods={PAY_METHODS}
              onSave={onSaveCart}
              onClose={closeSave}
              onDraft={onSaveDraft}
            />
          ) : payStep ? null : selling ? (
            <>
              {/* офлайн режим каси (ДПС недоступна) — над товарами */}
              <ShiftBar network={network} store={store} layout="status" />
              {cartContent}
            </>
          ) : (
            <ShiftBar network={network} store={store} layout="center" {...tillSwitch} />
          )}
        </SidePanel>
      )}
    >
      {productsArea}
      {/* «Змінити касу» на телефоні (власник 2026-12-16); йде оплата — касу не міняють */}
      <TillSheet open={switching && !payBusy} onOpenChange={onSwitching} network={network} storeId={store.id} />
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Очистити кошик?"
        description={`Товарів: ${amount.format(count)} · разом ${formatUah(Math.round((total - discountTotal) * 100) / 100)}`}
        confirmLabel="Очистити"
        onConfirm={() => clearCart(store.id)}
      />
      {/* банк схвалив оплату, а чека немає — кошик не очищаємо (інакше той самий набір — новий кошик, і картку спишуть удруге) */}
      <ConfirmDialog
        open={Boolean(heldCard)}
        onOpenChange={(open) => !open && setHeldCard(null)}
        title={`Карткою вже сплачено ${formatUah(heldCard?.amount ?? 0)}`}
        description="Чек ще не проведено. Перейдіть до оплати й натисніть «Провести чек» або «Повернути на картку» — тоді кошик можна очистити чи відкласти."
        confirmLabel="До оплати"
        onConfirm={() => {
          setPayDesk(desks.active)
          if (!wide) setCartOpen(true)
        }}
      />
      <DiscountDialog
        open={Boolean(discountFor) && (discountFor === 'receipt' || Boolean(discountLine))}
        onOpenChange={(open) => !open && setDiscountFor(null)}
        title={discountLine ? `Знижка на «${discountLine.product.name}»` : 'Знижка на чек'}
        base={discountLine ? discountLine.gross : Math.round((total - lines.reduce((a, l) => a + l.own, 0)) * 100) / 100}
        max={discountLine ? discountLine.cap : alloc.room}
        current={discountLine ? discountLine.entry : cartState.discount}
        applied={discountLine ? undefined : (entry) => allocateDiscounts(discountItems, entry).receiptApplied}
        onApply={(entry) => (discountLine ? setLineDiscount(discountLine.key, entry) : setCartDiscount(store.id, entry))}
      />
      <ReceiptDialog
        doc={receiptDoc?.doc}
        place={receiptDoc?.place}
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
      />
      {can(network, store.id, 'refund') && (
        <ReturnDialog
          network={network}
          store={store}
          events={returnEvents}
          initialSaleId={returnSaleId}
          open={returning}
          onOpenChange={(open) => {
            setReturning(open)
            if (!open) setReturnSaleId(null)
          }}
          onDone={(receipt, registrarId) => {
            setReturning(false)
            setReceiptDoc({ doc: { kind: 'receipt', receipt }, place: receiptPlace(network, store.id, registrarId) })
            setReceiptOpen(true)
          }}
        />
      )}
      {!wide && (
        <>
          {/* місце під нижню смугу кошика */}
          {phoneBar && <div className="h-17" aria-hidden="true" />}
          {/* тло сторінки під смугами кошика й вкладок: текст товарів не видно між ними */}
          <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-10 bg-background" style={{ height: `calc(var(--phone-bar) + ${phoneBar ? 4.25 : 0}rem + env(safe-area-inset-bottom))` }} />
          {/* Нижня смуга «Кошик · N · сума»: від країв екрана й від вкладок унизу — 12px (вкладки 74px з рамкою + 12px від низу + 12px = 98px),
              усередині — 8px з усіх боків, як у вкладок (власник 2026-12-09: «от краев и между елементами одинаковые отступы») */}
          {phoneBar && (
          <div data-phone-dock="" className="fixed inset-x-0 bottom-[calc(var(--phone-bar)+0.75rem+env(safe-area-inset-bottom))] z-20 px-3">
            {/* новий вигляд (рішення власника 2026-12-02 «Все разом»): смуга 56px — кошик → сума жирно, під нею «N товарів · стіл 2 ·
                знижка …» → праворуч «До оплати →» на світлішому тлі */}
            {phoneBar === 'saved' ? (
              <Button type="button" variant="secondary" className="h-14 w-full justify-between rounded-full px-5!" onClick={openSavedList}>
                <span className="flex items-center gap-2">
                  <Archive aria-hidden="true" />
                  Відкладені кошики
                </span>
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-gs-accent px-1.5 text-xs leading-none text-gs-accent-fg tabular-nums">{savedHere.waiting.length}</span>
              </Button>
            ) : (
            <Button
              type="button"
              className="h-14 w-full justify-between gap-2 rounded-full px-2 shadow-gs-menu"
              aria-haspopup="dialog"
              onClick={() => setCartOpen(true)}
            >
              <span className="flex min-w-0 items-center gap-1 text-left">
                {/* значок — у квадраті 40px, як кнопка «До оплати» праворуч: відступи зліва й справа однакові */}
                <span className="flex size-10 shrink-0 items-center justify-center">
                  <ShoppingCart aria-hidden="true" className="size-5!" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-base leading-tight font-bold tabular-nums">
                    {selling ? formatUah(Math.round((total - discountTotal) * 100) / 100) : !serverOnline ? 'Немає зв’язку' : closedShort}
                  </span>
                  <span className="line-clamp-2 text-xs leading-tight font-medium whitespace-normal opacity-85">
                    {[
                      count > 0 ? `${amount.format(count)} од.` : 'Кошик порожній',
                      // стіл — коли їх кілька
                      desks.desks.length > 1 && `стіл ${desks.desks.find((d) => d.desk === desks.active)?.number ?? 1}`,
                      discountTotal > 0 && `−${formatUah(Math.round(discountTotal * 100) / 100)}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </span>
              <span className="flex h-10 shrink-0 items-center gap-1 rounded-ctl bg-gs-accent-fg px-4 font-bold text-gs-accent">
                До оплати
                <ChevronRight aria-hidden="true" />
              </span>
            </Button>
            )}
          </div>
          )}
        </>
      )}
    </StoreLayout>
  )
}

/* ---------- товари ---------- */



/** Товару немає тут: де він є ({ points, ask — у кого можна попросити, note — підпис під назвою }) або null. */
function whereElse(elsewhere, product, here) {
  if (here > 0) return null
  const points = elsewhere.points.filter((p) => elsewhere.has(product, p))
  if (!points.length) return null
  const asked = points.filter((p) => elsewhere.asked(product, p))
  return {
    ask: points.filter((p) => elsewhere.canAsk(p) && !elsewhere.asked(product, p)),
    note: asked.length ? `Запит надіслано в «${asked.map((p) => p.name).join('», «')}»` : `Є: ${points.map((p) => p.name).join(', ')}`,
  }
}

/**
 * Товари для продажу на ПК — таблиця, як на «Товарах» (TABLE_FRAME: шапка прилипає, рамка прокручується сама).
 * Новий вигляд (рішення власника 2026-12-02 «Все разом»): Товар (мініатюра 40px, назва до двох рядків, під нею «Арт. … · код»)
 * · Залишок (мітка) · Ціна (у валюті — нижче сірим) · «+» 36px на ніжно-помаранчевому тлі (уже в кошику — залитий
 * помаранчевим з кількістю). Рядок (і його фото) натискається (миша, Enter, пробіл) — праворуч картка товару, як на «Товарах»;
 * у кошик додає лише «+» (рішення власника 2026-12-03); немає залишку чи зміну не відкрито — «+» блідий і недоступний.
 */
function SaleList({ rows, onToggle, total, emptyTitle, stockHere, currencies, priceUah, inCart, onAdd, onScroll, canAdd = true, emptyAction, elsewhere, onAsk, onOpen, selected = null, showForeign = true }) {
  // тисячі товарів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const frame = useRef(null)
  // фото рядків біля екрана — наперед
  const photoOf = (i) => mainPhotoOf(rowFace(rows[i]))
  // ↑ / ↓ — картка праворуч переходить на попередній / наступний товар, як на «Товарах» (власник 2026-12-04: «стрілочки в касі —
  // точно так само, як на сторінці товарів»)
  const selectedKey = selected?.id ?? null
  const keys = useMemo(() => rows.map(rowKey), [rows])
  // товар з варіантами картки не має — стрілки йдуть далі, до варіанта чи наступного товару
  const arrowIds = useMemo(() => keys.filter((_, i) => rows[i].child || !rows[i].group), [keys, rows])
  useArrowSelect({
    ids: arrowIds,
    selectedId: selectedKey,
    onSelect: (id) => onOpen({ id }),
    frameRef: frame,
  })
  const selectedIndex = selectedKey ? keys.indexOf(selectedKey) : -1
  const virtual = useVirtualRows({ items: rows, count: rows.length, scrollRef: frame, keyOf: (i) => keys[i], photoOf, scrollTo: selectedIndex })
  const cols = 3 + (canAdd ? 1 : 0)
  return (
    <>
      <div ref={frame} className={TABLE_FRAME} onScroll={onScroll}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead data-align="start">Товар</TableHead>
              <TableHead>Залишок</TableHead>
              <TableHead className="text-right">Ціна</TableHead>
              {canAdd && <TableHead className="w-16"><span className="sr-only">У кошик</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <EmptyTableRow colSpan={cols} icon={PackageOpen} title={emptyTitle}>
                {total === 0 && emptyAction}
              </EmptyTableRow>
            ) : (
              <>
                <VirtualSpacer height={virtual.top} colSpan={cols} />
                {virtual.rows.map(({ index, key }) => {
                const row = rows[index]
                if (row.group && !row.child) {
                  return <SaleGroupRow key={key} rowRef={virtual.virtualizer.measureElement} index={index} entry={row} priceUah={priceUah} inCart={inCart} canAdd={canAdd} stockHere={stockHere} onToggle={onToggle} />
                }
                const product = row.child ?? row
                return (
                  <SaleRow
                    key={key}
                    child={Boolean(row.child)}
                    block={blockRow(row)}
                    rowRef={virtual.virtualizer.measureElement}
                    index={index}
                    product={product}
                    uah={priceUah(product)}
                    taken={inCart(product.id)}
                    canAdd={canAdd}
                    stockHere={stockHere}
                    elsewhere={elsewhere}
                    currencies={currencies}
                    showForeign={showForeign}
                    onAdd={onAdd}
                    onAsk={onAsk}
                    onOpen={onOpen}
                    selected={selectedKey === product.id}
                  />
                )
                })}
                <VirtualSpacer height={virtual.bottom} colSpan={cols} />
              </>
            )}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

/**
 * «+» у рядку каси — ЄДИНЕ, що додає товар у кошик (рішення власника 2026-12-03: рядок відкриває картку товару): квадрат 40×40 без
 * рамки (власник 2026-12-06: «по высоте какая высота такая и ширина и тоже без окантовки»), без тла, тло при наведенні — як усі кнопки (власник 2026-12-17); уже в кошику — залита салатовим з кількістю (натискання — ще +1); попросити в іншій
 * точці — значок вхідних; додати не можна — бліда й недоступна. Натискання й клавіші не доходять до рядка (він відкрив би картку).
 */
function AddButton({ product, taken, full, ask, onAdd, onAsk }) {
  const label = ask ? `Попросити «${product.name}» в іншій точці` : `Додати «${product.name}» у кошик`
  return (
    <button
      type="button"
      disabled={full && !ask}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation()
        if (ask) onAsk({ product, points: ask })
        else onAdd(product.id)
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className={cn(
        'ml-auto flex h-10 w-fit min-w-10 shrink-0 cursor-pointer items-center justify-center rounded-ctl px-1.5 text-sm font-semibold tabular-nums outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default',
        taken > 0
          ? 'accent-fill text-gs-accent-fg'
          : full && !ask
            ? 'text-gs-900 opacity-50'
            : 'text-gs-accent-ink hover:bg-gs-a200 active:bg-gs-a200 focus-visible:bg-gs-a200'
      )}
    >
      {taken > 0 ? amount.format(taken) : ask ? <Inbox aria-hidden="true" className="size-4" /> : <Plus aria-hidden="true" className="size-4" />}
    </button>
  )
}

/** Під назвою: «Арт. 12725 · 4820…» (що є). */
const saleSub = (product) => [product.sku && `Арт. ${product.sku}`, product.code].filter(Boolean).join(' · ')

/** Ваговий чи мірний товар (одиниця дробиться: кг, г, л, мл, м, м²; lib/units) — у кошик можна й решту залишку, 0,75 кг. */
const measured = (product) => measuredUnit(product?.unit)

/**
 * Рядок товару в таблиці каси (окремий компонент, memo): додали в кошик, змінилась ціна одного товару — перемальовується
 * лише цей рядок, а не всі видимі. uah — ціна в гривнях, taken — скільки вже в кошику; onAdd / onAsk — сталі функції.
 */
const SaleRow = memo(function SaleRow({ rowRef, index, product, child = false, block = '', uah, taken, canAdd, stockHere, elsewhere, currencies, showForeign, onAdd, onAsk, onOpen, selected = false }) {
  const foreign = showForeign && product.saleCurrency && product.saleCurrency !== BASE_CURRENCY
  const here = stockHere.qty(product)
  const { full, ask, other } = addState({ product, here, taken, canAdd, elsewhere, zero: stockHere.zeroFor(product) })
  const sub = saleSub(product)
  // рядок (і його фото) — картка товару праворуч (рішення власника 2026-12-03, варіант «Б»); у кошик — лише «+»
  const open = () => onOpen({ id: product.id })
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      data-row-id={product.id}
      data-state={selected ? 'selected' : undefined}
      tabIndex={0}
      aria-label={`Картка товару «${product.name}»`}
      aria-haspopup="dialog"
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      }}
      className={cn('cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', block)}
    >
      <TableCell data-align="start" className="min-w-56 whitespace-normal">
        <span className={cn('flex items-center gap-3', here === 0 && taken === 0 && !other && !stockHere.zeroFor(product) && 'opacity-55')}>
          <ProductThumb product={product} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="line-clamp-2 font-medium">{child ? optionLabel(product) : product.name}</span>
            {sub && <span className="truncate text-xs text-muted-foreground">{sub}</span>}
            {other && <span className="text-xs text-gs-green-fg">{other.note}</span>}
          </span>
        </span>
      </TableCell>
      <TableCell>
        <StockBadge state={stockHere.state(product)} text={stockHere.text(here, product.unit)} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <span className="flex flex-col items-end gap-1">
          <span className="font-semibold">{uah == null ? '—' : formatUah(uah)}</span>
          {foreign && (
            <span className="text-xs text-muted-foreground">
              {formatAmount(product.salePrice, product.saleCurrency, kindOf(currencies, product.saleCurrency))}
            </span>
          )}
        </span>
      </TableCell>
      {canAdd && (
        <TableCell className="w-16">
          <AddButton product={product} taken={taken} full={full} ask={ask} onAdd={onAdd} onAsk={onAsk} />
        </TableCell>
      )}
    </TableRow>
  )
})

/** Залишок товару з варіантами разом і його стан. */
function groupHere({ variants }, stockHere) {
  const sum = Math.round(variants.reduce((acc, p) => acc + stockHere.qty(p), 0) * 1000) / 1000
  return { state: groupState(variants, stockHere.state), text: stockHere.text(sum, variants[0].unit) }
}
/** Скільки варіантів товару вже в кошику (згорнутий рядок показує це замість стрілки). */
const groupTaken = ({ variants }, inCart) => Math.round(variants.reduce((acc, p) => acc + inCart(p.id), 0) * 1000) / 1000

/**
 * Товар з варіантами в касі (власник 2026-12-16): натиснули — під ним варіанти, «+» — у кожного свій. Праворуч стрілка;
 * згорнуто, а щось уже в кошику — скільки.
 */
function SaleGroupRow({ rowRef, index, entry, priceUah, inCart, canAdd, stockHere, onToggle }) {
  const { group, open } = entry
  const stock = groupHere(group, stockHere)
  const taken = groupTaken(group, inCart)
  const toggle = () => onToggle(group.groupId)
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      data-row-id={group.key}
      tabIndex={0}
      aria-expanded={open}
      aria-label={`${group.base}, ${countText(entry)}`}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          toggle()
        }
      }}
      className={cn('cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', blockRow(entry))}
    >
      <TableCell data-align="start" className="min-w-56 whitespace-normal">
        <span className={cn('flex items-center gap-3', stock.state === 'out' && !taken && !stockHere.zeroFor(group.variants[0]) && 'opacity-55')}>
          <ProductThumb product={group.face} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="line-clamp-2 font-medium">{group.base}</span>
            <span className="truncate text-xs text-muted-foreground">{countText(entry)}</span>
          </span>
          {!canAdd && <RowChevron open={open} />}
        </span>
      </TableCell>
      <TableCell>
        <StockBadge state={stock.state} text={stock.text} />
      </TableCell>
      <TableCell className="text-right font-semibold tabular-nums">{groupPriceText(group.variants, priceUah)}</TableCell>
      {canAdd && (
        <TableCell className="w-16">
          <GroupMark open={open} taken={taken} />
        </TableCell>
      )}
    </TableRow>
  )
}

/** На місці «+»: стрілка, а в згорнутого товару, що вже в кошику, — кількість. */
const GroupMark = ({ open, taken }) => (
  <span className={cn('ml-auto flex h-10 w-fit min-w-10 shrink-0 items-center justify-center rounded-ctl px-1.5 text-sm font-semibold tabular-nums', taken > 0 && !open && 'accent-fill text-gs-accent-fg')}>
    {taken > 0 && !open ? <span aria-label={`У кошику ${amount.format(taken)}`}>{amount.format(taken)}</span> : <RowChevron open={open} className="text-gs-accent-ink" />}
  </span>
)

/**
 * Чи можна додати товар у кошик: full — усе, що є тут, уже в кошику (або товару немає), або зміну не відкрито;
 * ask — немає тут, а є в іншій точці (і можна попросити) — «+» просить товар там; other — де ще є (підпис під назвою).
 * zero — магазин продає товар, якого немає («Продавати товар, якого немає»): «+» додає завжди, просити не треба.
 */
function addState({ product, here, taken, canAdd, elsewhere, zero = false }) {
  const full = !canAdd || (!zero && taken >= here)
  const other = whereElse(elsewhere, product, here)
  const ask = !zero && taken === 0 && other?.ask.length ? other.ask : null
  return { full, ask, other }
}

/**
 * Зміна, що відкривається сама з першим чеком, — одна на касу: { promise, settled }. Починаємо, щойно касир перейшов на
 * «Оплату» (у фоні — ДПС відкриває зміну кілька секунд), «Оплатити» чекає ту саму (власник 2026-12-05: «когда первая продажа
 * смена долго открывается… открытие смены сделай асинхронно и просто ждем»). Відкрилась чи ні — запис прибираємо: далі або
 * є зміна, або наступна спроба почне знову.
 */
const shiftOpening = new Map()
function openShiftOnce({ networkId, storeId, registrarId }) {
  const running = shiftOpening.get(registrarId)
  if (running) return running
  const job = { settled: false }
  job.promise = openShift({ networkId, storeId, registrarId }).finally(() => {
    job.settled = true
    if (shiftOpening.get(registrarId) === job) shiftOpening.delete(registrarId)
  })
  job.promise.catch(() => {}) // помилку покаже «Оплатити», коли дочекається
  shiftOpening.set(registrarId, job)
  return job
}

/**
 * Очікування в панелі «Оплата» — як стан термінала (той самий вигляд, посередині, без інших полів): «Відкриваємо зміну» →
 * «Перевіряємо чек» → термінал. Без кнопок — просто чекаємо.
 */
function PayWaiting({ title, amount, text }) {
  return (
    <section aria-label={title} aria-busy="true" className="flex flex-1 flex-col gap-3">
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center">
        <span className="flex size-16 items-center justify-center rounded-window bg-surface text-primary">
          <Loader2 className="size-7 animate-spin" aria-hidden="true" />
        </span>
        <div className="flex flex-col items-center gap-3">
          <h2 className="text-lg leading-snug font-semibold">{title}</h2>
          <span className="text-3xl leading-tight font-bold tracking-tight tabular-nums">{formatUah(amount)}</span>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {text}
        </p>
      </div>
    </section>
  )
}

const REFUSED_HINT = 'Виправте й проведіть ще раз.'

/** Чек ще йде в ДПС (власник 2026-12-16): касир уже бачить суму й решту і може пробивати наступного; відмовили — чому й що робити. */
function PendingReceipt({ job, total, fiscal, onTakeBack }) {
  if (job?.state !== 'refused') {
    return <PayWaiting title={fiscal ? 'Реєструємо чек у ДПС' : 'Проводимо чек'} amount={total} text={job?.tries ? `${job.error ?? 'Немає відповіді.'} Чек збережено — надішлемо його самі.` : 'Можна пробивати наступного покупця — чек з’явиться тут і в «Чеках».'} />
  }
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center">
      <span className="text-3xl leading-tight font-bold tracking-tight tabular-nums">{formatUah(total)}</span>
      <p className="text-sm text-destructive">{job.error}</p>
      <p className="text-sm text-muted-foreground">
        {job.card ? 'Карткою вже сплачено — вдруге її не списуватимемо. ' : ''}
        {REFUSED_HINT}
      </p>
      <Button type="button" className="w-full" onClick={() => onTakeBack(job.id)}>
        <Undo2 aria-hidden="true" />
        Повернути в кошик
      </Button>
    </div>
  )
}

/** Чеки, з якими щось не так: ДПС чи сервер відмовили або зв’язку немає вже кілька спроб. Звичайні (секунда-дві) не показуємо. */
function ReceiptJobs({ jobs, onTakeBack }) {
  const shown = jobs.filter((j) => j.state === 'refused' || j.tries > 2)
  if (!shown.length) return null
  return (
    <ul aria-label="Чеки, які ще не проведено" className="flex flex-col gap-3">
      {shown.map((j) => (
        <li key={j.id} role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gs-line p-3">
          <span className="min-w-0 flex-1 basis-60 text-sm">
            <span className={cn('block font-medium', j.state === 'refused' ? 'text-destructive' : 'text-gs-amber-fg')}>
              {j.state === 'refused' ? 'Чек не проведено' : isFiscalMode(j.receipt.mode) ? 'Чек ще не в ДПС' : 'Чек ще не проведено'} · {formatUah(j.receipt.total)}
            </span>
            <span className="block text-muted-foreground">{j.state === 'refused' ? `${j.error} ${REFUSED_HINT}` : `${j.error ?? 'Немає відповіді.'} Чек збережено — надішлемо його самі.`}</span>
          </span>
          {j.state === 'refused' && (
            <Button type="button" variant="outline" className="ml-auto" onClick={() => onTakeBack(j.id)}>
              <Undo2 aria-hidden="true" />
              Повернути в кошик
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * Рядок товару на телефоні й планшеті (новий вигляд, рішення власника 2026-12-02 «Все разом»; було — окремі плитки):
 * мініатюра 40px (фото чи перші літери, як на «Товарах» — власник 2026-12-08) → назва до двох рядків → під нею «Арт. … · ● 869 шт» (і «у кошику N» помаранчевим) → праворуч ціна і «+». Уже в кошику —
 * рядок ніжно-помаранчевий. Смуга відкриває картку товару, у кошик додає лише «+» праворуч (власник 2026-12-03); додати не можна — «+» блідий.
 * memo: uah — ціна в гривнях, taken — скільки в кошику (числа), решта — сталі; додали товар — перемальовується лише його рядок.
 */
const SaleTile = memo(function SaleTile({ product, child = false, stockHere, uah, taken, onAdd, canAdd, elsewhere, onAsk, onOpen }) {
  const here = stockHere.qty(product)
  const { full, ask, other } = addState({ product, here, taken, canAdd, elsewhere, zero: stockHere.zeroFor(product) })
  const state = stockHere.state(product)
  const text = stockHere.text(here, product.unit)
  const dim = here === 0 && taken === 0 && !other && !stockHere.zeroFor(product)
  // смуга — картка товару (рішення власника 2026-12-03); у кошик — лише «+» праворуч
  return (
    <div className={cn('flex min-h-16 w-full items-center gap-3 overflow-hidden pr-3', !child && 'rounded-md', taken > 0 && 'bg-gs-accent/10')}>
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`Картка товару «${product.name}»`}
      onClick={() => onOpen({ id: product.id })}
      className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue active:bg-gs-a100"
    >
      <ProductThumb product={product} className={dim ? 'opacity-55' : undefined} />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', dim && 'opacity-55')}>
        <span className="line-clamp-2 break-words text-sm font-medium">{child ? optionLabel(product) : product.name}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {product.sku && <span className="truncate">Арт. {product.sku} ·</span>}
          <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', state === 'ok' ? 'text-gs-green-fg' : state === 'low' ? 'text-gs-amber-fg' : 'text-destructive')}>
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            {state === 'out' ? 'Немає' : text === 'є' ? 'Є' : text}
          </span>
        </span>
        {other && <span className="truncate text-xs text-gs-green-fg">{other.note}</span>}
      </span>
      <span className="shrink-0 text-base font-semibold tabular-nums">{uah == null ? '—' : formatUah(uah)}</span>
    </button>
      {canAdd && <AddButton product={product} taken={taken} full={full} ask={ask} onAdd={onAdd} onAsk={onAsk} />}
    </div>
  )
})

/** Товар з варіантами на телефоні: натиснули — варіанти під ним. */
function SaleGroupTile({ entry, priceUah, inCart, canAdd, stockHere, onToggle }) {
  const { group, open } = entry
  const { state, text } = groupHere(group, stockHere)
  const taken = groupTaken(group, inCart)
  const dim = state === 'out' && !taken && !stockHere.zeroFor(group.variants[0])
  const price = groupPriceText(group.variants, priceUah)
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${group.base}, ${countText(entry)}`}
      onClick={() => onToggle(group.groupId)}
      className={cn('flex min-h-16 w-full items-center gap-3 overflow-hidden rounded-md py-2.5 pr-3 pl-3 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue active:bg-gs-a100', taken > 0 && !open && 'bg-gs-accent/10')}
    >
      <ProductThumb product={group.face} className={dim ? 'opacity-55' : undefined} />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', dim && 'opacity-55')}>
        <span className="line-clamp-2 text-sm font-medium break-words">{group.base}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">{countText(entry)}</span>
          <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', state === 'ok' ? 'text-gs-green-fg' : state === 'low' ? 'text-gs-amber-fg' : 'text-destructive')}>
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            {state === 'out' ? 'Немає' : text === 'є' ? 'Є' : text}
          </span>
        </span>
      </span>
      {/* ціна — як у звичайного товару; «від» — дрібно над нею, щоб назві лишилось місце */}
      <span className="flex shrink-0 flex-col items-end text-base font-semibold tabular-nums">
        {price.startsWith('від ') && <span className="text-xs font-normal text-muted-foreground">від </span>}
        {price.replace(/^від /, '')}
      </span>
      {canAdd ? <GroupMark open={open} taken={taken} /> : <RowChevron open={open} />}
    </button>
  )
}

/**
 * Товари для продажу на телефоні й планшеті — рядками-картками через 12px, без ліній (2026-12-02; лінії прибрано 2026-12-10, варіант C).
 */
function SaleTiles({ rows, onToggle, total, emptyTitle, stockHere, priceUah, inCart, onAdd, canAdd = true, emptyAction, elsewhere, onAsk, onOpen }) {
  // тисячі товарів — віртуальний список (components/virtual-rows): у сторінці лише видимі рядки й запас, без «Ще N…»
  // унизу (рішення власника 2026-12-02)
  const listRef = useRef(null)
  // фото рядків біля екрана — наперед, як у таблиці
  const virtual = useVirtualList({ items: rows, count: rows.length, listRef, keyOf: (i) => rowKey(rows[i]), photoOf: (i) => mainPhotoOf(rowFace(rows[i])) })
  if (rows.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title={emptyTitle}>
        {total === 0 && emptyAction}
      </EmptyState>
    )
  }
  const tile = { stockHere, onAdd, canAdd, elsewhere, onAsk, onOpen }
  return (
    // без ліній: картки через 12px (pb-3 у рядку — віртуальний список міряє висоту разом з ним), заокруглені 12px (власник 2026-12-10, варіант C)
    <ul ref={listRef} aria-label="Товари" className="flex flex-col">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index, key }) => {
        const row = rows[index]
        const product = row.child ?? row
        return (
          <li key={key} ref={virtual.virtualizer.measureElement} data-index={index} className={blockCard(row).li}>
            <div className={blockCard(row).box}>
              {row.group && !row.child ? (
                <SaleGroupTile entry={row} priceUah={priceUah} inCart={inCart} canAdd={canAdd} stockHere={stockHere} onToggle={onToggle} />
              ) : (
                <SaleTile product={product} child={Boolean(row.child)} uah={priceUah(product)} taken={inCart(product.id)} {...tile} />
              )}
            </div>
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ul>
  )
}

/* ---------- кошик ---------- */

/**
 * Щойно проведений чек — одразу сам чек у правій панелі (власник 2026-12-05: «после оплаты чек сразу в правой панели без
 * текста корзина, архив, провести оплату… только чек, кнопка печати, е-чек»), як панель чека в «Чеках»:
 * шапка «Чек №…» → × (новий кошик); «Решта» великим (лише коли є) → чек як надруковано (натиснули — на весь екран);
 * низ — «Друкувати одразу» ліворуч, праворуч іконки «Електронний чек» і «Друкувати». Перший товар — і чека вже немає.
 */
function LastSaleBody({ sale, job, onTakeBack, printing, onPrint }) {
  const { receipt, draft, place } = sale
  const change = (receipt ?? draft).payments?.change ?? 0
  return (
    <>
      {change > 0 && (
        <div role="status" className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-muted-foreground">Решта</span>
          <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatUah(change)}</span>
        </div>
      )}
      {!receipt ? (
        <PendingReceipt job={job} total={draft.total} fiscal={isFiscalMode(draft.mode)} onTakeBack={onTakeBack} />
      ) : (
      <ReceiptPreview
        key={receipt.id}
        doc={{ kind: 'receipt', receipt }}
        place={place}
        actions={
          <Button type="button" disabled={printing} onClick={onPrint}>
            {printing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
            Друк
          </Button>
        }
      />
      )}
    </>
  )
}

function LastSaleFooter({ sale, atTill, printing, onPrint }) {
  const { receipt, place } = sale
  const kasaId = printTillId(place)
  const printSettings = usePrinterSettings(kasaId)
  const [sharing, setSharing] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      {/* телефон: ширина стрічки — завжди тут, над «Друкувати», не прокручується з чеком (власник 2026-12-10); комп’ютер
          каси на зв’язку — друкує її принтер, ширина там своя: замість неї — де вийде чек */}
      {atTill?.checking || atTill?.printer ? (
        <TillPrinterText atTill={atTill} />
      ) : (
        <div className="lg:hidden">
          <Segmented
            label="Ширина стрічки"
            options={RECEIPT_WIDTHS.map((w) => ({ value: w.value, label: w.label }))}
            value={printSettings.receiptWidth}
            onChange={(value) => savePrinterSettings({ receiptWidth: value }, kasaId)}
            disabled={printing}
          />
        </div>
      )}
    <div className="flex items-center justify-between gap-3 max-[374px]:gap-2">
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <Switch checked={printSettings.receiptOnSale} onCheckedChange={(checked) => savePrinterSettings({ receiptOnSale: checked }, kasaId)} />
        Друк одразу
      </label>
      <div className="flex shrink-0 gap-2 max-[374px]:[&_button]:has-[>svg]:px-3">
        {/* електронний чек: QR і «надіслати» (Viber, Telegram, пошта, SMS) */}
        {(receipt ?? sale.draft).publicId && <PanelIconButton label="Електронний чек" text="Е-чек" icon={QrCode} disabled={!receipt} aria-haspopup="dialog" onClick={() => setSharing(true)} />}
        <PanelIconButton label="Друк" icon={Printer} variant="default" busy={printing} disabled={!receipt} onClick={onPrint} />
      </div>
      {receipt && <EReceiptDialog receipt={receipt} place={place} phone={sale.phone} open={sharing} onOpenChange={setSharing} />}
    </div>
    </div>
  )
}

/**
 * Рядки кошика — картки (заокруглення 14px, через 8px): назва, артикул і ціна → «прибрати»;
 * нижче кількість (− N +) і сума.
 */
/**
 * Склад замовлення з передоплатою (позиції чека передоплати): назва, кількість × ціна, знижка, сума — без змін (власник 2026-12-04).
 * cartLines — рядки кошика столу (при «Доплатити»): позиції з маркою акцизу — під рядком те саме поле марки, що й у кошику
 * (StampField; аудит 2026-12-13: раніше «Доплатити» мовчки не йшла далі — поля марки тут не було, і підказці не було де з’явитись).
 */
function OrderLines({ lines, cartLines = null, stampFor = null, onStamp, onStampRemove }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Товари замовлення">
      {lines.map((l, i) => {
        const gross = Math.round(l.price * l.quantity * 100) / 100
        const off = Number(l.discount) || 0
        // рядок кошика цієї позиції (як у lib/shifts payReceipt: за номером, інакше — за товаром)
        const cart = cartLines ? (cartLines[i]?.productId === l.productId ? cartLines[i] : cartLines.find((x) => x.productId === l.productId)) : null
        return (
          <li key={i} className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block break-words font-medium">{l.name}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {formatUah(l.price)} × {qtyWithUnit(l.quantity, l.unit)}
                  {off > 0 && <span className="text-gs-green-fg"> · знижка −{formatUah(off)}</span>}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatUah(Math.round((gross - off) * 100) / 100)}</span>
            </div>
            {cart && onStamp && exciseOf(cart.product)?.stamps && (
              <StampField line={cart} focus={stampFor?.id === cart.productId ? stampFor.n : 0} note={stampFor?.id === cart.productId ? stampFor.note : ''} onStamp={(code) => onStamp(cart.key, code)} onRemove={(code) => onStampRemove(cart.key, code)} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

function CartLines({ lines, currencies, showForeign = true, maxOf, onQuantity, canRemove = true, canDiscount = false, onDiscount, canPrice = false, onPrice, stampFor = null, onStamp, onStampRemove }) {
  if (lines.length === 0) {
    return (
      <EmptyState icon={ShoppingCart} title="Кошик порожній" />
    )
  }
  const lineBody = ({ key, product, quantity, price, listPrice, priceManual, gross, discount, roundOff, cap, blocked, entry, promo, promoName }, label) => (
    <>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{label}</span>
          {/* під назвою — спершу артикул (чи код), потім ціна */}
          {product.sku && (
            <span className="font-mono text-xs break-all text-muted-foreground">{product.sku || product.code}</span>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">
            {price == null
              ? `курс ${product.saleCurrency} недоступний`
              : `${formatUah(price)} × ${qtyWithUnit(quantity, product.unit)}`}
            {showForeign && product.saleCurrency && product.saleCurrency !== BASE_CURRENCY && (
              <> · {formatAmount(product.salePrice, product.saleCurrency, kindOf(currencies, product.saleCurrency))}</>
            )}
          </span>
          {/* ціну ввели вручну — видно, яка в картці, і чому немає знижок */}
          {priceManual && (
            <span className="text-xs font-medium text-gs-amber-fg tabular-nums">Ціна вручну · у картці {formatUah(listPrice)} · знижки не діють</span>
          )}
          {/* знижка позиції (своя й частка знижки на чек) — зеленим, з відсотком від суми */}
          {discount > 0 && (
            <span className="text-xs font-medium text-gs-green-fg tabular-nums">
              Знижка −{formatUah(discount)} ({String(Math.round((discount / gross) * 1000) / 10).replace('.', ',')}%)
              {promoName && promo > 0 ? ` · акція «${promoName}»` : ''}
              {roundOff > 0 ? ' · ціну заокруглено' : ''}
            </span>
          )}
        </div>
        {/* «Знижка на позицію»: заборонено — недоступна, причина в підказці */}
        {canDiscount && price != null && (
          <Hint label={cap > 0 || entry ? (entry ? 'Змінити знижку' : 'Знижка') : blocked || 'Знижку дати не можна'}>
            <span tabIndex={cap > 0 || entry ? undefined : 0} className="shrink-0 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue">
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                className={cn(entry && 'text-gs-green-fg hover:text-gs-green-fg')}
                aria-haspopup="dialog"
                aria-label={`Знижка на «${product.name}»`}
                disabled={!(cap > 0 || entry)}
                onClick={() => onDiscount(key)}
              >
                <BadgePercent aria-hidden="true" />
              </Button>
            </span>
          </Hint>
        )}
        {canRemove && (
          <Hint label="Прибрати">
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Прибрати «${product.name}» з кошика`}
            onClick={() => onQuantity(key, 0)}
          >
            <X aria-hidden="true" />
          </Button>
          </Hint>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {/* ціна вручну — ліворуч від кількості (лише з правилом «Змінювати ціну товару в кошику») */}
          {canPrice && price != null && <CartPrice product={product} price={price} onPrice={(value) => onPrice(key, value)} />}
          {/* «− N +» одним полем, одиниця — за полем; без правила «Прибирати товар» — не менше 1,
              не більше, ніж є в магазині */}
          <CartQuantity product={product} quantity={quantity} max={maxOf(product)} canRemove={canRemove} onQuantity={(value) => onQuantity(key, value)} />
        </div>
        {/* зі знижкою — стара сума закреслена над новою. Сума — як ціна, text-sm, і не переноситься (власник 2026-12-04: «где большие
            суммы товара она уезжает ниже… сделай текст с ценой меньше»); поле ціни — 96px; лише на дуже вузькому екрані — свій рядок */}
        <span className="ml-auto flex flex-col items-end gap-1 whitespace-nowrap tabular-nums">
          {discount > 0 && <span className="text-xs text-muted-foreground line-through">{formatUah(gross)}</span>}
          <span className="text-sm font-semibold">
            {price == null ? '—' : formatUah(Math.round((gross - discount) * 100) / 100)}
          </span>
        </span>
      </div>
    </>
  )

  return (
    // позиції — рядками без ліній і без окремих карток (власник 2026-12-02 «Все разом»; лінії прибрано 2026-12-10, варіант C)
    <ul className="flex flex-col gap-3" aria-label="Товари в кошику">
      {lines.map((line) => (
        <li key={line.key} className="flex flex-col gap-2">
          {lineBody(line, line.product.name)}
          {onStamp && exciseOf(line.product)?.stamps && (
            <StampField line={line} focus={stampFor?.id === line.productId ? stampFor.n : 0} note={stampFor?.id === line.productId ? stampFor.note : ''} onStamp={(code) => onStamp(line.key, code)} onRemove={(code) => onStampRemove(line.key, code)} />
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * Марки акцизу позиції (алкоголь; власник 2026-12-10: «сканируем водку появляется поле в корзине сразу с фокусом и сканируем
 * марку и потом фокус снова на поле поиска товара»): відскановані — рядками (серія й номер → ×); бракує — поле «Марка акцизу
 * · N з M» (назва над полем), щойно додали товар — з фокусом. Сканер надсилає марку й Enter — марка в позиції, фокус у пошук.
 */
function StampField({ line, focus, note = '', onStamp, onRemove }) {
  const id = useId()
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const fieldRef = useRef(null)
  // щойно додали товар (focus — новий знак щоразу) — фокус у поле марки, щоб сканер писав марку, а не новий товар;
  // note — що не так з маркою (не марка, уже в кошику, без марки не оплатити) — червоним під полем, не сповіщенням
  useEffect(() => {
    if (!focus) return
    fieldRef.current?.focus()
    setError(note || '')
  }, [focus, note])
  const stamps = line.stamps ?? []
  const missing = stampsMissing(line.product, line)
  const need = stamps.length + missing
  const submit = () => {
    if (!text.trim()) return
    const problem = onStamp(text)
    setError(problem ?? '')
    if (problem) playScanSignal('notFound')
    else setText('')
  }
  return (
    <div className="flex flex-col gap-2">
      {stamps.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label={`Марки «${line.product.name}»`}>
          {stamps.map((code, i) => (
            <li key={code} className="flex min-h-10 items-center gap-2 text-xs text-muted-foreground">
              <span className="shrink-0">Марка {i + 1}</span>
              <span className="min-w-0 flex-1 font-mono break-all text-gs-1000">{code}</span>
              <Hint label="Прибрати марку">
                <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={`Прибрати марку ${code}`} onClick={() => onRemove(code)}>
                  <X aria-hidden="true" />
                </Button>
              </Hint>
            </li>
          ))}
        </ul>
      )}
      {missing > 0 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>
            Марка акцизу · {stamps.length + 1} з {need}
          </Label>
          <Input
            id={id}
            value={text}
            autoComplete="off"
            spellCheck={false}
            placeholder="Відскануйте марку на пляшці"
            aria-invalid={Boolean(error) || undefined}
            onChange={(event) => {
              setText(event.target.value)
              setError('')
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              submit()
            }}
            ref={fieldRef}
          />
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

const PRICE_MAX = 9_999_999.99
/**
 * Ціна в рядку кошика (рішення власника 2026-12-03: «поле для ручної ціни ліворуч від кількості, лише з правом; знижки на таку
 * ціну не діють»). Поле 40px із «₴». Як кількість: поки вводять — свій текст; правильне число одразу в кошику (не після виходу з
 * поля — інакше «Оплатити» натиснуть ще зі старою ціною); порожнє, нуль чи не число — після виходу з поля повертається ціна з
 * картки товару. Enter — вийти з поля.
 */
function CartPrice({ product, price, onPrice }) {
  const [text, setText] = useState(null) // null — не редагують, показуємо ціну з кошика
  const parse = (raw) => {
    const n = parseDecimal(String(raw).trim())
    return Number.isFinite(n) && n > 0 && n <= PRICE_MAX ? Math.round(n * 100) / 100 : null
  }
  const plain = (value) => value.toFixed(2).replace('.', ',')
  return (
    <AddonField className="w-24 shrink-0">
      <AddonInput
        value={text ?? plain(price)}
        inputMode="decimal"
        autoComplete="off"
        aria-label={`Ціна «${product.name}», ₴`}
        className="pr-1 pl-2 text-right text-sm font-medium tabular-nums"
        onFocus={(event) => {
          setText(plain(price))
          const field = event.target
          requestAnimationFrame(() => field.select())
        }}
        onChange={(event) => {
          setText(event.target.value)
          const value = parse(event.target.value)
          if (value != null && value !== price) onPrice(value)
        }}
        onBlur={() => {
          // порожнє чи неправильне — назад до ціни з картки
          if (text != null && parse(text) == null) onPrice(null)
          setText(null)
        }}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      />
      <AddonText className="pr-2 pl-0">₴</AddonText>
    </AddonField>
  )
}

/**
 * Кількість у рядку кошика: «− N +», і число можна ВВЕСТИ (рішення власника 2026-11-17: ваговий товар 1,25 кг,
 * 24 пляшки без 23 натискань). Поки вводять — свій текст; правильне число одразу в кошику (не більше, ніж є в
 * магазині); неправильне чи порожнє — після виходу з поля повертається як було. Enter — вийти з поля.
 */
function CartQuantity({ product, quantity, max, canRemove, onQuantity }) {
  const [text, setText] = useState(null) // null — не редагують, показуємо кількість з кошика
  // точність — за одиницею (lib/units): штуки лише цілі (дріб — до цілого вгору), кг — до 3 знаків; межа — теж за нею
  const top = floorQty(max, product.unit)
  const parse = (raw) => {
    const n = parseDecimal(String(raw).trim())
    if (!Number.isFinite(n) || n <= 0) return null
    const value = fitQty(n, product.unit)
    return value > 0 ? Math.min(value, top) : null
  }
  const shown = text ?? amount.format(quantity)
  return (
    <QuantityStepper
      label={product.name}
      unit={UNITS[product.unit]?.short}
      measure={product.unit}
      input={{
        value: shown,
        'aria-label': `Кількість «${product.name}»`,
        onFocus: (event) => {
          setText(String(quantity).replace('.', ','))
          requestAnimationFrame(() => event.target.select())
        },
        onChange: (event) => {
          setText(event.target.value)
          const value = parse(event.target.value)
          if (value != null && value !== quantity) onQuantity(value)
        },
        onBlur: () => setText(null),
        onKeyDown: (event) => event.key === 'Enter' && event.currentTarget.blur(),
      }}
      decDisabled={!canRemove && quantity <= 1}
      incDisabled={quantity >= top}
      onDec={() => onQuantity(quantity > 1 ? fitQty(quantity - 1, product.unit) : canRemove ? 0 : quantity)}
      onInc={() => onQuantity(Math.min(top, fitQty(quantity + 1, product.unit)))}
    />
  )
}

const PAY_KEY = 'ebox.payMethod'
const lastPayMethod = () => {
  try {
    const value = localStorage.getItem(PAY_KEY)
    return ['cash', 'card', 'mixed'].includes(value) ? value : null
  } catch {
    return null
  }
}
const rememberPayMethod = (value) => {
  try {
    if (value) localStorage.setItem(PAY_KEY, value)
  } catch {
    // не запам’ятали — наступного разу вибір з нуля
  }
}


const PAY_METHODS = [
  { value: 'cash', label: 'Готівка', icon: Banknote },
  { value: 'card', label: 'Картка', icon: CreditCard },
  { value: 'mixed', label: 'Змішана', icon: Coins },
]

/**
 * Нижня панель кошика: «Разом» → спосіб оплати (Готівка / Картка / Змішана, сегменти 40px) →
 * для готівки — «Отримано від покупця» і решта; для змішаної — готівка і решта карткою;
 * для картки поля немає → «Оплатити». Рядки через 16px.
 * Оплата лише при відкритій зміні цього касира, з товарами і відомими цінами.
 * Покупець (телефон у кошику): номер неповний або новий без імені — оплатити не можна;
 * новий покупець створюється під час оплати, бонуси нараховуються на нього.
 * Знайдений покупець із бонусами — поле «Списати бонуси» (НЕ оплата, а списання — хоч на всю суму;
 * праворуч від назви «Використати всі» — підставляє максимум; порожнє поле — нічого, ₴):
 * «Разом» закреслено, «До сплати» — решта грошима; списали на всю суму — без способу оплати, «Провести».
 * Без відкритої зміни (чи з порожнім кошиком) недоступний увесь низ кошика, і поле телефону теж.
 * Каса з терміналом (ПриватБанк): картка / частина «Карткою» спершу йде на термінал (вікно useTerminalPay), чек — лише
 * після схвалення банку, з даними оплати. Термінал схвалив, а чек не провівся — оплата пам’ятається (paidCard):
 * повторне «Провести чек» карткою вдруге не списує; можна й «Повернути гроші на картку».
 */
function CartFooter({ network, store, lines, cartNonce = null, total, discount = 0, buyerDiscount = 0, promoDiscount = 0, buyerPct = 0, receiptDiscount = null, onReceiptDiscount, customerDraft, onCustomerChange, onSold, savedCartId = null, sellerId = null, costOf: costUah = () => null, savingAs = null, onCancelSaving, presetMethod = null, onSave, saveLabel = 'Відкласти', part = null, onChangePart, step = 'cart', onStep, onBeforePay = null, onTerminal, onPaying }) {
  const cartCustomer = useCartCustomer(network, customerDraft)
  // часткова сплата (власник 2026-12-04): prepay — передоплата з вікна «Відкласти кошик» (сума там); final / next — стіл кошика з
  // передоплатою: склад і знижки — з чека передоплати, до сплати — залишок (або частина, «Внести ще…»); фіскалізація — як у передоплати
  const ordered = part && part.kind !== 'prepay' ? part : null
  const [partText, setPartText] = useState('')
  const shifts = useShifts()
  const fieldId = useId()
  const cash = useCashStatus(network.id, store.id, shifts)
  // закриті в ДПС каси не показуємо
  const registrars = registrarsHere(network, store.id, cash)
  const online = useServerOnline(cash)
  const myShift = myShiftOf(registrars, shifts, cash)
  // зміни ще немає — відкриється сама з першим чеком на цій касі
  const autoRegistrar = myShift ? null : autoOpenRegistrar(registrars, shifts, cash, { online })
  const saleRegistrarId = myShift?.registrarId ?? autoRegistrar?.id ?? null
  // галочки «Фіскалізувати чек» більше немає (власник 2026-12-12: «фискальный чек галочку удаляй она не нужна у нас для этого
  // тестовый режим есть!»): на робочій касі кожен чек — фіскальний, для перевірок — тестовий режим каси
  const saleMode = myShift?.mode ?? autoRegistrar?.mode ?? null
  // спосіб оплати: за замовчуванням не обрано; обрати можна лише з товарами й відкритою зміною (або зміною, що відкриється сама)
  const [method, setMethod] = useState(null)
  const [received, setReceived] = useState('')
  const canChoose = Boolean(saleRegistrarId) && lines.length > 0
  if (!canChoose && method !== null) {
    setMethod(null) // кошик спорожнів або зміну закрито — вибір скидається
    setReceived('')
  } else if (canChoose && method === null) {
    // з першим товаром — останній спосіб оплати на цьому пристрої (звичайний чек — одне «Оплатити»)
    const last = lastPayMethod()
    if (last) setMethod(last)
  }
  const chooseMethod = (value) => {
    setMethod(value)
    setReceived('')
    rememberPayMethod(value)
  }
  // спосіб оплати, обраний у вікні «Відкласти кошик» (передоплата / повністю) — одразу на «Оплаті»
  const [presetSeen, setPresetSeen] = useState(null)
  if (canChoose && presetMethod && presetMethod.key !== presetSeen) {
    setPresetSeen(presetMethod.key)
    chooseMethod(presetMethod.method)
  }
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState('')
  // банківський термінал каси: оплата, схвалена банком, але ще без чека — { amount, info }
  // стан термінала — прямо в панелі «Оплата», без вікна (власник 2026-12-05)
  const terminalPay = useTerminalPay({ inline: true, keep: 'sale' })
  // оплата йде (зміна відкривається, чек перевіряється) — у панелі лише очікування: 'shift' | 'quote'
  const [waiting, setWaiting] = useState(null)
  const panelBusy = terminalPay.active || waiting != null
  // шапка панелі ховає «‹ Назад», поки термінал працює чи йде оплата
  useEffect(() => {
    onTerminal?.(panelBusy)
    return () => onTerminal?.(false)
  }, [panelBusy]) // onTerminal — setState батька, не змінюється
  useEffect(() => {
    onPaying?.(paying)
    return () => onPaying?.(false)
  }, [paying]) // onPaying — так само
  // { amount, info, nonce }: nonce — мітка кошика, за який платили (аудит 2026-12-13). Чек проводимо з карткою лише ЦЬОГО кошика
  // (ownCard): кошик спорожнів і наповнився знову — це вже інший покупець, і чужа картка в його чек не йде (лишається кнопка
  // «Повернути … на картку»)
  const [paidCard, setPaidCard] = useState(null)
  const ownCard = paidCard && paidCard.nonce != null && paidCard.nonce === cartNonce ? paidCard : null
  // програма для Windows — термінал каси; телефон і браузер — термінал каси через комп’ютер у тій самій мережі
  // (lib/terminal-remote; термінала в локальній мережі немає — картка проходить без нього)
  const cashTerminal = saleRegistrarId ? (deviceTerminalFor(network, saleRegistrarId) ?? remoteTerminalFor(network, store)) : null
  // чек фіскальний — на робочій касі (ПРРО «робоча», не тестова й не вимкнена); лише тоді картка йде на термінал. Тестовий чек —
  // картка як заглушка: чек «Карткою» без термінала (власник 2026-12-05: «оплата на терминал только когда чек фискальный! если нет
  // то как заглушка»)
  const fiscalReceipt = saleMode === 'production' && isFiscalMode(saleMode)
  // старе замовлення, передоплату за яким прийняли без ДПС (до 2026-12-12), фіскальним чеком не доплатиш: чека передоплати в ДПС немає
  const oldNoFiscalOrder = Boolean(ordered?.order?.nofiscal)
  const terminal = fiscalReceipt ? cashTerminal : null
  // телефон: оплата пішла на термінал, а сторінку закрили чи зв’язок обірвався — якщо вона пройшла, чек без другого списання
  useEffect(() => {
    let alive = true
    recoverPending({ networkId: network.id, storeId: store.id }).then((found) => alive && found && setPaidCard((current) => current ?? found))
    return () => {
      alive = false
    }
  }, [network.id, store.id])
  const unknownPrice = lines.some((l) => l.price == null)
  // зміни ще немає — починаємо відкривати її вже зараз, щойно касир на «Оплаті»: поки він вибирає спосіб оплати й вводить
  // телефон, ДПС відкриває зміну, і «Оплатити» не чекає (або чекає менше)
  const preopenId = step === 'pay' && online && lines.length > 0 && !unknownPrice ? autoRegistrar?.id : null
  useEffect(() => {
    if (preopenId) openShiftOnce({ networkId: network.id, storeId: store.id, registrarId: preopenId })
  }, [preopenId, network.id, store.id])

  const round = (value) => Math.round(value * 100) / 100

  // Списання бонусів (знижка): лише знайдений покупець із бонусами; не більше залишку й суми
  // поле «Списати бонуси»: порожнє — нічого не списуємо; «Використати всі» — скільки можна
  const [bonusText, setBonusText] = useState('')
  const available = cartCustomer.customer?.bonus ?? 0
  // знижки на касі (позиції й чек) — спершу; бонусами — не більше залишку після них
  const afterDiscount = round(total - discount)
  const maxSpend = round(Math.min(available, afterDiscount))
  const canUseBonus =
    !part && canChoose && can(network, store.id, 'bonusSpend') && Boolean(cartCustomer.customer) && available > 0 && afterDiscount > 0
  const canCreateCustomer = can(network, store.id, 'customersCreate')
  if (!canUseBonus && bonusText !== '') setBonusText('') // покупця прибрали / кошик спорожнів
  const bonusNumber = bonusText.trim() === '' ? 0 : parseDecimal(bonusText.trim())
  const bonusValid = Number.isFinite(bonusNumber) && bonusNumber >= 0 && bonusNumber <= maxSpend
  const spend = canUseBonus && bonusValid ? round(bonusNumber) : 0
  // «Внести ще…»: сума внеску (порожньо — уся решта); сума ≥ решти — це вже остаточний розрахунок
  const partNumber = ordered?.kind === 'next' && partText.trim() !== '' ? round(parseDecimal(partText.trim())) : null
  const partKind = ordered ? (ordered.kind === 'next' && partNumber != null && partNumber > 0 && partNumber < ordered.left ? 'next' : 'final') : part?.kind ?? null
  const toPay = part?.kind === 'prepay' ? round(Math.min(part.amount, afterDiscount)) : ordered ? (partKind === 'next' ? partNumber : ordered.left) : round(afterDiscount - spend)
  // передоплата на всю суму — це вже повна оплата
  const prepayWhole = part?.kind === 'prepay' && part.amount >= afterDiscount
  // списали бонуси на всю суму — спосіб оплати не потрібен
  // (порожній кошик — як завжди: увесь низ видно, але недоступний, кнопка «Оплатити 0,00 ₴»)
  const needMethod = !((spend > 0 || discount > 0) && toPay === 0)
  // скільки бонусів нарахуємо (бонусна програма) — від суми, сплаченої грошима
  const program = bonusProgramOf(network)
  // той самий кошик — той самий чек, поки він не пройде (lib/pay-attempts): повтор після обриву не проводить другий чек;
  // ключ — який кошик (його мітка, lib/carts) і що продаємо (без способу оплати); тут же — схвалена банком картка без чека (не
  // губиться при зміні столу). Мітка — щоб наступний покупець з тим самим кошиком («1 кава») не отримав id минулого чека
  const payKey = attemptKey({
    k: cartNonce,
    n: network.id,
    s: store.id,
    l: lines.map((l) => [l.product.id, l.quantity, l.price, l.discount ?? 0, l.priceManual ? 1 : 0]),
    c: phoneDigits(customerDraft?.phone ?? ''),
    b: spend,
    p: part ? [partKind, toPay, part.savedCartId ?? null, ordered?.prepayReceiptId ?? null, ordered?.paid ?? 0] : null,
  })
  useEffect(() => {
    // і тоді, коли склад, знижку чи бонуси після оплати змінили: картка — за міткою кошика
    const saved = lines.length ? (cardFor(payKey) ?? cardOfCart(cartNonce)) : null
    if (saved) setPaidCard((current) => (current?.nonce === cartNonce ? current : { ...saved, nonce: cartNonce }))
  }, [payKey, lines.length, cartNonce])
  // кошик очистили, не оплативши, — спробу забуваємо (схвалену картку без чека — ні: lib/pay-attempts dropAttempt)
  const lastPayKey = useRef(null)
  useEffect(() => {
    if (lines.length) lastPayKey.current = payKey
    else if (lastPayKey.current) {
      dropAttempt(lastPayKey.current)
      lastPayKey.current = null
    }
  }, [payKey, lines.length])
  const willGet =
    (ordered ? Boolean(ordered.order.customerId) : cartCustomer.customer || (cartCustomer.isNew && canCreateCustomer)) && program.enabled ? bonusFor(program, toPay) : 0

  // Готівка від покупця: порожнє поле при «Готівці» = без решти (рівно сума)
  const cashText = received.trim()
  const cashNumber = cashText === '' ? null : parseDecimal(cashText)
  const cashValid = cashNumber == null || (Number.isFinite(cashNumber) && cashNumber >= 0)

  // готівка — до 10 коп. (закон; власник 2026-12-12, варіант D), карткою — точно (roundingOf(...).cash — завжди true)
  const cashOn = roundingOf(network).cash
  const cashDue = method === 'cash' ? roundCash(toPay, cashOn) : toPay
  const rounding = round(cashDue - toPay)
  let problem = ''
  let change = 0
  let cardPart = 0
  if (prepayWhole) problem = 'Передоплата на всю суму — це вже повна оплата. Змініть суму або оберіть «Повністю».'
  else if (ordered?.kind === 'next' && partNumber != null && !(partNumber > 0)) problem = 'Введіть суму внеску, наприклад: 500'
  else if (canUseBonus && !bonusValid) problem = `Списати можна від 0 до ${formatBonus(maxSpend)}`
  else if (!needMethod) problem = ''
  else if (!cashValid) problem = 'Введіть суму, наприклад: 500 або 250,50'
  else if (method === 'cash') {
    const given = cashNumber ?? cashDue
    if (given < cashDue) problem = `Недостатньо: бракує ${formatUah(round(cashDue - given))}`
    else change = round(given - cashDue)
  } else if (method === 'mixed') {
    if (cashNumber == null || cashNumber <= 0) problem = 'Введіть, скільки покупець дає готівкою'
    else if (cashNumber >= toPay) problem = 'Готівки вистачає на всю суму — оберіть «Готівка»'
    // готівкою — кратно 10 коп., решта до копійки — карткою
    else cardPart = round(toPay - roundCash(cashNumber, cashOn))
  }
  // каса на сервері: без інтернету чек не провести (у ДПС пише лише сервер EBox — тому чеки з різних пристроїв не конфліктують)
  if (!problem && lines.length > 0 && (myShift || autoRegistrar) && !online) problem = 'Немає інтернету — без зв’язку з EBox продавати не можна. Щойно зв’язок повернеться, продаж стане доступним.'
  const cardAmount = !needMethod ? 0 : method === 'card' ? toPay : method === 'mixed' ? cardPart : 0
  if (!problem && ownCard && Math.abs(ownCard.amount - cardAmount) > 0.001)
    problem = `Карткою вже сплачено ${formatUah(ownCard.amount)} — поверніть кошик і спосіб оплати як були, щоб провести чек, або поверніть гроші на картку.`
  if (!problem && !ordered && cartCustomer.digits.length > 0 && !cartCustomer.full) problem = 'Введіть номер телефону покупця повністю'
  else if (!problem && !ordered && cartCustomer.isNew && canCreateCustomer && !customerDraft.firstName.trim()) problem = 'Введіть ім’я нового покупця'

  const blocked = !canChoose || (needMethod && !method) || unknownPrice || paying || Boolean(problem)

  // позиції чека — одні й ті самі для перевірки перед карткою і для самого чека
  const receiptLines = () =>
    lines.map(({ product, quantity, price, listPrice, priceManual, discount: lineDiscount, roundOff, stamps }) => ({
      productId: product.id,
      name: product.name,
      sku: product.sku ?? '',
      code: product.code ?? '',
      quantity,
      unit: product.unit,
      price,
      // собівартість одиниці (₴, ціна закупівлі на момент продажу) — для «Прибутку» у звітах
      ...(costUah(product) != null ? { cost: Math.round(costUah(product) * 100) / 100 } : {}),
      // знижка позиції на касі (₴ на всю кількість): своя + частка знижки на чек
      ...(lineDiscount > 0 ? { discount: lineDiscount } : {}),
      // з неї — заокруглення ціни після знижки (правило мережі, не знижка касира)
      ...(roundOff > 0 ? { roundOff } : {}),
      // ціну ввели в кошику вручну (правило «Змінювати ціну товару в кошику»): listPrice — ціна з картки на цей момент
      ...(priceManual ? { priceManual: true, listPrice } : {}),
      // підакцизний: код УКТЗЕД (у чек ДПС) і марки акцизу, по одній на одиницю
      ...(exciseOf(product) ? { uktzed: uktzedDigits(product.uktzed) } : {}),
      ...(exciseOf(product)?.retail5 ? { excise: 5 } : {}),
      ...(stamps?.length ? { stamps } : {}),
    }))
  // згода сервера на ці ціни й знижки (перед терміналом) — чек з нею пройде, навіть якщо ціну тим часом змінили
  const quote = useRef(null)

  const pay = async () => {
    if (onBeforePay && !onBeforePay()) return
    try {
      await payNow()
    } finally {
      setWaiting(null)
    }
  }
  const payNow = async () => {
    const key = payKey
    if (oldNoFiscalOrder) {
      // ще до зміни й термінала: картку не списуємо
      setError('Передоплату за цим замовленням прийнято без ДПС — доплатити фіскальним чеком не можна. Поверніть передоплату й продайте заново.')
      return
    }
    setPaying(true)
    setError('')
    // очікування в панелі: з’явилось раз — лишається до кінця оплати (поля не блимають між кроками)
    const wait = setWaiting
    // порядок (рішення власника 2026-11-16): зміна закрита — СПЕРШУ відкриваємо її (не відкрилась — картку не списуємо),
    // ПОТІМ запит на термінал (картка / частина карткою), і в самому кінці — чек
    if (!myShift && autoRegistrar) {
      // та сама, що вже відкривається з «Оплати» (або нова); ще не відкрилась — «Відкриваємо зміну» в панелі
      const opening = openShiftOnce({ networkId: network.id, storeId: store.id, registrarId: autoRegistrar.id })
      if (!opening.settled) wait('shift')
      try {
        await opening.promise
      } catch (err) {
        setError(`Не вдалося відкрити зміну: ${err?.message || 'спробуйте ще раз.'}`)
        setPaying(false)
        return
      }
    }
    // термінал (якщо в каси він є): чек проводимо лише зі схваленою оплатою
    let card = ownCard && Math.abs(ownCard.amount - cardAmount) <= 0.001 ? ownCard.info : null
    // info: null — суму провели на терміналі вручну (чек тоді відмовили): вдруге на термінал не йдемо
    let manually = Boolean(ownCard && !ownCard.info && Math.abs(ownCard.amount - cardAmount) <= 0.001)
    // телефон: минула оплата обірвалась — спершу дізнатися, чи вона пройшла (другого списання не буде)
    const unfinished = isRemote(cashTerminal) && cardAmount > 0 && !card ? pendingPayment({ networkId: network.id, storeId: store.id }) : null
    if (unfinished) {
      // оплата іншого кошика: у цей чек не йде, лише кнопка «Повернути … на картку». Без мітки (почата до оновлення 2026-12-13) — як
      // раніше, за сумою: інакше той самий покупець заплатив би вдруге
      const foreign = unfinished.nonce != null && unfinished.nonce !== cartNonce
      const same = !foreign && Math.abs(unfinished.amount - cardAmount) <= 0.001
      const result = await terminalPay.run(cashTerminal, 'purchase', { amount: unfinished.amount, resumeId: unfinished.id, ref: { networkId: network.id, storeId: store.id } })
      if (!result) {
        setPaying(false)
        return
      }
      if (foreign) {
        // пройшла — пам’ятаємо для повернення; далі цей кошик оплачується як звичайно (новим списанням його суми)
        if (result === PAID_MANUALLY || result === NOT_PAID) clearPendingPayment()
        else setPaidCard({ amount: unfinished.amount, info: result, nonce: unfinished.nonce ?? null })
      } else if (result === PAID_MANUALLY) {
        clearPendingPayment()
        if (!same) {
          setError(`Минула оплата карткою — ${formatUah(unfinished.amount)}, а зараз до сплати ${formatUah(cardAmount)}. Проведіть її окремим чеком.`)
          setPaying(false)
          return
        }
        manually = true
      } else if (result !== NOT_PAID) {
        setPaidCard({ amount: unfinished.amount, info: result, nonce: unfinished.nonce ?? cartNonce })
        rememberCard(key, { amount: unfinished.amount, info: result })
        if (!same) {
          setPaying(false)
          return
        }
        card = result
      }
    }
    // ціни, знижки й залишок сервер звіряє ще з повним кошиком: відмову видно тут, а не після того, як покупець пішов
    if (!ordered && !card && !manually) {
      if (terminal && cardAmount > 0) wait('quote')
      try {
        quote.current = await quoteSale({ networkId: network.id, storeId: store.id, registrarId: saleRegistrarId, lines: receiptLines(), customerId: cartCustomer.customer?.id ?? null, bonusPay: spend, savedCartId })
      } catch (err) {
        // чек не пройде — картку не чіпаємо; свіжі ціни вже підтягуються
        setError(err?.message || 'Не вдалося перевірити чек. Спробуйте ще раз.')
        setPaying(false)
        return
      }
    }
    if (terminal && cardAmount > 0 && !card && !manually) {
      const result = await terminalPay.run(terminal, 'purchase', { amount: cardAmount, ref: { networkId: network.id, storeId: store.id, nonce: cartNonce } })
      if (!result) {
        setPaying(false)
        return
      }
      // термінал не на зв’язку (касир провів суму на ньому вручну) або його немає в мережі — чек без даних картки
      if (result !== PAID_MANUALLY) {
        card = result
        setPaidCard({ amount: cardAmount, info: card, nonce: cartNonce })
        rememberCard(key, { amount: cardAmount, info: card })
      }
    }
    try {
      // новий покупець — створюємо перед оплатою (бонуси за чек — уже йому)
      const customerId = ordered
        ? ordered.order.customerId
        : cartCustomer.customer
        ? cartCustomer.customer.id
        : cartCustomer.isNew && canCreateCustomer
          ? createCustomer(network.id, customerDraft, store.id).id
          : null
      const { receipt, needs } = saleDraft({
        attempt: attemptFor(key),
        customerId,
        networkId: network.id,
        storeId: store.id,
        registrarId: saleRegistrarId,
        method: needMethod ? method : 'bonus',
        cash: !needMethod || method === 'card' ? null : (cashNumber ?? cashDue),
        bonusPay: spend,
        card,
        savedCartId,
        lines: receiptLines(),
        // продавець столу (lib/sellers): чек — від його імені
        sellerId,
        ...(part
          ? {
              part: {
                kind: partKind,
                amount: toPay,
                paid: ordered ? ordered.paid : 0,
                savedCartId: part.savedCartId,
                ...(ordered ? { order: ordered.order, prepayReceiptId: ordered.prepayReceiptId, prepayNum: ordered.prepayNum } : {}),
              },
            }
          : {}),
      })
      // схвалена картка — і в спробі цього кошика: відмовлять у чеку — товар повернеться в кошик разом з нею
      const held = receipt.payments.card > 0 && (card || manually) ? { amount: receipt.payments.card, info: card } : null
      if (held) rememberCard(key, held)
      // номер, введений у кошику, — для е-чека SMS (навіть якщо покупця не створено)
      onSold({ receipt, needs, quote: quote.current, card: held, key, registrarId: saleRegistrarId, phone: phoneDigits(customerDraft?.phone) })
      // id спроби лишається, поки чек не готовий (його закриє lib/receipt-jobs)
      lastPayKey.current = null
      setPartText('')
      setReceived('')
      setBonusText('')
      // оплата іншого кошика без чека (якщо є) — лишається для «Повернути … на картку»
      setPaidCard((current) => (current && current.nonce !== cartNonce ? current : null))
      if ((pendingPayment({ networkId: network.id, storeId: store.id })?.nonce ?? cartNonce) === cartNonce) clearPendingPayment()
      quote.current = null
    } catch (err) {
      const reason = err?.message || 'Не вдалося провести оплату. Спробуйте ще раз.'
      setError(
        card
          ? `Оплату карткою схвалено${card.rrn ? ` (RRN ${card.rrn})` : ''}, але чек не проведено: ${reason} Натисніть «Провести чек» ще раз — картку вдруге не списуватимемо.`
          : reason
      )
    } finally {
      setPaying(false)
    }
  }

  // схвалену оплату без чека повертаємо на картку (касир передумав продавати)
  const refundPaid = async () => {
    if (!paidCard || !cashTerminal) return
    setPaying(true)
    setError('')
    try {
      // гроші вже списано, чека немає — повертаємо на термінал (телефон: сервер звіряє з оплатою за RRN)
      const back = await terminalPay.run(cashTerminal, 'refund', { amount: paidCard.amount, rrn: paidCard.info?.rrn, ref: { purchaseRrn: paidCard.info?.rrn, networkId: network.id, storeId: store.id } })
      if (back) {
        setPaidCard(null)
        forgetCard(payKey)
        clearPendingPayment()
      }
    } finally {
      setPaying(false)
    }
  }


  // Кошик в одній панелі (власник 2026-12-04, варіант А: «разделить корзину на товар и оплату не очень идея»): під товарами —
  // «Разом», знижки, покупець, бонуси, «До сплати», спосіб оплати, «Отримано» · «Решта» в один ряд,
  // унизу «Відкласти» і «Оплатити». Швидких сум немає (власник: «без кнопок для готовых сумм»)
  // спосіб оплати, «Отримано» · «Решта», заокруглення, помилки — однаково для звичайного чека й часткової сплати
  const payFields = (
    <>
        {needMethod && (
        <Segmented
          label="Спосіб оплати"
          options={PAY_METHODS}
          value={method}
          disabled={!canChoose}
          onChange={chooseMethod}
        />
        )}

        {needMethod && (method === 'cash' || method === 'mixed') && (
          <div className="flex flex-col gap-2">
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={fieldId}>{method === 'cash' ? 'Отримано від покупця' : 'Готівкою'}</Label>
              <Input
                id={fieldId}
                value={received}
                onChange={(event) => setReceived(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder={method === 'cash' ? formatUah(cashDue) : '0,00'}
                aria-invalid={problem ? true : undefined}
                className="h-10 text-right tabular-nums"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !blocked) {
                    event.preventDefault()
                    pay()
                  }
                }}
              />
            </div>
            {/* поле — на всю ширину, під ним рядок: решта (готівка) або доплата карткою (змішана) (власник 2026-12-04) */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-muted-foreground">{method === 'cash' ? 'Решта' : 'Карткою'}</span>
              <span className="flex h-10 items-center text-xl font-bold tabular-nums">{problem ? '—' : formatUah(method === 'cash' ? change : cardPart)}</span>
            </div>
          </div>
        )}
  
        {/* готівка: заокруглення до 10 коп. → «До сплати» (лише якщо сума не кратна 10 коп.) */}
        {needMethod && method === 'cash' && rounding !== 0 && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">Заокруглення</span>
              <span className="text-sm font-medium tabular-nums">{rounding > 0 ? '+' : '−'}{formatUah(Math.abs(rounding))}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">До сплати готівкою</span>
              <span className="text-lg font-semibold tabular-nums">{formatUah(cashDue)}</span>
            </div>
          </>
        )}
  
        {problem && lines.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {paidCard && !paying && (
          <Button type="button" variant="secondary" className="self-start" onClick={refundPaid}>
            Повернути {formatUah(paidCard.amount)} на картку
          </Button>
        )}
    </>
  )

  // Кошик у дві сторінки (власник 2026-12-04: «корзина как раньше была разделена на 2 вкладки с товаром и оплата»):
  // «Кошик» — товари, «Разом», знижки, «До сплати», «Відкласти» і «Провести оплату →»; «Оплата» — на місці кошика: що в чеку
  // («Змінити» — назад), покупець, бонуси, передоплата, спосіб оплати, «Отримано» · «Решта», «Оплатити».
  // Швидких сум немає (власник: «без кнопок для готовых сумм»)
  // штучні — штуками, вагові й на метраж — одна позиція (не «1,75 од.» з кілограмів і штук разом)
  const pcs = lines.reduce((acc, l) => acc + (measured(l.product) ? 1 : l.quantity), 0)
  const row = (label, value, valueClass = 'text-sm font-semibold tabular-nums') => (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={valueClass}>{value}</span>
    </div>
  )
  const bigDue = (label, value) => (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-medium">{label}</span>
      <span className="text-2xl font-bold tracking-tight leading-none whitespace-nowrap tabular-nums">{formatUah(value)}</span>
    </div>
  )
  const toPayStep = (
    <Button type="button" disabled={!canChoose || unknownPrice} onClick={() => onStep?.('pay')} className="h-10 min-w-0 flex-1 text-base">
      {ordered ? (ordered.kind === 'next' ? 'Внести частину' : 'Доплатити') : part?.kind === 'prepay' ? 'Прийняти передоплату' : 'Провести оплату'}
      <ArrowRight aria-hidden="true" />
    </Button>
  )
  // «Оплата»: угорі — що в чеку, «Змінити» — назад до кошика
  const backToCart = (
    <button
      type="button"
      onClick={() => onStep?.('cart')}
      className="flex min-h-10 w-full items-center justify-between gap-3 rounded-ctl border border-gs-line px-3 py-2 text-left text-sm transition-colors outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue"
    >
      <span className="min-w-0 tabular-nums">
        {plural(lines.length, ['позиція', 'позиції', 'позицій'])} · {String(Math.round(pcs * 1000) / 1000).replace('.', ',')} од.
        <span className="text-muted-foreground">
          {' '}· {ordered ? `замовлення ${formatUah(ordered.order.total)}` : discount > 0.001 ? <>разом <span className="line-through">{formatUah(total)}</span> · знижка −{formatUah(discount)}</> : `разом ${formatUah(total)}`}
        </span>
      </span>
      <span className="shrink-0 font-medium underline underline-offset-4">Змінити</span>
    </button>
  )
  const willGetRow = willGet > 0 && row('Бонусів за чек', `+${formatBonus(willGet)}`, 'text-sm font-semibold text-gs-green-fg tabular-nums')

  // каса з терміналом: картку проводить термінал ПриватБанку — у панелі лише його стан, посередині; ні що в чеку, ні телефону,
  // ні способу оплати (власник 2026-12-05: «прямо в правой панели было ожидание терминала»; «не должно остаться элементов…»)
  if (terminalPay.active) return terminalPay.panel
  if (waiting) {
    const cardFlow = Boolean(terminal) && cardAmount > 0 && !ownCard
    // до термінала — сума на термінал; чек — уся сума
    const amount = !needMethod ? 0 : cardFlow ? cardAmount : method === 'cash' ? cashDue : toPay
    const view = {
      shift: { title: 'Відкриваємо зміну', text: `${isFiscalMode(saleMode) ? 'Податкова відкриває зміну' : 'Зміна відкривається'} — зазвичай кілька секунд. Потім ${cardFlow ? 'сума піде на термінал' : 'проведемо чек'}.` },
      quote: { title: 'Перевіряємо чек', text: 'Звіряємо ціни й знижки з EBox — потім сума піде на термінал.' },
    }[waiting]
    return <PayWaiting {...view} amount={amount} />
  }

  // «Відкласти кошик» з оплатою — низ тієї ж сторінки (власник 2026-12-04: «все на 1 странице»): клієнт, сума передоплати й
  // залишок — у формі вище; тут лише спосіб оплати, «Отримано» · «Решта» і одна кнопка: прийняти гроші й одразу відкласти
  if (step === 'save') {
    return (
      <>
        {part?.kind !== 'prepay' && bigDue('До сплати', toPay)}
        {willGetRow}
        {payFields}
        <div className="flex flex-col gap-3 pt-1">
          <Hint label="Оплатити й відкласти">
            <Button type="button" disabled={blocked} onClick={pay} className="h-10 w-full text-base">
              {paying && <Loader2 className="animate-spin" aria-hidden="true" />}
              {paying ? 'Проводимо…' : ownCard ? 'Провести чек' : part?.kind === 'prepay' ? `Прийняти передоплату${toPay > 0 ? ` ${formatUah(method === 'cash' ? cashDue : toPay)}` : ''} і відкласти` : `Оплатити ${formatUah(method === 'cash' ? cashDue : toPay)} і відкласти`}
            </Button>
          </Hint>
        </div>
      </>
    )
  }

  // кошик з передоплатою (стіл відкладеного кошика): сума замовлення, внесено, до сплати
  if (ordered) {
    const paidLabel = `Внесено${ordered.prepayNumber ? ` · чек №${ordered.prepayNumber}` : ''}`
    const orderRows = (
      <>
        {row('Сума замовлення', formatUah(ordered.order.total), 'text-lg font-semibold tabular-nums')}
        {row(paidLabel, `−${formatUah(ordered.paid)}`, 'text-sm font-semibold text-gs-green-fg tabular-nums')}
      </>
    )
    if (step !== 'pay') {
      return (
        <>
          {orderRows}
          {bigDue(ordered.kind === 'next' ? 'Залишок' : 'До сплати', ordered.left)}
          <div className="flex gap-3">{toPayStep}</div>
        </>
      )
    }
    return (
      <>
        {backToCart}
        {orderRows}
        {ordered.kind === 'next' ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${fieldId}-part`}>Сума внеску</Label>
              <AddonField>
                <AddonInput
                  id={`${fieldId}-part`}
                  value={partText}
                  onChange={(event) => setPartText(event.target.value)}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={formatUah(ordered.left).replace(/\s*₴$/, '')}
                  className="tabular-nums"
                />
                <AddonText>₴</AddonText>
              </AddonField>
            </div>
            <div className="flex min-w-24 flex-col items-end gap-2">
              <span className="text-sm whitespace-nowrap text-muted-foreground">Лишиться</span>
              <span className="flex h-10 items-center text-lg font-bold tabular-nums">{formatUah(partKind === 'next' ? round(ordered.left - toPay) : 0)}</span>
            </div>
          </div>
        ) : null}
        {bigDue(partKind === 'next' ? 'Внести зараз' : 'До сплати', toPay ?? 0)}
        {willGetRow}
        {payFields}
        <div className="mt-auto flex flex-col gap-3 pt-1">
          <Hint label={partKind === 'next' ? 'Внести' : 'Доплатити й видати'}>
            <Button type="button" disabled={blocked} onClick={pay} className="h-10 w-full text-base">
              {paying && <Loader2 className="animate-spin" aria-hidden="true" />}
              {paying ? 'Проводимо…' : ownCard ? 'Провести чек' : partKind === 'next' ? `Внести ${formatUah(method === 'cash' ? cashDue : toPay)}` : `Доплатити ${formatUah(method === 'cash' ? cashDue : toPay)} і видати`}
            </Button>
          </Hint>
        </div>
      </>
    )
  }

  // кошик «після оплати відкладеться» (оплата повністю чи передоплата з вікна «Відкласти кошик»)
  const savingRow = savingAs && (
    <p className="flex items-center justify-between gap-2 text-sm">
      <span className="min-w-0 break-words">{part?.kind === 'prepay' ? 'Після передоплати' : 'Після оплати'} кошик відкладеться: «{savingAs}»</span>
      <Button type="button" variant="link" className="shrink-0" onClick={onCancelSaving}>
        Не відкладати
      </Button>
    </p>
  )

  // Сторінка «Кошик»: під товарами — «Разом», знижки, «До сплати», «Відкласти» і «Провести оплату →»
  if (step !== 'pay') {
    return (
      <>
        {/* «Разом» і сума — в один рівень по центру, сума менша (власник 2026-12-04) */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">Разом</span>
          <span className={cn('whitespace-nowrap tabular-nums', discount > 0 ? 'text-lg font-semibold text-muted-foreground line-through' : 'text-2xl font-bold tracking-tight leading-none')}>
            {formatUah(total)}
          </span>
        </div>
        {/* знижки окремими рядками: акції, знижка покупця, «Знижка на чек» (рядок-кнопка; право «Давати знижку») */}
        {promoDiscount > 0 && row('Акції', `−${formatUah(promoDiscount)}`, 'text-sm font-semibold text-gs-green-fg tabular-nums')}
        {buyerDiscount > 0 && row(`Знижка покупця · ${String(buyerPct).replace('.', ',')}%`, `−${formatUah(buyerDiscount)}`, 'text-sm font-semibold text-gs-green-fg tabular-nums')}
        {onReceiptDiscount && canChoose ? (
          // «Знижка на чек» — кнопка на всю ширину колонки (власник 2026-12-04: «придумай красиво в стиле сайта»; «отступы кнопки и
          // размеры соблюдай» — звичайна secondary 40px зі своїми відступами, у межах колонки): зелений значок % і назва ліворуч,
          // праворуч сума знижки зеленим або «Додати ›»
          <Button variant="secondary" type="button" aria-haspopup="dialog" onClick={onReceiptDiscount} className="w-full">
            <BadgePercent aria-hidden="true" className="text-gs-green-fg" />
            <span className="min-w-0 flex-1 truncate text-left">
              Знижка на чек
              {receiptDiscount?.type === 'percent' && <span className="font-normal text-muted-foreground"> · {String(receiptDiscount.value).replace('.', ',')}%</span>}
            </span>
            {discount - buyerDiscount - promoDiscount > 0.001 ? (
              <span className="tabular-nums text-gs-green-fg">−{formatUah(Math.round((discount - buyerDiscount - promoDiscount) * 100) / 100)}</span>
            ) : (
              <>
                <span className="font-normal text-muted-foreground">Додати</span>
                <ChevronRight aria-hidden="true" className="text-muted-foreground" />
              </>
            )}
          </Button>
        ) : (
          discount - buyerDiscount - promoDiscount > 0.001 &&
          row('Знижка', `−${formatUah(Math.round((discount - buyerDiscount - promoDiscount) * 100) / 100)}`, 'text-sm font-semibold text-gs-green-fg tabular-nums')
        )}
        {discount > 0 && bigDue('До сплати', afterDiscount)}
        {part?.kind === 'prepay' && row('Передоплата зараз', formatUah(toPay))}
        {savingRow}
        {/* «Відкласти» — поруч з «Провести оплату» (і в меню ⋯): назва, телефон клієнта, оплата — без оплати, передоплата чи повністю */}
        <div className="flex gap-3">
          {onSave && !savingAs && !ownCard && (
            <Button type="button" variant="outline" size="lg" disabled={!canChoose || paying} aria-haspopup="dialog" onClick={onSave}>
              <Archive aria-hidden="true" />
              {saveLabel}
            </Button>
          )}
          {toPayStep}
        </div>
      </>
    )
  }

  // Сторінка «Оплата»
  return (
    <>
      {backToCart}

      {/* Покупець: «Номер телефону» (одне поле, видно завжди — рішення власника) → картка покупця або поля нового */}
      {can(network, store.id, 'customersView') && (
        <CustomerField
          network={network}
          draft={customerDraft}
          onChange={onCustomerChange}
          disabled={!canChoose}
          canCreate={canCreateCustomer}
        />
      )}

      {/* Списання бонусів: «Списати бонуси» → «Використати всі» праворуч; під ними поле (₴) */}
      {canUseBonus && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${fieldId}-bonus`}>Списати бонуси</Label>
            <Button variant="link"
              type="button"
              onClick={() => setBonusText(String(maxSpend).replace('.', ','))}
            >
              Використати всі
            </Button>
          </div>
          <AddonField>
            <AddonInput
              id={`${fieldId}-bonus`}
              value={bonusText}
              onChange={(event) => setBonusText(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0,00"
              aria-invalid={!bonusValid ? true : undefined}
              className="tabular-nums"
            />
            <AddonText>₴</AddonText>
          </AddonField>
        </div>
      )}
      {/* передоплата («Відкласти кошик» → «Передоплата»): частина зараз і залишок при видачі */}
      {part?.kind === 'prepay' ? (
        <section className="flex flex-col gap-2 rounded-md border border-gs-line p-3" aria-label="Передоплата">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">
              Передоплата{afterDiscount > 0 ? ` · ${Math.round((part.amount / afterDiscount) * 100)} %` : ''}
            </span>
            <Button type="button" variant="link" className="shrink-0" aria-haspopup="dialog" onClick={onChangePart}>
              Змінити
            </Button>
          </div>
          {row('Залишок при видачі', formatUah(Math.max(0, round(afterDiscount - part.amount))))}
          {bigDue('До сплати зараз', toPay)}
        </section>
      ) : (
        bigDue('До сплати', toPay)
      )}
      {willGetRow}

      {payFields}

      <div className="mt-auto flex flex-col gap-3 pt-1">
        {savingRow}
        <Hint label={needMethod ? 'Оплатити' : 'Провести'}>
          <Button type="button" disabled={blocked} onClick={pay} className="h-10 w-full text-base">
            {paying && <Loader2 className="animate-spin" aria-hidden="true" />}
            {paying ? 'Проводимо…' : ownCard ? 'Провести чек' : part?.kind === 'prepay' ? `Прийняти передоплату ${formatUah(method === 'cash' ? cashDue : toPay)}` : needMethod ? `Оплатити${savingAs ? ' й відкласти' : ''} ${formatUah(method === 'cash' ? cashDue : toPay)}` : savingAs ? 'Провести й відкласти' : 'Провести'}
          </Button>
        </Hint>
      </div>
    </>
  )
}
