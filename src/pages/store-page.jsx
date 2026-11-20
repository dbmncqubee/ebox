import { useEffect, useMemo, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { productMatchesCode } from '@/lib/barcode'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronRight, FileDown, FolderTree, Minus, PackageOpen, Pencil, Printer, TriangleAlert, Upload } from 'lucide-react'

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
import { AddProductMenu } from '@/components/products/add-product-menu'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useNetwork } from '@/hooks/use-networks'
import { useNetworkProducts } from '@/hooks/use-products'
import { useRates } from '@/hooks/use-rates'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { can, canNetwork, soloOf } from '@/lib/networks'
import { GroupsDialog } from '@/components/networks/network-groups-tab'
import { locationPath, networkPath, networkProductsPath } from '@/lib/routes'
import { matchesProduct } from '@/lib/product-search'
import { playScanSignal } from '@/lib/scan-sound'
import { deleteProduct, minStockAt, stockAt, UNITS } from '@/lib/products'
import { BulkBar } from '@/components/products/bulk-actions'
import { cn } from '@/lib/utils'
import { groupPath, groupsOf, groupTree, withDescendants } from '@/lib/discounts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TABLE_FRAME } from '@/components/table-frame'
import { roundingOf, roundPrice } from '@/lib/rounding'
import { EmptyTableRow } from '@/components/empty-state'
import { Pill } from '@/components/pill'
import { Segmented } from '@/components/segmented'
import { ProductPhoto } from '@/components/product-photo'
import { collapseVariants, optionLabel, range, variantGroups } from '@/lib/variants'

/** «Варіанти: Разом / Окремо» на «Товарах» — вибір пам’ятає пристрій. */
const VARIANTS_VIEW_KEY = 'ebox.productsVariantsView'
function readVariantsView() {
  try {
    return localStorage.getItem(VARIANTS_VIEW_KEY) === 'flat' ? 'flat' : 'grouped'
  } catch {
    return 'grouped'
  }
}

const amount = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })

/**
 * Сторінка магазину «Товари»: каталог мережі (товар один на всю мережу) з кількістю
 * в цьому магазині. Кнопок у рядках немає: натиснули на товар — праворуч панель із
 * фото, подробицями й залишками в мережі; знизу «Видалити» (іконка), «Етикетка», «Редагувати».
 * Блоки через 24px (gap-4); пошук → таблиця 16px (gap-4).
 */
export function StorePage({ kind = 'stores', itemId: itemIdProp, picker }) {
  const params = useParams()
  const networkId = params.networkId
  const itemId = itemIdProp ?? params.itemId
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
  const products = useNetworkProducts(networkId)
  const [query, setQuery] = useState('')
  // фільтр групи: 'all' | 'none' (без групи) | id групи (разом із підгрупами)
  const [groupFilter, setGroupFilter] = useState('all')
  // вікно «Групи товарів» (створити, змінити, видалити групи й підгрупи)
  const [groupsOpen, setGroupsOpen] = useState(false)
  // Excel — один на сторінку: кнопка «Excel» і кнопки порожнього списку
  const canPurchase = Boolean(network && store && can(network, store.id, 'purchasePrice'))
  const excel = useProductsExcel({ network, store, products, showPurchase: canPurchase })
  const [selectedId, setSelectedId] = useState(null)
  // вікно товару: 'new:plain' / 'new:variants' — створення товару цього виду (меню «Додати товар»), true — редагування вибраного
  const [dialog, setDialog] = useState(null)
  // товар, для якого відкрито «Друк етикетки» (або кілька — масив, з панелі вибраних)
  const [printFor, setPrintFor] = useState(null)
  // «Закінчується»: лише товари з залишком нижче мінімального (тут)
  const [lowOnly, setLowOnly] = useState(false)
  // сортування за стовпцем: name | sale | purchase | stock; dir 1 / -1
  const [sort, setSort] = useState({ key: 'name', dir: 1 })
  // галочки в рядках — дії над кількома товарами
  const [checked, setChecked] = useState(() => new Set())
  // варіанти товару (lib/variants): «Разом» — один рядок, що розгортається; «Окремо» — кожен варіант своїм рядком
  const [variantsView, setVariantsView] = useState(readVariantsView)
  const groupsOfVariants = useMemo(() => variantGroups(products), [products])

  useEffect(() => {
    if (store) document.title = `Товари · ${store.name} — EBox`
  }, [store])

  const trimmed = query.trim()
  const groups = useMemo(() => groupsOf(network), [network])
  const tree = useMemo(() => groupTree(groups), [groups])
  // вибрану групу видалили — знову «Усі групи»
  const activeGroup = groupFilter === 'all' || groupFilter === 'none' || groups.some((g) => g.id === groupFilter) ? groupFilter : 'all'
  const isLow = (p) => Boolean(store) && minStockAt(p, store.id) > 0 && stockAt(p, store.id) < minStockAt(p, store.id)
  const lowCount = store ? products.filter(isLow).length : 0
  const low = lowOnly && lowCount > 0
  const filtered = useMemo(() => {
    const inGroup =
      activeGroup === 'all' ? null : activeGroup === 'none' ? (p) => !p.groupId || !groups.some((g) => g.id === p.groupId) : ((ids) => (p) => ids.has(p.groupId))(withDescendants(groups, activeGroup))
    const list = products.filter((p) => (!inGroup || inGroup(p)) && (!low || isLow(p)) && matchesProduct(p, trimmed))
    const value = {
      name: (p) => p.name,
      sale: (p) => Number(p.salePrice) || 0,
      purchase: (p) => Number(p.purchasePrice) || 0,
      stock: (p) => (store ? stockAt(p, store.id) : 0),
    }[sort.key]
    return [...list].sort((a, b) => {
      const x = value(a)
      const y = value(b)
      const c = typeof x === 'string' ? x.localeCompare(y, 'uk') : x - y
      return c * sort.dir || a.name.localeCompare(b.name, 'uk')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, trimmed, groups, activeGroup, low, sort, store])
  // вибрані, яких уже немає (видалили), — не рахуємо
  const checkedIds = products.filter((p) => checked.has(p.id)).map((p) => p.id)

  if (!network || !store) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  // точка мережі: «Товари» — на сторінці мережі (з цією точкою вибраною); окремий магазин — тут
  if (!itemIdProp && !soloOf(network)) return <Navigate to={networkProductsPath(network.id, `${kind}:${store.id}`)} replace />
  if (!can(network, store.id, 'productsView')) return <Navigate to={locationPath(network.id, kind, store.id)} replace />

  // правила учасника в цій точці (власник — усі)
  const rule = (key) => can(network, store.id, key)
  const canAdd = rule('productsAdd')
  const canEdit = rule('productsEdit')
  const canDelete = rule('productsDelete')
  const canLabels = rule('labelsPrint')
  const showPurchase = rule('purchasePrice')
  // Після видалення товару його немає в списку — панель і вікно закриються самі.
  const selected = products.find((p) => p.id === selectedId)

  // «Додати товар ⌄» — вибір виду: звичайний / з варіантами / підакцизний (поки «Скоро»); у кожного своє вікно
  const addButton = canAdd && <AddProductMenu className="max-sm:min-w-0 max-sm:flex-1" onPick={(kind) => setDialog(`new:${kind}`)} />
  const newKind = typeof dialog === 'string' && dialog.startsWith('new:') ? dialog.slice(4) : null

  return (
    <>
      <StoreLayout
        hasPanel={Boolean(selected)}
        panel={
          <SidePanel
            open={Boolean(selected)}
            onOpenChange={(open) => !open && setSelectedId(null)}
            title={selected?.name ?? ''}
            footer={
              selected && (
                // усе іконками 40px: «Видалити» ліворуч … «Етикетка» → «Редагувати» праворуч, 16px
                <div className="flex items-center justify-end gap-2">
                  {canDelete && (
                    <ConfirmDeleteButton
                      iconOnly
                      look="panelIcon"
                      label="Видалити товар"
                      className="mr-auto"
                      title={`Видалити товар «${selected.name}»?`}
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
            {selected && (
              <ProductDetails key={selected.id} network={network} store={store} product={selected} showPurchase={showPurchase} />
            )}
          </SidePanel>
        }
      >
        <PageHeader title="Товари" description={store.name} />
        {/* [точка залишку — у мережі] → пошук → група → «Закінчується» → кнопки праворуч; не вміщаються — переносяться рядком (пошук не стискається); 8px */}
        <div className="flex flex-wrap items-center gap-2">
          {picker}
          <SearchField
            value={query}
            onChange={setQuery}
            className="flex min-w-64 flex-1 items-center gap-2"
            // камера: точний збіг артикулу чи коду — одразу панель товару; інакше — низький сигнал
            onScan={(code, { source }) => {
              setQuery(code) // замінює вміст поля, а не дописує
              const product = products.find((p) => productMatchesCode(p, code))
              // ручний сканер пищить сам; камера — коротко, коли знайдено
              if (!product) playScanSignal('notFound')
              else if (source === 'camera') playScanSignal('found')
              if (product) setSelectedId(product.id)
            }}
          />
          {/* група (з підгрупами) — лише коли групи є; з sm — 224px */}
          {tree.length > 0 && (
            <Select value={activeGroup} onValueChange={setGroupFilter}>
              <SelectTrigger aria-label="Група товарів" className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all" className="min-h-10">
                  Усі групи
                </SelectItem>
                {tree.map((g) => (
                  <SelectItem key={g.id} value={g.id} className="min-h-10">
                    <span className="truncate in-data-[slot=select-trigger]:hidden" style={{ paddingLeft: `${g.depth}rem` }}>
                      {g.name}
                    </span>
                    <span className="hidden truncate in-data-[slot=select-trigger]:inline">{g.path}</span>
                  </SelectItem>
                ))}
                <SelectItem value="none" className="min-h-10">
                  Без групи
                </SelectItem>
              </SelectContent>
            </Select>
          )}
          {/* «Закінчується · N» — лише коли такі є: показати тільки їх */}
          {lowCount > 0 && (
            <Pill selected={low} tone="warning" className="self-start sm:self-center" onClick={() => setLowOnly((v) => !v)}>
              <TriangleAlert aria-hidden="true" />
              Закінчується · {lowCount}
            </Pill>
          )}
          {/* «Варіанти: Разом / Окремо» — лише коли в мережі є товари з варіантами */}
          {groupsOfVariants.size > 0 && (
            <Segmented
              label="Варіанти"
              stretch={false}
              value={variantsView}
              onChange={(value) => {
                setVariantsView(value)
                try {
                  localStorage.setItem(VARIANTS_VIEW_KEY, value)
                } catch {
                  // без сховища — вибір лише до перезавантаження
                }
              }}
              options={[
                { value: 'grouped', label: 'Разом' },
                { value: 'flat', label: 'Окремо' },
              ]}
            />
          )}
          <p role="status" className="sr-only">
            {trimmed || activeGroup !== 'all' || low ? `Знайдено: ${filtered.length} з ${products.length}` : ''}
          </p>
          {/* «Excel» (вивантажити / завантажити) → «Додати товар», праворуч від пошуку, 8px */}
          <div className="ml-auto flex flex-wrap justify-end gap-2 max-sm:w-full max-sm:flex-nowrap">
            {/* «Групи» — правило «Групи товарів і знижки» (власник — завжди) */}
            {canNetwork(network, 'productGroups') && (
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setGroupsOpen(true)}>
                <FolderTree aria-hidden="true" />
                Групи
              </Button>
            )}
            <ProductsExcelButton excel={excel} />
            {addButton}
          </div>
        </div>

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
          products={filtered}
          variantGroups={variantsView === 'grouped' ? groupsOfVariants : null}
          searching={Boolean(trimmed)}
          total={products.length}
          selectedId={selected?.id}
          showPurchase={showPurchase}
          onSelect={setSelectedId}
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
          onCheck={(ids, on) =>
            setChecked((cur) => {
              const next = new Set(cur)
              for (const id of ids) {
                if (on) next.add(id)
                else next.delete(id)
              }
              return next
            })
          }
          showSku={products.length === 0 || products.some((p) => p.sku)}
          showCode={products.length === 0 || products.some((p) => p.code)}
          // порожньо — одразу що робити: з Excel (і шаблон для заповнення); «Додати товар» — уже вгорі праворуч
          emptyActions={
            products.length === 0 && excel.canImport && (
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
        // Одне вікно: «Додати товар» — порожнє, «Редагувати» — з даними товару
        <ProductDialog
          network={network}
          store={store}
          product={newKind ? undefined : selected}
          kind={newKind ?? 'plain'}
          open={(Boolean(newKind) && canAdd) || (dialog === true && canEdit && Boolean(selected))}
          onOpenChange={(open) => !open && setDialog(null)}
          onPrintLabel={canLabels ? setPrintFor : undefined}
          showPurchase={showPurchase}
        />
      )}
      <PrintLabelDialog
        network={network}
        store={store}
        // свіжі дані товару (після збереження), якщо він уже є в списку; масив — кілька вибраних
        product={printFor && !Array.isArray(printFor) ? (products.find((p) => p.id === printFor.id) ?? printFor) : null}
        products={Array.isArray(printFor) ? printFor : undefined}
        open={Boolean(printFor)}
        onOpenChange={(open) => !open && setPrintFor(null)}
      />
    </>
  )
}

/** Ціна у валюті товару (праворуч); якщо не гривня — під нею сума в гривнях (4px). */
function PriceCell({ value, code = BASE_CURRENCY, currencies, rates, rounding = null, className }) {
  const isBase = !code || code === BASE_CURRENCY
  const uah = isBase ? null : roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
  // ціни не вказано — риска, а не «0,00 ₴»
  if (value == null || value === '') return <TableCell className={cn('text-right text-muted-foreground', className)}>—</TableCell>
  return (
    <TableCell className={cn('text-right tabular-nums', className)}>
      <div className="flex flex-col items-end gap-1">
        <span>{formatAmount(value, code || BASE_CURRENCY, kindOf(currencies, code))}</span>
        {!isBase && (
          <span className="text-xs text-muted-foreground">
            {uah == null ? (rates.loading ? 'курс оновлюється…' : 'курс недоступний') : `≈ ${formatUah(uah)}`}
          </span>
        )}
      </div>
    </TableCell>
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
          'inline-flex h-8 items-center gap-1 rounded-md font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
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
 * Галочка в стилі програми (рішення власника 2026-11-17: менша, не системна): квадрат 16px, заокруглення 5px,
 * прозора з помітною сірою рамкою (видно й на виділеному рядку); вибрано — зелена з білою галочкою, «частково» — зелена з рисочкою.
 * Ціль для натискання — уся комірка 40px (label довкола).
 */
function Checkbox({ checked, indeterminate = false, onChange, label }) {
  return (
    <label className="relative flex size-10 cursor-pointer items-center justify-center rounded-md">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate
        }}
        onChange={(e) => onChange(e.target.checked)}
        className="peer size-4 cursor-pointer appearance-none rounded-[0.3125rem] bg-(--field-bg) shadow-(--lift) outline-none hover:not-checked:not-indeterminate:bg-(--btn-bg-hover) transition-colors checked:bg-primary indeterminate:bg-primary focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-indeterminate:block" aria-hidden="true" />
    </label>
  )
}

/**
 * Таблиця товарів (рішення власника 2026-11-17 — читається очима): ☐ → Назва (першою, ліворуч) → Артикул → Код
 * (стовпця немає, якщо в жодного товару значення немає) → Група → Закупівля → Ціна → Кількість (числа праворуч).
 * Назва, ціни й кількість сортуються натисканням на заголовок. Кількість нижче мінімальної — жовтим і «мін. N» під нею.
 * Рядок — кнопка (мишею, Enter / пробіл): панель товару; галочка — вибір для дій над кількома.
 * Комірка: по боках 16px, зверху/знизу 8px. На телефоні таблиця прокручується вбік у рамці.
 */
function ProductsTable({ network, store, products, variantGroups: vGroups = null, searching = false, total, selectedId, onSelect, showPurchase, emptyActions, groups, sort, onSort, checked, onCheck, showSku = true, showCode = true }) {
  const rates = useRates()
  // розгорнуті товари з варіантами (groupId); під час пошуку — усі знайдені розгорнуті, як і той, де вибраний варіант
  // явно розгорнуті / згорнуті користувачем (groupId → true / false); інакше — розгорнуто під час пошуку чи з вибраним варіантом
  const [open, setOpen] = useState(() => new Map())
  const items = useMemo(() => (vGroups ? collapseVariants(products, vGroups) : products), [products, vGroups])
  const currencies = network.currencies ?? []
  const paths = useMemo(() => new Map(groups.map((g) => [g.id, groupPath(groups, g.id)])), [groups])
  const hasGroups = groups.length > 0
  const cols = 3 + (checked ? 1 : 0) + (showSku ? 1 : 0) + (showCode ? 1 : 0) + (hasGroups ? 1 : 0) + (showPurchase ? 1 : 0)
  const allOn = Boolean(checked) && products.length > 0 && products.every((p) => checked.has(p.id))
  const someOn = Boolean(checked) && products.some((p) => checked.has(p.id))

  return (
    <div className={TABLE_FRAME}>
      <Table className="[&_td]:px-4 [&_th]:px-4 @max-[34rem]:[&_td]:px-2 @max-[34rem]:[&_th]:px-2">
        <TableHeader>
          <TableRow>
            {checked && (
              <TableHead className="w-12 py-0 pr-0 pl-2">
                <Checkbox
                  label="Вибрати всі показані товари"
                  checked={allOn}
                  indeterminate={someOn && !allOn}
                  onChange={(on) => onCheck(products.map((p) => p.id), on)}
                />
              </TableHead>
            )}
            <SortHead label="Назва" column="name" sort={sort} onSort={onSort} />
            {showSku && <TableHead className="text-left @max-[44rem]:hidden">Артикул</TableHead>}
            {showCode && <TableHead className="text-left @max-[50rem]:hidden">Код</TableHead>}
            {hasGroups && <TableHead className="text-left @max-[40rem]:hidden">Група</TableHead>}
            {showPurchase && <SortHead label="Закупівля" column="purchase" sort={sort} onSort={onSort} className="@max-[34rem]:hidden" />}
            <SortHead label="Ціна" column="sale" sort={sort} onSort={onSort} />
            <SortHead label="Кількість" column="stock" sort={sort} onSort={onSort} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.length === 0 ? (
            // порожньо: товарів ще немає або пошук нічого не знайшов («Додати товар» — над таблицею)
            <EmptyTableRow colSpan={cols} icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'}>
              {total === 0 && emptyActions}
            </EmptyTableRow>
          ) : (
            items.flatMap((item) => {
              if (!item.group) return [renderRow(item)]
              const { group, matches } = item
              const expanded = open.has(group.groupId) ? open.get(group.groupId) : searching || matches.some((p) => p.id === selectedId)
              return [renderGroup(group, matches, expanded), ...(expanded ? matches.map((p) => renderRow(p, true)) : [])]
            })
          )}
        </TableBody>
      </Table>
    </div>
  )

  /** Рядок товару з варіантами: ☐ (усі варіанти) · ⌄ назва «N варіантів · Колір, Розмір» · — · — · група · діапазон цін · разом. */
  function renderGroup(group, matches, expanded) {
    const all = group.variants
    const ids = all.map((p) => p.id)
    const on = checked ? ids.filter((id) => checked.has(id)).length : 0
    const here = all.reduce((acc, p) => acc + stockAt(p, store.id), 0)
    const unit = UNITS[all[0]?.unit]?.short ?? ''
    const sameCurrency = (field) => all.every((p) => (p[field] || BASE_CURRENCY) === (all[0][field] || BASE_CURRENCY))
    const priceText = (field, currencyField) => {
      const r = range(all.map((p) => Number(p[field])).filter((n) => n > 0))
      if (!r) return '—'
      if (!sameCurrency(currencyField)) return 'різна'
      const code = all[0][currencyField] || BASE_CURRENCY
      const fmt = (n) => formatAmount(n, code, kindOf(currencies, code))
      return r.min === r.max ? fmt(r.min) : `${fmt(r.min)} – ${fmt(r.max)}`
    }
    const toggle = () => setOpen((cur) => new Map(cur).set(group.groupId, !expanded))
    const photo = all.find((p) => p.photos?.length)
    return (
      <TableRow
        key={`g-${group.groupId}`}
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={`${group.base} — ${all.length} варіантів, ${expanded ? 'згорнути' : 'розгорнути'}`}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            toggle()
          }
        }}
        className="cursor-pointer outline-none focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {checked && (
          <TableCell className="w-12 py-0 pr-0 pl-2" onClick={(e) => e.stopPropagation()}>
            <Checkbox label={`Вибрати всі варіанти «${group.base}»`} checked={on === ids.length} indeterminate={on > 0 && on < ids.length} onChange={(v) => onCheck(ids, v)} />
          </TableCell>
        )}
        <TableCell className="min-w-48 text-left whitespace-normal @max-[34rem]:min-w-28">
          <span className="flex items-center gap-2">
            {expanded ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            {photo && (
              <span aria-hidden="true" className="flex size-8 shrink-0 overflow-hidden rounded-md bg-control">
                <ProductPhoto src={photo.photos[photo.mainPhoto ?? 0] ?? photo.photos[0]} className="size-full object-cover" loading="lazy" />
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{group.base}</span>
              <span className="text-xs text-muted-foreground">
                {all.length} варіант{all.length % 10 === 1 && all.length % 100 !== 11 ? '' : [2, 3, 4].includes(all.length % 10) && ![12, 13, 14].includes(all.length % 100) ? 'и' : 'ів'}
                {group.attributes.length > 0 && ` · ${group.attributes.map((a) => a.name).join(', ')}`}
                {searching && matches.length < all.length && ` · знайдено ${matches.length}`}
              </span>
            </span>
          </span>
        </TableCell>
        {showSku && <TableCell className="text-left text-muted-foreground @max-[44rem]:hidden">—</TableCell>}
        {showCode && <TableCell className="text-left text-muted-foreground @max-[50rem]:hidden">—</TableCell>}
        {hasGroups && <TableCell className="max-w-56 truncate text-left text-muted-foreground @max-[40rem]:hidden">{paths.get(all[0]?.groupId) || '—'}</TableCell>}
        {showPurchase && <TableCell className="text-right tabular-nums @max-[34rem]:hidden">{priceText('purchasePrice', 'purchaseCurrency')}</TableCell>}
        <TableCell className="text-right font-medium tabular-nums">{priceText('salePrice', 'saleCurrency')}</TableCell>
        <TableCell className={cn('text-right font-medium tabular-nums', here === 0 && 'text-muted-foreground')}>
          {amount.format(here)} {unit}
        </TableCell>
      </TableRow>
    )
  }

  function renderRow(product, nested = false) {
              const selected = product.id === selectedId
              const here = stockAt(product, store.id)
              const min = minStockAt(product, store.id)
              const isLow = min > 0 && here < min
              const unit = UNITS[product.unit]?.short ?? ''
              return (
                <TableRow
                  key={product.id}
                  tabIndex={0}
                  aria-selected={selected}
                  aria-label={`${product.name} — подробиці`}
                  data-state={selected || checked?.has(product.id) ? 'selected' : undefined}
                  onClick={() => onSelect(product.id)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelect(product.id)
                    }
                  }}
                  className={cn('cursor-pointer outline-none focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset', nested && 'bg-(--btn-bg)')}
                >
                  {checked && (
                    <TableCell className="w-12 py-0 pr-0 pl-2" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        label={`Вибрати «${product.name}»`}
                        checked={checked.has(product.id)}
                        onChange={(on) => onCheck([product.id], on)}
                      />
                    </TableCell>
                  )}
                  <TableCell className={cn('min-w-48 text-left font-medium whitespace-normal @max-[34rem]:min-w-28', nested && 'pl-12')}>
                    {nested ? (
                      <span className="flex items-center gap-2">
                        {product.variant?.ownPhotos && product.photos?.length > 0 && (
                          <span aria-hidden="true" className="flex size-8 shrink-0 overflow-hidden rounded-md bg-control">
                            <ProductPhoto src={product.photos[product.mainPhoto ?? 0] ?? product.photos[0]} className="size-full object-cover" loading="lazy" />
                          </span>
                        )}
                        {optionLabel(product) || product.name}
                      </span>
                    ) : (
                      product.name
                    )}
                  </TableCell>
                  {showSku && <TableCell className="text-left font-mono text-muted-foreground @max-[44rem]:hidden">{product.sku || <span className="font-sans">—</span>}</TableCell>}
                  {showCode && <TableCell className="text-left font-mono text-muted-foreground @max-[50rem]:hidden">{product.code || <span className="font-sans">—</span>}</TableCell>}
                  {hasGroups && <TableCell className="max-w-56 truncate text-left text-muted-foreground @max-[40rem]:hidden">{paths.get(product.groupId) || '—'}</TableCell>}
                  {showPurchase && <PriceCell value={product.purchasePrice} code={product.purchaseCurrency} currencies={currencies} rates={rates} className="@max-[34rem]:hidden" />}
                  <PriceCell value={product.salePrice} code={product.saleCurrency} currencies={currencies} rates={rates} rounding={roundingOf(network)} />
                  <TableCell className="text-right tabular-nums">
                    <div className="flex flex-col items-end gap-1">
                      <span className={cn(here === 0 && !isLow && 'text-muted-foreground', isLow && 'font-medium text-amber-600 dark:text-amber-400')}>
                        {amount.format(here)} {unit}
                      </span>
                      {isLow && <span className="text-xs text-muted-foreground">мін. {amount.format(min)}</span>}
                    </div>
                  </TableCell>
                </TableRow>
              )
  }
}

const AT_KEY = (networkId) => `ebox.productsAt.${networkId}`

/**
 * «Товари» мережі (рішення власника 2026-11-20): та сама сторінка товарів, але в мережі, а не в магазині. Залишок,
 * «Закінчується» й правила — у точці, вибраній у списку «Залишок у …» (першим у рядку інструментів); вибір пам’ятає
 * пристрій. Точки — лише ті, де людині можна бачити товари. Окремий магазин сюди не веде — у нього «Товари» в точці.
 */
export function NetworkProductsPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const [search, setSearch] = useSearchParams()
  const places = useMemo(
    () =>
      network
        ? ['stores', 'warehouses'].flatMap((kind) =>
            network[kind].filter((x) => can(network, x.id, 'productsView')).map((x) => ({ key: `${kind}:${x.id}`, kind, item: x }))
          )
        : [],
    [network]
  )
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
  const wanted = search.get('at') || saved
  const current = places.find((p) => p.key === wanted) ?? places[0]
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
    places.length > 1 ? (
      <Select value={current.key} onValueChange={choose}>
        <SelectTrigger aria-label="Залишок у точці" className="w-full sm:w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {places.map((p) => (
            <SelectItem key={p.key} value={p.key}>
              {p.item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : null
  return <StorePage kind={current.kind} itemId={current.item.id} picker={picker} />
}
