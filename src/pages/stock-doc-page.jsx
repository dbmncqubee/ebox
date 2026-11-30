import { PageHeader } from '@/components/page'
import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useVirtualRows, VirtualSpacer } from '@/components/virtual-rows'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { hasProductCode, productsByCode } from '@/lib/barcode'
import { ArrowLeftRight, Check, PackageOpen, PackagePlus, Plus, Send, Store, Warehouse, X } from 'lucide-react'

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
import { SupplierField } from '@/components/store/supplier-field'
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
import { currencySymbol, formatAmount, kindOf } from '@/lib/currencies'
import { can, networkLocationsBrief, stockSight } from '@/lib/networks'
import { getHaveSnapshot, haveAt, subscribeHave } from '@/lib/stock-have'
import { productMatcher, warmProductSearch } from '@/lib/product-search'
import { getProductById, stockAt, UNITS } from '@/lib/products'
import { locationStockPath } from '@/lib/routes'
import { playScanSignal } from '@/lib/scan-sound'
import { sumByCurrency } from '@/lib/stock-doc-print'
import {
  deleteDraft,
  DOC_TYPES,
  editorOf,
  lineFromProduct,
  postDoc,
  receiptInstanceProblems,
  receiveTransfer,
  ruleFor,
  rejectRequest,
  sendTransfer,
  serialDocBlock,
  submitRequest,
  transferSide,
  updateDraft,
  WRITEOFF_REASONS,
} from '@/lib/stock-docs'
import { cn, newId, round3 } from '@/lib/utils'
import { isSerial, serialFields } from '@/lib/serial-core'
import { DocInstanceRows } from '@/components/products/product-serials'
import { TABLE_FRAME } from '@/components/table-frame'
import { DOC_ICONS } from '@/pages/stock-page'
import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { VariantQtyDialog } from '@/components/store/variant-qty-dialog'
import { collapseVariants, variantGroups } from '@/lib/variants'
import { ListBox } from '@/components/list-box'
import { PANEL_DL } from '@/components/panel-styles'

/** Головна дія документа словами (знахідний відмінок). */
const POST_LABELS = { receipt: 'Провести прихід', writeoff: 'Провести списання', inventory: 'Провести інвентаризацію', order: 'Замовлено' }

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
  // товар з характеристиками (рішення власника 2026-11-22, макет А4): у списку — одним рядком, кількість усіх варіантів —
  // сіткою «колір × розмір» у вікні (VariantQtyDialog); пошук знайшов один варіант — він звичайним рядком
  const vGroups = useMemo(() => variantGroups(products), [products])
  const [qtyFor, setQtyFor] = useState(null)
  // приймання переміщення — без сітки: кожен варіант рядком (приймають те, що надіслали)
  const receivingNow = doc?.type === 'transfer' && doc.status === 'sent'
  const pickList = useMemo(
    () => (receivingNow ? filtered : collapseVariants(filtered, vGroups).map((x) => (x.group && trimmed && x.matches.length === 1 && x.group.variants.length > 1 ? x.matches[0] : x))),
    [receivingNow, filtered, vGroups, trimmed]
  )
  /** Товар цієї мережі за id (покажчик знімка, а не новий Map на кожне перемальовування). */
  const productOf = (id) => {
    const p = id ? getProductById(id) : null
    return p && p.networkId === networkId ? p : undefined
  }
  // унікальні номери в приході: невписані й повтори в мережі — біля рядків номерів (провести не дасть postDoc). Лише коли
  // в документі є такі товари і лише коли змінились рядки чи товари (перевірка йде по всіх товарах мережі)
  const instanceProblems = useMemo(() => {
    if (doc?.type !== 'receipt' || !network || !doc.lines.some((l) => isSerial(productOf(l.productId)))) return []
    const placeNames = new Map([...(network.stores ?? []), ...(network.warehouses ?? [])].map((l) => [l.id, l.name]))
    return receiptInstanceProblems(doc.lines, products, (id) => placeNames.get(id) ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.type, doc?.lines, products, network])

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
  const currencies = network.currencies ?? []
  const byId = { get: productOf }

  const save = (patch) => {
    setError('')
    try {
      updateDraft(doc.id, patch)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти документ.')
    }
  }
  const setLines = (lines) => save({ lines })
  /** Рядок приходу товару з унікальними номерами: n порожніх рядків номерів (кількість = скільки номерів). */
  const blankInstances = (product, n) => Array.from({ length: n }, () => ({ id: newId(), values: serialFields(product).map(() => '') }))
  const add = (product, step = 1) => {
    const existing = doc.lines.find((l) => l.productId === product.id)
    setUnknownCode(null)
    // унікальні номери: списання, переміщення, інвентаризація таких товарів — ні (lib/stock-docs serialDocBlock)
    const blockedSerial = serialDocBlock(doc.type, product)
    if (blockedSerial && !receiving) {
      playScanSignal('notFound')
      setError(blockedSerial)
      return
    }
    // прихід: кожне натискання / скан — ще один рядок номерів
    if (doc.type === 'receipt' && isSerial(product)) {
      const more = blankInstances(product, Math.max(1, Math.round(step)))
      setLines(
        existing
          ? doc.lines.map((l) => (l.productId === product.id ? { ...l, instances: [...(l.instances ?? []), ...more], quantity: (l.instances?.length ?? 0) + more.length } : l))
          : [...doc.lines, { ...lineFromProduct(product, more.length), instances: more }]
      )
      return
    }
    if (receiving) {
      if (!existing) {
        playScanSignal('notFound')
        setError(`«${product.name}» немає в цьому переміщенні`)
        return
      }
      setLines(
        doc.lines.map((l) =>
          l.productId === product.id ? { ...l, received: round3((l.received ?? l.quantity) + step) } : l
        )
      )
      return
    }
    setLines(
      existing
        ? doc.lines.map((l) => (l.productId === product.id ? { ...l, quantity: round3(l.quantity + step) } : l))
        : [...doc.lines, lineFromProduct(product, step)]
    )
  }
  /** Кількості варіантів із сітки: більше нуля — додати / змінити позицію, нуль — прибрати. */
  const applyVariants = (map) => {
    let lines = doc.lines
    for (const [id, qty] of map) {
      const existing = lines.find((l) => l.productId === id)
      const product = byId.get(id)
      if (product && qty > 0 && serialDocBlock(doc.type, product)) {
        setError(serialDocBlock(doc.type, product))
        continue
      }
      // прихід товару з унікальними номерами: рядків номерів — скільки вибрали (уже вписані лишаються)
      const serialRows = (line) => {
        const have = line?.instances ?? []
        return have.length >= qty ? have.slice(0, qty) : [...have, ...blankInstances(product, qty - have.length)]
      }
      const withQty = (line) => (doc.type === 'receipt' && isSerial(product) ? { ...line, quantity: qty, instances: serialRows(line) } : { ...line, quantity: qty })
      if (qty > 0) {
        if (existing) lines = lines.map((l) => (l.productId === id ? withQty(l) : l))
        else if (product) lines = [...lines, withQty(lineFromProduct(product, qty))]
      } else if (existing) lines = lines.filter((l) => l.productId !== id)
    }
    setLines(lines)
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
      return
    }
    add(product)
    setQuery('')
    if (camera) playScanSignal('found')
  }

  // проведений прихід (з правилом «Друкувати етикетки») — у списку одразу вікно етикеток на все, що прийшло
  const toList = (id, labels = false) => navigate(`${locationStockPath(network.id, kind, store.id)}?doc=${id}${labels ? '&labels=1' : ''}`)
  const post = async () => {
    labelsAfter.current = !mode && doc.type === 'receipt' && can(network, store.id, 'labelsPrint')
    const done =
      mode === 'request'
        ? submitRequest(doc.id)
        : mode === 'receive'
          ? receiveTransfer(doc.id)
          : mode
            ? sendTransfer(doc.id)
            : postDoc(doc.id)
    toList(done.id, !mode && doc.type === 'receipt' && can(network, store.id, 'labelsPrint'))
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
    } else {
      showNotice({
        title: `${DOC_TYPES[done.type].label} № ${done.number} проведено`,
        text: `Документ у ${where}. Залишки оновлено.`,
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

  // унікальні номери в приході (instanceProblems вище); біля рядків — лише повтори номерів; невписане скаже «Провести»
  const problemOf = new Map(instanceProblems.filter((x) => x.id && x.kind === 'taken').map((x) => [x.id, x.message]))

  // підсумки
  const positions = doc.lines.length
  const qtyOf = (l) => (receiving ? (l.received ?? l.quantity) : l.quantity) || 0
  const totalQty = round3(doc.lines.reduce((acc, l) => acc + qtyOf(l), 0))
  const total = inventory
    ? null
    : sumByCurrency(doc.lines.map((l) => ({ amount: l.price != null ? qtyOf(l) * l.price : null, currency: l.currency })), currencies)
  // прихід / списання / інвентаризація: провести — окреме правило «Проводити документи»
  const canPost = transfer || doc.type === 'order' || can(network, store.id, 'stockPost')
  const canCreateProduct = can(network, store.id, 'productsAdd')
  const blocked = inventory
    ? doc.mode === 'partial' && positions === 0
    : receiving
      ? false
      : !doc.lines.some((l) => l.quantity > 0) || (mode === 'send' && !doc.toId) || (mode === 'request' && !doc.fromId)
  const actionLabel = { send: 'Відправити', request: 'Надіслати запит', approve: 'Відправити', receive: 'Прийняти' }[mode] ?? 'Провести'
  const ActionIcon = mode === 'request' || mode === 'send' || mode === 'approve' ? Send : Check
  const panelTitle =
    {
      send: 'Переміщення · чернетка',
      request: 'Запит товару · чернетка',
      approve: `Запит від «${doc.toName}»`,
      receive: `Прийняти від «${doc.fromName}»`,
    }[mode] ?? `${type.label} · чернетка`

  const panelBody = (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {transfer ? (
        <TransferHeader doc={doc} mode={mode} networkId={network.id} hereId={store.id} onChange={save} />
      ) : (
        <DocHeader doc={doc} network={network} docs={docs} onChange={save} />
      )}
      {doc.lines.length === 0 ? (
        <EmptyState icon={PackageOpen} title={inventory ? 'Скануйте або оберіть товари' : 'Додайте товари'} />
      ) : (
        <ListBox as="ul" aria-label="Позиції документа">
          {[...doc.lines].reverse().map((line) => (
            <DocLine
              key={line.productId}
              network={network}
              doc={doc}
              line={line}
              product={byId.get(line.productId)}
              store={store}
              mode={mode}
              currencies={currencies}
              canSetPrice={can(network, store.id, 'productsEdit')}
              instanceProblems={problemOf}
              onChange={(patch) => setLine(line.productId, patch)}
              onRemove={() => removeLine(line.productId)}
            />
          ))}
        </ListBox>
      )}
    </>
  )

  const panelFooter = (
    <>
      {/* підсумок: рядки «підпис → значення» по центру */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">Позицій · кількість</span>
          <span className="text-sm font-medium tabular-nums">
            {positions} · {amount.format(totalQty)}
          </span>
        </div>
        {total && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">На суму</span>
            <span className="text-2xl font-semibold tracking-tight leading-none tabular-nums">{total}</span>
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
          {canPost && (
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
          title={panelTitle}
          closable={!wide}
          actions={
            (!transfer || mode === 'send' || mode === 'request') && (
            <ConfirmDeleteButton
              iconOnly
              label="Видалити чернетку"
              title={`Видалити чернетку «${type.label}»?`}
              description="Документ ще не проведено — залишки не змінювались. Цю дію не можна скасувати."
              errorMessage="Не вдалося видалити чернетку."
              onDelete={async () => deleteDraft(doc.id)}
              onDeleted={() => navigate(locationStockPath(network.id, kind, store.id))}
            />
            )
          }
          footer={panelFooter}
        >
          {panelBody}
        </SidePanel>
      }
    >
      <PageHeader title={type.label} description={store.name} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchField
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
        {/* прихід: новий товар — те саме вікно, що на сторінці «Товари»; на телефоні під пошуком праворуч */}
        {doc.type === 'receipt' && canCreateProduct && (
          <div className="flex justify-end sm:ml-auto">
            <Button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setUnknownCode(null)
                setCreating(true)
              }}
            >
              <Plus aria-hidden="true" />
              Створити товар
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

      {/* приймання переміщення — без сітки: кожен варіант рядком (приймають те, що надіслали) */}
      <PickTable
        products={pickList}
        total={products.length}
        store={store}
        doc={doc}
        receiving={receiving}
        onAdd={(p) => add(p)}
        onPickGroup={setQtyFor}
      />
      <VariantQtyDialog
        group={qtyFor ? vGroups.get(qtyFor) : null}
        open={Boolean(qtyFor && vGroups.get(qtyFor))}
        onOpenChange={(open) => !open && setQtyFor(null)}
        storeId={store.id}
        current={new Map(doc.lines.map((l) => [l.productId, l.quantity]))}
        label={inventory ? 'Пораховано' : 'Кількість'}
        onApply={applyVariants}
      />

      {!wide && (
        <>
          <div className="h-16" aria-hidden="true" />
          {/* Нижня смуга «Документ · N поз.»; від краю 16px + «чубчик» телефона */}
          <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 px-3 pb-3">
            <Button type="button" className="w-full justify-between" aria-haspopup="dialog" onClick={() => setPanelOpen(true)}>
              <span className="flex items-center gap-2">
                {(() => {
                  const Icon = DOC_ICONS[doc.type]
                  return <Icon aria-hidden="true" />
                })()}
                {type.label}
              </span>
              <span className="tabular-nums">{positions} поз.</span>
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
                  ? `Замовити${doc.supplier ? ` у «${doc.supplier}»` : ''}?`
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
              ? 'Залишки всіх товарів тут стануть такими, як пораховано (не пораховані — 0). Проведений документ не змінюється.'
              : 'Залишки порахованих товарів стануть такими, як пораховано. Проведений документ не змінюється.'
            : doc.type === 'order'
              ? 'Замовлення отримає номер. Залишки не зміняться, доки товар не приймуть приходом.'
            : doc.type === 'receipt'
              ? `Товари додадуться до залишку, ціни закупівлі й продажу оновляться.${doc.payment && doc.payment.mode !== 'paid' && doc.supplierId ? ` Борг «${doc.supplier}» збільшиться.` : ''} Проведений документ не змінюється.`
              : 'Товари спишуться із залишку. Проведений документ не змінюється.'
        }
        confirmLabel={doc.type === 'order' ? 'Замовлено' : actionLabel}
        onConfirm={post}
      />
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
        onSaved={(product, { quantity, instances }) => {
          // створений товар — одразу в прихід із кількістю з вікна (не вказали — 1); з унікальними номерами — з номерами з вікна
          setLines([
            ...doc.lines,
            instances?.length
              ? { ...lineFromProduct(product, instances.length), instances }
              : isSerial(product)
                ? { ...lineFromProduct(product, 1), instances: blankInstances(product, 1) }
                : lineFromProduct(product, quantity > 0 ? quantity : 1),
          ])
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
      <div className="grid gap-3 sm:grid-cols-2">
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
            className="h-9"
          />
        </div>
      </div>
      {/* борг ведеться за карткою постачальника — без неї прихід вважається оплаченим */}
      {doc.supplierId && <PaymentFields doc={doc} currencies={network.currencies ?? []} onChange={onChange} />}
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

/** Оплата приходу: «Оплачено» · «Частково» (сума) · «У борг»; частково — лише коли всі позиції в одній валюті. */
function PaymentFields({ doc, currencies, onChange }) {
  const payment = doc.payment ?? { mode: 'paid' }
  const sums = docSums(doc)
  const currency = sums.size === 1 ? [...sums.keys()][0] : 'UAH'
  const total = sums.get(currency) ?? 0
  const [text, setText] = useState(payment.amount ? fmt(payment.amount) : '')
  const modes = PAYMENT_MODES.map((m) => (m.value === 'part' ? { ...m, disabled: sums.size > 1 } : m))
  const rest = Math.round((total - (Number(payment.amount) || 0)) * 100) / 100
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
          <p className="text-sm text-muted-foreground">{rest > 0 ? `Решта в борг: ${formatAmount(rest, currency, kindOf(currencies, currency))}` : 'Оплачено повністю — боргу не буде'}</p>
        </div>
      )}
    </div>
  )
}

/**
 * Позиція документа: назва → артикул · код → кількість (− поле +, 40px) і для приходу ціна
 * закупівлі (поле з валютою); для списання — «є N»; для інвентаризації — облік і різниця. ✕ — прибрати.
 */
function DocLine({ network, doc, line, product, store, mode, currencies, canSetPrice = false, instanceProblems = new Map(), onChange, onRemove }) {
  // прихід товару з унікальними номерами: замість кількості — рядки номерів (рядок із замовлення — стільки порожніх, скільки замовили)
  const serial = doc.type === 'receipt' && !mode && isSerial(product)
  const [draftRows] = useState(() =>
    serial && !line.instances ? Array.from({ length: Math.max(1, Math.round(Number(line.quantity) || 1)) }, () => ({ id: newId(), values: serialFields(product).map(() => '') })) : []
  )
  const unit = UNITS[line.unit]?.short ?? ''
  const stock = product ? stockAt(product, store.id) : 0
  // у прийманні змінюємо «прийнято» (спершу як надіслали), інакше — кількість
  const receiving = mode === 'receive'
  const value = receiving ? (line.received ?? line.quantity) : line.quantity
  const diff = round3(line.quantity - stock)
  const [qtyText, setQtyText] = useState(fmt(value))
  const [priceText, setPriceText] = useState(fmt(line.price))
  // прихід: нова ціна продажу (у валюті товару); не задано — як у товару
  const saleCurrency = product?.saleCurrency || 'UAH'
  const salePrice = line.salePrice ?? (product ? Number(product.salePrice) || null : null)
  const [saleText, setSaleText] = useState(fmt(salePrice))
  const sameCurrency = (line.currency || 'UAH') === saleCurrency
  const markup = sameCurrency && line.price > 0 && salePrice != null ? Math.round(((salePrice - line.price) / line.price) * 1000) / 10 : null
  const lineSum = line.price != null ? Math.round(line.price * (Number(line.quantity) || 0) * 100) / 100 : null
  // зовні змінилось (скан +1) — оновити поле
  const [lastQty, setLastQty] = useState(value)
  if (value !== lastQty) {
    setLastQty(value)
    setQtyText(fmt(value))
  }
  const setQty = (next) => onChange({ [receiving ? 'received' : 'quantity']: round3(Math.max(0, next)) })
  // для запиту — скільки є в точці «Звідки» (якщо учаснику можна бачити її залишки)
  const sight = mode === 'request' && doc.fromId && product ? stockSight(network, store.id, doc.fromId) : null
  const sourceStock = sight === 'qty' ? stockAt(product, doc.fromId) : null
  const have = useSyncExternalStore(subscribeHave, getHaveSnapshot)
  const sourceHas = sight === 'have' ? haveAt(have, network.id, product.id, doc.fromId) : null

  return (
    <li className="flex flex-col gap-3 px-3 py-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{line.name}</span>
          {(line.sku || line.code) && (
            <span className="font-mono text-xs break-all text-muted-foreground">
              {[line.sku, line.code].filter(Boolean).join(' · ')}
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

      {serial && (
        <DocInstanceRows
          fields={serialFields(product)}
          rows={line.instances ?? draftRows}
          label={line.name}
          problems={instanceProblems}
          onChange={(rows) => onChange({ instances: rows, quantity: rows.length })}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* кількість: «− N +» одним полем (число можна ввести), одиниця — за полем; з унікальними номерами — скільки номерів */}
        {serial ? (
          <span className="text-sm text-muted-foreground tabular-nums">
            {amount.format((line.instances ?? draftRows).length)} {unit}
          </span>
        ) : (
        <QuantityStepper
          label={line.name}
          unit={unit}
          input={{
            value: qtyText,
            onChange: (event) => {
              setQtyText(event.target.value)
              const value = toNumber(event.target.value)
              if (event.target.value.trim() !== '' && Number.isFinite(value) && value >= 0) setQty(value)
            },
            onBlur: () => setQtyText(fmt(line.quantity)),
            'aria-label':
              doc.type === 'inventory' ? `Факт «${line.name}»` : receiving ? `Прийнято «${line.name}»` : `Кількість «${line.name}»`,
          }}
          decDisabled={value <= 0}
          onDec={() => setQty(value - 1)}
          onInc={() => setQty(value + 1)}
        />
        )}

        {/* прихід і замовлення: сума рядка праворуч; ціни — рядком нижче */}
        {(doc.type === 'receipt' || doc.type === 'order') && (
          <span className="text-sm font-medium tabular-nums">
            {lineSum != null ? formatAmount(lineSum, line.currency || 'UAH', kindOf(currencies, line.currency)) : '—'}
          </span>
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
        {doc.type === 'writeoff' && (
          <span className={cn('text-sm tabular-nums', line.quantity > stock ? 'text-destructive' : 'text-muted-foreground')}>
            є {amount.format(stock)} {unit}
          </span>
        )}
        {doc.type === 'inventory' && (
          <span className="flex flex-col items-end gap-1 text-sm tabular-nums">
            <span className="text-muted-foreground">
              облік {amount.format(stock)} {unit}
            </span>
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

      {/* прихід: «Закупівля» → «Продаж» (з правилом «Змінювати товари») в один ряд, 12px; під ними — націнка або попередження */}
      {(doc.type === 'receipt' || doc.type === 'order') && (
        <div className="flex flex-col gap-3">
          <div className={cn('grid gap-3', canSetPrice && doc.type === 'receipt' && 'grid-cols-2')}>
            <div className="flex min-w-0 flex-col gap-3">
              <span className="text-xs text-muted-foreground">Закупівля</span>
              <AddonField>
                <AddonInput
                  value={priceText}
                  onChange={(event) => {
                    setPriceText(event.target.value)
                    const value = toNumber(event.target.value)
                    if (event.target.value.trim() === '') onChange({ price: null })
                    else if (Number.isFinite(value) && value >= 0) onChange({ price: Math.round(value * 100) / 100 })
                  }}
                  onBlur={() => setPriceText(fmt(line.price))}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0,00"
                  aria-label={`Ціна закупівлі «${line.name}»`}
                />
                <AddonText>{currencySymbol(line.currency || 'UAH', kindOf(currencies, line.currency))}</AddonText>
              </AddonField>
            </div>
            {canSetPrice && doc.type === 'receipt' && (
              <div className="flex min-w-0 flex-col gap-3">
                <span className="text-xs text-muted-foreground">Продаж</span>
                <AddonField>
                  <AddonInput
                    value={saleText}
                    onChange={(event) => {
                      setSaleText(event.target.value)
                      const value = toNumber(event.target.value)
                      if (event.target.value.trim() === '') onChange({ salePrice: null })
                      else if (Number.isFinite(value) && value >= 0) onChange({ salePrice: Math.round(value * 100) / 100 })
                    }}
                    onBlur={() => setSaleText(fmt(salePrice))}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0,00"
                    aria-label={`Ціна продажу «${line.name}»`}
                  />
                  <AddonText>{currencySymbol(saleCurrency, kindOf(currencies, saleCurrency))}</AddonText>
                </AddonField>
              </div>
            )}
          </div>
          {doc.type === 'order' && (
            <span className="text-xs text-muted-foreground tabular-nums">
              Тут є {amount.format(stock)} {unit}
            </span>
          )}
          {markup != null && doc.type === 'receipt' && (
            <span className={cn('text-xs tabular-nums', markup < 0 ? 'font-medium text-destructive' : 'text-muted-foreground')}>
              {markup < 0 ? 'Закупівля дорожча за ціну продажу' : `Націнка ${String(markup).replace('.', ',')}%`}
            </span>
          )}
        </div>
      )}
    </li>
  )
}

/** Товари мережі для документа: артикул, код, назва, тут, «у документі»; рядок — +1. */
function PickTable({ products, total, store, doc, receiving = false, onAdd, onPickGroup }) {
  // тисячі товарів — віртуальна прокрутка (components/virtual-rows): у сторінці лише видимі рядки
  const frame = useRef(null)
  const virtual = useVirtualRows({ count: products.length, scrollRef: frame, keyOf: (i) => (products[i].group ? `g-${products[i].group.groupId}` : products[i].id) })
  // стовпці, де в жодного товару немає значення, не показуємо (як у «Касі» й «Товарах»); раз на список
  const hasSku = useMemo(() => total === 0 || products.some((p) => p.sku), [products, total])
  const hasCode = useMemo(() => total === 0 || products.some((p) => p.code), [products, total])
  const cols = 3 + (hasSku ? 1 : 0) + (hasCode ? 1 : 0)
  const inDoc = new Map(doc.lines.map((l) => [l.productId, receiving ? (l.received ?? l.quantity) : l.quantity]))
  return (
    <div ref={frame} className={TABLE_FRAME}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Назва</TableHead>
            {hasSku && <TableHead>Артикул</TableHead>}
            {hasCode && <TableHead>Штрихкод</TableHead>}
            <TableHead className="text-right">Тут</TableHead>
            <TableHead className="text-right">{doc.type === 'inventory' ? 'Пораховано' : receiving ? 'Прийнято' : 'У документі'}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.length === 0 ? (
            <EmptyTableRow colSpan={3 + (hasSku ? 1 : 0) + (hasCode ? 1 : 0)} icon={PackageOpen} title={total === 0 ? 'Товарів поки немає' : 'Нічого не знайдено'} />
          ) : (
            <>
              <VirtualSpacer height={virtual.top} colSpan={cols} />
              {virtual.rows.map(({ index, key }) => {
              const product = products[index]
              const measure = { ref: virtual.virtualizer.measureElement, 'data-index': index }
              if (product.group) {
                // товар з характеристиками — рядок відкриває сітку кількостей усіх варіантів
                const { group } = product
                const gUnit = UNITS[group.variants[0]?.unit]?.short ?? ''
                const here = group.variants.reduce((acc, p) => acc + stockAt(p, store.id), 0)
                const inThis = group.variants.filter((p) => inDoc.has(p.id))
                const sum = inThis.reduce((acc, p) => acc + (inDoc.get(p.id) || 0), 0)
                const open = () => onPickGroup(group.groupId)
                return (
                  <TableRow
                    key={key}
                    {...measure}
                    tabIndex={0}
                    aria-haspopup="dialog"
                    aria-label={`«${group.base}» — кількість варіантів`}
                    onClick={open}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        open()
                      }
                    }}
                    className="cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <TableCell className="min-w-48 whitespace-normal">
                      <span className="font-medium">{group.base}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {group.variants.length} вар. · {group.attributes.map((a) => a.name).join(', ')}
                      </span>
                    </TableCell>
                    {hasSku && <TableCell className="text-muted-foreground">—</TableCell>}
                    {hasCode && <TableCell className="text-muted-foreground">—</TableCell>}
                    <TableCell className="text-right tabular-nums">
                      {amount.format(here)} {gUnit}
                    </TableCell>
                    <TableCell className={cn('text-right tabular-nums', !inThis.length && 'text-muted-foreground')}>
                      {inThis.length ? `${amount.format(sum)} ${gUnit}` : '—'}
                    </TableCell>
                  </TableRow>
                )
              }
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
                  <TableCell className="min-w-48 font-medium whitespace-normal">{product.name}</TableCell>
                  {hasSku && <TableCell className="font-mono text-muted-foreground">{product.sku || <span className="font-sans">—</span>}</TableCell>}
                  {hasCode && <TableCell className="font-mono text-muted-foreground">{product.code || <span className="font-sans">—</span>}</TableCell>}
                  <TableCell className="text-right tabular-nums">
                    {amount.format(stockAt(product, store.id))} {unit}
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', count == null && 'text-muted-foreground')}>
                    {count == null ? '—' : `${amount.format(count)} ${unit}`}
                  </TableCell>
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
