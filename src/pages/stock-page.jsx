import { PageHeader } from '@/components/page'
import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, ClipboardList, Copy, Inbox, Loader2, PackageMinus, PackagePlus, Printer, ScanLine, Tag, TriangleAlert, Truck, X } from 'lucide-react'
import { OrderDialog } from '@/components/store/order-dialog'
import { PrintLabelDialog } from '@/components/products/print-label-dialog'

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
import { DocPreview } from '@/components/store/doc-preview'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { useNetwork } from '@/hooks/use-networks'
import { useStockDocs } from '@/hooks/use-stock-docs'
import { smartMatch } from '@/lib/smart-search'
import { showNotice } from '@/lib/notices'
import { can, canAny, networkLocationsBrief } from '@/lib/networks'
import { STOCK_RULES } from '@/lib/rules'
import { receiptPlace } from '@/lib/prro'
import { locationPath, locationStockPath } from '@/lib/routes'
import { orderText, printStockDoc, stockDocHtml, sumByCurrency } from '@/lib/stock-doc-print'
import { lastPaymentMode } from '@/lib/suppliers'
import {
  cancelRequest,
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
  receiveOrder,
  ruleFor,
  TRANSFER_STATUS,
  transferSide,
} from '@/lib/stock-docs'
import { ConfirmDialog } from '@/components/networks/cash-registers'
import { cn } from '@/lib/utils'
import { TABLE_FRAME } from '@/components/table-frame'
import { Hint } from '@/components/ui/tooltip'
import { EmptyTableRow } from '@/components/empty-state'
import { useNetworkProducts } from '@/hooks/use-products'
import { minStockAt, stockAt } from '@/lib/products'
import { plural } from '@/lib/plural'
import { IconBox } from '@/components/list-box'

const PRODUCT_FORMS = ['товар', 'товари', 'товарів']
/** Скільки докупити до мінімального залишку (штуки й упаковки — цілими). */
const toMinimum = (product, locationId) => {
  const need = minStockAt(product, locationId) - stockAt(product, locationId)
  return ['pcs', 'pack'].includes(product.unit) ? Math.max(1, Math.ceil(need)) : Math.max(0.001, Math.round(need * 1000) / 1000)
}

export const DOC_ICONS = { receipt: PackagePlus, writeoff: PackageMinus, inventory: ScanLine, transfer: ArrowLeftRight, request: Inbox, order: Truck }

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
  if (doc.type === 'inventory') {
    if (doc.status !== 'posted') return '—'
    const diffs = doc.lines.map((l) => ({ amount: lineDelta(doc, l) * (l.price ?? 0), currency: l.currency }))
    const short = diffs.filter((d) => d.amount < 0).map((d) => ({ ...d, amount: -d.amount }))
    const over = diffs.filter((d) => d.amount > 0)
    return `−${sumByCurrency(short, currencies)} / +${sumByCurrency(over, currencies)}`
  }
  return sumByCurrency(
    doc.lines.map((l) => ({ amount: l.price != null ? l.quantity * l.price : null, currency: l.currency })),
    currencies
  )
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
 * «Облік» магазину: документи прихід / списання / інвентаризація, нові зверху.
 * Пошук (номер, постачальник, причина, товар) → «Новий документ» праворуч (вибір типу).
 * Таблиця: дата, час, номер, тип, постачальник / причина, позицій, сума, автор; чернетки —
 * позначка «чернетка», натиснули — відкривається редактор; проведений — праворуч сам документ
 * (A4, як надрукований) і «Друкувати». Лише для «Редагування» магазину та власника.
 */
export function StockPage({ kind = 'stores' }) {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  const store = network?.[kind].find((s) => s.id === itemId)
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
  const [printing, setPrinting] = useState(false)
  const [error, setError] = useState('')
  const [cancelOpen, setCancelOpen] = useState(false)
  const [orderOpen, setOrderOpen] = useState(false) // «Замовити» те, що закінчується
  const [closeOpen, setCloseOpen] = useState(false) // «Закрити / скасувати замовлення»

  useEffect(() => {
    if (store) document.title = `Облік · ${store.name} — EBox`
  }, [store])

  const docs = useMemo(() => (store ? docsOfStore(allDocs, store.id) : []), [allDocs, store])
  // товари з залишком нижче мінімального тут — для «Що закінчується»
  const products = useNetworkProducts(networkId)
  const low = useMemo(
    () => (store ? products.filter((p) => minStockAt(p, store.id) > 0 && stockAt(p, store.id) < minStockAt(p, store.id)) : []),
    [products, store]
  )
  // уже замовлене й ще не прийшло — того, чого з ним вистачить до мінімуму, замовляти не треба
  const onOrder = useMemo(() => (store ? onOrderAt(allDocs, store.id) : new Map()), [allDocs, store])
  const toOrder = useMemo(() => low.filter((p) => stockAt(p, store.id) + (onOrder.get(p.id) ?? 0) < minStockAt(p, store.id)), [low, onOrder, store])
  // без правила «Бачити документи» — лише чернетки й те, що чекає дії тут
  const seeAll = network && store ? can(network, store.id, 'stockView') : false
  const listed = seeAll ? docs : docs.filter((d) => d.status === 'draft' || d.status === 'request-draft' || (store && needsAction(d, store.id)))

  if (!network || !store) return <NotFound title={kind === 'stores' ? 'Магазин не знайдено' : 'Склад не знайдено'} />
  if (!canAny(network, store.id, STOCK_RULES)) return <Navigate to={locationPath(network.id, kind, store.id)} replace />
  const rule = (key) => can(network, store.id, key)

  const currencies = network.currencies ?? []
  // «Розумний» пошук (lib/smart-search.js): слова в будь-якому порядку — по всіх даних документа
  const needle = query.trim()
  const shown = needle
    ? listed.filter((d) =>
        smartMatch(needle, [
          d.number,
          DOC_TYPES[d.type].label,
          d.supplier,
          d.invoice,
          d.reason,
          d.authorName,
          d.fromName,
          d.toName,
          d.lines.map((l) => [l.name, l.sku, l.code]),
          (d.postedAt ?? d.createdAt) ? dateFormat.format(new Date(d.postedAt ?? d.createdAt)) : null,
        ])
      )
    : listed
  // праворуч — документ, який тут лише переглядають (проведений, у дорозі до іншої точки, запит…)
  // змінювати тут можна, коли документ чекає цю точку і в учасника є відповідне правило
  const canWork = (d) => editorOf(d) === store.id && rule(ruleFor(d))
  const selected = listed.find((d) => d.id === selectedId && d.status !== 'draft' && !canWork(d))
  const others = networkLocationsBrief(network.id, store.id)

  const create = (type, extra) => {
    setError('')
    try {
      const doc = createDraft(network.id, store.id, type, extra)
      navigate(locationStockPath(network.id, kind, store.id, doc.id))
    } catch (err) {
      setError(err?.message || 'Не вдалося створити документ. Спробуйте ще раз.')
    }
  }
  // змінювати тут (чернетка, запит на схвалення, приймання) — редактор; інакше — перегляд праворуч
  const open = (doc) => (canWork(doc) ? navigate(locationStockPath(network.id, kind, store.id, doc.id)) : setSelectedId(doc.id))
  // що можна створити тут (за правилами)
  const creatable = ['receipt', 'writeoff', 'inventory'].filter(rule)
  const canTransfer = others.length > 0 && rule('transferSend')
  const canRequest = others.length > 0 && rule('transferRequest')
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
  const openOrder = selected?.type === 'order' && selected.status === 'ordered' && rule('receipt')
  const orderPartly = openOrder && selected.lines.some((l) => l.received > 0)
  const print = async () => {
    setPrinting(true)
    try {
      await printStockDoc(selected, docContext(network, store))
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати.')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(value) => !value && setSelectedId(null)}
          title={selected ? docTitle(selected) : ''}
          footer={
            selected && (
              // кнопки-іконки праворуч, 16px: «Скасувати запит» → «Друкувати»
              <div className="flex flex-wrap justify-end gap-3">
                {/* надісланий запит — його можна скасувати, поки не відправили */}
                {selected.type === 'transfer' && selected.status === 'requested' && transferSide(selected, store.id) === 'in' && rule('transferRequest') && (
                  <PanelIconButton label="Скасувати запит" icon={X} aria-haspopup="dialog" onClick={() => setCancelOpen(true)} />
                )}
                {/* проведений прихід — етикетки на все, що прийшло (кожному товару — скільки прийшло) */}
                {selected.type === 'receipt' && selected.status === 'posted' && rule('labelsPrint') && (
                  <PanelIconButton label="Етикетки на прихід" icon={Tag} aria-haspopup="dialog" onClick={() => setLabelsFor(selected.id)} />
                )}
                {openOrder && <PanelIconButton label={orderPartly ? 'Закрити замовлення' : 'Скасувати замовлення'} icon={X} aria-haspopup="dialog" onClick={() => setCloseOpen(true)} />}
                {selected.type === 'order' && <PanelIconButton label="Скопіювати список" icon={Copy} onClick={copyOrder} />}
                <PanelIconButton label="Друкувати" icon={Printer} variant={openOrder ? 'secondary' : 'default'} busy={printing} onClick={print} />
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
          {selected && (
            <DocPreview
              key={selected.id}
              html={stockDocHtml(selected, docContext(network, store))}
              title={docTitle(selected)}
              actions={
                <Hint label="Друкувати">
                <Button type="button" disabled={printing} onClick={print}>
                  {printing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
                  Друкувати
                </Button>
                </Hint>
              }
            />
          )}
        </SidePanel>
      }
    >
      <PageHeader title="Облік" description={store.name} />
      {/* Пошук → кнопки документів праворуч; не вміщаються — кнопки рядком під пошуком (не стовпчиком); 16px */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Номер, постачальник, товар"
          label="Пошук документів"
          className="flex min-w-64 flex-1 items-center gap-2"
        />
        {/* документи — кнопками на виду (рішення власника 2026-11-17), а не меню; лише ті, що можна тут */}
        {(creatable.length > 0 || canTransfer || canRequest) && (
          // телефон: кнопки одним рядком, що гортається вбік, а не трьома рядками праворуч
          <div className="ml-auto flex flex-wrap justify-end gap-3 max-sm:no-scrollbar max-sm:ml-0 max-sm:w-full max-sm:-m-1 max-sm:flex-nowrap max-sm:justify-start max-sm:overflow-x-auto max-sm:p-1">
            {creatable.filter((type) => type !== 'receipt').map((type) => {
              const Icon = DOC_ICONS[type]
              return (
                <Button key={type} type="button" variant="secondary" onClick={() => create(type)}>
                  <Icon aria-hidden="true" />
                  {DOC_TYPES[type].label}
                </Button>
              )
            })}
            {canTransfer && (
              <Button type="button" variant="secondary" onClick={() => create('transfer')}>
                <ArrowLeftRight aria-hidden="true" />
                Переміщення
              </Button>
            )}
            {canRequest && (
              <Button type="button" variant="secondary" onClick={() => create('transfer', { request: true })}>
                <Inbox aria-hidden="true" />
                Запит товару
              </Button>
            )}
            {creatable.includes('receipt') && (
              <Button type="button" variant="secondary" onClick={() => create('order')}>
                <Truck aria-hidden="true" />
                Замовлення
              </Button>
            )}
            {/* головна дія — остання праворуч */}
            {creatable.includes('receipt') && (
              <Button type="button" onClick={() => create('receipt')}>
                <PackagePlus aria-hidden="true" />
                {DOC_TYPES.receipt.label}
              </Button>
            )}
          </div>
        )}
      </div>
      {/* «Що закінчується»: товари нижче мінімального залишку тут → «Створити прихід» (чернетка з ними, кількість — до мінімуму) */}
      {low.length > 0 && rule('receipt') && (
        <section aria-label="Що закінчується" className="surface flex flex-wrap items-center gap-3 rounded-xl p-2">
          <IconBox tone="warning">
            <TriangleAlert className="size-4" />
          </IconBox>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">{low.length === 1 ? 'Закінчується' : 'Закінчуються'} {plural(low.length, PRODUCT_FORMS)}</span>
            <span className="truncate text-xs text-muted-foreground">
              {low.slice(0, 3).map((p) => p.name).join(', ')}
              {low.length > 3 ? ` і ще ${low.length - 3}` : ''}
              {low.length > toOrder.length ? ` · уже замовлено: ${low.length - toOrder.length}` : ''}
            </span>
          </span>
          {toOrder.length > 0 && (
            <Button type="button" variant="secondary" className="max-sm:w-full" aria-haspopup="dialog" onClick={() => setOrderOpen(true)}>
              <Truck aria-hidden="true" />
              Замовити
            </Button>
          )}
          <Button type="button" variant="secondary" className="max-sm:w-full" onClick={() => create('receipt', { lines: low.map((p) => lineFromProduct(p, toMinimum(p, store.id))) })}>
            <PackagePlus aria-hidden="true" />
            Створити прихід
          </Button>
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
        const doc = labelsFor ? allDocs.find((d) => d.id === labelsFor && d.type === 'receipt' && d.status === 'posted') : null
        const items = doc && rule('labelsPrint') ? doc.lines.map((l) => products.find((p) => p.id === l.productId)).filter(Boolean) : []
        return (
          <PrintLabelDialog
            network={network}
            store={store}
            products={items}
            quantities={doc ? new Map(doc.lines.map((l) => [l.productId, l.quantity])) : null}
            open={items.length > 0}
            onOpenChange={(open) => {
              if (open) return
              setLabelsFor(null)
              // закрили — щоб після оновлення сторінки вікно не відкривалось знову
              if (searchParams.get('labels')) setSearchParams({ doc: searchParams.get('doc') ?? '' }, { replace: true })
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

      <OrderDialog
        network={network}
        store={store}
        products={toOrder}
        onOrder={onOrder}
        open={orderOpen}
        onOpenChange={setOrderOpen}
        onCreated={(docs) => {
          // одне — одразу відкрити; кілька — чернетками у списку
          if (docs.length === 1) navigate(locationStockPath(network.id, kind, store.id, docs[0].id))
          else showNotice({ title: `Замовлень створено: ${docs.length}`, text: 'Вони у списку чернетками: перевірте кількість і натисніть «Замовлено».' })
        }}
      />
      <ConfirmDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title={orderPartly ? 'Закрити замовлення?' : 'Скасувати замовлення?'}
        description={orderPartly ? 'Решта товару вже не очікується. Те, що прийшло, лишається в обліку.' : 'Товар більше не очікується. Залишки не змінювались.'}
        confirmLabel={orderPartly ? 'Закрити' : 'Скасувати замовлення'}
        onConfirm={async () => {
          closeOrder(selected.id)
        }}
      />

      <div className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Дата</TableHead>
              <TableHead>Час</TableHead>
              <TableHead>Номер</TableHead>
              <TableHead>Документ</TableHead>
              <TableHead>Постачальник / причина</TableHead>
              <TableHead className="text-right">Позицій</TableHead>
              <TableHead className="text-right">Сума</TableHead>
              <TableHead>Склав</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={8} icon={ClipboardList} title={listed.length === 0 ? 'Документів поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((doc) => {
                const side = transferSide(doc, store.id)
                const Icon = DOC_ICONS[side === 'in' && doc.status !== 'sent' && doc.status !== 'received' ? 'request' : doc.type]
                const at = new Date(docDate(doc))
                const draft = doc.status === 'draft' || doc.status === 'request-draft'
                const action = needsAction(doc, store.id)
                const status = side ? TRANSFER_STATUS[doc.status]?.[side] : doc.type === 'order' ? orderStatus(doc) : draft ? 'чернетка' : null
                return (
                  <TableRow
                    key={doc.id}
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
                    <TableCell className="tabular-nums">{timeFormat.format(at)}</TableCell>
                    <TableCell className="font-mono tabular-nums">{doc.number ?? '—'}</TableCell>
                    <TableCell>
                      {/* іконка → тип → «чернетка», 8px */}
                      <div className="flex items-center gap-2">
                        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                        <span className="font-medium">{docLabel(doc, side)}</span>
                        {status && <Badge variant={action ? 'default' : 'outline'}>{status}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className={cn('whitespace-normal', !(doc.supplier || doc.reason || side) && 'text-muted-foreground')}>
                      {side
                        ? side === 'out'
                          ? `→ ${doc.toName || '—'}`
                          : `← ${doc.fromName || '—'}`
                        : doc.type === 'receipt' || doc.type === 'order'
                        ? doc.supplier || '—'
                        : doc.type === 'writeoff'
                          ? doc.reason || '—'
                          : doc.mode === 'full'
                            ? 'повна'
                            : 'часткова'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{doc.lines.length}</TableCell>
                    <TableCell className="text-right tabular-nums">{docTotal(doc, currencies)}</TableCell>
                    <TableCell>{doc.authorName}</TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </StoreLayout>
  )
}

/** Назва документа в списку: переміщення — «Переміщення» / «Запит товару» (запити й чернетки запитів). */
function docLabel(doc, side) {
  if (doc.type !== 'transfer') return DOC_TYPES[doc.type].label
  const request = ['request-draft', 'requested', 'rejected'].includes(doc.status) || (doc.requestedAt && side === 'in' && doc.status !== 'sent' && doc.status !== 'received')
  return request ? 'Запит товару' : 'Переміщення'
}

/** Заголовок панелі документа: «Накладна на переміщення № ПМ-3» / «Запит товару від …». */
function docTitle(doc) {
  if (doc.type === 'transfer' && !doc.number) return `Запит товару: ${doc.fromName} → ${doc.toName}`
  return `${DOC_TYPES[doc.type].title} № ${doc.number}`
}
