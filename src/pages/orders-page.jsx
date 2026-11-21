import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Check, Globe, ShoppingCart, XCircle } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { PageHeader } from '@/components/page'
import { PanelIconButton } from '@/components/panel-icon-button'
import { Pill, PillRow } from '@/components/pill'
import { formatBonus } from '@/components/store/customer-field'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCustomers } from '@/hooks/use-customers'
import { useNetwork } from '@/hooks/use-networks'
import { useOrders } from '@/hooks/use-orders'
import { useNetworkProducts } from '@/hooks/use-products'
import { formatUah } from '@/lib/currencies'
import { phoneLabel } from '@/lib/customers'
import { can, placeName } from '@/lib/networks'
import { ORDER_PAYMENTS, ORDER_STATUSES, acceptOrder, cancelOrder, canHandleOrder, canSeeOrders, isOpenOrder, sendOrderToTill, setOrderStore } from '@/lib/orders'
import { showNotice } from '@/lib/notices'
import { stockAt } from '@/lib/products'
import { salePath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { UNITS } from '@/lib/units'
import { cn } from '@/lib/utils'

const FILTERS = [
  { value: 'open', label: 'Відкриті' },
  { value: 'new', label: 'Нові' },
  { value: 'done', label: 'Продані' },
  { value: 'cancelled', label: 'Скасовані' },
  { value: 'all', label: 'Усі' },
]

const qtyText = (q) => String(Math.round(Number(q) * 1000) / 1000).replace('.', ',')
const unitOf = (u) => UNITS[u]?.short ?? 'шт'
const when = (iso) => (iso ? `${dateFormat.format(new Date(iso))}, ${timeFormat.format(new Date(iso))}` : '—')

/** Стан замовлення — тон «пігулки»: нове — яскраве, продане — спокійне, скасоване — бліде. */
function StatusPill({ status }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap',
        status === 'new' && 'bg-primary text-primary-foreground',
        status === 'accepted' && 'bg-secondary text-secondary-foreground',
        status === 'done' && 'bg-secondary text-muted-foreground',
        status === 'cancelled' && 'text-muted-foreground line-through'
      )}
    >
      {ORDER_STATUSES[status] ?? status}
    </span>
  )
}

/** «Замовлення» мережі — з інтернет-магазину (API, етап 3): прийняти → продати на касі або скасувати. */
export function OrdersPage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const orders = useOrders()
  const products = useNetworkProducts(networkId)
  const customers = useCustomers()
  const [filter, setFilter] = useState('open')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(null)

  useEffect(() => {
    document.title = network ? `Замовлення · ${placeName(network)} — EBox` : 'Замовлення — EBox'
  }, [network])

  const list = useMemo(
    () => orders.filter((o) => o.networkId === networkId).sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))),
    [orders, networkId]
  )
  const counts = useMemo(() => {
    const c = { open: 0, new: 0, done: 0, cancelled: 0, all: list.length }
    for (const o of list) {
      if (isOpenOrder(o)) c.open++
      if (c[o.status] != null && o.status !== 'open') c[o.status]++
    }
    return c
  }, [list])

  if (!network || !canSeeOrders(network)) return <Navigate to="/" replace />

  const trimmed = query.trim()
  const shown = list.filter((o) => {
    if (filter === 'open' && !isOpenOrder(o)) return false
    if (filter !== 'open' && filter !== 'all' && o.status !== filter) return false
    return !trimmed || smartMatch(trimmed, [String(o.number), o.customer?.name, o.customer?.phone, phoneLabel(o.customer?.phone ?? ''), o.comment, o.delivery])
  })
  const selected = list.find((o) => o.id === selectedId) ?? null
  const storeName = (id) => network.stores?.find((s) => s.id === id)?.name ?? '—'

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelectedId(null)}
          title={selected ? `Замовлення № ${selected.number}` : ''}
          footer={selected && <OrderActions network={network} order={selected} products={products} />}
        >
          {selected && <OrderDetails network={network} order={selected} products={products} customers={customers} />}
        </SidePanel>
      }
    >
      <PageHeader title="Замовлення" />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={query} onChange={setQuery} placeholder="Номер, ім’я, телефон або адреса" label="Пошук замовлення" className="flex min-w-64 flex-1 items-center gap-2" />
      </div>
      <PillRow label="Замовлення">
        {FILTERS.map((f) => (
          <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
            {f.value !== 'all' && counts[f.value] > 0 && <span className="tabular-nums opacity-70">{counts[f.value]}</span>}
          </Pill>
        ))}
      </PillRow>

      <div className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>№</TableHead>
              <TableHead className="@max-[40rem]:hidden">Коли</TableHead>
              <TableHead>Покупець</TableHead>
              <TableHead className="@max-[48rem]:hidden">Магазин</TableHead>
              <TableHead className="@max-[30rem]:hidden">Сума</TableHead>
              <TableHead>Стан</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={6} icon={Globe} title={list.length === 0 ? 'Замовлень із сайту поки немає' : 'Нічого не знайдено'} />
            ) : (
              shown.map((o) => (
                <TableRow
                  key={o.id}
                  tabIndex={0}
                  aria-label={`Замовлення № ${o.number} — показати`}
                  data-state={o.id === selectedId ? 'selected' : undefined}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(o.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelectedId(o.id))}
                >
                  <TableCell className="font-medium tabular-nums">{o.number}</TableCell>
                  <TableCell className="tabular-nums @max-[40rem]:hidden">{when(o.createdAt)}</TableCell>
                  <TableCell>
                    <span className="flex flex-col gap-1">
                      <span className="font-medium">{o.customer?.name || '—'}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{o.customer?.phone ? phoneLabel(o.customer.phone) : ''}</span>
                    </span>
                  </TableCell>
                  <TableCell className="@max-[48rem]:hidden">{storeName(o.storeId)}</TableCell>
                  <TableCell className="tabular-nums @max-[30rem]:hidden">{formatUah(o.total)}</TableCell>
                  <TableCell>
                    <StatusPill status={o.status} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </StoreLayout>
  )
}

/** Права панель: стан і сума → покупець → позиції з залишком у магазині → історія. */
function OrderDetails({ network, order, products, customers }) {
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const buyer = customers.find((c) => c.networkId === network.id && c.phone === order.customer?.phone)
  const open = isOpenOrder(order)
  const handle = canHandleOrder(network, order)
  const stores = (network.stores ?? []).filter((s) => network.access?.isOwner || can(network, s.id, 'orders'))
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="surface flex flex-col gap-1 rounded-[24px] px-5 py-4">
          <span className="text-xs text-muted-foreground">Сума</span>
          <span className="text-2xl font-semibold tabular-nums">{formatUah(order.total)}</span>
        </div>
        <div className="surface flex flex-col items-start gap-2 rounded-[24px] px-5 py-4">
          <span className="text-xs text-muted-foreground">Стан</span>
          <StatusPill status={order.status} />
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Покупець</dt>
        <dd className="break-words">{order.customer?.name || '—'}</dd>
        <dt className="text-muted-foreground">Телефон</dt>
        <dd className="tabular-nums">
          {order.customer?.phone ? (
            <a className="underline underline-offset-4" href={`tel:+38${order.customer.phone}`}>
              {phoneLabel(order.customer.phone)}
            </a>
          ) : (
            '—'
          )}
        </dd>
        {order.delivery && (
          <>
            <dt className="text-muted-foreground">Доставка</dt>
            <dd className="break-words">{order.delivery}</dd>
          </>
        )}
        {order.payment && (
          <>
            <dt className="text-muted-foreground">Оплата</dt>
            <dd>{ORDER_PAYMENTS[order.payment] ?? order.payment}</dd>
          </>
        )}
        {order.comment && (
          <>
            <dt className="text-muted-foreground">Коментар</dt>
            <dd className="break-words whitespace-pre-line">{order.comment}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Бонуси</dt>
        <dd>
          {buyer ? `${formatBonus(buyer.bonus)} на рахунку` : 'покупця ще немає в базі'}
          {order.useBonus && <span className="block text-muted-foreground">Хоче списати бонуси</span>}
        </dd>
        <dt className="text-muted-foreground">Надійшло</dt>
        <dd className="tabular-nums">{when(order.createdAt)}</dd>
        {order.receipt?.number != null && (
          <>
            <dt className="text-muted-foreground">Чек</dt>
            <dd className="tabular-nums">№ {order.receipt.number}</dd>
          </>
        )}
        {order.cancelReason && (
          <>
            <dt className="text-muted-foreground">Причина</dt>
            <dd className="break-words">{order.cancelReason}</dd>
          </>
        )}
      </dl>

      {open && handle && stores.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Магазин, що збирає</h3>
          <Select
            value={order.storeId ?? ''}
            onValueChange={(id) => {
              try {
                setOrderStore(order.id, id)
              } catch (err) {
                showNotice({ title: 'Не вдалося змінити магазин', text: err.message })
              }
            }}
          >
            <SelectTrigger className="w-full" aria-label="Магазин, що збирає замовлення">
              <SelectValue placeholder="Виберіть магазин" />
            </SelectTrigger>
            <SelectContent>
              {stores.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Товари</h3>
        <ListBox as="ul">
          {(order.lines ?? []).map((l) => {
            const p = byId.get(l.productId)
            const left = p && order.storeId ? stockAt(p, order.storeId) : null
            const short = open && left != null && left < l.qty
            return (
              <li key={l.productId} className="flex min-h-10 items-center justify-between gap-2 px-4 py-2">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm break-words">{l.name}</span>
                  <span className={cn('text-xs tabular-nums', short ? 'text-destructive' : 'text-muted-foreground')}>
                    {qtyText(l.qty)} {unitOf(l.unit)} × {l.price == null ? 'ціна —' : formatUah(l.price)}
                    {!p && ' · товару вже немає'}
                    {open && left != null && ` · у магазині ${qtyText(left)}`}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-medium tabular-nums">{l.price == null ? '—' : formatUah(l.price * l.qty)}</span>
              </li>
            )
          })}
        </ListBox>
      </section>

      {(order.history ?? []).length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Історія</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {order.history.map((h, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span>
                  {ORDER_STATUSES[h.status] ?? h.status}
                  {h.by && <span className="text-muted-foreground"> · {h.by}</span>}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{when(h.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** Нижня панель: «Скасувати» (з підтвердженням) · «Прийняти» · «Продати на касі». */
function OrderActions({ network, order, products }) {
  const navigate = useNavigate()
  if (!isOpenOrder(order) || !canHandleOrder(network, order)) return null
  const storeId = order.storeId ?? network.stores?.[0]?.id
  const canSell = storeId && can(network, storeId, 'sell')
  const run = (fn, title) => {
    try {
      fn()
    } catch (err) {
      showNotice({ title, text: err.message })
    }
  }
  return (
    <div className="flex items-center justify-end gap-2">
      <ConfirmDeleteButton
        iconOnly
        look="panelIcon"
        icon={XCircle}
        label="Скасувати замовлення"
        className="mr-auto"
        title={`Скасувати замовлення № ${order.number}?`}
        description="Товар знову стане доступним на сайті. Покупцю варто зателефонувати."
        confirmLabel="Скасувати замовлення"
        busyLabel="Скасовуємо…"
        errorMessage="Не вдалося скасувати. Спробуйте ще раз."
        onDelete={() => cancelOrder(order.id)}
      />
      {order.status === 'new' && <PanelIconButton label="Прийняти" icon={Check} onClick={() => run(() => acceptOrder(order.id, storeId), 'Не вдалося прийняти')} />}
      {canSell && (
        <Button
          type="button"
          onClick={() =>
            run(() => {
              const { skipped } = sendOrderToTill(order, storeId, products)
              if (skipped) showNotice({ title: 'Не всі товари в кошику', text: `Позицій, яких уже немає в базі: ${skipped}.` })
              navigate(salePath(network.id, storeId))
            }, 'Не вдалося передати на касу')
          }
        >
          <ShoppingCart aria-hidden="true" />
          Продати на касі
        </Button>
      )}
    </div>
  )
}

export default OrdersPage
