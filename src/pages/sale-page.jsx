import { PageHeader } from '@/components/page'
import { useEffect, useId, useMemo, useState } from 'react'
import { useShownRows } from '@/hooks/use-shown-rows'
import { ProductPhoto } from '@/components/product-photo'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { productMatchesCode } from '@/lib/barcode'
import {
  BadgePercent,
  Banknote,
  Coins,
  CreditCard,
  Loader2,
  Check,
  PackageOpen,
  Plus,
  Printer,
  Receipt,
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
import { getPrinterSettings, savePrinterSettings } from '@/lib/printers'
import { printDocument } from '@/lib/receipt-print'
import { showNotice } from '@/lib/notices'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Label } from '@/components/ui/label'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { NotFound } from '@/components/not-found'
import { Segmented } from '@/components/segmented'
import { ConfirmDialog } from '@/components/networks/cash-registers'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { CustomerField, formatBonus, useCartCustomer } from '@/components/store/customer-field'
import { useCart, useCartDesks } from '@/hooks/use-cart'
import { clearCart, setActiveDesk, setCartCustomer, setCartDiscount, setCartLines } from '@/lib/carts'
import { allocateDiscounts, customerPart, groupsOf, groupTree, lineCap, memberLimitOf, withDescendants } from '@/lib/discounts'
import { DiscountDialog } from '@/components/store/discount-dialog'
import { ReceiptDialog } from '@/components/store/receipt-dialog'
import { ShiftBar } from '@/components/store/shift-bar'
import { ReturnDialog } from '@/components/store/return-dialog'
import { SearchField } from '@/components/store/store-header'
import { useAuth } from '@/hooks/use-auth'
import { useKep } from '@/hooks/use-kep'
import { useWideScreen } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { useNetworkProducts } from '@/hooks/use-products'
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
import { createCustomer, customerDiscountOf, findCustomer, phoneDigits } from '@/lib/customers'
import { useCustomers } from '@/hooks/use-customers'
import { can, canSellIn } from '@/lib/networks'
import { matchesProduct } from '@/lib/product-search'
import { playScanSignal } from '@/lib/scan-sound'
import { stockAt, UNITS } from '@/lib/products'
import { receiptPlace, terminalOf, unitOfStore } from '@/lib/prro'
import { terminalForSale } from '@/lib/terminal'
import { PAID_MANUALLY, useTerminalPay } from '@/components/store/terminal-pay'
import { productsPath, storePath } from '@/lib/routes'
import { isShiftHere, networkEvents, openShift, payReceipt, roundCash } from '@/lib/shifts'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { autoOpenRegistrar, isMyShift, isServerShift, useCashStatus, useServerOnline } from '@/lib/cash'
import { thisDevice } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TABLE_FRAME } from '@/components/table-frame'
import { Pill, PillRow } from '@/components/pill'
import { VariantPicker } from '@/components/store/variant-picker'
import { collapseVariants, optionLabel, range, variantGroups } from '@/lib/variants'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * «Каса» — окрема сторінка магазину: товари (лише перегляд) — натиснули на товар,
 * і він у кошику праворуч (кошик на всю висоту сторінки). Поки зміну не відкрито, кошик ПОРОЖНІЙ — по центру
 * «Відкрити зміну» (додавати товар не можна); відкрили — у шапці кошика кнопка «● Зміна №…» з меню (касові
 * операції, закриття), далі столи → товари → разом і оплата.
 * На телефоні кошик виїжджає справа з нижньої смуги «Кошик · N · сума».
 */
export function SalePage() {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.stores.find((s) => s.id === itemId)
  const products = useNetworkProducts(networkId)
  const rates = useRates()
  const wide = useWideScreen()
  const [query, setQuery] = useState('')
  // група товарів («пігулки» над списком): null — усі; id — група разом із підгрупами
  const [groupId, setGroupId] = useState(null)
  // кошик — профілю (не пристрою): наповнили на ПК — на телефоні той самий, одразу (lib/carts.js)
  const cartState = useCart(itemId)
  // робочі столи (3 кошики — кілька покупців разом): вибраний стіл і скільки на кожному
  const desks = useCartDesks(itemId)
  const cart = cartState.lines // [{ productId, quantity }]
  const setCart = (next) => setCartLines(itemId, next)
  const [cartOpen, setCartOpen] = useState(false)
  // проведений чек: після оплати — у кошику (рішення власника 2026-11-17: без вікна, решта великим), вікно — за «Відкрити чек»
  const [lastSale, setLastSale] = useState(null) // { receipt, place }
  const [receiptDoc, setReceiptDoc] = useState(null)

  const [receiptOpen, setReceiptOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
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
  const shiftHistory = useShiftHistory()
  const key = useKep()
  const { currentUser } = useAuth()
  // покупець у кошику: телефон (+38), для нового — ім’я (теж у кошику профілю)
  const customerDraft = cartState.customer
  const setCustomerDraft = (next) => setCartCustomer(itemId, next)

  useEffect(() => {
    if (store) document.title = `Каса · ${store.name} — EBox`
  }, [store])

  const trimmed = query.trim()
  const groupList = useMemo(() => groupsOf(network), [network])
  const activeGroup = groupId && groupList.some((g) => g.id === groupId) ? groupId : null
  const filtered = useMemo(() => {
    const ids = activeGroup ? withDescendants(groupList, activeGroup) : null
    return products.filter((p) => (!ids || ids.has(p.groupId)) && matchesProduct(p, trimmed))
  }, [products, trimmed, groupList, activeGroup])
  // варіанти товару (lib/variants): у списку — одним рядком / плиткою, вибір — у вікні (VariantPicker);
  // пошук знайшов лише один варіант товару (напр. за артикулом) — він сам, додається одразу
  const vGroups = useMemo(() => variantGroups(products), [products])
  const items = useMemo(() => collapseVariants(filtered, vGroups, { single: Boolean(trimmed) }), [filtered, vGroups, trimmed])
  const [pickerFor, setPickerFor] = useState(null)

  const cash = useCashStatus(network?.id, store?.id, shifts)
  const serverOnline = useServerOnline(cash)
  const customers = useCustomers()
  if (!network || !store) return <NotFound title="Магазин не знайдено" />
  // продавати можуть власник і учасники з позначкою «Каса» в цьому магазині
  if (!canSellIn(network, store.id)) return <Navigate to={storePath(network.id, store.id)} replace />

  // продавати можна лише з моєю відкритою зміною на цьому пристрої (і ключем КЕП); до того кошик порожній —
  // по центру лише «Відкрити зміну» (ShiftBar layout="center")
  const registrars = (unitOfStore(network, store.id)?.registrars ?? []).filter((r) => !r.closed)
  // моя зміна: серверна — касир зміни = мій касир (з будь-якого пристрою, ключ касира — на сервері);
  // стара (каса на пристрої) — відкрита мною на цьому пристрої й ключ КЕП тут
  // без зв’язку із сервером EBox кошик блокується, як без відкритої зміни (позиції лишаються — з’являться, щойно зв’язок повернеться)
  const selling = registrars.some((r) => {
    const s = shifts[r.id]
    if (isServerShift(s)) return serverOnline && isMyShift(s, { cashierId: cash.cashier?.cashierId, mineIds: cash.mineIds }) && Boolean(cash.cashier?.hasKey)
    return Boolean(key) && s?.openedBy === currentUser?.id && isShiftHere(s)
  }) ||
    // зміни ще немає — вона відкриється сама з першим чеком (lib/cash autoOpenRegistrar): кошик працює одразу
    Boolean(autoOpenRegistrar(registrars, shifts, cash, { online: serverOnline, userId: currentUser?.id, deviceId: thisDevice().id, legacyHere: isShiftHere }))

  const currencies = network.currencies ?? []
  const rounding = roundingOf(network)
  /** Ціна продажу в гривнях (за курсом, заокруглена за налаштуванням мережі) або null, якщо курсу немає. */
  const priceUah = (product) =>
    product.saleCurrency && product.saleCurrency !== BASE_CURRENCY
      ? roundPrice(toUah(product.salePrice, resolveRate(currencies, product.saleCurrency, rates)), rounding)
      : Number(product.salePrice ?? 0)

  // Знижки (lib/discounts): право «Давати знижку», особистий максимум, правила товару / групи / мережі
  const canDiscount = can(network, store.id, 'discount')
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
  // товар за id і кількість у кошику — один прохід, а не пошук по всьому каталогу на кожну позицію й кожен рядок списку
  const productById = new Map(products.map((p) => [p.id, p]))
  const cartQty = new Map(cart.map((l) => [l.productId, l.quantity]))
  const rawLines = cart
    .map((line) => {
      const product = productById.get(line.productId)
      if (!product) return null
      const price = priceUah(product)
      const limit = lineCap({ network, product, price: price ?? 0, quantity: line.quantity, cost: costUah(product), memberLimit, groups })
      const buyer = price != null ? customerPart(limit.gross, buyerPct) : 0
      // знижка касира — лише в межах, що лишились після знижки покупця
      const cap = canDiscount && price != null ? Math.max(0, Math.round((limit.cap - buyer) * 100) / 100) : 0
      return { ...line, product, price, entry: line.discount ?? null, gross: limit.gross, buyer, cap, blocked: limit.blocked }
    })
    .filter(Boolean)
  const discountItems = rawLines.map((l) => ({ gross: Math.round((l.gross - l.buyer) * 100) / 100, cap: l.cap, discount: l.entry }))
  const alloc = allocateDiscounts(discountItems, cartState.discount)
  // discount — уся знижка позиції (покупця + своя + її частка знижки на чек), ₴
  const lines = rawLines.map((l, i) => ({ ...l, discount: Math.round((l.buyer + alloc.lines[i].total) * 100) / 100, own: alloc.lines[i].own }))
  const total = Math.round(lines.reduce((acc, l) => acc + (l.price ?? 0) * l.quantity, 0) * 100) / 100
  const buyerTotal = Math.round(rawLines.reduce((acc, l) => acc + l.buyer, 0) * 100) / 100
  const discountTotal = Math.round((alloc.manual + buyerTotal) * 100) / 100
  const count = lines.reduce((acc, l) => acc + l.quantity, 0)
  const setLineDiscount = (productId, entry) =>
    setCart((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l
        const { discount: _old, ...rest } = l
        return entry ? { ...rest, discount: entry } : rest
      })
    )
  // почали наступний чек — попередній з кошика зникає
  if (lastSale && lines.length > 0) setLastSale(null)
  const discountLine = discountFor && discountFor !== 'receipt' ? lines.find((l) => l.product.id === discountFor) : null

  // У кошику — не більше, ніж є в цьому магазині
  const available = (productId) => stockAt(productById.get(productId), store.id)
  const add = (productId) => {
    if (!selling) return
    const have = cartQty.get(productId) ?? 0
    if (have + 1 > available(productId)) return
    setCart((prev) =>
      prev.some((l) => l.productId === productId)
        ? prev.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + 1 } : l))
        : [...prev, { productId, quantity: 1 }]
    )
  }
  // кілька штук одразу (вікно вибору варіанту) — не більше, ніж є тут понад кошик
  const addMany = (productId, quantity) => {
    if (!selling) return
    const room = available(productId) - (cartQty.get(productId) ?? 0)
    const n = Math.min(quantity, room)
    if (n <= 0) return
    setCart((prev) =>
      prev.some((l) => l.productId === productId)
        ? prev.map((l) => (l.productId === productId ? { ...l, quantity: l.quantity + n } : l))
        : [...prev, { productId, quantity: n }]
    )
  }
  const setQuantity = (productId, quantity) =>
    setCart((prev) =>
      quantity <= 0
        ? prev.filter((l) => l.productId !== productId)
        : prev.map((l) =>
            l.productId === productId
              ? { ...l, quantity: Math.min(quantity, available(productId)) }
              : l
          )
    )

  const inCart = (id) => cartQty.get(id) ?? 0

  /**
   * Сканер штрихкодів (або Enter у пошуку): точний збіг артикулу чи коду — товар у кошик, пошук
   * очищається; не знайдено або більше немає в наявності — низький сигнал (див. «Звук»).
   */
  const addByCode = (raw, { camera = false } = {}) => {
    const code = String(raw ?? '').trim()
    if (!code) return
    const product = products.find((p) => productMatchesCode(p, code))
    if (!selling || !product || inCart(product.id) + 1 > available(product.id)) {
      playScanSignal('notFound')
      setQuery(code) // видно, що відскановано
      return
    }
    add(product.id)
    setQuery('')
    // сканер камерою ще й коротко пищить, коли товар знайдено (ручний сканер пищить сам)
    if (camera) playScanSignal('found')
  }
  // Enter у пошуку: точний збіг коду / артикулу — одразу в кошик; схоже на штрихкод (лише цифри, від 6) — як скан
  // (не знайдено — сигнал); інакше — просто пошук за набраним, без сигналу
  const onScan = (text) => {
    if (products.some((p) => productMatchesCode(p, text)) || /^[0-9]{6,}$/.test(text)) addByCode(text)
  }
  // товарів ще немає — кнопка на сторінку «Товари» (там додати вручну чи з Excel)
  const emptyAction = can(network, store.id, 'productsAdd') && (
    <Button type="button" asChild>
      <Link to={productsPath(network.id, store.id)}>
        <Plus aria-hidden="true" />
        Додати товари
      </Link>
    </Button>
  )
  const cartContent =
    lines.length === 0 && lastSale ? (
      <LastSale
        sale={lastSale}
        onOpen={() => {
          setReceiptDoc({ doc: { kind: 'receipt', receipt: lastSale.receipt }, place: lastSale.place })
          setReceiptOpen(true)
        }}
      />
    ) : (
    <>
      <CartLines
        lines={lines}
        currencies={currencies}
        storeId={store.id}
        onQuantity={setQuantity}
        canRemove={can(network, store.id, 'cartRemove')}
        canDiscount={canDiscount}
        onDiscount={(productId) => setDiscountFor(productId)}
      />
    </>
    )
  const cartFooter = (
    <CartFooter
      // інший стіл — свої «Списати бонуси» / «Отримано» (поля оплати — з нуля)
      key={desks.active}
      network={network}
      store={store}
      lines={lines}
      total={total}
      discount={discountTotal}
      buyerDiscount={buyerTotal}
      buyerPct={buyerPct}
      receiptDiscount={cartState.discount}
      // знижка на чек: є право і хоч одна позиція, де ще можна (або вже задано — щоб прибрати)
      onReceiptDiscount={canDiscount && (alloc.room > 0 || cartState.discount) ? () => setDiscountFor('receipt') : null}
      customerDraft={customerDraft}
      onCustomerChange={(patch) => setCustomerDraft((current) => ({ ...current, ...patch }))}
      costOf={costUah}
      onPaid={(receipt, registrarId) => {
        clearCart(store.id)
        const place = receiptPlace(network, store.id, registrarId)
        setLastSale({ receipt, place })
        // «Друкувати одразу» — чек на принтер без вікна
        if (getPrinterSettings().receiptOnSale) {
          printDocument({ kind: 'receipt', receipt }, place).catch((err) =>
            showNotice({ title: 'Чек не надруковано', text: err?.message || 'Перевірте принтер і натисніть «Друкувати».' })
          )
        }
      }}
    />
  )
  const productsArea = (
    <>
      <PageHeader title="Каса" description={store.name} />
      {/* Пошук → «Повернення» праворуч (правило «Оформлювати повернення»; чек — з будь-якого магазину мережі);
          зміна — у кошику (відкрити — по центру кошика, кнопка відкритої зміни — у його шапці) */}
      <div className={cn('flex items-center', wide ? 'flex-wrap gap-2' : 'gap-2')}>
        <SearchField
          value={query}
          onChange={setQuery}
          onEnter={onScan}
          // 1 скан (ручний сканер або камера) = +1 у кошик; поле після скану порожнє
          onScan={(code, { source }) => addByCode(code, { camera: source === 'camera' })}
          // телефон і планшет (плитки) — на всю ширину, як сітка товарів; ПК (таблиця) — до 384px
          className={wide ? 'flex min-w-64 flex-1 items-center gap-2' : 'flex min-w-0 flex-1 items-center gap-2'}
        />
        {/* лише з відкритою зміною (є каса, зміна моя, ключ КЕП) — інакше повертати нема де */}
        {/* видно завжди (правило «Оформлювати повернення»); без каси чи відкритої зміни — недоступна, причина в підказці */}
        {can(network, store.id, 'refund') && (
          <Hint label={selling ? null : registrars.length === 0 ? 'У магазині немає каси — повернення неможливе' : 'Відкрийте зміну, щоб зробити повернення'}>
            <span tabIndex={selling ? undefined : 0} className="rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring lg:ml-auto">
              {/* телефон і планшет — лише значок поруч із пошуком (місце під товари) */}
              <Button type="button" size={wide ? 'lg' : 'icon-lg'} variant="secondary" aria-haspopup="dialog" aria-label="Повернення" disabled={!selling} onClick={() => setReturning(true)}>
                <Undo2 aria-hidden="true" />
                {wide && 'Повернення'}
              </Button>
            </span>
          </Hint>
        )}
      </div>
      <GroupPills groups={groupList} products={products} value={activeGroup} onChange={setGroupId} />
      <p role="status" className="sr-only">
        {trimmed || activeGroup ? `Знайдено: ${filtered.length} з ${products.length}` : ''}
      </p>
      {!wide && (
        <SaleTiles products={items} total={products.length} store={store} priceUah={priceUah} inCart={inCart} onAdd={add} onPick={setPickerFor} canAdd={selling} emptyAction={emptyAction} />
      )}
      {wide && (
        <SaleList
          products={items}
          onPick={setPickerFor}
          total={products.length}
          store={store}
          currencies={currencies}
          priceUah={priceUah}
          inCart={inCart}
          onAdd={add}
          canAdd={selling}
          emptyAction={emptyAction}
          // стовпці, де в жодного товару немає значення, — не показуємо (лише прочерки)
          showSku={products.length === 0 || products.some((p) => p.sku)}
          showCode={products.length === 0 || products.some((p) => p.code)}
        />
      )}
    </>
  )

  // Окрема сторінка-каса. ПК: товари ліворуч, кошик праворуч на всю висоту вікна.
  // Телефон: товари на всю ширину, кошик — на весь екран з нижньої смуги.
  return (
    <StoreLayout
      hasPanel
      panel={
        <SidePanel
          open={wide || cartOpen}
          onOpenChange={setCartOpen}
          title="Кошик"
          closable={false}
          // робочі столи: «Стіл 1 · 3» — скільки одиниць товару на столі; праворуч — «Очистити кошик» (стіл, що відкритий)
          subheader={
            selling && (
            <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
            <Segmented
              label="Робочий стіл"
              options={desks.desks.map(({ desk, count: n }) => ({
                value: desk,
                label: n > 0 ? `Стіл ${desk} · ${amount.format(n)}` : `Стіл ${desk}`,
              }))}
              value={desks.active}
              onChange={(desk) => setActiveDesk(store.id, desk)}
            />
            </div>
              {/* кошик не порожній — «Очистити» (іконка 40px), з підтвердженням (правило «Прибирати товар з кошика») */}
              {selling && lines.length > 0 && can(network, store.id, 'cartRemove') && (
                <Hint label="Очистити кошик">
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  aria-haspopup="dialog"
                  aria-label="Очистити кошик"
                  onClick={() => setClearing(true)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
                </Hint>
              )}
            </div>
            )
          }
          actions={
            <>
              {/* стан термінала й кнопка відкритої зміни з меню (касові операції, закриття); вікна Z-звіту живуть тут завжди */}
              <ShiftBar network={network} store={store} layout="header" />
            </>
          }
          footer={selling ? cartFooter : undefined}
        >
          {selling ? (
            <>
              {/* офлайн режим каси (ДПС недоступна) — над товарами */}
              <ShiftBar network={network} store={store} layout="status" />
              {cartContent}
            </>
          ) : (
            <ShiftBar network={network} store={store} layout="center" />
          )}
        </SidePanel>
      }
    >
      {productsArea}
      <VariantPicker
        group={pickerFor ? vGroups.get(pickerFor) : null}
        open={Boolean(pickerFor && vGroups.get(pickerFor))}
        onOpenChange={(open) => !open && setPickerFor(null)}
        storeId={store.id}
        priceUah={priceUah}
        inCart={inCart}
        canAdd={selling}
        onAdd={addMany}
      />
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Очистити кошик?"
        description={`Товарів: ${amount.format(count)} · разом ${formatUah(Math.round((total - discountTotal) * 100) / 100)}`}
        confirmLabel="Очистити"
        onConfirm={() => clearCart(store.id)}
      />
      <DiscountDialog
        open={Boolean(discountFor) && (discountFor === 'receipt' || Boolean(discountLine))}
        onOpenChange={(open) => !open && setDiscountFor(null)}
        title={discountLine ? `Знижка на «${discountLine.product.name}»` : 'Знижка на чек'}
        base={discountLine ? discountLine.gross : Math.round((total - lines.reduce((a, l) => a + l.own, 0)) * 100) / 100}
        max={discountLine ? discountLine.cap : alloc.room}
        current={discountLine ? discountLine.entry : cartState.discount}
        applied={discountLine ? undefined : (entry) => allocateDiscounts(discountItems, entry).receiptApplied}
        onApply={(entry) => (discountLine ? setLineDiscount(discountLine.product.id, entry) : setCartDiscount(store.id, entry))}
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
          events={returning ? networkEvents(network.id, shifts, shiftHistory) : []}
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
          <div className="h-18" aria-hidden="true" />
          {/* Нижня смуга «Кошик · N · сума»; від краю 16px + «чубчик» телефона */}
          <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 px-4 pb-3">
            <Button
              type="button"
              className="h-14 w-full justify-between rounded-2xl px-4 text-base shadow-(--lift-window)"
              aria-haspopup="dialog"
              onClick={() => setCartOpen(true)}
            >
              <span className="flex items-center gap-2">
                <ShoppingCart aria-hidden="true" />
                {/* стіл — коли вибрано не перший або на інших столах щось є */}
                Кошик
                {(desks.active !== 1 || desks.desks.some((d) => d.desk !== desks.active && d.count > 0)) && ` · стіл ${desks.active}`}
                {count > 0 ? ` · ${amount.format(count)}` : ''}
              </span>
              <span className="tabular-nums">{selling ? formatUah(Math.round((total - discountTotal) * 100) / 100) : !serverOnline ? 'Немає зв’язку' : 'Зміну не відкрито'}</span>
            </Button>
          </div>
        </>
      )}
    </StoreLayout>
  )
}

/* ---------- товари ---------- */


/**
 * Групи товарів «пігулками» над списком каси (рішення власника 2026-11-17 — магазину без сканера, кав’ярні,
 * пекарні): «Усі» → групи верхнього рівня, де є товари; вибрали групу з підгрупами — другим рядком її підгрупи
 * («Усі в «Напої»» → «Вода» → «Соки»). Не вміщаються — прокрутка вбік. Груп немає — рядка немає.
 */
function GroupPills({ groups, products, value, onChange }) {
  const tree = useMemo(() => groupTree(groups), [groups])
  // групи, де є хоч один товар (разом із підгрупами)
  const used = useMemo(() => {
    const byId = new Map(groups.map((g) => [g.id, g]))
    const set = new Set()
    for (const p of products) {
      let id = p.groupId
      while (id && byId.has(id) && !set.has(id)) {
        set.add(id)
        id = byId.get(id).parentId
      }
    }
    return set
  }, [groups, products])
  const top = tree.filter((g) => g.depth === 0 && used.has(g.id))
  if (top.length === 0) return null
  // ланцюжок вибраної групи: верхня → … → вибрана; підгрупи показуємо для останньої, що їх має
  const byId = new Map(groups.map((g) => [g.id, g]))
  const chain = []
  for (let id = value; id && byId.has(id); id = byId.get(id).parentId) chain.unshift(id)
  const rows = [{ parent: null, items: top }]
  for (const id of chain) {
    const children = tree.filter((g) => g.parentId === id && used.has(g.id))
    if (children.length) rows.push({ parent: byId.get(id), items: children })
  }
  return (
    <div className="flex flex-col gap-2">
      {rows.map(({ parent, items }) => (
        <PillRow key={parent?.id ?? 'top'} label={parent ? `Підгрупи «${parent.name}»` : 'Групи товарів'}>
          <Pill selected={parent ? value === parent.id : value === null} onClick={() => onChange(parent ? parent.id : null)}>
            {parent ? `Усі в «${parent.name}»` : 'Усі'}
          </Pill>
          {items.map((g) => (
            <Pill key={g.id} selected={chain.includes(g.id)} onClick={() => onChange(g.id)}>
              {g.name}
            </Pill>
          ))}
        </PillRow>
      ))}
    </div>
  )
}

/**
 * Товари для продажу на ПК — таблиця, як на «Товарах» (TABLE_FRAME: шапка прилипає, рамка прокручується сама):
 * фото 40px · артикул · код · назва · ціна (у валюті — нижче сірим) · залишок · «+» у кружку 32px
 * (уже в кошику — зелений кружок із кількістю). Рядок увесь натискається (миша, Enter, пробіл) — додає товар у кошик;
 * немає залишку чи зміну не відкрито — рядок недоступний, без наведення.
 */
function SaleList({ products, total, store, currencies, priceUah, inCart, onAdd, onPick, canAdd = true, emptyAction, showSku = true, showCode = true }) {
  const shown = useShownRows(products.length, products.length + '|' + (products[0]?.id ?? products[0]?.group?.groupId ?? ''))
  const cols = 5 + (showSku ? 1 : 0) + (showCode ? 1 : 0) + (canAdd ? 1 : 0) - 2
  return (
    <div className={TABLE_FRAME}>
      <Table className="[&_td]:px-4 [&_th]:px-4">
        <TableHeader>
          <TableRow>
            <TableHead className="w-14"><span className="sr-only">Фото</span></TableHead>
            <TableHead>Назва</TableHead>
            {showSku && <TableHead className="@max-[40rem]:hidden">Артикул</TableHead>}
            {showCode && <TableHead className="@max-[46rem]:hidden">Код</TableHead>}
            <TableHead className="text-right">Ціна</TableHead>
            <TableHead className="text-right">Залишок</TableHead>
            {canAdd && <TableHead className="w-16"><span className="sr-only">У кошик</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.length === 0 ? (
            <EmptyTableRow colSpan={cols + 2} icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'}>
              {total === 0 && emptyAction}
            </EmptyTableRow>
          ) : (
            <>
              {products.slice(0, shown.count).map((item) => {
              if (item.group) return <VariantGroupRow key={`g-${item.group.groupId}`} group={item.group} store={store} priceUah={priceUah} inCart={inCart} canAdd={canAdd} onPick={onPick} showSku={showSku} showCode={showCode} />
              const product = item
              const uah = priceUah(product)
              const foreign = product.saleCurrency && product.saleCurrency !== BASE_CURRENCY
              const here = stockAt(product, store.id)
              const taken = inCart(product.id)
              // усе, що є тут, уже в кошику (або товару немає), або зміну не відкрито — додати не можна
              const full = !canAdd || taken >= here
              const photo = product.photos?.[0]
              const add = () => !full && onAdd(product.id)
              return (
                <TableRow
                  key={product.id}
                  tabIndex={full ? undefined : 0}
                  aria-disabled={full || undefined}
                  aria-label={`Додати «${product.name}» у кошик`}
                  onClick={add}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      add()
                    }
                  }}
                  className={cn(
                    'group outline-none focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                    full ? 'hover:bg-transparent' : 'cursor-pointer'
                  )}
                >
                  <TableCell className="w-14 py-2">
                    <span
                      aria-hidden="true"
                      className="mx-auto flex size-10 items-center justify-center overflow-hidden rounded-md bg-control text-nav font-semibold text-muted-foreground uppercase"
                    >
                      {photo ? (
                        <ProductPhoto src={photo} className="size-full object-cover" loading="lazy" fallback={product.name.trim().charAt(0)} />
                      ) : (
                        product.name.trim().charAt(0)
                      )}
                    </span>
                  </TableCell>
                  <TableCell className={cn('min-w-48 font-medium whitespace-normal', here === 0 && 'text-muted-foreground')}>{product.name}</TableCell>
                  {showSku && <TableCell className="font-mono text-muted-foreground @max-[40rem]:hidden">{product.sku || <span className="font-sans">—</span>}</TableCell>}
                  {showCode && <TableCell className="font-mono text-muted-foreground @max-[46rem]:hidden">{product.code || <span className="font-sans">—</span>}</TableCell>}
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
                  <TableCell className={cn('text-right tabular-nums', here === 0 && 'text-muted-foreground')}>
                    {amount.format(here)} {UNITS[product.unit]?.short ?? ''}
                  </TableCell>
                  {canAdd && (
                    <TableCell className="w-16">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mx-auto flex h-8 w-fit min-w-8 items-center justify-center rounded-full px-2 text-sm font-semibold tabular-nums',
                          // спокійно — лише «+» без тла; наведення на рядок — тло кружка; у кошику — зелений кружок
                          taken > 0 ? 'bg-primary text-primary-foreground' : full ? 'bg-control text-primary' : 'bg-control text-primary transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125',
                          full && taken === 0 && 'opacity-40'
                        )}
                      >
                        {taken > 0 ? amount.format(taken) : <Plus className="size-4" />}
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              )
              })}
              {shown.count < products.length && (
                // тисячі товарів — порціями під час прокрутки (hooks/use-shown-rows)
                <TableRow key={`more-${shown.count}`} ref={shown.sentinel} className="hover:bg-transparent">
                  <TableCell colSpan={cols + 2} className="py-4 text-center text-sm text-muted-foreground">
                    Ще {products.length - shown.count}…
                  </TableCell>
                </TableRow>
              )}
            </>
          )}
        </TableBody>
      </Table>
    </div>
  )
}

/**
 * Товари для продажу на телефоні й планшеті — плитки (телефон — в одну колонку, від 640px — у дві):
 * назва → артикул і залишок; праворуч ціна і «+» (уже в кошику — зелений кружок із кількістю).
 * Плитка від 72px — уся натискається (додає товар у кошик).
 */
function SaleTiles({ products, total, store, priceUah, inCart, onAdd, onPick, canAdd = true, emptyAction }) {
  const shown = useShownRows(products.length, products.length + '|' + (products[0]?.id ?? products[0]?.group?.groupId ?? ''))
  if (products.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'}>
        {total === 0 && emptyAction}
      </EmptyState>
    )
  }
  return (
    <ul aria-label="Товари" className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
      {products.slice(0, shown.count).map((item) => {
        if (item.group) return <VariantGroupTile key={`g-${item.group.groupId}`} group={item.group} store={store} priceUah={priceUah} inCart={inCart} canAdd={canAdd} onPick={onPick} />
        const product = item
        const uah = priceUah(product)
        const here = stockAt(product, store.id)
        const taken = inCart(product.id)
        const full = !canAdd || taken >= here
        return (
          <li key={product.id}>
            <button
              type="button"
              disabled={full}
              aria-label={`Додати «${product.name}» у кошик`}
              onClick={() => onAdd(product.id)}
              className="group surface flex min-h-18 w-full items-center gap-2 rounded-2xl p-2 text-left outline-none transition-[filter] focus-visible:ring-2 focus-visible:ring-ring active:brightness-110 disabled:active:brightness-100"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn('truncate text-base font-medium', here === 0 && 'text-muted-foreground')}>{product.name}</span>
                <span className="truncate text-small text-muted-foreground tabular-nums">
                  {[product.sku, `${amount.format(here)} ${UNITS[product.unit]?.short ?? ''}`.trim()].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="shrink-0 text-base font-semibold tabular-nums">{uah == null ? '—' : formatUah(uah)}</span>
              {canAdd && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full px-2 text-sm font-semibold tabular-nums',
                    // спокійно — лише «+» без тла; наведення на рядок / плитку — тло кружка; у кошику — зелений кружок
                        taken > 0 ? 'bg-primary text-primary-foreground' : full ? 'bg-control text-primary' : 'bg-control text-primary transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125',
                    full && taken === 0 && 'opacity-40'
                  )}
                >
                  {taken > 0 ? amount.format(taken) : <Plus className="size-4" />}
                </span>
              )}
            </button>
          </li>
        )
      })}
      {shown.count < products.length && (
        <li key={`more-${shown.count}`} ref={shown.sentinel} className="col-span-full py-4 text-center text-sm text-muted-foreground">
          Ще {products.length - shown.count}…
        </li>
      )}
    </ul>
  )
}

/** Товар із варіантами на касі: ціни «від–до» (у гривнях), залишок і скільки в кошику — разом по всіх варіантах. */
function variantSummary(group, store, priceUah, inCart) {
  const all = group.variants
  const prices = range(all.map((p) => priceUah(p)).filter((n) => n != null))
  const here = all.reduce((acc, p) => acc + stockAt(p, store.id), 0)
  const taken = all.reduce((acc, p) => acc + inCart(p.id), 0)
  const price = !prices ? '—' : prices.min === prices.max ? formatUah(prices.min) : `${formatUah(prices.min)} – ${formatUah(prices.max)}`
  const photoOf = all.find((p) => p.photos?.length)
  const photo = photoOf ? (photoOf.photos[photoOf.mainPhoto ?? 0] ?? photoOf.photos[0]) : null
  return { all, price, here, taken, photo, unit: UNITS[all[0]?.unit]?.short ?? '' }
}

/** Рядок товару з варіантами (ПК): натиснули — вікно вибору варіанту (VariantPicker). */
function VariantGroupRow({ group, store, priceUah, inCart, canAdd, onPick, showSku, showCode }) {
  const { all, price, here, taken, photo, unit } = variantSummary(group, store, priceUah, inCart)
  const open = () => onPick(group.groupId)
  return (
    <TableRow
      tabIndex={0}
      aria-haspopup="dialog"
      aria-label={`«${group.base}» — вибрати варіант`}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      }}
      className="group cursor-pointer outline-none focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <TableCell className="w-14 py-2">
        <span aria-hidden="true" className="mx-auto flex size-10 items-center justify-center overflow-hidden rounded-md bg-control text-nav font-semibold text-muted-foreground uppercase">
          {photo ? <ProductPhoto src={photo} className="size-full object-cover" loading="lazy" fallback={group.base.trim().charAt(0)} /> : group.base.trim().charAt(0)}
        </span>
      </TableCell>
      <TableCell className={cn('min-w-48 whitespace-normal', here === 0 && 'text-muted-foreground')}>
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{group.base}</span>
          <span className="text-xs text-muted-foreground">
            {all.length} варіантів · {group.attributes.map((a) => a.name).join(', ')}
          </span>
        </span>
      </TableCell>
      {showSku && <TableCell className="text-muted-foreground @max-[40rem]:hidden">—</TableCell>}
      {showCode && <TableCell className="text-muted-foreground @max-[46rem]:hidden">—</TableCell>}
      <TableCell className="text-right font-semibold tabular-nums">{price}</TableCell>
      <TableCell className={cn('text-right tabular-nums', here === 0 && 'text-muted-foreground')}>
        {amount.format(here)} {unit}
      </TableCell>
      {canAdd && (
        <TableCell className="w-16">
          <span
            aria-hidden="true"
            className={cn(
              'mx-auto flex h-8 w-fit min-w-8 items-center justify-center rounded-full px-2 text-sm font-semibold tabular-nums',
              taken > 0 ? 'bg-primary text-primary-foreground' : 'bg-control text-primary transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125'
            )}
          >
            {taken > 0 ? amount.format(taken) : <Plus className="size-4" />}
          </span>
        </TableCell>
      )}
    </TableRow>
  )
}

/** Плитка товару з варіантами (телефон, планшет): натиснули — вікно вибору варіанту. */
function VariantGroupTile({ group, store, priceUah, inCart, canAdd, onPick }) {
  const { all, price, here, taken, unit } = variantSummary(group, store, priceUah, inCart)
  return (
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`«${group.base}» — вибрати варіант`}
        onClick={() => onPick(group.groupId)}
        className="group surface flex min-h-18 w-full items-center gap-2 rounded-2xl p-2 text-left outline-none transition-[filter] focus-visible:ring-2 focus-visible:ring-ring active:brightness-110"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={cn('truncate text-base font-medium', here === 0 && 'text-muted-foreground')}>{group.base}</span>
          <span className="truncate text-small text-muted-foreground tabular-nums">
            {all.length} варіантів · {amount.format(here)} {unit}
          </span>
        </span>
        <span className="shrink-0 text-base font-semibold tabular-nums">{price}</span>
        {canAdd && (
          <span
            aria-hidden="true"
            className={cn(
              'flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full px-2 text-sm font-semibold tabular-nums',
              taken > 0 ? 'bg-primary text-primary-foreground' : 'bg-control text-primary transition-[filter] group-hover:brightness-125 group-focus-visible:brightness-125'
            )}
          >
            {taken > 0 ? amount.format(taken) : <Plus className="size-4" />}
          </span>
        )}
      </button>
    </li>
  )
}

/* ---------- кошик ---------- */

/**
 * Щойно проведений чек — у порожньому кошику, поки не почали наступний (перший товар — і його вже немає):
 * зелена галочка → «Чек №… проведено» і сума → «Решта» великим (лише готівка з решти) → «Друкувати» і
 * «Відкрити чек» і «Е-чек» (QR і «надіслати» покупцю) → перемикач «Друкувати одразу» (запам’ятовується на пристрої).
 */
function LastSale({ sale, onOpen }) {
  const { receipt, place } = sale
  const printSettings = usePrinterSettings()
  const [busy, setBusy] = useState(false)
  const [sharing, setSharing] = useState(false)
  const change = receipt.payments?.change ?? 0
  const print = async () => {
    setBusy(true)
    try {
      await printDocument({ kind: 'receipt', receipt }, place)
    } catch (err) {
      showNotice({ title: 'Чек не надруковано', text: err?.message || 'Перевірте принтер і спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Проведений чек" className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Check className="size-6" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">Чек №{receipt.fiscalNumber ?? receipt.number} проведено</p>
        <p className="text-sm text-muted-foreground tabular-nums">{formatUah(receipt.total)}</p>
      </div>
      {change > 0 && (
        <div role="status" className="flex flex-col items-center gap-1">
          <span className="text-sm text-muted-foreground">Решта</span>
          <span className="text-total leading-none tabular-nums">{formatUah(change)}</span>
        </div>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={print}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
          Друкувати
        </Button>
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={onOpen}>
          <Receipt aria-hidden="true" />
          Відкрити чек
        </Button>
        {/* електронний чек: QR для покупця і «надіслати» (Viber, Telegram, пошта, SMS) */}
        {receipt.publicId && (
          <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setSharing(true)}>
            <QrCode aria-hidden="true" />
            Е-чек
          </Button>
        )}
      </div>
      <EReceiptDialog receipt={receipt} place={place} open={sharing} onOpenChange={setSharing} />
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <Switch checked={printSettings.receiptOnSale} onCheckedChange={(checked) => savePrinterSettings({ receiptOnSale: checked })} />
        Друкувати одразу
      </label>
    </section>
  )
}

/**
 * Рядки кошика — картки (заокруглення 14px, через 8px): назва, артикул і ціна → «прибрати»;
 * нижче кількість (− N +) і сума. Варіанти одного товару (рішення власника 2026-11-20) — деревом, як у «Товарах»:
 * одна картка з назвою товару без ознак, у ній під назвою кожен варіант («ЧОРНИЙ · S») зі своєю кількістю й сумою.
 */
function CartLines({ lines, currencies, storeId, onQuantity, canRemove = true, canDiscount = false, onDiscount }) {
  if (lines.length === 0) {
    return (
      <EmptyState icon={ShoppingCart} title="Кошик порожній" plain />
    )
  }
  // групи варіантів — на місці першого їхнього рядка
  const items = []
  const at = new Map()
  for (const line of lines) {
    const gid = line.product.variant?.groupId
    if (!gid) items.push(line)
    else if (at.has(gid)) items[at.get(gid)].lines.push(line)
    else {
      at.set(gid, items.length)
      items.push({ groupId: gid, base: line.product.variant.base || line.product.name, lines: [line] })
    }
  }

  const lineBody = ({ product, quantity, price, gross, discount, cap, blocked, entry }, label) => (
    <>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{label}</span>
          {/* під назвою — спершу артикул (чи код), потім ціна */}
          {(product.sku || (product.variant && product.code)) && (
            <span className="font-mono text-xs break-all text-muted-foreground">{product.sku || `код ${product.code}`}</span>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">
            {price == null
              ? `курс ${product.saleCurrency} недоступний`
              : `${formatUah(price)} × ${amount.format(quantity)} ${UNITS[product.unit]?.short ?? ''}`}
            {product.saleCurrency && product.saleCurrency !== BASE_CURRENCY && (
              <> · {formatAmount(product.salePrice, product.saleCurrency, kindOf(currencies, product.saleCurrency))}</>
            )}
          </span>
          {/* знижка позиції (своя й частка знижки на чек) — зеленим, з відсотком від суми */}
          {discount > 0 && (
            <span className="text-xs font-medium text-emerald-600 tabular-nums dark:text-emerald-400">
              Знижка −{formatUah(discount)} ({String(Math.round((discount / gross) * 1000) / 10).replace('.', ',')}%)
            </span>
          )}
        </div>
        {/* «Знижка на позицію»: заборонено — недоступна, причина в підказці */}
        {canDiscount && price != null && (
          <Hint label={cap > 0 || entry ? (entry ? 'Змінити знижку' : 'Знижка') : blocked || 'Знижку дати не можна'}>
            <span tabIndex={cap > 0 || entry ? undefined : 0} className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Button
                type="button"
                variant="quiet"
                size="icon-sm"
                className={cn(entry && 'text-emerald-600 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-400')}
                aria-haspopup="dialog"
                aria-label={`Знижка на «${product.name}»`}
                disabled={!(cap > 0 || entry)}
                onClick={() => onDiscount(product.id)}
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
            variant="quiet"
            size="icon-sm"
            className="shrink-0"
            aria-label={`Прибрати «${product.name}» з кошика`}
            onClick={() => onQuantity(product.id, 0)}
          >
            <X aria-hidden="true" />
          </Button>
          </Hint>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        {/* «− N +» одним полем, одиниця — за полем; без правила «Прибирати товар» — не менше 1,
            не більше, ніж є в магазині */}
        <CartQuantity
          product={product}
          quantity={quantity}
          max={stockAt(product, storeId)}
          canRemove={canRemove}
          onQuantity={(value) => onQuantity(product.id, value)}
        />
        {/* зі знижкою — стара сума закреслена над новою */}
        <span className="flex flex-col items-end gap-1 tabular-nums">
          {discount > 0 && <span className="text-xs text-muted-foreground line-through">{formatUah(gross)}</span>}
          <span className="text-base font-semibold">
            {price == null ? '—' : formatUah(Math.round((gross - discount) * 100) / 100)}
          </span>
        </span>
      </div>
    </>
  )

  return (
    <ul className="flex flex-col gap-2" aria-label="Товари в кошику">
      {items.map((item) =>
        item.groupId ? (
          <li key={`g-${item.groupId}`} className="surface flex flex-col gap-2 rounded-card p-2">
            <span className="px-1 text-sm font-semibold break-words">{item.base}</span>
            <ul className="flex flex-col gap-2" aria-label={`Варіанти «${item.base}»`}>
              {item.lines.map((line) => (
                <li key={line.product.id} className="flex flex-col gap-2 rounded-lg bg-(--btn-bg) p-2 shadow-(--lift)">
                  {lineBody(line, optionLabel(line.product) || line.product.name)}
                </li>
              ))}
            </ul>
          </li>
        ) : (
          <li key={item.product.id} className="surface flex flex-col gap-2 rounded-card p-2">
            {lineBody(item, item.product.name)}
          </li>
        )
      )}
    </ul>
  )
}

/** Одиниці, що продаються лише цілими (штуки, упаковки); решта (кг, л, м…) — з комою: 1,25 кг. */
const WHOLE_UNITS = new Set(['pcs', 'pack'])

/**
 * Кількість у рядку кошика: «− N +», і число можна ВВЕСТИ (рішення власника 2026-11-17: ваговий товар 1,25 кг,
 * 24 пляшки без 23 натискань). Поки вводять — свій текст; правильне число одразу в кошику (не більше, ніж є в
 * магазині); неправильне чи порожнє — після виходу з поля повертається як було. Enter — вийти з поля.
 */
function CartQuantity({ product, quantity, max, canRemove, onQuantity }) {
  const [text, setText] = useState(null) // null — не редагують, показуємо кількість з кошика
  const whole = WHOLE_UNITS.has(product.unit)
  const parse = (raw) => {
    const n = parseDecimal(String(raw).trim())
    if (!Number.isFinite(n) || n <= 0) return null
    const value = whole ? Math.floor(n) : Math.round(n * 1000) / 1000
    return value > 0 ? Math.min(value, max) : null
  }
  const shown = text ?? amount.format(quantity)
  return (
    <QuantityStepper
      label={product.name}
      unit={UNITS[product.unit]?.short}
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
      incDisabled={quantity >= max}
      onDec={() => onQuantity(quantity > 1 ? Math.round((quantity - 1) * 1000) / 1000 : canRemove ? 0 : quantity)}
      onInc={() => onQuantity(Math.min(max, Math.round((quantity + 1) * 1000) / 1000))}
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
function CartFooter({ network, store, lines, total, discount = 0, buyerDiscount = 0, buyerPct = 0, receiptDiscount = null, onReceiptDiscount, customerDraft, onCustomerChange, onPaid, costOf: costUah = () => null }) {
  const cartCustomer = useCartCustomer(network, customerDraft)
  const shifts = useShifts()
  const { currentUser } = useAuth()
  const fieldId = useId()
  // закриті в ДПС каси не показуємо
  const registrars = (unitOfStore(network, store.id)?.registrars ?? []).filter((r) => !r.closed)
  // моя зміна НА ЦЬОМУ пристрої (зміна в ДПС живе там, де її відкрили)
  const cash = useCashStatus(network.id, store.id, shifts)
  const online = useServerOnline(cash)
  const myShift = registrars
    .map((r) => shifts[r.id])
    .find((s) => isMyShift(s, { userId: currentUser?.id, cashierId: cash.cashier?.cashierId, mineIds: cash.mineIds, legacyHere: !isServerShift(s) && isShiftHere(s) }))
  // зміни ще немає — відкриється сама з першим чеком на цій касі
  const autoRegistrar = myShift ? null : autoOpenRegistrar(registrars, shifts, cash, { online, userId: currentUser?.id, deviceId: thisDevice().id, legacyHere: isShiftHere })
  const saleRegistrarId = myShift?.registrarId ?? autoRegistrar?.id ?? null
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
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState('')
  // банківський термінал каси: оплата, схвалена банком, але ще без чека — { amount, info }
  const terminalPay = useTerminalPay()
  const [paidCard, setPaidCard] = useState(null)
  // термінал — лише в програмі для Windows; у браузері картка проходить без нього
  const terminal = saleRegistrarId ? terminalForSale(terminalOf(network, saleRegistrarId)) : null
  const unknownPrice = lines.some((l) => l.price == null)

  const round = (value) => Math.round(value * 100) / 100

  // Списання бонусів (знижка): лише знайдений покупець із бонусами; не більше залишку й суми
  // поле «Списати бонуси»: порожнє — нічого не списуємо; «Використати всі» — скільки можна
  const [bonusText, setBonusText] = useState('')
  const available = cartCustomer.customer?.bonus ?? 0
  // знижки на касі (позиції й чек) — спершу; бонусами — не більше залишку після них
  const afterDiscount = round(total - discount)
  const maxSpend = round(Math.min(available, afterDiscount))
  const canUseBonus =
    canChoose && can(network, store.id, 'bonusSpend') && Boolean(cartCustomer.customer) && available > 0 && afterDiscount > 0
  const canCreateCustomer = can(network, store.id, 'customersCreate')
  if (!canUseBonus && bonusText !== '') setBonusText('') // покупця прибрали / кошик спорожнів
  const bonusNumber = bonusText.trim() === '' ? 0 : parseDecimal(bonusText.trim())
  const bonusValid = Number.isFinite(bonusNumber) && bonusNumber >= 0 && bonusNumber <= maxSpend
  const spend = canUseBonus && bonusValid ? round(bonusNumber) : 0
  const toPay = round(afterDiscount - spend)
  // списали бонуси на всю суму — спосіб оплати не потрібен
  // (порожній кошик — як завжди: увесь низ видно, але недоступний, кнопка «Оплатити 0,00 ₴»)
  const needMethod = !((spend > 0 || discount > 0) && toPay === 0)
  // скільки бонусів нарахуємо (бонусна програма) — від суми, сплаченої грошима
  const program = bonusProgramOf(network)
  const willGet =
    (cartCustomer.customer || (cartCustomer.isNew && canCreateCustomer)) && program.enabled ? bonusFor(program, toPay) : 0

  // Готівка від покупця: порожнє поле при «Готівці» = без решти (рівно сума)
  const cashText = received.trim()
  const cashNumber = cashText === '' ? null : parseDecimal(cashText)
  const cashValid = cashNumber == null || (Number.isFinite(cashNumber) && cashNumber >= 0)

  // готівкою — заокруглено до 10 коп. (Положення № 13, п. 9), якщо мережа не вимкнула: «Заокруглення» і «До сплати»
  const cashOn = roundingOf(network).cash
  const cashDue = method === 'cash' ? roundCash(toPay, cashOn) : toPay
  const rounding = round(cashDue - toPay)
  let problem = ''
  let change = 0
  let cardPart = 0
  if (canUseBonus && !bonusValid) problem = `Списати можна від 0 до ${formatBonus(maxSpend)}`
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
  if (!problem && lines.length > 0 && (isServerShift(myShift) || autoRegistrar) && !online) problem = 'Немає інтернету — без зв’язку з EBox продавати не можна. Щойно зв’язок повернеться, продаж стане доступним.'
  const cardAmount = !needMethod ? 0 : method === 'card' ? toPay : method === 'mixed' ? cardPart : 0
  if (!problem && paidCard && Math.abs(paidCard.amount - cardAmount) > 0.001)
    problem = `Карткою вже сплачено ${formatUah(paidCard.amount)} — поверніть кошик і спосіб оплати як були, щоб провести чек, або поверніть гроші на картку.`
  if (!problem && cartCustomer.digits.length > 0 && !cartCustomer.full) problem = 'Введіть номер телефону покупця повністю'
  else if (!problem && cartCustomer.isNew && canCreateCustomer && !customerDraft.firstName.trim()) problem = 'Введіть ім’я нового покупця'

  const blocked = !canChoose || (needMethod && !method) || unknownPrice || paying || Boolean(problem)

  const pay = async () => {
    setPaying(true)
    setError('')
    // порядок (рішення власника 2026-11-16): зміна закрита — СПЕРШУ відкриваємо її (не відкрилась — картку не списуємо),
    // ПОТІМ запит на термінал (картка / частина карткою), і в самому кінці — чек
    if (!myShift && autoRegistrar) {
      try {
        await openShift({ networkId: network.id, storeId: store.id, registrarId: autoRegistrar.id })
      } catch (err) {
        setError(`Не вдалося відкрити зміну: ${err?.message || 'спробуйте ще раз.'}`)
        setPaying(false)
        return
      }
    }
    // термінал (якщо в каси він є): чек проводимо лише зі схваленою оплатою
    let card = paidCard && Math.abs(paidCard.amount - cardAmount) <= 0.001 ? paidCard.info : null
    if (terminal && cardAmount > 0 && !card) {
      const result = await terminalPay.run(terminal, 'purchase', { amount: cardAmount })
      if (!result) {
        setPaying(false)
        return
      }
      // термінал не на зв’язку, касир провів суму на ньому вручну — чек без даних картки
      if (result !== PAID_MANUALLY) {
        card = result
        setPaidCard({ amount: cardAmount, info: card })
      }
    }
    try {
      // новий покупець — створюємо перед оплатою (бонуси за чек — уже йому)
      const customerId = cartCustomer.customer
        ? cartCustomer.customer.id
        : cartCustomer.isNew && canCreateCustomer
          ? createCustomer(network.id, customerDraft, store.id).id
          : null
      const receipt = await payReceipt({
        customerId,
        networkId: network.id,
        storeId: store.id,
        registrarId: saleRegistrarId,
        method: needMethod ? method : 'bonus',
        cash: !needMethod || method === 'card' ? null : (cashNumber ?? cashDue),
        bonusPay: spend,
        card,
        lines: lines.map(({ product, quantity, price, discount: lineDiscount }) => ({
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
        })),
      })
      setReceived('')
      setBonusText('')
      setPaidCard(null)
      onPaid(receipt, saleRegistrarId)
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
    if (!paidCard || !terminal) return
    setPaying(true)
    setError('')
    try {
      const back = await terminalPay.run(terminal, 'refund', { amount: paidCard.amount, rrn: paidCard.info.rrn })
      if (back) setPaidCard(null)
    } finally {
      setPaying(false)
    }
  }

  return (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-muted-foreground">Разом</span>
        <span className={cn('tabular-nums', spend > 0 || discount > 0 ? 'text-lg font-semibold text-muted-foreground line-through' : 'text-total leading-none')}>
          {formatUah(total)}
        </span>
      </div>

      {/* Знижка: «Знижка на чек» (посилання; право «Давати знижку») → сума всіх знижок кошика праворуч */}
      {/* знижка покупця (його номер у кошику) — сама, окремим рядком */}
      {buyerDiscount > 0 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Знижка покупця · {String(buyerPct).replace('.', ',')}%</span>
          <span className="text-sm font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">−{formatUah(buyerDiscount)}</span>
        </div>
      )}
      {(discount - buyerDiscount > 0.001 || (onReceiptDiscount && canChoose)) && (
        <div className="flex items-center justify-between gap-2">
          {onReceiptDiscount && canChoose ? (
            <Button variant="link" type="button" aria-haspopup="dialog" onClick={onReceiptDiscount}>
              {receiptDiscount
                ? `Знижка на чек${receiptDiscount.type === 'percent' ? ` · ${String(receiptDiscount.value).replace('.', ',')}%` : ''}`
                : 'Знижка на чек'}
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">Знижка</span>
          )}
          {discount - buyerDiscount > 0.001 && (
            <span className="text-sm font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">−{formatUah(Math.round((discount - buyerDiscount) * 100) / 100)}</span>
          )}
        </div>
      )}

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
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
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
      {(spend > 0 || discount > 0) && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">До сплати</span>
          <span className="text-total leading-none tabular-nums">{formatUah(toPay)}</span>
        </div>
      )}


      {willGet > 0 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Бонусів за чек</span>
          <span className="text-sm font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">+{formatBonus(willGet)}</span>
        </div>
      )}

      {needMethod && (
      <Segmented
        label="Спосіб оплати"
        options={PAY_METHODS}
        value={method}
        disabled={!canChoose}
        onChange={chooseMethod}
      />
      )}

      {/* каса з терміналом: картку проводить термінал ПриватБанку */}

      {needMethod && (method === 'cash' || method === 'mixed') && (
        <div className="flex flex-col gap-2">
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
          />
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

      {/* Решта (готівка) або доплата карткою (змішана) */}
      {needMethod && method === 'cash' && !problem && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Решта</span>
          <span className="text-lg font-semibold tabular-nums">{formatUah(change)}</span>
        </div>
      )}
      {needMethod && method === 'mixed' && !problem && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Карткою</span>
          <span className="text-lg font-semibold tabular-nums">{formatUah(cardPart)}</span>
        </div>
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

      <Hint label={needMethod ? 'Оплатити' : 'Провести'}>
        <Button type="button" disabled={blocked} onClick={pay}>
          {paying && <Loader2 className="animate-spin" aria-hidden="true" />}
          {paying ? 'Проводимо…' : paidCard ? 'Провести чек' : needMethod ? `Оплатити ${formatUah(method === 'cash' ? cashDue : toPay)}` : 'Провести'}
        </Button>
      </Hint>
      {terminalPay.dialog}
    </>
  )
}
