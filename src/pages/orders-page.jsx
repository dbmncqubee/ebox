import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { Check, Inbox, Loader2, RotateCcw, ShoppingCart, X } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { PageHeader } from '@/components/page'
import { PANEL_DL, PANEL_HEADING, PANEL_STATS } from '@/components/panel-styles'
import { Pill, PillRow } from '@/components/pill'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint } from '@/components/ui/tooltip'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useNetwork } from '@/hooks/use-networks'
import { formatUah } from '@/lib/currencies'
import { phoneLabel } from '@/lib/customers'
import { placeName } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { acceptOrder, cancelOrder, canOrdersAt, canSeeOrders, reopenOrder, sendOrderToCart, setOrderStore, useOrders } from '@/lib/orders'
import { isOpenOrder, ORDER_PAYMENTS, ORDER_STATUSES } from '@/lib/orders-core'
import { salePath, settingsPath } from '@/lib/routes'
import { createTtn } from '@/lib/site-api'
import { smartMatch } from '@/lib/smart-search'
import { UNITS } from '@/lib/units'
import { cn } from '@/lib/utils'

/*
 * «Замовлення» (рішення власника 2026-11-26): замовлення з сайту через API (lib/orders-core.js). Нове → «Прийняти» → «Продати на касі»
 * (позиції й покупець — у вільний стіл каси магазину; після оплати сервер робить замовлення «Проданим») або «Скасувати».
 * Відкрите замовлення резервує товар — сайт бачить залишок мінус резерв.
 */

const FILTERS = [
  { value: 'open', label: 'Відкриті' },
  { value: 'new', label: 'Нові' },
  { value: 'done', label: 'Продані' },
  { value: 'cancelled', label: 'Скасовані' },
  { value: 'all', label: 'Усі' },
]

const STATUS_TONE = {
  new: 'default',
  accepted: 'secondary',
  done: 'outline',
  cancelled: 'outline',
}

function StatusBadge({ status }) {
  return (
    <Badge variant={STATUS_TONE[status] ?? 'outline'} className={cn(status === 'cancelled' && 'text-muted-foreground')}>
      {ORDER_STATUSES[status] ?? status}
    </Badge>
  )
}

const when = (iso) => {
  const d = new Date(iso)
  return `${dateFormat.format(d)}, ${timeFormat.format(d)}`
}
const qtyText = (l) => `${String(l.qty).replace('.', ',')} ${(UNITS[l.unit] ?? UNITS.pcs).short}`

export function OrdersPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const navigate = useNavigate()
  const all = useOrders()
  const [filter, setFilter] = useState('open')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [cancelling, setCancelling] = useState(null)
  const [accepting, setAccepting] = useState(null)

  useEffect(() => {
    document.title = network ? `Замовлення · ${placeName(network)} — EBox` : 'Замовлення — EBox'
  }, [network])

  const list = useMemo(
    () => all.filter((o) => o.networkId === networkId).sort((a, b) => (b.number ?? 0) - (a.number ?? 0)),
    [all, networkId]
  )
  const counts = useMemo(() => ({ open: list.filter(isOpenOrder).length, new: list.filter((o) => o.status === 'new').length }), [list])
  const trimmed = query.trim()
  const shown = list.filter((o) => {
    if (filter === 'open' && !isOpenOrder(o)) return false
    if (filter !== 'open' && filter !== 'all' && o.status !== filter) return false
    return !trimmed || smartMatch(trimmed, [String(o.number), o.customer?.name, o.customer?.phone, phoneLabel(o.customer?.phone ?? ''), ...(o.lines ?? []).map((l) => l.name)])
  })
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((o) => o.id), selectedId, onSelect: setSelectedId, frameRef })

  if (!network) return null
  if (!canSeeOrders(network, all)) return <Navigate to="/" replace />

  const many = network.stores.length > 1
  const storeName = (id) => network.stores.find((s) => s.id === id)?.name ?? '—'
  const selected = list.find((o) => o.id === selectedId) ?? null
  const canHandle = selected ? canOrdersAt(network, selected.storeId) : false

  const run = (fn, done) => {
    try {
      fn()
      if (done) showNotice({ title: done })
    } catch (err) {
      showNotice({ title: 'Не вдалося', text: err?.message || 'Спробуйте ще раз.' })
    }
  }
  const toTill = (order) => {
    try {
      const desk = sendOrderToCart(order.id)
      if (!desk) return showNotice({ title: 'Усі столи каси зайняті', text: 'Звільніть один зі столів у «Касі» й спробуйте ще раз.' })
      navigate(salePath(network.id, order.storeId))
    } catch (err) {
      showNotice({ title: 'Не вдалося', text: err?.message || 'Спробуйте ще раз.' })
    }
  }

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={selected ? `Замовлення № ${selected.number}` : ''}
          footer={
            selected &&
            canHandle &&
            selected.status !== 'done' && (
              <div className="flex flex-wrap items-center justify-end gap-3">
                {isOpenOrder(selected) && (
                  <Hint label="Скасувати замовлення">
                    <Button type="button" variant="danger" size="icon" className="mr-auto" aria-label="Скасувати замовлення" aria-haspopup="dialog" onClick={() => setCancelling(selected)}>
                      <X aria-hidden="true" />
                    </Button>
                  </Hint>
                )}
                {selected.status === 'cancelled' && (
                  <Button type="button" variant="secondary" onClick={() => run(() => reopenOrder(selected.id), 'Замовлення знову нове')}>
                    <RotateCcw aria-hidden="true" />
                    Повернути в нові
                  </Button>
                )}
                {selected.status === 'new' && (
                  <Button
                    type="button"
                    variant="secondary"
                    // доставка Новою поштою — спершу посилка для ТТН (вага, розміри, опис; необовʼязково)
                    aria-haspopup={selected.address?.method === 'novaposhta' ? 'dialog' : undefined}
                    onClick={() => (selected.address?.method === 'novaposhta' ? setAccepting(selected) : run(() => acceptOrder(selected.id), 'Замовлення прийнято'))}
                  >
                    <Check aria-hidden="true" />
                    Прийняти
                  </Button>
                )}
                {isOpenOrder(selected) && (
                  <Button type="button" onClick={() => toTill(selected)}>
                    <ShoppingCart aria-hidden="true" />
                    Продати на касі
                  </Button>
                )}
              </div>
            )
          }
        >
          {selected && <OrderDetails network={network} order={selected} canHandle={canHandle} many={many} />}
        </SidePanel>
      }
    >
      <PageHeader title="Замовлення" />
      {!network.api?.orders && (
        <p className="text-sm text-muted-foreground">
          Прийом нових замовлень із сайту вимкнено —{' '}
          <Link to={settingsPath(network.id, 'api')} className="font-medium text-gs-1000 underline-offset-4 hover:underline">
            «Сайт і API»
          </Link>
          .
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="Номер, покупець, телефон або товар" label="Пошук замовлення" className="flex min-w-64 flex-1 items-center gap-2" />
      </div>
      <PillRow label="Замовлення">
        {FILTERS.map((f) => (
          <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
            {f.value === 'open' && counts.open > 0 && ` · ${counts.open}`}
            {f.value === 'new' && counts.new > 0 && ` · ${counts.new}`}
          </Pill>
        ))}
      </PillRow>

      <div ref={frameRef} className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>№</TableHead>
              <TableHead className="@max-[40rem]:hidden">Дата</TableHead>
              <TableHead>Покупець</TableHead>
              {many && <TableHead className="@max-[48rem]:hidden">Магазин</TableHead>}
              <TableHead className="text-right">Сума</TableHead>
              <TableHead>Стан</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={many ? 6 : 5} icon={Inbox} title={list.length === 0 ? 'Замовлень поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((o) => (
                <TableRow
                  key={o.id}
                  data-row-id={o.id}
                  tabIndex={0}
                  aria-label={`Замовлення № ${o.number} — показати`}
                  data-state={o.id === selectedId ? 'selected' : undefined}
                  className={cn('cursor-pointer', o.status === 'new' && 'font-medium')}
                  onClick={() => setSelectedId(o.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelectedId(o.id))}
                >
                  <TableCell className="tabular-nums">{o.number}</TableCell>
                  <TableCell className="tabular-nums @max-[40rem]:hidden">{when(o.createdAt)}</TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-1">
                      <span>{o.customer?.name || '—'}</span>
                      <span className="text-xs font-normal text-muted-foreground tabular-nums">{o.customer?.phone ? phoneLabel(o.customer.phone) : ''}</span>
                    </span>
                  </TableCell>
                  {many && <TableCell className="@max-[48rem]:hidden">{storeName(o.storeId)}</TableCell>}
                  <TableCell className="text-right tabular-nums">{formatUah(o.total ?? 0)}</TableCell>
                  <TableCell>
                    <StatusBadge status={o.status} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <ParcelDialog
        order={accepting}
        onOpenChange={(open) => !open && setAccepting(null)}
        onAccept={(parcel) => {
          run(() => acceptOrder(accepting.id, parcel), 'Замовлення прийнято')
          setAccepting(null)
        }}
      />
      <CancelDialog
        order={cancelling}
        onOpenChange={(open) => !open && setCancelling(null)}
        onCancel={(reason) => {
          run(() => cancelOrder(cancelling.id, reason), 'Замовлення скасовано')
          setCancelling(null)
        }}
      />
    </StoreLayout>
  )
}

/** Права панель: сума й стан → покупець, доставка, оплата → магазин → позиції → історія. */
function OrderDetails({ network, order, canHandle, many }) {
  const storeChoices = network.stores.filter((s) => canOrdersAt(network, s.id))
  const storeName = (id) => network.stores.find((s) => s.id === id)?.name ?? '—'
  return (
    <>
      <div className={PANEL_STATS}>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] text-muted-foreground">Сума</span>
          <span className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatUah(order.total ?? 0)}</span>
        </div>
        <StatusBadge status={order.status} />
      </div>
      <dl className={PANEL_DL}>
        <dt>Покупець</dt>
        <dd>{order.customer?.name || '—'}</dd>
        <dt>Телефон</dt>
        <dd className="tabular-nums">
          {order.customer?.phone ? (
            <a href={`tel:+38${order.customer.phone}`} className="underline-offset-4 hover:underline">
              {phoneLabel(order.customer.phone)}
            </a>
          ) : (
            '—'
          )}
        </dd>
        {order.delivery && (
          <>
            <dt>Доставка</dt>
            <dd>{order.delivery}</dd>
          </>
        )}
        <dt>Оплата</dt>
        <dd>{ORDER_PAYMENTS[order.payment] ?? 'Не вказано'}</dd>
        {order.bonusSpend > 0 && (
          <>
            <dt>Бонусами</dt>
            <dd className="tabular-nums">
              {formatUah(order.bonusSpend)} · до сплати {formatUah(Math.round(((order.total ?? 0) - order.bonusSpend) * 100) / 100)}
            </dd>
          </>
        )}
        {order.comment && (
          <>
            <dt>Коментар</dt>
            <dd>{order.comment}</dd>
          </>
        )}
        <dt>Створено</dt>
        <dd className="tabular-nums">{when(order.createdAt)}</dd>
        <dt>Сайт</dt>
        <dd>{order.keyName || '—'}</dd>
        {order.parcel && (
          <>
            <dt>Посилка</dt>
            <dd className="tabular-nums">
              {[order.parcel.weight && `${String(order.parcel.weight).replace('.', ',')} кг`, order.parcel.length && `${order.parcel.length}×${order.parcel.width}×${order.parcel.height} см`, order.parcel.description]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        )}
        {order.ttn?.number && !order.ttn.deleted && (
          <>
            <dt>ТТН</dt>
            <dd className="tabular-nums">
              <a href={`https://novaposhta.ua/tracking/?cargo_number=${order.ttn.number}`} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
                {order.ttn.number}
              </a>
              {order.ttn.cod > 0 && <span className="text-muted-foreground"> · післяплата {formatUah(order.ttn.cod)}</span>}
            </dd>
          </>
        )}
        {order.receipt && (
          <>
            <dt>Чек</dt>
            <dd className="tabular-nums">
              № {order.receipt.number} · {storeName(order.receipt.storeId)}
            </dd>
          </>
        )}
        {order.status === 'cancelled' && order.cancelReason && (
          <>
            <dt>Причина</dt>
            <dd>{order.cancelReason}</dd>
          </>
        )}
        {!(many && canHandle && isOpenOrder(order)) && (
          <>
            <dt>Магазин</dt>
            <dd>{storeName(order.storeId)}</dd>
          </>
        )}
      </dl>
      {many && canHandle && isOpenOrder(order) && <StorePicker order={order} stores={storeChoices} />}
      {canHandle && isOpenOrder(order) && order.address?.method === 'novaposhta' && !(order.ttn?.number && !order.ttn.deleted) && <TtnAction network={network} order={order} />}
      <section className="flex flex-col gap-3">
        <h3 className={PANEL_HEADING}>Товари</h3>
        <ListBox as="ul">
          {(order.lines ?? []).map((l) => (
            <li key={l.productId} className="flex min-h-10 items-center justify-between gap-3 px-3 py-2">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm break-words">{l.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {qtyText(l)} × {formatUah(l.price)}
                  {l.sku ? ` · ${l.sku}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums">{formatUah(Math.round(l.qty * l.price * 100) / 100)}</span>
            </li>
          ))}
        </ListBox>
        {isOpenOrder(order) && (
          <p className="text-xs text-muted-foreground">
            Товар зарезервовано в магазині — сайт бачить залишок без нього. На касі ціни — поточні з EBox.
            {order.bonusSpend > 0 && ' Бонуси списує чек: на касі поле «Списати бонуси» вже заповнене.'}
          </p>
        )}
      </section>
      {(order.history ?? []).length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Історія</h3>
          <ul className="flex flex-col gap-2 text-sm">
            {[...order.history].reverse().map((h, i) => (
              <li key={`${h.at}-${i}`} className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <span>
                  {h.status ? ORDER_STATUSES[h.status] : h.ttn ? (h.ttnDeleted ? `ТТН ${h.ttn} видалено` : `ТТН ${h.ttn}`) : h.storeId ? `Магазин: ${storeName(h.storeId)}` : 'Зміна'}
                  {h.by ? <span className="text-muted-foreground"> · {h.by}</span> : null}
                </span>
                <span className="text-muted-foreground tabular-nums">{when(h.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** ТТН ще немає (або не вдалося): причина й «Створити ТТН». */
function TtnAction({ network, order }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true)
    setError('')
    try {
      await createTtn(network.id, order.id)
      showNotice({ title: 'ТТН створено' })
    } catch (err) {
      setError(err?.message || 'Не вдалося створити ТТН')
    } finally {
      setBusy(false)
    }
  }
  const reason = error || order.ttnError?.message
  return (
    <div className="flex flex-col gap-2">
      {reason && <p className="text-sm text-destructive">{reason}</p>}
      <Button type="button" variant="secondary" className="self-start" disabled={busy} onClick={run}>
        {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
        Створити ТТН
      </Button>
    </div>
  )
}

function StorePicker({ order, stores }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Магазин, що виконує</Label>
      <Select
        value={order.storeId}
        disabled={busy}
        onValueChange={(storeId) => {
          setBusy(true)
          try {
            setOrderStore(order.id, storeId)
          } catch (err) {
            showNotice({ title: 'Не вдалося', text: err?.message || 'Спробуйте ще раз.' })
          } finally {
            setBusy(false)
          }
        }}
      >
        <SelectTrigger id={id} className="w-full">
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <SelectValue />}
        </SelectTrigger>
        <SelectContent>
          {stores.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * «Прийняти» замовлення з доставкою Новою поштою: посилка для ТТН — вага, розміри, опис (рішення власника 2026-11-27).
 * Усе НЕОБОВʼЯЗКОВО: не знаєте — ТТН однаково створиться, вагу й розміри вкажуть на пошті.
 */
function ParcelDialog({ order, onOpenChange, onAccept }) {
  const id = useId()
  const [f, setF] = useState({ weight: '', length: '', width: '', height: '', description: '' })
  useEffect(() => {
    if (order) setF({ weight: '', length: '', width: '', height: '', description: '' })
  }, [order])
  const field = (key, label, unit, props = {}) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <div className="relative">
        <Input id={`${id}-${key}`} value={f[key]} inputMode="decimal" autoComplete="off" onChange={(e) => setF((x) => ({ ...x, [key]: e.target.value }))} className={unit ? 'pr-10' : undefined} {...props} />
        {unit && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">{unit}</span>}
      </div>
    </div>
  )
  return (
    <Dialog open={Boolean(order)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Прийняти замовлення № {order?.number}</DialogTitle>
          <DialogDescription>Посилка для ТТН — необовʼязково. Не знаєте — вагу й розміри вкажуть у відділенні Нової пошти.</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} onSubmit={(e) => (e.preventDefault(), onAccept(f))} className="flex flex-col gap-3">
          {field('weight', 'Вага', 'кг', { placeholder: 'Наприклад: 1,5' })}
          <div className="grid grid-cols-3 gap-3">
            {field('length', 'Довжина', 'см')}
            {field('width', 'Ширина', 'см')}
            {field('height', 'Висота', 'см')}
          </div>
          {field('description', 'Опис', null, { inputMode: 'text', maxLength: 100, placeholder: 'Наприклад: запчастини' })}
        </form>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button type="submit" form={`${id}-form`}>
            <Check aria-hidden="true" />
            Прийняти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CancelDialog({ order, onOpenChange, onCancel }) {
  const id = useId()
  const [reason, setReason] = useState('')
  useEffect(() => {
    if (order) setReason('')
  }, [order])
  return (
    <Dialog open={Boolean(order)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Скасувати замовлення № {order?.number}?</DialogTitle>
          <DialogDescription>Резерв товару знімемо, сайт побачить «Скасоване». Повернути в нові можна пізніше.</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} onSubmit={(e) => (e.preventDefault(), onCancel(reason))} className="flex flex-col gap-2">
          <Label htmlFor={`${id}-reason`}>Причина (побачить сайт)</Label>
          <Input id={`${id}-reason`} value={reason} maxLength={300} placeholder="Наприклад: немає в наявності" onChange={(e) => setReason(e.target.value)} />
        </form>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Не скасовувати
          </Button>
          <Button type="submit" form={`${id}-form`} variant="destructive">
            Скасувати замовлення
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
