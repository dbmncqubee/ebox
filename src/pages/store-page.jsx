import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { productsByCode } from '@/lib/barcode'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, FileDown, FolderTree, Layers, Package, PackageOpen, Pencil, Plus, Printer, Upload } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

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
import { ProductDetails, VariantGroupDetails } from '@/components/products/product-details'
import { collapseVariants, optionLabel, range, variantGroups } from '@/lib/variants'
import { ProductDialog } from '@/components/products/product-dialogs'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useNetwork } from '@/hooks/use-networks'
import { ukCollator, useNetworkProducts } from '@/hooks/use-products'
import { useStockView } from '@/hooks/use-stock-here'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { can, canNetwork, networkLocationsBrief, soloOf } from '@/lib/networks'
import { GroupsDialog } from '@/components/networks/network-groups-tab'
import { locationPath, networkPath, networkProductsPath } from '@/lib/routes'
import { useWorkplace } from '@/lib/workplace'
import { productMatcher, warmProductSearch } from '@/lib/product-search'
import { playScanSignal } from '@/lib/scan-sound'
import { deleteProduct, deleteProducts, getProductById, minStockAt, stockState } from '@/lib/products'
import { StockBadge } from '@/components/stock-badge'
import { useSidebar } from '@/components/ui/sidebar'
import { useShownRows } from '@/hooks/use-shown-rows'
import { BulkBar } from '@/components/products/bulk-actions'
import { cn, round3 } from '@/lib/utils'
import { ALL_PLACES, PlaceSelect } from '@/components/networks/place-select'
import { plural, VARIANT_FORMS } from '@/lib/plural'

import { groupPath, groupsOf, withDescendants } from '@/lib/discounts'
import { GroupPills } from '@/components/products/group-pills'
import { Checkbox } from '@/components/checkbox-cell'
import { TABLE_FRAME } from '@/components/table-frame'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { useVirtualRows, VirtualSpacer } from '@/components/virtual-rows'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useUrlAction } from '@/hooks/use-url-action'

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/** Залишок товару: у точці або («Уся мережа») разом у точках places. sv — useStockView (де видно лише «є / немає» — Infinity / 0). */
const stockIn = (p, store, places, sv) => (places ? round3(places.reduce((acc, x) => acc + sv.qty(p, x.item.id), 0)) : sv.qty(p, store.id))
/** Разом по варіантах товару в точці. */
const groupIn = (group, id, sv) => group.variants.reduce((acc, p) => acc + sv.qty(p, id), 0)
/** Мінімум товару в точці — лише де кількість видно точно (де видно «є / немає» — не знаємо, тож 0). */
const minAt = (p, id, sv) => (sv.exactAt(id) ? minStockAt(p, id) : 0)
/** Мітка залишку товару в точці (рішення власника 2026-12-02): є — зелена, на мінімумі чи нижче — жовта, немає — червона. */
const stateAt = (p, id, sv) => stockState(sv.qty(p, id), minAt(p, id, sv))
/** «мін. N» під міткою — мінімум задано, а кількість на ньому чи нижче. */
const minNote = (p, id, sv) => {
  const min = minAt(p, id, sv)
  return min > 0 && sv.qty(p, id) <= min ? `мін. ${amount.format(min)}` : ''
}
/** Скільки варіантів товару на мінімумі чи нижче. */
const lowVariants = (group, id, sv) => group.variants.filter((p) => minNote(p, id, sv)).length
/** Мітка товару з характеристиками: немає жодного — червона; хоч один варіант на мінімумі чи нижче — жовта. */
const groupStateAt = (group, id, sv) => (groupIn(group, id, sv) > 0 ? (lowVariants(group, id, sv) > 0 ? 'low' : 'ok') : 'out')

/**
 * Сторінка магазину «Товари»: каталог мережі (товар один на всю мережу) з кількістю
 * в цьому магазині. Кнопок у рядках немає: натиснули на товар — праворуч панель із
 * фото, подробицями й залишками в мережі; знизу «Видалити» (іконка), «Етикетка», «Редагувати».
 * Блоки через 24px (gap-4); пошук → таблиця 16px (gap-4).
 */
/*
 * places — «Уся мережа» (рішення власника 2026-11-24): залишок кожної точки своїм стовпцем і «Усього»; store — точка, чиї
 * правила й дані у вікнах (додати, редагувати). Excel — лише у вибраній точці (кількість у файлі — цієї точки).
 */
export function StorePage({ kind = 'stores', itemId: itemIdProp, picker, places = null }) {
  const params = useParams()
  const networkId = params.networkId
  const itemId = itemIdProp ?? params.itemId
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
  const products = useNetworkProducts(networkId)
  // залишки очима людини: де їй видно лише «є / немає» — без чисел (lib/rules stockMode)
  const stockView = useStockView(network)
  const [query, setQuery] = useState('')
  // фільтр групи: 'all' | 'none' (без групи) | id групи (разом із підгрупами)
  const [groupFilter, setGroupFilter] = useState('all')
  // вікно «Групи товарів» (створити, змінити, видалити групи й підгрупи)
  const [groupsOpen, setGroupsOpen] = useState(false)
  // Excel — один на сторінку: кнопка «Excel» і кнопки порожнього списку
  const canPurchase = Boolean(network && store && can(network, store.id, 'purchasePrice'))
  const excel = useProductsExcel({ network, store, products, showPurchase: canPurchase })
  const [selectedId, setSelectedId] = useState(null)
  // вікно товару: 'new' — новий звичайний товар, 'new-variants' — новий товар з варіантами («Додати товар» → меню), true — редагування вибраного
  const [dialog, setDialog] = useState(null)
  // «Додати товар» з пошуку Ctrl+K (?new=product, ?new=product-variants)
  useUrlAction('product', () => setDialog('new'))
  useUrlAction('product-variants', () => setDialog('new-variants'))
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
  const filtered = useMemo(() => {
    // запит розбираємо раз (lib/product-search), текст товару — з кешу
    const match = productMatcher(trimmed)
    const list = match ? groupList.filter(match) : groupList
    // за назвою від А до Я — так уже впорядковано (useNetworkProducts): не сортуємо заново
    if (sort.key === 'name' && sort.dir === 1) return list
    const value = {
      name: (p) => p.name,
      sale: (p) => Number(p.salePrice) || 0,
      purchase: (p) => Number(p.purchasePrice) || 0,
      stock: (p) => (store ? stockIn(p, store, places, stockView) : 0),
    }[sort.key]
    // значення для сортування — раз на товар, а не в кожному порівнянні («Уся мережа» — сума по точках)
    const keyed = list.map((p) => ({ p, v: value(p) }))
    keyed.sort((a, b) => {
      const x = a.v
      const y = b.v
      const c = typeof x === 'string' ? ukCollator.compare(x, y) : x - y
      return c * sort.dir || ukCollator.compare(a.p.name, b.p.name)
    })
    return keyed.map((x) => x.p)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupList, trimmed, sort, store, places, stockView])
  // товар з характеристиками (рішення власника 2026-11-22, макет А2): варіанти — ОДНИМ рядком товару, подробиці праворуч
  const vGroups = useMemo(() => variantGroups(products), [products])
  const items = useMemo(() => collapseVariants(filtered, vGroups), [filtered, vGroups])
  // тексти для пошуку — заздалегідь, у вільний час (перший Enter не будує їх для всіх товарів)
  useEffect(() => warmProductSearch(products), [products])
  // вибрані, яких уже немає (видалили), — не рахуємо
  const checkedIds = useMemo(() => (checked.size ? products.filter((p) => checked.has(p.id)).map((p) => p.id) : []), [products, checked])
  // стовпці «Артикул» / «Штрихкод» — лише якщо хоч в одного товару ВИБРАНОЇ ГРУПИ є значення (рішення власника 2026-12-02;
  // пошук стовпців не ховає — таблиця не стрибає під час набору)
  const showSku = useMemo(() => groupList.length === 0 || groupList.some((p) => p.sku), [groupList])
  const showCode = useMemo(() => groupList.length === 0 || groupList.some((p) => p.code), [groupList])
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
  // вибрано рядок товару з характеристиками — «g:<groupId>»
  // рядок варіанту — панель цього варіанту (його фото, ціни, залишки); рядок-заголовок товару — панель усього товару
  const selectedOne = productOf(selectedId)
  const selectedGroup = typeof selectedId === 'string' && selectedId.startsWith('g:') ? vGroups.get(selectedId.slice(2)) : undefined
  const selected = selectedGroup ? selectedGroup.variants[0] : selectedOne
  const editing = dialog === true && canEdit ? selected : undefined
  const creating = (dialog === 'new' || dialog === 'new-variants') && canAdd

  // «Додати товар» — головна кнопка зі списком (рішення власника 2026-12-01): «Звичайний товар» / «Товар з варіантами» — два окремі
  // вікна; телефон — коротко «Додати» на всю ширину рядка
  const addButton = canAdd && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" className="max-sm:min-w-0 max-sm:flex-1">
          <Plus aria-hidden="true" />
          <span className="sm:hidden">Додати</span>
          <span className="max-sm:hidden">Додати товар</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" className="w-60">
        <DropdownMenuItem onSelect={() => setDialog('new')}>
          <Package aria-hidden="true" />
          Звичайний товар
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog('new-variants')}>
          <Layers aria-hidden="true" />
          Товар з варіантами
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
            title={selectedGroup ? selectedGroup.base : (selected?.name ?? '')}
            footer={
              selected && selectedGroup ? (
                // товар з характеристиками: «Видалити товар» (усі варіанти) … «Етикетки» (усім варіантам) → «Редагувати»
                <div className="flex items-center justify-end gap-3">
                  {canDelete && (
                    <ConfirmDeleteButton
                      iconOnly
                      look="panelIcon"
                      label="Видалити товар з усіма варіантами"
                      className="mr-auto"
                      title={`Видалити «${selectedGroup.base}» з усіма варіантами (${selectedGroup.variants.length})?`}
                      description="Товар і всі його варіанти зникнуть з усіх магазинів і складів. Цю дію не можна скасувати."
                      errorMessage="Не вдалося видалити товар. Спробуйте ще раз."
                      onDelete={() => deleteProducts(network.id, store.id, selectedGroup.variants.map((p) => p.id))}
                      onDeleted={() => setSelectedId(null)}
                    />
                  )}
                  {canLabels && (
                    <PanelIconButton label="Етикетки на всі варіанти" icon={Printer} aria-haspopup="dialog" onClick={() => setPrintFor(selectedGroup.variants)} />
                  )}
                  {canEdit && (
                    <PanelIconButton label="Редагувати" icon={Pencil} variant="default" aria-haspopup="dialog" onClick={() => setDialog(true)} />
                  )}
                </div>
              ) : selected && (
                // усе іконками 40px: «Видалити» ліворуч … «Етикетка» → «Редагувати» праворуч, 16px
                <div className="flex items-center justify-end gap-3">
                  {canDelete && (
                    <ConfirmDeleteButton
                      iconOnly
                      look="panelIcon"
                      label={selected.variant ? 'Видалити варіант' : 'Видалити товар'}
                      className="mr-auto"
                      title={selected.variant ? `Видалити варіант «${optionLabel(selected)}» товару «${selected.variant.base}»?` : `Видалити товар «${selected.name}»?`}
                      description="Товар зникне з усіх магазинів і складів. Цю дію не можна скасувати."
                      errorMessage="Не вдалося видалити товар. Спробуйте ще раз."
                      onDelete={() => deleteProduct(selected.id, store.id)}
                      onDeleted={() => setSelectedId(null)}
                    />
                  )}
                  {/* етикетка — вікно «Друк етикетки»: шаблон (основний за замовчуванням) і копії */}
                  {canLabels && (
                    <PanelIconButton label="Друкувати етикетку" icon={Printer} aria-haspopup="dialog" onClick={() => setPrintFor(selected)} />
                  )}
                  {canEdit && (
                    <PanelIconButton label="Редагувати" icon={Pencil} variant="default" aria-haspopup="dialog" onClick={() => setDialog(true)} />
                  )}
                </div>
              )
            }
          >
            {selectedGroup ? (
              <VariantGroupDetails key={selectedGroup.groupId} network={network} store={store} places={places} group={selectedGroup} showPurchase={showPurchase} />
            ) : (
              selected && <ProductDetails key={selected.id} network={network} store={store} places={places} product={selected} showPurchase={showPurchase} />
            )}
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
              const found = productsByCode(products, code)
              // ручний сканер пищить сам; камера — коротко, коли знайдено
              if (!found.length) playScanSignal('notFound')
              else if (source === 'camera') playScanSignal('found')
              if (found.length === 1) selectProduct(found[0].id)
            }}
          />
          <p role="status" className="sr-only">
            {trimmed || activeGroup !== 'all' ? `Знайдено: ${filtered.length} з ${products.length}` : ''}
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
        {/* групи й підгрупи «пігулками», як на касі (рішення власника 2026-11-27); груп немає — рядка немає */}
        <GroupPills
          groups={groups}
          products={products}
          value={activeGroup === 'all' ? null : activeGroup}
          onChange={(id) => setGroupFilter(id ?? 'all')}
          withNone
        />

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
          products={items}
          searching={Boolean(trimmed)}
          // пошук / група / сортування змінились — таблиця знову з перших рядків
          resetKey={`${trimmed}|${activeGroup}|${sort.key}|${sort.dir}`}
          total={products.length}
          selectedId={selectedGroup ? `g:${selectedGroup.groupId}` : selected?.id}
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
          showSku={showSku}
          showCode={showCode}
          // порожньо — одразу що робити: з Excel (і шаблон для заповнення); «Додати товар» — уже вгорі праворуч
          emptyActions={
            products.length === 0 && excel.canImport && !places && (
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

      {canNetwork(network, 'productGroups') && <GroupsDialog network={network} open={groupsOpen} onOpenChange={setGroupsOpen} />}

      {(canAdd || canEdit) && (
        // два вікна: звичайний товар і товар з варіантами; «Редагувати» — вікно за видом товару
        <ProductDialog
          network={network}
          store={store}
          product={creating ? undefined : editing}
          withVariantsNew={dialog === 'new-variants'}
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
function SortHead({ label, column, sort, onSort, className }) {
  // за назвою від А до Я — звичайний порядок: стрілки немає, ніби сортування не вибрано
  const active = sort.key === column && !(column === 'name' && sort.dir === 1)
  const Icon = !active ? ArrowUpDown : sort.dir > 0 ? ArrowUp : ArrowDown
  return (
    <TableHead className={className} aria-sort={active ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex h-9 items-center gap-1 rounded-md font-medium outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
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
 * «Товари» на телефоні — картками замість таблиці (рішення власника 2026-12-02): назва на всю ширину (переноситься) → нижче
 * ліворуч мітка залишку (StockBadge), «мін. N» і артикул, праворуч ціна (16px, semibold; іноземна — під нею «≈ … ₴»).
 * Картка — як плитка каси (surface, 12px, поле 12px), між картками 12px. Натиснули — панель товару; галочка (є дії над
 * кількома) — ліворуч у нижньому рядку. Товар з характеристиками — одна картка: угорі товар, нижче кожен варіант рядком.
 */
function ProductCards({ items, count, sentinel, ctx, checked, onCheck, onSelect, empty, emptyActions }) {
  if (items.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title={empty}>
        {emptyActions}
      </EmptyState>
    )
  }
  return (
    <ul aria-label="Товари" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {items.slice(0, count).map((x) =>
        x.group ? (
          <li key={`g-${x.group.groupId}`}>
            <GroupCard item={x} ctx={ctx} checked={checked} onCheck={onCheck} onSelect={onSelect} />
          </li>
        ) : (
          <li key={x.id}>
            <ProductCard product={x} ctx={ctx} checked={checked} onCheck={onCheck} onSelect={onSelect} />
          </li>
        )
      )}
      {count < items.length && (
        <li key={`more-${count}`} ref={sentinel} className="py-3 text-center text-sm text-muted-foreground">
          Ще {items.length - count}…
        </li>
      )}
    </ul>
  )
}

const CARD_BUTTON = 'flex w-full flex-col gap-2 p-3 text-left outline-none transition-[filter] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue active:brightness-110'

/** Мітка залишку товару тут (або разом у точках «Уся мережа») і «мін. N». */
function CardStock({ product, ctx }) {
  const { store, places, sv } = ctx
  const here = stockIn(product, store, places, sv)
  const note = places ? '' : minNote(product, store.id, sv)
  return (
    <>
      <StockBadge state={places ? stockState(here) : stateAt(product, store.id, sv)} text={sv.text(here, product.unit, places ? null : store.id)} />
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </>
  )
}

function ProductCard({ product, ctx, checked, onCheck, onSelect }) {
  const { network, currencies, rates } = ctx
  return (
    // галочка лежить поверх картки в нижньому рядку (та сама клітинка сітки), щоб не бути кнопкою в кнопці
    <div data-keep-frame="" className="surface grid rounded-xl">
      <button type="button" aria-label={`${product.name} — подробиці`} onClick={() => onSelect(product.id)} className={cn(CARD_BUTTON, 'col-start-1 row-start-1 rounded-xl')}>
        <span className="text-sm font-medium break-words">{product.name}</span>
        <span className="flex min-h-10 items-center justify-between gap-3">
          <span className={cn('flex min-w-0 flex-wrap items-center gap-2', checked && 'pl-10')}>
            <CardStock product={product} ctx={ctx} />
            {product.sku && <span className="font-mono text-xs text-muted-foreground">{product.sku}</span>}
          </span>
          <PriceText value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} strong />
        </span>
      </button>
      {checked && (
        <span className="col-start-1 row-start-1 self-end justify-self-start pb-3 pl-1">
          <Checkbox label={`Вибрати «${product.name}»`} checked={checked.has(product.id)} onChange={(on) => onCheck([product.id], on)} />
        </span>
      )}
    </div>
  )
}

function GroupCard({ item, ctx, checked, onCheck, onSelect }) {
  const { network, store, places, sv, currencies, rates } = ctx
  const { group, matches } = item
  const first = group.variants[0]
  const here = places ? round3(places.reduce((acc, x) => acc + groupIn(group, x.item.id, sv), 0)) : groupIn(group, store.id, sv)
  const low = places ? 0 : lowVariants(group, store.id, sv)
  const ids = group.variants.map((p) => p.id)
  const on = checked ? ids.filter((id) => checked.has(id)).length : 0
  return (
    <div data-keep-frame="" className="surface flex flex-col rounded-xl">
      <div className="grid">
        <button type="button" aria-label={`${group.base} — ${group.variants.length} варіантів, подробиці`} onClick={() => onSelect(`g:${group.groupId}`)} className={cn(CARD_BUTTON, 'col-start-1 row-start-1 rounded-xl')}>
          <span className="flex flex-col gap-1">
            <span className="text-sm font-medium break-words">{group.base}</span>
            <span className="text-xs text-muted-foreground">{plural(group.variants.length, VARIANT_FORMS)} · {group.attributes.map((a) => a.name).join(', ')}</span>
          </span>
          <span className="flex min-h-10 items-center justify-between gap-3">
            <span className={cn('flex min-w-0 flex-wrap items-center gap-2', checked && 'pl-10')}>
              <StockBadge state={places ? stockState(here) : groupStateAt(group, store.id, sv)} text={sv.text(here, first.unit, places ? null : store.id)} />
              {low > 0 && <span className="text-xs text-muted-foreground">мало: {low} вар.</span>}
            </span>
            <span className="text-base font-semibold whitespace-nowrap tabular-nums">{rangeText(group.variants, 'salePrice', 'saleCurrency', currencies, rates, roundingOf(network)) ?? '—'}</span>
          </span>
        </button>
        {checked && (
          <span className="col-start-1 row-start-1 self-end justify-self-start pb-3 pl-1">
            <Checkbox label={`Вибрати «${group.base}» (усі варіанти)`} checked={on === ids.length} indeterminate={on > 0 && on < ids.length} onChange={(v) => onCheck(ids, v)} />
          </span>
        )}
      </div>
      {/* варіанти — рядками під товаром: значення характеристик · мітка · ціна */}
      <div className="flex flex-col divide-y">
        {matches.map((v) => (
          <button key={v.id} type="button" aria-label={`${optionLabel(v)} — подробиці`} onClick={() => onSelect(v.id)} className={cn(CARD_BUTTON, 'flex-row items-center gap-3')}>
            <span className="min-w-0 flex-1 truncate text-sm">{optionLabel(v)}</span>
            <CardStock product={v} ctx={ctx} />
            <span className="shrink-0 text-sm font-medium tabular-nums">
              <PriceText value={v.salePrice} code={v.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} />
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Стовпець «Група» (рішення власника 2026-12-02): сама група — звичайним текстом, під нею дрібно сірим — шлях до неї
 * («Запчастини для генераторів / Бензинові 5-6 кВт»); верхня група — без другого рядка. Довге — «…» в один рядок.
 */
function GroupCell({ group }) {
  return (
    <TableCell className="@max-[40rem]:hidden">
      {group ? (
        <span className="mx-auto flex max-w-56 flex-col items-center gap-1">
          <span className="max-w-full truncate">{group.name}</span>
          {group.parent && <span className="max-w-full truncate text-xs text-muted-foreground">{group.parent}</span>}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      )}
    </TableCell>
  )
}

/**
 * Таблиця товарів (рішення власника 2026-11-17 — читається очима): ☐ → Назва (першою, ліворуч) → Артикул → Код
 * (стовпця немає, якщо в жодного товару значення немає) → Група → Закупівля → Ціна → Кількість (числа праворуч).
 * Назва, ціни й кількість сортуються натисканням на заголовок. Кількість нижче мінімальної — жовтим і «мін. N» під нею.
 * Рядок — кнопка (мишею, Enter / пробіл): панель товару; галочка — вибір для дій над кількома.
 * Комірка: по боках 16px, зверху/знизу 8px. На телефоні таблиця прокручується вбік у рамці.
 */
function ProductsTable({ network, store, places = null, products, searching = false, resetKey = '', total, selectedId, onSelect, showPurchase, emptyActions, groups, sort, onSort, checked, onCheck, showSku = true, showCode = true }) {
  const rates = useRates()
  // рядок: товар або { group, matches } — товар з характеристиками (id рядка — «g:<groupId>»)
  const rowId = (x) => (x.group ? `g:${x.group.groupId}` : x.id)
  // вибраний (сканером) — прокрутити до нього
  // товар з характеристиками (рішення власника 2026-11-22): рядок-заголовок товару і під ним КОЖЕН варіант своїм рядком —
  // одним блоком (спільне тло, без заокруглень); між блоком і сусідами — проміжок 6px
  const list = useMemo(() => {
    const out = []
    products.forEach((x, i) => {
      if (!x.group) {
        out.push(x)
        return
      }
      if (out.length) out.push({ spacer: `s-${x.group.groupId}` })
      out.push(x)
      x.matches.forEach((v, j) => out.push({ variantRow: v, last: j === x.matches.length - 1 }))
      if (i < products.length - 1) out.push({ spacer: `e-${x.group.groupId}` })
    })
    return out
  }, [products])
  const keyOfRow = (x) => (x.spacer ? x.spacer : x.variantRow ? x.variantRow.id : rowId(x))
  const selectedRow = useMemo(() => (selectedId ? list.findIndex((x) => !x.spacer && keyOfRow(x) === selectedId) : -1), [list, selectedId])
  // новий пошук / фільтр / сортування — таблиця знову з першого рядка
  const frame = useRef(null)
  // ↑ / ↓ — попередній / наступний товар (права панель — за ним)
  const ids = useMemo(() => list.filter((x) => !x.spacer).map(keyOfRow), [list])
  useArrowSelect({ ids, selectedId, onSelect, frameRef: frame })
  // тисячі товарів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const virtual = useVirtualRows({ count: list.length, scrollRef: frame, keyOf: (i) => keyOfRow(list[i]), scrollTo: selectedRow })
  // усі товари рядків (варіанти — кожен), для галочки «вибрати всі»
  const allIds = useMemo(() => products.flatMap((x) => (x.group ? x.group.variants.map((p) => p.id) : [x.id])), [products])
  useEffect(() => {
    if (frame.current) frame.current.scrollTop = 0
  }, [resetKey])
  const sv = useStockView(network)
  const currencies = network.currencies ?? []
  // група рядка: { name — сама група, parent — шлях до неї «Генератори / Бензинові» або '' }
  const paths = useMemo(() => new Map(groups.map((g) => [g.id, { name: g.name, parent: g.parentId ? groupPath(groups, g.parentId) : '' }])), [groups])
  const hasGroups = groups.length > 0
  const cols = 3 + (checked ? 1 : 0) + (showSku ? 1 : 0) + (showCode ? 1 : 0) + (hasGroups ? 1 : 0) + (showPurchase ? 1 : 0) + (places?.length ?? 0)
  // спільне для всіх рядків — один об’єкт, поки нічого з цього не змінилось (рядки memo не перемальовуються)
  const ctx = useMemo(
    () => ({ network, store, places, sv, currencies, rates, paths, showSku, showCode, hasGroups, showPurchase, checkable: Boolean(checked), searching }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [network, store, places, sv, rates, paths, showSku, showCode, hasGroups, showPurchase, Boolean(checked), searching]
  )
  const { allOn, someOn } = useMemo(() => {
    if (!checked?.size) return { allOn: false, someOn: false }
    return { allOn: allIds.length > 0 && allIds.every((id) => checked.has(id)), someOn: allIds.some((id) => checked.has(id)) }
  }, [allIds, checked])
  // телефон — картками замість таблиці (рішення власника 2026-12-02), порціями по 150, як плитки каси
  const { isMobile } = useSidebar()
  const shown = useShownRows(isMobile ? products.length : 0, `${resetKey}|${products.length}`)
  if (isMobile) {
    return (
      <ProductCards
        items={products}
        count={shown.count}
        sentinel={shown.sentinel}
        ctx={ctx}
        checked={checked}
        onCheck={onCheck}
        onSelect={onSelect}
        empty={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'}
        emptyActions={total === 0 ? emptyActions : null}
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
            <SortHead label="Назва" column="name" sort={sort} onSort={onSort} />
            {showSku && <TableHead className="text-left @max-[44rem]:hidden">Артикул</TableHead>}
            {showCode && <TableHead className="text-left @max-[50rem]:hidden">Штрихкод</TableHead>}
            {hasGroups && <TableHead className="text-left @max-[40rem]:hidden">Група</TableHead>}
            {showPurchase && <SortHead label="Закупівля" column="purchase" sort={sort} onSort={onSort} className="@max-[34rem]:hidden" />}
            <SortHead label="Ціна" column="sale" sort={sort} onSort={onSort} />
            {places?.map((x) => (
              <TableHead key={x.key} className="text-right @max-[56rem]:hidden">
                <span className="inline-block max-w-32 truncate align-bottom" title={x.item.name}>
                  {x.item.name}
                </span>
              </TableHead>
            ))}
            <SortHead label={places ? 'Усього' : 'Кількість'} column="stock" sort={sort} onSort={onSort} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.length === 0 ? (
            // порожньо: товарів ще немає або пошук нічого не знайшов («Додати товар» — над таблицею)
            <EmptyTableRow colSpan={cols} icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'}>
              {total === 0 && emptyActions}
            </EmptyTableRow>
          ) : (
            <>
              <VirtualSpacer height={virtual.top} colSpan={cols} />
              {virtual.rows.map(({ index, key }) => {
                const p = list[index]
                const measure = { rowRef: virtual.virtualizer.measureElement, index }
                if (p.spacer) {
                  return (
                    <tr key={key} ref={virtual.virtualizer.measureElement} data-index={index} aria-hidden="true">
                      <td colSpan={cols} className="h-1.5 p-0" />
                    </tr>
                  )
                }
                if (p.variantRow) {
                  const v = p.variantRow
                  return (
                    <ProductRow
                      key={key}
                      {...measure}
                      product={v}
                      label={optionLabel(v)}
                      edge={p.last ? 'bottom' : 'middle'}
                      selected={v.id === selectedId}
                      isChecked={Boolean(checked?.has(v.id))}
                      ctx={ctx}
                      onSelect={onSelect}
                      onCheck={onCheck}
                    />
                  )
                }
                if (p.group) {
                  const on = p.group.variants.filter((v) => checked?.has(v.id)).length
                  return (
                    <GroupRow
                      key={key}
                      {...measure}
                      item={p}
                      selected={rowId(p) === selectedId}
                      checkedCount={on}
                      ctx={ctx}
                      onSelect={onSelect}
                      onCheck={onCheck}
                    />
                  )
                }
                return <ProductRow key={key} {...measure} product={p} selected={p.id === selectedId} isChecked={Boolean(checked?.has(p.id))} ctx={ctx} onSelect={onSelect} onCheck={onCheck} />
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
/** Тло блоку товару з характеристиками — прямокутне, без заокруглень (рішення власника 2026-11-22). */
const BLOCK = '[&>td]:bg-gs-a100'
const BLOCK_EDGE = { top: '', middle: '', bottom: '' }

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

const ProductRow = memo(function ProductRow({ rowRef, index, product, selected, isChecked, ctx, onSelect, onCheck, label = null, edge = null }) {
  const { network, store, places, sv, currencies, rates, paths, showSku, showCode, hasGroups, showPurchase, checkable } = ctx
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
      className={cn(
        'cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue',
        edge && BLOCK,
        edge && BLOCK_EDGE[edge]
      )}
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
      <TableCell className={cn('min-w-48 text-left whitespace-normal @max-[34rem]:min-w-28', label ? 'text-gs-900' : 'font-medium')}>
        {/* варіант — лише значення характеристик («Синій · M»): назва товару — у рядку-заголовку блоку */}
        {label ?? product.name}
        {/* вузька таблиця (панель праворуч): стовпців «Артикул» / «Штрихкод» немає — вони під назвою */}
        {(product.sku || product.code) && (
          <span className={cn('mt-0.5 hidden font-mono text-xs font-normal text-muted-foreground', product.code ? '@max-[50rem]:block' : '@max-[44rem]:block')}>
            {product.sku && <span className="hidden @max-[44rem]:inline">{product.sku}</span>}
            {product.sku && product.code && <span className="hidden @max-[44rem]:inline"> · </span>}
            {product.code}
          </span>
        )}
      </TableCell>
      {showSku && <TableCell className="text-left font-mono text-muted-foreground @max-[44rem]:hidden">{product.sku || <span className="font-sans">—</span>}</TableCell>}
      {showCode && <TableCell className="text-left font-mono text-muted-foreground @max-[50rem]:hidden">{product.code || <span className="font-sans">—</span>}</TableCell>}
      {hasGroups && <GroupCell group={paths.get(product.groupId)} />}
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

/**
 * Діапазон цін варіантів: «1 450–1 650 ₴» (усі в одній валюті — у ній; різні — у гривнях за курсом); однакові — одна ціна.
 */
function RangeCell({ variants, field, currencyField, currencies, rates, rounding = null, className }) {
  const text = rangeText(variants, field, currencyField, currencies, rates, rounding)
  if (!text) return <TableCell className={cn('text-right text-muted-foreground', className)}>—</TableCell>
  return <TableCell className={cn('text-right whitespace-nowrap tabular-nums', className)}>{text}</TableCell>
}

/** Ціни варіантів діапазоном «100–150 ₴» (одна ціна — одна сума) або null. */
/** rounding — для ціни продажу: діапазон у гривнях — за заокругленням мережі (ціни в іншій валюті — як введені). */
function rangeText(variants, field, currencyField, currencies, rates, rounding = null) {
  const codes = new Set(variants.map((p) => p[currencyField] || BASE_CURRENCY))
  const one = codes.size === 1 ? [...codes][0] : null
  const values = variants.map((p) => {
    const n = Number(p[field])
    if (!Number.isFinite(n)) return NaN
    const code = p[currencyField] || BASE_CURRENCY
    if (one && one !== BASE_CURRENCY) return n
    return roundPrice(code === BASE_CURRENCY ? n : toUah(n, resolveRate(currencies, code, rates)), rounding)
  })
  const r = range(values)
  if (!r) return null
  const code = one || BASE_CURRENCY
  const kind = kindOf(currencies, code)
  return r.min === r.max
    ? formatAmount(r.min, code, kind)
    : `${formatAmount(r.min, code, kind).replace(/\s?[^\d\s.,]+$/u, '')}–${formatAmount(r.max, code, kind)}`
}

/**
 * Рядок товару з характеристиками (рішення власника 2026-11-22, макет А2): назва → під нею «12 варіантів · Колір, Розмір»
 * (пошук знайшов не всі — «Знайдено: Синій · M»); ціни — діапазоном; кількість — разом по всіх варіантах тут (жовтим —
 * хоч один варіант нижче мінімуму). Під ним — кожен варіант своїм рядком, разом одним блоком (рішення власника 2026-11-22).
 * Галочка — усі варіанти товару (дії над кількома: група, ціна, етикетки).
 */
const GroupRow = memo(function GroupRow({ rowRef, index, item, selected, checkedCount, ctx, onSelect, onCheck }) {
  const { network, store, places, sv, currencies, rates, paths, showSku, showCode, hasGroups, showPurchase, checkable, searching } = ctx
  const { group, matches } = item
  const id = `g:${group.groupId}`
  const first = group.variants[0]
  const here = places ? round3(places.reduce((acc, x) => acc + groupIn(group, x.item.id, sv), 0)) : groupIn(group, store.id, sv)
  const lowCount = places ? 0 : lowVariants(group, store.id, sv)
  const partial = searching && matches.length < group.variants.length
  const ids = group.variants.map((p) => p.id)
  return (
    <TableRow
      ref={rowRef}
      data-index={index}
      data-row-id={id}
      tabIndex={0}
      aria-selected={selected}
      aria-label={`${group.base} — ${group.variants.length} варіантів, подробиці`}
      data-state={selected || checkedCount > 0 ? 'selected' : undefined}
      onClick={() => onSelect(id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(id)
        }
      }}
      className={cn('cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue', BLOCK, BLOCK_EDGE.top)}
    >
      {checkable && (
        <TableCell className="w-12 py-0 pr-0 pl-2" onClick={(e) => e.stopPropagation()}>
          <Checkbox
            label={`Вибрати «${group.base}» (усі варіанти)`}
            checked={checkedCount === ids.length}
            indeterminate={checkedCount > 0 && checkedCount < ids.length}
            onChange={(on) => onCheck(ids, on)}
          />
        </TableCell>
      )}
      <TableCell className="min-w-48 text-left whitespace-normal @max-[34rem]:min-w-28">
        <span className="font-medium">{group.base}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {partial
            ? `Знайдено ${matches.length} з ${group.variants.length} варіантів`
            : `${plural(group.variants.length, VARIANT_FORMS)} · ${group.attributes.map((a) => a.name).join(', ')}`}
        </span>
      </TableCell>
      {showSku && <TableCell className="@max-[44rem]:hidden" />}
      {showCode && <TableCell className="@max-[50rem]:hidden" />}
      {hasGroups && <GroupCell group={paths.get(first.groupId)} />}
      {showPurchase && <RangeCell variants={group.variants} field="purchasePrice" currencyField="purchaseCurrency" currencies={currencies} rates={rates} className="@max-[34rem]:hidden" />}
      <RangeCell variants={group.variants} field="salePrice" currencyField="saleCurrency" currencies={currencies} rates={rates} rounding={roundingOf(network)} />
      {places?.map((x) => {
        const low = lowVariants(group, x.item.id, sv)
        return <PlaceCell key={x.key} state={groupStateAt(group, x.item.id, sv)} text={sv.text(groupIn(group, x.item.id, sv), null, x.item.id)} note={low > 0 ? `мало: ${low} вар.` : ''} />
      })}
      <TableCell className="text-right tabular-nums">
        <div className="flex flex-col items-end gap-1">
          <StockBadge state={places ? stockState(here) : groupStateAt(group, store.id, sv)} text={sv.text(here, first.unit, places ? null : store.id)} />
          {lowCount > 0 && <span className="text-xs text-muted-foreground">мало: {lowCount} вар.</span>}
          {places && <PlaceLines items={places.map((x) => ({ key: x.key, name: x.item.name, text: sv.text(groupIn(group, x.item.id, sv), null, x.item.id), state: groupStateAt(group, x.item.id, sv) }))} />}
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
  return <StorePage kind={current.kind} itemId={current.item.id} picker={picker} places={all ? everyPlace : null} />
}
