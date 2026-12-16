import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { productsByCode } from '@/lib/barcode'
import { ArrowDown, ArrowUp, ArrowUpDown, FileDown, FolderTree, PackageOpen, Pencil, Plus, Printer, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ProductsExcelButton, useProductsExcel } from '@/components/products/products-excel'
import { NotFound } from '@/components/not-found'
import { PageHeader } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { ProductDetails } from '@/components/products/product-details'
import { ProductDialog } from '@/components/products/product-dialogs'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useNetwork } from '@/hooks/use-networks'
import { ukCollator, useNetworkProducts } from '@/hooks/use-products'
import { useStockView } from '@/hooks/use-stock-here'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { can, canNetwork, locationTotal, networkLocationsBrief, soloOf } from '@/lib/networks'
import { GroupsDialog } from '@/components/networks/network-groups-tab'
import { locationPath, networkPath, networkProductsPath } from '@/lib/routes'
import { useWorkplace } from '@/lib/workplace'
import { productMatcher, warmProductSearch } from '@/lib/product-search'
import { playScanSignal } from '@/lib/scan-sound'
import { deleteProduct, deleteProducts, getProductById, minStockAt, placeProducts, productsAt, stockState, unplacedProducts } from '@/lib/products'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { blockCard, blockRow, countText, groupPriceText, groupState, RowChevron, useVariantList } from '@/components/products/variant-row'
import { collapseVariants, isVariant, variantGroups, optionLabel, rowFace, rowKey, variantRows } from '@/lib/variants'
import { plural, PRODUCT_FORMS, VARIANT_FORMS } from '@/lib/plural'
import { StockBadge } from '@/components/stock-badge'
import { useSidebar } from '@/components/ui/sidebar'
import { BulkBar } from '@/components/products/bulk-actions'
import { cn, round3 } from '@/lib/utils'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'

import { groupPath, groupsOf, withDescendants } from '@/lib/discounts'
import { GroupPills } from '@/components/products/group-pills'
import { Checkbox } from '@/components/checkbox-cell'
import { Pill, PillRow } from '@/components/pill'
import { mainPhotoOf, ProductThumb } from '@/components/product-thumb'
import { TABLE_FRAME } from '@/components/table-frame'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { useVirtualList, useVirtualRows, VirtualGap, VirtualSpacer } from '@/components/virtual-rows'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useUrlAction } from '@/hooks/use-url-action'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/** Залишок товару: у точці або («Уся мережа») разом у точках places. sv — useStockView (де видно лише «є / немає» — Infinity / 0). */
const stockIn = (p, store, places, sv) => (places ? round3(places.reduce((acc, x) => acc + sv.qty(p, x.item.id), 0)) : sv.qty(p, store.id))
/** Мінімум товару в точці — лише де кількість видно точно (де видно «є / немає» — не знаємо, тож 0). */
const minAt = (p, id, sv) => (sv.exactAt(id) ? minStockAt(p, id) : 0)
/** Мітка залишку товару в точці (рішення власника 2026-12-02): є — зелена, на мінімумі чи нижче — жовта, немає — червона. */
const stateAt = (p, id, sv) => stockState(sv.qty(p, id), minAt(p, id, sv))
/** Залишок товару з варіантами — разом усі варіанти (Infinity — десь лише «є»). */
const sumStock = (variants, store, places, sv) => round3(variants.reduce((acc, p) => acc + stockIn(p, store, places, sv), 0))
/** Ціна в гривнях за курсом і заокругленням мережі; не вказано — null. */
const uahOf = (value, code, { currencies, rates, rounding = null }) =>
  value == null || value === '' ? null : roundPrice(!code || code === BASE_CURRENCY ? Number(value) : toUah(value, resolveRate(currencies, code, rates)), rounding)
/** «мін. N» під міткою — мінімум задано, а кількість на ньому чи нижче. */
const minNote = (p, id, sv) => {
  const min = minAt(p, id, sv)
  return min > 0 && sv.qty(p, id) <= min ? `мін. ${amount.format(min)}` : ''
}


/**
 * Сторінка магазину «Товари»: товари саме цієї точки (власник 2026-12-16: «когда мы выбираем конкретный магазин … нужно отображать
 * товар именно выбора а не всегда весь») з її кількістю; весь каталог — у «Уся мережа». Товар один на всю мережу, чий він — lib/products
 * isPlacedAt. Кнопок у рядках немає: натиснули на товар — праворуч панель із
 * фото, подробицями й залишками в мережі; знизу «Видалити» (іконка), «Етикетка», «Редагувати».
 * Блоки через 24px (gap-4); пошук → таблиця 16px (gap-4).
 */
/*
 * places — «Уся мережа» (рішення власника 2026-11-24): залишок кожної точки своїм стовпцем і «Усього»; store — точка, чиї
 * правила й дані у вікнах (додати, редагувати). Excel — лише у вибраній точці (кількість у файлі — цієї точки).
 * onWhole — перейти в «Уся мережа» (якщо людині її видно): товару немає тут, але є в каталозі.
 */
export function StorePage({ kind = 'stores', itemId: itemIdProp, picker, places = null, onWhole = null }) {
  const params = useParams()
  const networkId = params.networkId
  const itemId = itemIdProp ?? params.itemId
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
  const catalogue = useNetworkProducts(networkId)
  // залишки очима людини: де їй видно лише «є / немає» — без чисел (lib/rules stockMode)
  const stockView = useStockView(network)
  // точка мережі — лише її товари; «Уся мережа» і мережа з однієї точки — увесь каталог
  const whole = Boolean(places) || locationTotal(network) <= 1
  const products = useMemo(() => (whole ? catalogue : productsAt(catalogue, itemId, stockView.placed)), [whole, catalogue, itemId, stockView])
  // товари з варіантами (components/products/variant-row): групи каталогу й які розгорнуто
  const variants = useVariantList(products)
  // «пігулки» груп рахують товари, а не варіанти
  const countable = useMemo(() => (variants.groups.size ? products.filter((p) => !isVariant(p) || variants.groups.get(p.variant.groupId)?.variants[0] === p) : products), [products, variants.groups])
  const [query, setQuery] = useState('')
  // фільтр групи: 'all' | 'none' (без групи) | id групи (разом із підгрупами)
  const [groupFilter, setGroupFilter] = useState('all')
  // фільтр залишку: 'all' | 'low' (закінчуються) | 'out' (немає)
  const [stockFilter, setStockFilter] = useState('all')
  // вікно «Групи товарів» (створити, змінити, видалити групи й підгрупи)
  const [groupsOpen, setGroupsOpen] = useState(false)
  // Excel — один на сторінку: кнопка «Excel» і кнопки порожнього списку
  const canPurchase = Boolean(network && store && can(network, store.id, 'purchasePrice'))
  const excel = useProductsExcel({ network, store, products: catalogue, exported: products, showPurchase: canPurchase })
  const [selectedId, setSelectedId] = useState(null)
  // вікно товару: 'new' — новий товар, true — редагування вибраного
  const [dialog, setDialog] = useState(null)
  // «Додати товар» з пошуку Ctrl+K (?new=product)
  useUrlAction('product', () => setDialog('new'))
  // стабільні (useCallback) — рядки таблиці memo і не перемальовуються через нові функції
  const selectProduct = useCallback((id) => setSelectedId(id), [])
  const checkProducts = useCallback(
    (ids, on) =>
      setChecked((cur) => {
        const next = new Set(cur)
        for (const id of ids) {
          if (on) next.add(id)
          else next.delete(id)
        }
        return next
      }),
    []
  )
  // товар, для якого відкрито «Друк етикетки» (або кілька — масив, з панелі вибраних)
  const [printFor, setPrintFor] = useState(null)
  // сортування за стовпцем: name | sale | purchase | stock; dir 1 / -1
  const [sort, setSort] = useState({ key: 'name', dir: 1 })
  // галочки в рядках — дії над кількома товарами
  const [checked, setChecked] = useState(() => new Set())

  useEffect(() => {
    if (store) document.title = `Товари · ${places ? network.name : store.name} — EBox`
  }, [store, network, places])

  // пошук — відкладено (useDeferredValue): поле й кнопки відповідають одразу, список 20 000 товарів фільтрується за ними
  const searchQuery = useDeferredValue(query)
  const trimmed = searchQuery.trim()
  const groups = useMemo(() => groupsOf(network), [network])
  const groupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups])
  // вибрану групу видалили — знову «Усі групи»
  const activeGroup = groupFilter === 'all' || groupFilter === 'none' || groupIds.has(groupFilter) ? groupFilter : 'all'
  // товари вибраної групи («пігулки»), ще без пошуку — від них залежать стовпці «Артикул» / «Штрихкод»
  const groupList = useMemo(() => {
    if (activeGroup === 'all') return products
    const inGroup = activeGroup === 'none' ? (p) => !p.groupId || !groupIds.has(p.groupId) : ((ids) => (p) => ids.has(p.groupId))(withDescendants(groups, activeGroup))
    return products.filter(inGroup)
  }, [products, groups, groupIds, activeGroup])
  // мітка залишку товару тут ('ok' | 'low' | 'out'); «Уся мережа» — разом у точках (без «закінчується»)
  const stateOf = useCallback(
    (p) => (!store ? 'ok' : places ? stockState(stockIn(p, store, places, stockView)) : stateAt(p, store.id, stockView)),
    [store, places, stockView]
  )
  // скільки у вибраній групі «Закінчуються» й «Немає» (новий вигляд, рішення власника 2026-12-02 «Все разом») — пігулки над таблицею
  const stockCounts = useMemo(() => {
    const n = { low: 0, out: 0 }
    for (const p of groupList) {
      const s = stateOf(p)
      if (s !== 'ok') n[s]++
    }
    return n
  }, [groupList, stateOf])
  // вибраний фільтр, якого вже немає (товари поповнили) — знову всі
  const activeStock = stockFilter !== 'all' && stockCounts[stockFilter] > 0 ? stockFilter : 'all'
  const filtered = useMemo(() => {
    // запит розбираємо раз (lib/product-search), текст товару — з кешу
    const match = productMatcher(trimmed)
    let list = match ? groupList.filter(match) : groupList
    if (activeStock !== 'all') list = list.filter((p) => stateOf(p) === activeStock)
    // варіанти одного товару — одним рядком, на місці першого з них
    list = collapseVariants(list, variants.groups)
    // за назвою від А до Я — так уже впорядковано (useNetworkProducts): не сортуємо заново
    if (sort.key === 'name' && sort.dir === 1) return list
    const nameOf = (x) => (x.group ? x.group.base : x.name)
    // товар з варіантами — за найменшою ціною й залишком разом
    const lowest = (key) => (x) => (x.group ? Math.min(...x.group.variants.map((p) => Number(p[key]) || 0)) : Number(x[key]) || 0)
    const value = {
      name: nameOf,
      sale: lowest('salePrice'),
      purchase: lowest('purchasePrice'),
      stock: (x) => (!store ? 0 : x.group ? sumStock(x.group.variants, store, places, stockView) : stockIn(x, store, places, stockView)),
    }[sort.key]
    // значення для сортування — раз на товар, а не в кожному порівнянні («Уся мережа» — сума по точках)
    const keyed = list.map((p) => ({ p, v: value(p) }))
    keyed.sort((a, b) => {
      const x = a.v
      const y = b.v
      const c = typeof x === 'string' ? ukCollator.compare(x, y) : x - y
      return c * sort.dir || ukCollator.compare(nameOf(a.p), nameOf(b.p))
    })
    return keyed.map((x) => x.p)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupList, trimmed, sort, store, places, stockView, activeStock, stateOf, variants.groups])
  // шукали чи вибрали «Закінчуються» / «Немає» — варіанти одразу видно
  const rows = useMemo(() => variantRows(filtered, variants.open, Boolean(trimmed) || activeStock !== 'all'), [filtered, variants.open, trimmed, activeStock])
  // тексти для пошуку — заздалегідь, у вільний час (перший Enter не будує їх для всіх товарів)
  useEffect(() => warmProductSearch(catalogue), [catalogue])
  // у точці нічого не знайшли — скільки знайшлось у всьому каталозі (кнопка «Показати в усій мережі»)
  const foundWhole = useMemo(() => {
    if (whole || !onWhole || !trimmed || filtered.length) return 0
    const match = productMatcher(trimmed)
    return match ? collapseVariants(catalogue.filter(match), variantGroups(catalogue)).length : 0
  }, [whole, onWhole, trimmed, filtered.length, catalogue])
  // товари, що не належать жодній точці (додані без кількості раніше): власник одним натисканням додає їх сюди
  const unplaced = useMemo(
    () => (whole || !network?.access?.isOwner ? [] : unplacedProducts(catalogue, networkLocationsBrief(networkId, null).map((x) => x.id))),
    [whole, network, networkId, catalogue]
  )
  // рахуємо товари, а не варіанти
  const unplacedText = useMemo(() => {
    const n = unplaced.length ? collapseVariants(unplaced, variantGroups(unplaced)).length : 0
    return plural(n, PRODUCT_FORMS).replace(String(n), n.toLocaleString('uk-UA'))
  }, [unplaced])
  const [placing, setPlacing] = useState(false)
  // вибрані, яких уже немає (видалили), — не рахуємо
  const checkedIds = useMemo(() => (checked.size ? products.filter((p) => checked.has(p.id)).map((p) => p.id) : []), [products, checked])
  /** Товар цієї мережі за id (покажчик знімка, а не перебір каталогу). */
  const productOf = (id) => {
    const p = id ? getProductById(id) : null
    return p && p.networkId === networkId ? p : undefined
  }

  if (!network || !store) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  // точка мережі: «Товари» — на сторінці мережі (з цією точкою вибраною); окремий магазин — тут
  if (!itemIdProp && !soloOf(network)) return <Navigate to={networkProductsPath(network.id, `${kind}:${store.id}`)} replace />
  if (!can(network, store.id, 'productsView')) return <Navigate to={networkPath(network.id)} replace />

  // правила учасника в цій точці (власник — усі)
  const rule = (key) => can(network, store.id, key)
  const canAdd = rule('productsAdd')
  const canEdit = rule('productsEdit')
  const canDelete = rule('productsDelete')
  const canLabels = rule('labelsPrint')
  const showPurchase = rule('purchasePrice')
  // Після видалення товару його немає в списку — панель і вікно закриються самі.
  // товар з варіантами вибрано рядком товару (ключ групи): панель і вікно — всього товару
  const selectedGroup = String(selectedId ?? '').startsWith('variants:') ? variants.groups.get(selectedId.slice(9)) : undefined
  const selected = selectedGroup ? selectedGroup.variants[0] : productOf(selectedId)
  const selectedName = selectedGroup?.base ?? selected?.name ?? ''
  const editing = dialog === true && canEdit ? selected : undefined
  const creating = dialog === 'new' && canAdd


  // «Додати товар» — одразу вікно нового товару (власник 2026-12-06: товари лише звичайні, «при нажатии добавить товар сразу
  // окно добавления»; було — список «Звичайний товар / Товар з варіантами»); телефон — коротко «Додати» на всю ширину рядка
  const addButton = canAdd && (
    <Button type="button" className="max-sm:min-w-0 max-sm:flex-1" aria-haspopup="dialog" onClick={() => setDialog('new')}>
      <Plus aria-hidden="true" />
      <span className="sm:hidden">Додати</span>
      <span className="max-sm:hidden">Додати товар</span>
    </Button>
  )

  return (
    <>
      <StoreLayout
        overlay
        hasPanel={Boolean(selected)}
        panel={
          <SidePanel
            open={Boolean(selected)}
            onOpenChange={(open) => {
              if (!open) setSelectedId(null)
            }}
            title={selectedName}
            footer={
              selected && (
                // усе іконками 40px: «Видалити» ліворуч … «Етикетка» → «Редагувати» праворуч, 16px
                <div className="flex items-center justify-end gap-3">
                  {canDelete && (
                    <ConfirmDeleteButton
                      iconOnly
                      look="panelIcon"
                      label={isVariant(selected) && !selectedGroup ? 'Видалити варіант' : 'Видалити товар'}
                      className="mr-auto"
                      title={selectedGroup ? `Видалити «${selectedName}» і ${plural(selectedGroup.variants.length, VARIANT_FORMS)}?` : `Видалити ${isVariant(selected) ? 'варіант' : 'товар'} «${selectedName}»?`}
                      description={`${isVariant(selected) && !selectedGroup ? 'Варіант' : 'Товар'} зникне з усіх магазинів і складів. Цю дію не можна скасувати.`}
                      errorMessage={`Не вдалося видалити ${isVariant(selected) && !selectedGroup ? 'варіант' : 'товар'}. Спробуйте ще раз.`}
                      onDelete={() => (selectedGroup ? deleteProducts(network.id, store.id, selectedGroup.variants.map((p) => p.id)) : deleteProduct(selected.id, store.id))}
                      onDeleted={() => setSelectedId(null)}
                    />
                  )}
                  {/* етикетка — вікно «Друк етикетки»: шаблон (основний за замовчуванням) і копії */}
                  {canLabels && (
                    <PanelIconButton label="Друкувати етикетку" icon={Printer} aria-haspopup="dialog" onClick={() => setPrintFor(selectedGroup ? selectedGroup.variants : selected)} />
                  )}
                  {canEdit && (
                    <PanelIconButton label="Редагувати" icon={Pencil} variant="default" aria-haspopup="dialog" onClick={() => setDialog(true)} />
                  )}
                </div>
              )
            }
          >
            {selected && <ProductDetails key={selectedGroup?.key ?? selected.id} network={network} store={store} places={places} product={selected} group={selectedGroup} onSelect={selectProduct} showPurchase={showPurchase} />}
          </SidePanel>
        }
      >
        <PageHeader title="Товари" description={store.name} />
        {/* [у мережі — «Уся мережа» чи точка випадним списком] → пошук → група → кнопки праворуч; не вміщаються — переносяться рядком (пошук не стискається); 8px */}
        <div className="flex flex-wrap items-center gap-3">
          {picker}
          <SearchField
            value={query}
            onChange={setQuery}
            className="flex min-w-80 flex-1 items-center gap-2"
            // камера: точний збіг артикулу чи коду — одразу панель товару; інакше — низький сигнал
            onScan={(code, { source }) => {
              setQuery(code) // замінює вміст поля, а не дописує
              // штрихкод — один товар (одразу панель); артикул у кількох товарів — усі в пошуку, панель не відкриваємо
              const found = productsByCode(catalogue, code)
              // ручний сканер пищить сам; камера — коротко, коли знайдено
              if (!found.length) playScanSignal('notFound')
              else if (source === 'camera') playScanSignal('found')
              if (found.length === 1) selectProduct(found[0].id)
            }}
          />
          <p role="status" className="sr-only">
            {trimmed || activeGroup !== 'all' || activeStock !== 'all' ? `Знайдено: ${filtered.length} з ${countable.length}` : ''}
          </p>
          {/* «Excel» (вивантажити / завантажити) → «Додати товар», праворуч від пошуку, 8px */}
          <div className="ml-auto flex flex-wrap justify-end gap-3 max-sm:w-full max-sm:flex-nowrap">
            {/* «Групи» — правило «Групи товарів і знижки» (власник — завжди) */}
            {canNetwork(network, 'productGroups') && (
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setGroupsOpen(true)}>
                <FolderTree aria-hidden="true" />
                Групи
              </Button>
            )}
            {!places && <ProductsExcelButton excel={excel} />}
            {addButton}
          </div>
        </div>
        {/* залишок: «● Закінчуються N» (жовта) і «● Немає N» (червона) — перемикачі; натиснули ще раз — усі товари.
            Немає таких товарів — пігулки немає (новий вигляд, рішення власника 2026-12-02 «Все разом») */}
        {(stockCounts.low > 0 || stockCounts.out > 0) && (
          <PillRow label="Залишок">
            {[
              ['low', 'Закінчуються', 'warning'],
              ['out', 'Немає', 'danger'],
            ]
              .filter(([key]) => stockCounts[key] > 0)
              .map(([key, text, tone]) => (
                <Pill key={key} tone={tone} selected={activeStock === key} onClick={() => setStockFilter(activeStock === key ? 'all' : key)}>
                  <span aria-hidden="true" className={cn('size-1.5 rounded-full', key === 'low' ? 'bg-gs-amber' : 'bg-destructive')} />
                  {text}
                  <span>{stockCounts[key].toLocaleString('uk-UA')}</span>
                </Pill>
              ))}
          </PillRow>
        )}
        {/* групи й підгрупи «пігулками», як на касі (рішення власника 2026-11-27); груп немає — рядка немає; біля назви — скільки товарів */}
        <GroupPills
          groups={groups}
          products={countable}
          value={activeGroup === 'all' ? null : activeGroup}
          onChange={(id) => setGroupFilter(id ?? 'all')}
          withNone
          counts
        />

        {unplaced.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-sm text-muted-foreground max-sm:basis-full">{`${unplacedText} ще без магазину — видно лише в «Уся мережа».`}</p>
            <Button type="button" variant="secondary" className="ml-auto" aria-haspopup="dialog" onClick={() => setPlacing(true)}>
              <Plus aria-hidden="true" />
              Додати сюди
            </Button>
          </div>
        )}
        {checkedIds.length > 0 && (
          <BulkBar
            network={network}
            store={store}
            ids={checkedIds}
            rules={{ edit: canEdit, labels: canLabels, delete: canDelete }}
            onPrint={() => setPrintFor(products.filter((p) => checked.has(p.id)))}
            onClear={() => setChecked(new Set())}
          />
        )}
        <ProductsTable
          network={network}
          store={store}
          places={places}
          rows={rows}
          onToggle={variants.toggle}
          // пошук / група / сортування змінились — таблиця знову з перших рядків
          resetKey={`${trimmed}|${activeGroup}|${activeStock}|${sort.key}|${sort.dir}`}
          selectedId={selectedGroup?.key ?? selected?.id}
          showPurchase={showPurchase}
          onSelect={selectProduct}
          groups={groups}
          sort={sort}
          onSort={(key) =>
            setSort((cur) => {
              if (key === 'name') return { key, dir: cur.key === 'name' ? -cur.dir : 1 }
              if (cur.key !== key) return { key, dir: -1 }
              // більші → менші → без сортування (за назвою, як спочатку)
              return cur.dir === -1 ? { key, dir: 1 } : { key: 'name', dir: 1 }
            })
          }
          // галочки — лише якщо є хоч одна дія над кількома
          checked={canEdit || canLabels || canDelete ? checked : null}
          onCheck={checkProducts}
          // порожньо — одразу що робити: з Excel (і шаблон для заповнення); «Додати товар» — уже вгорі праворуч
          emptyTitle={products.length > 0 ? 'Нічого не знайдено' : whole || !catalogue.length ? 'Товарів поки немає' : `У «${store.name}» товарів поки немає`}
          emptyActions={
            foundWhole > 0 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  // інакше вибрана тут група чи «Немає» сховали б знайдене
                  setGroupFilter('all')
                  setStockFilter('all')
                  onWhole()
                }}
              >
                Показати в усій мережі: {foundWhole.toLocaleString('uk-UA')}
              </Button>
            ) : products.length === 0 && excel.canImport && !places && (
              <>
                {excel.canImport && (
                  <Button type="button" variant="secondary" onClick={excel.pickFile}>
                    <Upload aria-hidden="true" />
                    Завантажити з Excel
                  </Button>
                )}
                {excel.canImport && (
                  <Button type="button" variant="secondary" onClick={excel.onTemplate}>
                    <FileDown aria-hidden="true" />
                    Шаблон
                  </Button>
                )}
              </>
            )
          }
        />
        {excel.elements}
      </StoreLayout>

      <ConfirmDialog
        open={placing}
        onOpenChange={setPlacing}
        title={`Додати ${unplacedText} в «${store.name}»?`}
        description="Вони з’являться в списку цього магазину чи складу. Кількість і ціни не зміняться."
        confirmLabel="Додати"
        onConfirm={() => placeProducts(network.id, store.id, unplaced.map((p) => p.id))}
      />
      {canNetwork(network, 'productGroups') && <GroupsDialog network={network} open={groupsOpen} onOpenChange={setGroupsOpen} />}

      {(canAdd || canEdit) && (
        <ProductDialog
          network={network}
          store={store}
          product={creating ? undefined : editing}
          openCommon={Boolean(selectedGroup)}
          open={creating || Boolean(editing)}
          onOpenChange={(open) => !open && setDialog(null)}
          onPrintLabel={canLabels ? setPrintFor : undefined}
          showPurchase={showPurchase}
        />
      )}
      <PrintLabelDialog
        network={network}
        store={store}
        // свіжі дані товару (після збереження), якщо він уже є в списку; масив — кілька вибраних
        product={printFor && !Array.isArray(printFor) ? (productOf(printFor.id) ?? printFor) : null}
        products={Array.isArray(printFor) ? printFor : undefined}
        open={Boolean(printFor)}
        onOpenChange={(open) => !open && setPrintFor(null)}
      />
    </>
  )
}

/** Ціна у валюті товару (праворуч); якщо не гривня — під нею сума в гривнях (4px). */
function PriceCell({ value, code = BASE_CURRENCY, currencies, rates, rounding = null, className }) {
  // ціни не вказано — риска, а не «0,00 ₴»
  if (value == null || value === '') return <TableCell className={cn('text-right text-muted-foreground', className)}>—</TableCell>
  return (
    <TableCell className={cn('text-right tabular-nums', className)}>
      <PriceText value={value} code={code} currencies={currencies} rates={rates} rounding={rounding} />
    </TableCell>
  )
}

/** Ціна: у своїй валюті, під нею дрібно сірим «≈ … ₴» (іноземна валюта). Таблиця й картки на телефоні — однаково. */
function PriceText({ value, code = BASE_CURRENCY, currencies, rates, rounding = null, strong = false }) {
  if (value == null || value === '') return <span className="text-muted-foreground">—</span>
  const isBase = !code || code === BASE_CURRENCY
  // ціна в гривнях — за спільним заокругленням мережі (рішення власника 2026-12-02); змінилась — під нею дрібно введена
  if (isBase) {
    const shown = roundPrice(Number(value), rounding)
    return (
      <span className="flex flex-col items-end gap-1 tabular-nums">
        <span className={cn(strong && 'text-base font-semibold')}>{formatUah(shown)}</span>
        {shown !== Number(value) && <span className="text-xs text-muted-foreground">до заокр. {formatUah(value)}</span>}
      </span>
    )
  }
  const uah = roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
  return (
    <span className="flex flex-col items-end gap-1 tabular-nums">
      <span className={cn(strong && 'text-base font-semibold')}>{formatAmount(value, code || BASE_CURRENCY, kindOf(currencies, code))}</span>
      {(
        <span className="text-xs text-muted-foreground">
          {uah == null ? (rates.loading ? 'курс оновлюється…' : 'курс недоступний') : `≈ ${formatUah(uah)}`}
        </span>
      )}
    </span>
  )
}

/** Заголовок, що сортує: назва → стрілка праворуч (вибраний стовпець — у напрямку сортування); як усі — по центру. */
function SortHead({ label, column, sort, onSort, className, align }) {
  // за назвою від А до Я — звичайний порядок: стрілки немає, ніби сортування не вибрано
  const active = sort.key === column && !(column === 'name' && sort.dir === 1)
  const Icon = !active ? ArrowUpDown : sort.dir > 0 ? ArrowUp : ArrowDown
  return (
    <TableHead className={className} data-align={align} aria-sort={active ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex h-10 items-center gap-1 rounded-md font-medium outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
          active ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        {label}
        <Icon className={cn('size-3.5', !active && 'opacity-50')} aria-hidden="true" />
      </button>
    </TableHead>
  )
}


/**
 * «Товари» на телефоні — рядками в одній картці (новий вигляд, рішення власника 2026-12-02 «Все разом»; було — окремими
 * картками): мініатюра 40px → назва (до двох рядків) → під нею «Арт. … · ● 869 шт» → праворуч ціна (іноземна — під нею
 * «≈ … ₴»). Рядки через лінію. Натиснули — панель товару; галочка (є дії над кількома) — ліворуч від рядка.
 */
function ProductCards({ items, ctx, checked, onCheck, onSelect, onToggle, emptyTitle, emptyActions }) {
  // тисячі товарів — віртуальний список (components/virtual-rows): у сторінці лише видимі рядки й запас, без «Ще N…»
  // унизу (рішення власника 2026-12-02); фото рядків біля екрана — наперед
  const listRef = useRef(null)
  const virtual = useVirtualList({
    items,
    count: items.length,
    listRef,
    keyOf: (i) => rowKey(items[i]),
    photoOf: (i) => mainPhotoOf(rowFace(items[i])),
  })
  if (items.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title={emptyTitle}>
        {emptyActions}
      </EmptyState>
    )
  }
  return (
    // без ліній: картки через 12px (pb-3 у рядку — віртуальний список міряє висоту разом з ним), заокруглені 12px (власник 2026-12-10, варіант C)
    <ul ref={listRef} aria-label="Товари" className="flex flex-col">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index, key }) => {
        const x = items[index]
        return (
          <li key={key} ref={virtual.virtualizer.measureElement} data-index={index} className={blockCard(x).li}>
            <div className={blockCard(x).box}>
              {x.group && !x.child ? (
                <GroupCard entry={x} ctx={ctx} checked={checked} onCheck={onCheck} onToggle={onToggle} />
              ) : (
                <ProductCard product={x.child ?? x} child={Boolean(x.child)} ctx={ctx} checked={checked} onCheck={onCheck} onSelect={onSelect} />
              )}
            </div>
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ul>
  )
}

const CARD_BUTTON = 'flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-4 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue active:bg-gs-a100'

/** Залишок товару тут (або разом у точках «Уся мережа») кольоровою крапкою й «мін. N». */
function CardStock({ product, ctx }) {
  const { store, places, sv } = ctx
  const here = stockIn(product, store, places, sv)
  const state = places ? stockState(here) : stateAt(product, store.id, sv)
  const note = places ? '' : minNote(product, store.id, sv)
  return <StockDot state={state} text={sv.text(here, product.unit, places ? null : store.id)} note={note} />
}

/** «● 869 шт» кольором мітки залишку (зелений / жовтий / червоний «Немає»). */
function StockDot({ state, text, note = '' }) {
  // той самий вигляд, що й StockBadge (кольоровий текст без плашки, 2026-12-03)
  return <StockBadge state={state} text={text} note={note} />
}

/** Галочка ліворуч від рядка (не всередині кнопки рядка). */
function CardCheck({ checked, label, on, indeterminate, onChange }) {
  if (!checked) return <span className="w-4 shrink-0" aria-hidden="true" />
  return (
    <span className="flex shrink-0 items-center pl-1">
      <Checkbox label={label} checked={on} indeterminate={indeterminate} onChange={onChange} />
    </span>
  )
}

/** Галочка товару: усі варіанти, а під час пошуку — лише знайдені (їх і видно). */
const checkLabel = ({ group, matches }) => `Вибрати «${group.base}»: ${matches.length < group.variants.length ? 'знайдені варіанти' : 'усі варіанти'}`

/** Товар з варіантами на телефоні: натиснули — варіанти під ним («Загальне» товару — у вікні будь-якого варіанта). */
function GroupCard({ entry, ctx, checked, onCheck, onToggle }) {
  const { group, matches, open } = entry
  const { store, places, sv } = ctx
  const ids = matches.map((p) => p.id)
  const on = Boolean(checked) && ids.every((id) => checked.has(id))
  const state = groupState(group.variants, (p) => (places ? stockState(stockIn(p, store, places, sv)) : stateAt(p, store.id, sv)))
  return (
    <div className="flex items-stretch overflow-hidden rounded-md">
      <CardCheck checked={checked} label={checkLabel(entry)} on={on} indeterminate={!on && ids.some((id) => checked?.has(id))} onChange={(value) => onCheck(ids, value)} />
      <button type="button" aria-expanded={open} aria-label={`${group.base} — варіанти`} onClick={() => onToggle(group.groupId)} className={CARD_BUTTON}>
        <ProductThumb product={group.face} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium break-words">{group.base}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              {countText(entry)}
              <RowChevron open={open} />
            </span>
            <StockDot state={state} text={sv.text(sumStock(group.variants, store, places, sv), group.variants[0].unit, places ? null : store.id)} />
          </span>
        </span>
        <span className="shrink-0 text-base font-semibold tabular-nums">{groupPriceText(group.variants, (p) => uahOf(p.salePrice, p.saleCurrency, ctx))}</span>
      </button>
    </div>
  )
}

function ProductCard({ product, child = false, ctx, checked, onCheck, onSelect }) {
  const { network, currencies, rates } = ctx
  return (
    <div className="flex items-stretch overflow-hidden rounded-md">
      <CardCheck checked={checked} label={`Вибрати «${product.name}»`} on={Boolean(checked?.has(product.id))} onChange={(on) => onCheck([product.id], on)} />
      <button type="button" aria-label={`${product.name} — подробиці`} onClick={() => onSelect(product.id)} className={CARD_BUTTON}>
        <ProductThumb product={product} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium break-words">{child ? optionLabel(product) : product.name}</span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {product.sku && <span className="truncate">Арт. {product.sku} ·</span>}
            <CardStock product={product} ctx={ctx} />
          </span>
        </span>
        <span className="shrink-0 text-sm">
          <PriceText value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} strong />
        </span>
      </button>
    </div>
  )
}

/** Шлях групи товару: «Генератори / Автоматика» або ''. */
const groupLine = (paths, groupId) => {
  const g = paths.get(groupId)
  return g ? (g.parent ? `${g.parent} / ${g.name}` : g.name) : ''
}

/**
 * Комірка «Товар» (новий вигляд, рішення власника 2026-12-02 «Все разом»): мініатюра 40px (фото чи перші літери) → назва
 * (до двох рядків) → під нею дрібно сірим «Арт. 12725 · код · Генератори / Автоматика». Окремих стовпців «Артикул»,
 * «Штрихкод» і «Група» більше немає.
 */
function NameCell({ product, title, sub, after = null }) {
  return (
    <TableCell data-align="start" className="min-w-56 whitespace-normal @max-[34rem]:min-w-36">
      <span className="flex items-center gap-3">
        <ProductThumb product={product} name={title} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 font-medium">{title}</span>
          {sub && <span className="truncate text-xs text-muted-foreground">{sub}</span>}
        </span>
        {after}
      </span>
    </TableCell>
  )
}

/** Підпис під назвою: артикул, код, група — що є, через «·». */
const subLine = (product, paths, withGroup = true) =>
  [product.sku && `Арт. ${product.sku}`, product.code, withGroup && groupLine(paths, product.groupId)].filter(Boolean).join(' · ')

/**
 * Таблиця товарів (рішення власника 2026-11-17 — читається очима; новий вигляд 2026-12-02): ☐ → Товар (мініатюра, назва,
 * під нею артикул · код · група) → Закупівля → Ціна → Кількість (числа праворуч).
 * Назва, ціни й кількість сортуються натисканням на заголовок. Кількість нижче мінімальної — жовтим і «мін. N» під нею.
 * Рядок — кнопка (мишею, Enter / пробіл): панель товару; галочка — вибір для дій над кількома.
 * Комірка: по боках 16px, зверху/знизу 8px. На телефоні таблиця прокручується вбік у рамці.
 */
function ProductsTable({ network, store, places = null, rows, onToggle, resetKey = '', emptyTitle, selectedId, onSelect, showPurchase, emptyActions, groups, sort, onSort, checked, onCheck }) {
  const rates = useRates()
  const selectedRow = useMemo(() => (selectedId ? rows.findIndex((x) => rowKey(x) === selectedId) : -1), [rows, selectedId])
  // новий пошук / фільтр / сортування — таблиця знову з першого рядка
  const frame = useRef(null)
  // ↑ / ↓ — попередній / наступний товар (права панель — за ним)
  const ids = useMemo(() => rows.map(rowKey), [rows])
  useArrowSelect({ ids, selectedId, onSelect, frameRef: frame })
  // тисячі товарів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  // фото рядків біля екрана — наперед
  const photoOf = (i) => mainPhotoOf(rowFace(rows[i]))
  const virtual = useVirtualRows({ items: rows, count: rows.length, scrollRef: frame, keyOf: (i) => ids[i], scrollTo: selectedRow, photoOf })
  // усі показані товари (і згорнуті варіанти) — для галочки «вибрати всі»
  const allIds = useMemo(() => rows.flatMap((x) => (x.child ? [] : x.group ? x.matches.map((p) => p.id) : [x.id])), [rows])
  useEffect(() => {
    if (frame.current) frame.current.scrollTop = 0
  }, [resetKey])
  const sv = useStockView(network)
  const currencies = network.currencies ?? []
  // група рядка: { name — сама група, parent — шлях до неї «Генератори / Бензинові» або '' }
  const paths = useMemo(() => new Map(groups.map((g) => [g.id, { name: g.name, parent: g.parentId ? groupPath(groups, g.parentId) : '' }])), [groups])
  const cols = 3 + (checked ? 1 : 0) + (showPurchase ? 1 : 0) + (places?.length ?? 0)
  // спільне для всіх рядків — один об’єкт, поки нічого з цього не змінилось (рядки memo не перемальовуються)
  const ctx = useMemo(
    () => ({ network, store, places, sv, currencies, rates, paths, showPurchase, checkable: Boolean(checked), rounding: roundingOf(network) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [network, store, places, sv, rates, paths, showPurchase, Boolean(checked)]
  )
  const { allOn, someOn } = useMemo(() => {
    if (!checked?.size) return { allOn: false, someOn: false }
    return { allOn: allIds.length > 0 && allIds.every((id) => checked.has(id)), someOn: allIds.some((id) => checked.has(id)) }
  }, [allIds, checked])
  // телефон — рядками в картці замість таблиці (рішення власника 2026-12-02), віртуальним списком, як плитки каси
  const { isMobile } = useSidebar()
  if (isMobile) {
    return (
      <ProductCards
        items={rows}
        onToggle={onToggle}
        ctx={ctx}
        checked={checked}
        onCheck={onCheck}
        onSelect={onSelect}
        emptyTitle={emptyTitle}
        emptyActions={emptyActions}
      />
    )
  }

  return (
    <div ref={frame} className={TABLE_FRAME}>
      <Table>
        <TableHeader>
          <TableRow>
            {checked && (
              <TableHead className="w-12 py-0 pr-0 pl-2">
                <Checkbox
                  label="Вибрати всі показані товари"
                  checked={allOn}
                  indeterminate={someOn && !allOn}
                  onChange={(on) => onCheck(allIds, on)}
                />
              </TableHead>
            )}
            <SortHead label="Товар" column="name" sort={sort} onSort={onSort} align="start" />
            {showPurchase && <SortHead label="Закупівля" column="purchase" sort={sort} onSort={onSort} className="@max-[34rem]:hidden" />}
            <SortHead label="Ціна" column="sale" sort={sort} onSort={onSort} />
            {places?.map((x) => (
              <TableHead key={x.key} className="text-right @max-[56rem]:hidden">
                <span className="inline-block max-w-32 truncate align-bottom" title={x.item.name}>
                  {x.item.name}
                </span>
              </TableHead>
            ))}
            <SortHead label={places ? 'Усього' : 'Залишок'} column="stock" sort={sort} onSort={onSort} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            // порожньо: товарів ще немає або пошук нічого не знайшов («Додати товар» — над таблицею)
            <EmptyTableRow colSpan={cols} icon={PackageOpen} title={emptyTitle}>
              {emptyActions}
            </EmptyTableRow>
          ) : (
            <>
              <VirtualSpacer height={virtual.top} colSpan={cols} />
              {virtual.rows.map(({ index, key }) => {
                const x = rows[index]
                if (x.group && !x.child) {
                  const on = x.matches.filter((v) => checked?.has(v.id)).length
                  return <GroupRow key={key} rowRef={virtual.virtualizer.measureElement} index={index} entry={x} selected={x.group.key === selectedId} check={on === 0 ? 'none' : on === x.matches.length ? 'all' : 'some'} ctx={ctx} onSelect={onSelect} onToggle={onToggle} onCheck={onCheck} />
                }
                const p = x.child ?? x
                return <ProductRow child={Boolean(x.child)} block={blockRow(x)} key={key} rowRef={virtual.virtualizer.measureElement} index={index} product={p} selected={p.id === selectedId} isChecked={Boolean(checked?.has(p.id))} ctx={ctx} onSelect={onSelect} onCheck={onCheck} />
              })}
              <VirtualSpacer height={virtual.bottom} colSpan={cols} />
            </>
          )}
        </TableBody>
      </Table>
    </div>
  )
}

/*
 * Рядки таблиці «Товари» — окремими компонентами (memo): вибрали товар, поставили галочку — перемальовуються лише
 * рядки, що змінилися, а не всі тисячі (рішення власника 2026-11-20: «таблиця лагає»).
 */

/** «Уся мережа»: залишок однієї точки міткою (StockBadge), під нею «мін. N». Вузька таблиця — рядками під «Усього» (PlaceLines). */
function PlaceCell({ state, text, note }) {
  return (
    <TableCell className="text-right tabular-nums @max-[56rem]:hidden">
      <div className="flex flex-col items-end gap-1">
        <StockBadge state={state} text={text} />
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </div>
    </TableCell>
  )
}
function PlaceLines({ items }) {
  return items.map((x) => (
    <span key={x.key} className={cn('hidden max-w-32 gap-1 text-xs text-muted-foreground @max-[56rem]:flex', x.state === 'low' && 'text-gs-amber-fg', x.state === 'out' && 'text-destructive')}>
      <span className="truncate">{x.name}</span>
      <span className="shrink-0">{x.text ?? amount.format(x.value)}</span>
    </span>
  ))
}

/** Товар з варіантами: рядок розгортає й згортає варіанти, праворуч — панель усього товару. */
const GroupRow = memo(function GroupRow({ rowRef, index, entry, selected, check, ctx, onSelect, onToggle, onCheck }) {
  const { store, places, sv, paths, showPurchase, checkable } = ctx
  const { group, matches, open } = entry
  const { variants } = group
  const unit = variants[0].unit
  const press = () => {
    onSelect(group.key)
    onToggle(group.groupId)
  }
  const total = groupState(variants, (p) => (places ? stockState(stockIn(p, store, places, sv)) : stateAt(p, store.id, sv)))
  const sumAt = (id) => round3(variants.reduce((acc, p) => acc + sv.qty(p, id), 0))
  const price = (key, code, options = ctx) => (
    <span className="tabular-nums">{groupPriceText(variants, (p) => uahOf(p[key], p[code], options))}</span>
  )
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      data-row-id={group.key}
      tabIndex={0}
      aria-selected={selected}
      aria-expanded={open}
      aria-label={`${group.base}, ${countText(entry)}`}
      // розгорнутий — один блок з варіантами одного тону: рядок товару не темніший
      data-state={(selected && !open) || check === 'all' ? 'selected' : undefined}
      onClick={press}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          press()
        }
      }}
      className={cn('cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', blockRow(entry))}
    >
      {checkable && (
        <TableCell className="w-12 py-0 pr-0 pl-2" onClick={(e) => e.stopPropagation()}>
          <Checkbox label={checkLabel(entry)} checked={check === 'all'} indeterminate={check === 'some'} onChange={(on) => onCheck(matches.map((p) => p.id), on)} />
        </TableCell>
      )}
      <NameCell product={group.face} title={group.base} sub={[countText(entry), groupLine(paths, variants[0].groupId)].filter(Boolean).join(' · ')} after={<RowChevron open={open} />} />
      {showPurchase && <TableCell className="text-right @max-[34rem]:hidden">{price('purchasePrice', 'purchaseCurrency', { ...ctx, rounding: null })}</TableCell>}
      <TableCell className="text-right">{price('salePrice', 'saleCurrency')}</TableCell>
      {places?.map((x) => {
        const at = groupState(variants, (p) => stateAt(p, x.item.id, sv))
        return <PlaceCell key={x.key} state={at} text={sv.text(sumAt(x.item.id), null, x.item.id)} />
      })}
      <TableCell className="text-right tabular-nums">
        <div className="flex flex-col items-end gap-1">
          <StockBadge state={total} text={sv.text(sumStock(variants, store, places, sv), unit, places ? null : store.id)} />
          {places && <PlaceLines items={places.map((x) => ({ key: x.key, name: x.item.name, text: sv.text(sumAt(x.item.id), null, x.item.id), state: groupState(variants, (p) => stateAt(p, x.item.id, sv)) }))} />}
        </div>
      </TableCell>
    </TableRow>
  )
})

const ProductRow = memo(function ProductRow({ rowRef, index, product, child = false, block = '', selected, isChecked, ctx, onSelect, onCheck }) {
  const { network, store, places, sv, currencies, rates, paths, showPurchase, checkable } = ctx
  const here = stockIn(product, store, places, sv)
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      data-row-id={product.id}
      tabIndex={0}
      aria-selected={selected}
      aria-label={`${product.name} — подробиці`}
      data-state={selected || isChecked ? 'selected' : undefined}
      onClick={() => onSelect(product.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(product.id)
        }
      }}
      className={cn('cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', block)}
    >
      {checkable && (
        <TableCell className="w-12 py-0 pr-0 pl-2" onClick={(e) => e.stopPropagation()}>
          <Checkbox
            label={`Вибрати «${product.name}»`}
            checked={isChecked}
            onChange={(on) => onCheck([product.id], on)}
          />
        </TableCell>
      )}
      <NameCell product={product} title={child ? optionLabel(product) : product.name} sub={subLine(product, paths, !child)} />
      {showPurchase && <PriceCell value={product.purchasePrice} code={product.purchaseCurrency} currencies={currencies} rates={rates} className="@max-[34rem]:hidden" />}
      <PriceCell value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} />
      {places?.map((x) => (
        <PlaceCell key={x.key} state={stateAt(product, x.item.id, sv)} text={sv.text(sv.qty(product, x.item.id), null, x.item.id)} note={minNote(product, x.item.id, sv)} />
      ))}
      <TableCell className="text-right tabular-nums">
        <div className="flex flex-col items-end gap-1">
          {places ? (
            <StockBadge state={stockState(here)} text={sv.text(here, product.unit, null)} />
          ) : (
            <>
              <StockBadge state={stateAt(product, store.id, sv)} text={sv.text(here, product.unit, store.id)} />
              {minNote(product, store.id, sv) && <span className="text-xs text-muted-foreground">{minNote(product, store.id, sv)}</span>}
            </>
          )}
          {places && <PlaceLines items={places.map((x) => ({ key: x.key, name: x.item.name, text: sv.text(sv.qty(product, x.item.id), null, x.item.id), state: stateAt(product, x.item.id, sv) }))} />}
        </div>
      </TableCell>
    </TableRow>
  )
})

const AT_KEY = (networkId) => `ebox.productsAt.${networkId}`

/**
 * «Товари» мережі (рішення власника 2026-11-20): та сама сторінка товарів, але в мережі, а не в магазині. Залишок,
 * «Закінчується» й правила — у точці, вибраній у списку перед пошуком; «Уся мережа» — залишок кожної точки своїм
 * стовпцем і «Усього» (рішення власника 2026-11-24; з 2026-11-25 — окреме правило мережі «Залишки всієї мережі»). Вибір пам’ятає пристрій. Точки — лише ті, де людині можна бачити товари. Окремий магазин сюди не веде — у нього «Товари» в точці.
 */
export function NetworkProductsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const [search, setSearch] = useSearchParams()
  const workplace = useWorkplace(network)
  const places = useMemo(
    () =>
      network
        ? ['stores', 'warehouses'].flatMap((kind) =>
            network[kind].filter((x) => can(network, x.id, 'productsView')).map((x) => ({ key: `${kind}:${x.id}`, kind, item: x }))
          )
        : [],
    [network]
  )
  // таблиця мережі — усі точки, і ті, де людина не працює
  const everyPlace = useMemo(() => (network ? networkLocationsBrief(network.id, null).map((x) => ({ key: `${x.kind}:${x.id}`, kind: x.kind, item: { id: x.id, name: x.name } })) : []), [network])
  const [saved, setSaved] = useState(() => {
    try {
      return localStorage.getItem(AT_KEY(networkId)) ?? ''
    } catch {
      return ''
    }
  })
  if (!network) return <NotFound title="Мережу не знайдено" />
  const solo = soloOf(network)
  if (solo) return <Navigate to={`${locationPath(network.id, solo.kind, solo.item.id)}/products`} replace />
  if (!places.length) return <Navigate to={networkPath(network.id)} replace />
  const wanted = search.get('at') || saved || (workplace.storeId ? `stores:${workplace.storeId}` : '')
  const whole = canNetwork(network, 'networkStock')
  const all = wanted === ALL_PLACES && whole
  // «Уся мережа»: вікна й правила — за точкою, де людині можна найбільше (додавати чи змінювати товари)
  const current = all
    ? (places.find((p) => can(network, p.item.id, 'productsAdd') && can(network, p.item.id, 'productsEdit')) ?? places[0])
    : (places.find((p) => p.key === wanted) ?? places[0])
  const choose = (key) => {
    setSaved(key)
    try {
      localStorage.setItem(AT_KEY(networkId), key)
    } catch {
      // без сховища — вибір лише до перезавантаження
    }
    if (search.get('at')) setSearch({}, { replace: true })
  }
  const picker =
    places.length > 1 || whole ? <PlaceSelect label="Залишок у точці" places={places} all={whole} value={all ? ALL_PLACES : current.key} onChange={choose} /> : null
  return <StorePage kind={current.kind} itemId={current.item.id} picker={picker} places={all ? everyPlace : null} onWhole={whole ? () => choose(ALL_PLACES) : null} />
}
