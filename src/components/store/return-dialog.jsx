import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, Loader2, ReceiptText, Search, Undo2 } from 'lucide-react'
import { goodsText } from '@/lib/receipt-goods'
import { receiptNoOf } from '@/lib/receipt-print'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { dateFormat, lineSum, timeFormat } from '@/components/store/receipt-details'
import { ShiftBar } from '@/components/store/shift-bar'
import { SearchField } from '@/components/store/store-header'
import { QuantityStepper } from '@/components/quantity-stepper'
import { useShifts } from '@/hooks/use-shifts'
import { compileQuery, searchText } from '@/lib/smart-search'
import { formatUah, parseDecimal } from '@/lib/currencies'
import { UNITS } from '@/lib/products'
import { fitQty } from '@/lib/units'
import { registrarsHere } from '@/lib/prro'
import { modeOf, returnModeOk, returnModeText } from '@/lib/fiscal/docs'
import { deviceTerminalFor } from '@/lib/device-terminals'
import { remoteTerminalFor } from '@/lib/terminal-remote'
import { attemptFor, attemptKey, cardFor, finishAttempt, rememberCard } from '@/lib/pay-attempts'
import { PAID_MANUALLY, useTerminalPay } from '@/components/store/terminal-pay'
import { myShiftOf, pickRegistrar, useCashStatus } from '@/lib/cash'
import { getCurrentUser } from '@/lib/auth'
import { can, networkLocationsBrief } from '@/lib/networks'
import { cashRoundingOn, findSaleElsewhere, openShift, refundAmount, refundBaseOf, roundCash, leftToReturn, refundReceipt, refundSplit, returnsByReceipt, returnState, storeEvents } from '@/lib/shifts'
import { cn, round2 } from '@/lib/utils'
import { EmptyState } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { useVirtualList, VirtualGap } from '@/components/virtual-rows'
import { qtyFormat as amount } from '@/lib/format'

/** Відмови за даними повернення: повтор того самого дасть ту саму відмову («натисніть ще раз» тут — неправда). */
const FINAL_REFUSALS = new Set(['TOO_MANY', 'REFUND_WAY', 'MODE', 'NO_FISCAL_ORIGINAL', 'PART_RETURN', 'RETURN_DIFFERS', 'FORBIDDEN', 'NOT_FOUND', 'BAD_LINE', 'BAD_QTY', 'EMPTY', 'CARD_MISMATCH', 'DUPLICATE'])

/** Текст чека для пошуку — раз на чек (набирають номер по літері, чеків — тисячі). */
const searchTexts = new WeakMap()
function searchTextOf({ receipt, at }) {
  let text = searchTexts.get(receipt)
  if (text === undefined) {
    text = searchText([
      receipt.number,
      receipt.fiscalNumber,
      receipt.localNumber,
      receipt.lines.map((l) => [l.name, l.sku, l.code, ...(l.serials ?? []).map((x) => x.value)]),
      receipt.customer?.name,
      receipt.customer?.phone,
      [String(receipt.total), Number(receipt.total).toFixed(2), Number(receipt.total).toFixed(2).replace('.', ',')],
      (at ?? receipt.createdAt) ? dateFormat.format(new Date(at ?? receipt.createdAt)) : null,
    ])
    searchTexts.set(receipt, text)
  }
  return text
}

/**
 * Чеки продажу для вибору: № → позначки (8px), під ним товари, дата й час → сума праворуч; рядок від 56px. Їх тут — усі за весь час,
 * тому у вікні лише видимі рядки (virtual-rows): десятки тисяч одразу — вікно відкривалось понад хвилину.
 */
function SaleList({ sales, returns, network, store, onPick }) {
  const listRef = useRef(null)
  const virtual = useVirtualList({ items: sales, count: sales.length, listRef, keyOf: (i) => sales[i].id, estimate: 56, gap: 8 })
  return (
    <ListBox as="ul" ref={listRef} aria-label="Чеки продажу">
      <VirtualGap height={virtual.top} />
      {virtual.rows.map(({ index }) => {
        const { id, receipt, shift } = sales[index]
        const state = returnState(receipt, returns.get(id)?.quantities)
        const otherStore = shift.storeId !== store.id ? storeNameOf(network, shift.storeId) : null
        const full = state === 'full'
        return (
          <li key={id} ref={virtual.virtualizer.measureElement} data-index={index} aria-setsize={sales.length} aria-posinset={index + 1}>
            <button
              type="button"
              disabled={full}
              onClick={() => onPick(id)}
              className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium tabular-nums">№{receiptNoOf(receipt)}</span>
                  {modeOf(receipt.mode) !== 'production' && <Badge variant="outline">{modeOf(receipt.mode) === 'off' ? 'без ДПС' : 'тестовий'}</Badge>}
                  {otherStore && <Badge variant="secondary">{otherStore}</Badge>}
                  {state && <Badge variant={full ? 'secondary' : 'outline'}>{full ? 'повернено' : 'частково повернено'}</Badge>}
                </span>
                <span className="text-sm break-words">{goodsText(receipt)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {dateFormat.format(new Date(receipt.createdAt))}, {timeFormat.format(new Date(receipt.createdAt))}
                </span>
              </span>
              <span className="text-sm font-medium tabular-nums">{formatUah(receipt.total)}</span>
            </button>
          </li>
        )
      })}
      <VirtualGap height={virtual.bottom} />
    </ListBox>
  )
}

/**
 * Вікно «Повернення» (кнопка «Повернення» на сторінці «Каса», праворуч від пошуку). Чеки — магазинів, до яких є доступ
 * (events — networkEvents); чек з іншого магазину мережі знаходимо на сервері за точним номером («Шукати в інших магазинах») —
 * повернути можна в будь-якому магазині мережі, чек з іншого магазину — з його назвою.
 * «Продавець» видаткового чека — той, хто продав (lib/shifts refundReceipt), навіть якщо повертає інший.
 * Без відкритої зміни цього касира повернення все одно працює: «Відкрити зміну й повернути X» —
 * зміна відкривається сама на касі для мене (pickRegistrar, без вибору), і на ній видатковий чек.
 * Лише коли в магазині немає каси — зверху рядок зміни («Немає каси»).
 * Крок 1 — вибір чека продажу: пошук (номер або фіскальний номер) → список чеків у рамці
 *   (номер, позначки, дата й час → сума), нові зверху; повністю повернені — сірі й не вибираються.
 * Крок 2 — повернення за чеком: ← «Інший чек» і номер → позиції (− N +, не більше залишку,
 *   «Повернути все») → «До повернення» і виплата тим самим способом, що й оплата
 *   (змішана — спершу на картку) → знизу «Повернути X».
 * Видатковий чек — на відкритій зміні цього касира, у тому ж режимі каси, що й чек продажу;
 * товар повертається на залишок магазину. Блоки через 16px.
 * Каса з терміналом і продаж, оплачений через термінал (є RRN): частина «на картку» спершу повертається
 * терміналом (вікно useTerminalPay), видатковий чек — з даними повернення. Термінал повернув, а чек не провівся —
 * повернення пам’ятається на пристрої (lib/pay-attempts rememberCard, а не в пам’яті вікна: власник 2026-12-12 «возврат на карту
 * может зависнуть»): повтор — і після закриття вікна чи перезапуску програми — вдруге на термінал не йде, а проводить чек з уже
 * отриманими даними картки; позначка зникає, щойно чек пройшов. Перед терміналом — перевірка сервера (lib/shifts refundReceipt
 * checkOnly): чек, який не пройде, не починаємо поверненням грошей.
 */
export function ReturnDialog({ network, store, events, initialSaleId, open, onOpenChange, onDone }) {
  const shifts = useShifts()
  const [saleId, setSaleId] = useState(initialSaleId ?? null)
  const [query, setQuery] = useState('')
  const [quantities, setQuantities] = useState({}) // { [lineIndex]: кількість }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const terminalPay = useTerminalPay()

  // кожне відкриття — з вибраного в «Чеках» чека (якщо його можна повернути) або зі списку
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setSaleId(initialSaleId ?? null)
      setQuery('')
      setQuantities({})
      setError('')
    }
  }

  // чеки інших магазинів, знайдені на сервері за номером
  const [elsewhere, setElsewhere] = useState([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState('') // за цим номером уже шукали й не знайшли
  const foundEvents = useMemo(() => {
    const known = new Set(events.map((e) => e.id))
    return elsewhere.flatMap((s) => storeEvents(s.storeId, {}, [s])).filter((e) => (e.type === 'receipt' || e.type === 'return') && !known.has(e.id))
  }, [elsewhere, events])
  const all = useMemo(() => [...foundEvents, ...events], [foundEvents, events])
  // список — лише магазинів, які людина бачить (на спільному пристрої можуть лежати й чужі), і знайдені за номером
  const sales = useMemo(() => {
    const mine = new Set(network.stores.map((s) => s.id))
    const found = new Set(foundEvents.map((e) => e.id))
    return all.filter((e) => e.type === 'receipt' && (network.access?.isOwner || mine.has(e.shift.storeId) || found.has(e.id) || e.id === initialSaleId))
  }, [all, foundEvents, network, initialSaleId])
  const returns = useMemo(() => returnsByReceipt(all), [all])
  // у мережі є інші магазини: сам магазин людині може бути видно, а його чеки — ні, тому тут не знайшли — шукаємо за номером по всій мережі (власник
  // 2026-12-16: «кассир может вернуть любой чек не обязательно его или в его магазине»)
  const otherStores = !network.access?.isOwner && networkLocationsBrief(network.id, store.id).some((l) => l.kind === 'stores')
  // «Розумний» пошук (lib/smart-search.js): номер, фіскальний номер, товари, покупець, сума, дата
  const trimmed = query.trim()
  const found = useMemo(() => {
    if (!trimmed) return sales
    const test = compileQuery(trimmed)
    return sales.filter((e) => test(searchTextOf(e)))
  }, [sales, trimmed])

  const cash = useCashStatus(network.id, store.id, shifts)
  const registrars = registrarsHere(network, store.id, cash)
  const myShift = myShiftOf(registrars, shifts, cash)
  // немає моєї зміни — каса для мене: зміну на ній відкриємо самі під час повернення
  const deviceRegistrar = myShift
    ? null
    : pickRegistrar(registrars, shifts)
  const cashMode = myShift?.mode ?? deviceRegistrar?.mode

  const sale = sales.find((e) => e.id === saleId)
  const returned = sale ? (returns.get(sale.id)?.quantities ?? {}) : {}
  // чек передоплати (відкладений кошик): повертають лише весь — позиції вибрано всі, змінити не можна. Остаточний розрахунок (товар
  // видано) — як звичайний чек: будь-які позиції, гроші — від усього внесеного за замовлення (lib/shifts refundBaseOf)
  const partPay = sale?.receipt.partPay ?? null
  const partWhole = Boolean(partPay) && partPay.kind !== 'final'
  const partQty = partWhole ? Object.fromEntries(sale.receipt.lines.map((_, i) => [i, leftToReturn(sale.receipt, returned, i)])) : null
  const chosen = sale
    ? sale.receipt.lines
        .map((line, index) => ({ line, index, quantity: partWhole ? (partQty?.[index] ?? 0) : (quantities[index] ?? 0) }))
        .filter((l) => l.quantity > 0)
    : []
  // чек сплачено частково бонусами — грошима повертаємо пропорційно сплаченому; остаточний розрахунок — від усього замовлення
  const payer = sale ? refundBaseOf(network.id, sale.receipt) : null
  const linesSum = round2(chosen.reduce((acc, l) => acc + lineSum(l.line, l.quantity), 0))
  const total = sale ? refundAmount(payer, linesSum) : 0
  const split = sale && total > 0 ? refundSplit(network.id, payer, total) : { cash: 0, card: 0 }
  // чек продажу повертають на касі того самого режиму (вимкнена / тестова / робоча)
  const foreign = Boolean(sale?.receipt.sellerId) && sale.receipt.sellerId !== getCurrentUser()?.id && !can(network, store.id, 'refundAll')
  // чужий чек — лише з правилом «Повертати чужі чеки» (власник 2026-12-20; так само вирішує сервер — server/cash.js requireRefundOf)
  const modeProblem = foreign ? 'Це чек іншого продавця — повернути може той, хто має правило «Повертати чужі чеки».' : sale && cashMode && !returnModeOk(sale.receipt.mode, cashMode) ? returnModeText(sale.receipt.mode) : ''
  // термінал уже повернув на картку за цим чеком, видаткового чека ще немає (позначка на пристрої — і після перезапуску)
  const cardDone = sale && !busy ? cardFor(attemptKey({ refundOf: sale.id })) : null
  // позицію вибрано — можна повертати, навіть товар за 0 ₴ (сума 0: видатковий чек без виплати)
  const blocked = !sale || (!myShift && !deviceRegistrar) || chosen.length === 0 || Boolean(modeProblem) || busy

  const searchElsewhere = async () => {
    setSearching(true)
    setError('')
    try {
      const shiftsFound = await findSaleElsewhere(network.id, store.id, trimmed)
      setElsewhere((prev) => [...prev.filter((s) => !shiftsFound.some((x) => x.id === s.id)), ...shiftsFound])
      const sale = shiftsFound.flatMap((s) => s.receipts).find((r) => r.type !== 'return')
      if (sale) pick(sale.id)
      else setSearched(trimmed)
    } catch (err) {
      setError(err?.message || 'Не вдалося знайти чек. Спробуйте ще раз.')
    } finally {
      setSearching(false)
    }
  }

  const pick = (id) => {
    setSaleId(id)
    setQuantities({})
    setError('')
  }
  const setQuantity = (index, value) => {
    const max = leftToReturn(sale.receipt, returned, index)
    // за точністю одиниці (штуки — цілі, кг — до 3 знаків; lib/units), не більше, ніж ще можна повернути
    setQuantities((prev) => ({ ...prev, [index]: Math.min(Math.max(0, fitQty(value, sale.receipt.lines[index]?.unit)), max) }))
  }
  const returnAll = () =>
    setQuantities(Object.fromEntries(sale.receipt.lines.map((_, i) => [i, leftToReturn(sale.receipt, returned, i)])))

  const submit = async () => {
    setBusy(true)
    setError('')
    let refundedCard = false
    try {
      let registrarId = myShift?.registrarId
      // зміни ще немає — відкриваємо на касі цього пристрою (касир — той, хто увійшов)
      if (!registrarId) {
        const opened = await openShift({ networkId: network.id, storeId: store.id, registrarId: deviceRegistrar.id })
        registrarId = opened.registrarId
      }
      // повернення за цим чеком — той самий чек, поки він не пройде (lib/pay-attempts): повтор після обриву не проводить друге;
      // тут же — позначка «термінал уже повернув на картку» (на пристрої, а не в пам’яті вікна)
      const key = attemptKey({ refundOf: sale.id })
      let attempt = attemptFor(key)
      // чек з цим id уже є (відповідь загубилась, а синхронізація його принесла) — то повернення завершено, це нове
      if ((returns.get(sale.id)?.receipts ?? []).some((r) => r.id === attempt.id)) {
        finishAttempt(key)
        attempt = attemptFor(key)
      }
      // на картку — через термінал каси, якщо продаж оплачено через термінал (повернення за RRN)
      const terminal = deviceTerminalFor(network, registrarId) ?? remoteTerminalFor(network, store) // телефон — через комп’ютер каси в тій самій мережі
      const done = cardFor(key) // { amount, info | null } — термінал (чи касир на ньому вручну) уже повернув, чека ще немає
      let card = null
      // перевірка чека повернення на сервері — до термінала; її дозвіл (permit) термінал вимагає: на картку лише з чеком повернення
      let checked = null
      if (done) {
        if (Math.abs(done.amount - split.card) > 0.001) {
          setError(`На картку вже повернуто ${formatUah(done.amount)} — виберіть ті самі позиції (на картку ${formatUah(done.amount)}), щоб провести чек повернення.`)
          return
        }
        card = done.info
      } else if (
        terminal &&
        split.card > 0 &&
        sale.receipt.card?.rrn &&
        // ПЕРЕД терміналом — ті самі перевірки сервера, що й у чека повернення (кількість, спосіб виплати, режим; аудит 2026-12-13):
        // не пройде — гроші на картку не повертаємо, касир бачить причину (а не «гроші повернуто, чека немає»); done — це
        // повернення вже проведено (відповідь загубилась) — на термінал удруге не йдемо, нижче сервер віддасть той самий чек
        !(checked = await refundReceipt({ attempt, networkId: network.id, storeId: store.id, registrarId, originalId: sale.id, lines: chosen.map((l) => ({ lineIndex: l.index, quantity: l.quantity })), checkOnly: true }))?.done
      ) {
        const result = await terminalPay.run(terminal, 'refund', { amount: split.card, rrn: sale.receipt.card.rrn, ref: { receiptId: sale.id, networkId: network.id, storeId: store.id, permit: checked?.permit } })
        if (!result) return
        // термінал не на зв’язку, касир повернув на ньому вручну — видатковий чек без даних картки (і вдруге теж не повертаємо)
        card = result === PAID_MANUALLY ? null : result
        rememberCard(key, { amount: split.card, info: card })
      }
      refundedCard = Boolean(cardFor(key))
      const receipt = await refundReceipt({
        attempt,
        networkId: network.id,
        storeId: store.id,
        registrarId,
        originalId: sale.id,
        lines: chosen.map((l) => ({ lineIndex: l.index, quantity: l.quantity })),
        card,
      })
      finishAttempt(key)
      onDone(receipt, registrarId)
    } catch (err) {
      // текст сервера — без крапки в кінці; далі ще речення — ставимо її
      const reason = (err?.message || 'Не вдалося провести повернення. Спробуйте ще раз.').replace(/([^.!?])$/, '$1.')
      // відмова за даними (кількість, спосіб виплати, режим…) повториться так само — не обіцяємо, що «ще раз» допоможе
      const final = FINAL_REFUSALS.has(err?.code)
      setError(
        !refundedCard
          ? reason
          : final
            ? `На картку вже повернуто, а чек повернення провести не можна: ${reason} Не повертайте гроші на картку вдруге — покажіть це власнику мережі.`
            : `На картку вже повернуто, але чек повернення не проведено: ${reason} Натисніть «Повернути» ще раз — на термінал удруге не підемо.`
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{sale ? `Повернення · чек №${receiptNoOf(sale.receipt)}` : 'Повернення'}</DialogTitle>
        </DialogHeader>

        {/* у магазині немає каси — рядок зміни «Немає каси» */}
        {!myShift && !deviceRegistrar && (
          <div className="surface rounded-xl p-3">
            <ShiftBar network={network} store={store} inline />
          </div>
        )}

        {!sale ? (
          <>
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Товар, номер чека або сума"
              label="Пошук чека"
              className="relative w-full"
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <p role="status" className="sr-only">
              {trimmed ? `Знайдено чеків: ${found.length}` : ''}
            </p>
            {found.length === 0 ? (
              <EmptyState icon={ReceiptText} title={sales.length === 0 && !trimmed ? 'Чеків продажу поки немає' : searched && searched === trimmed ? 'Такого чека в мережі немає' : 'Чек не знайдено'} />
            ) : (
              <SaleList sales={found} returns={returns} network={network} store={store} onPick={pick} />
            )}
          </>
        ) : (
          <>
            {/* ← «Інший чек» → дата й час чека праворуч (рядок 40px) */}
            <div className="flex min-h-9 items-center justify-between gap-2">
              <Button type="button" variant="secondary" onClick={() => pick(null)}>
                <ArrowLeft aria-hidden="true" />
                Інший чек
              </Button>
              <span className="text-right text-sm text-muted-foreground tabular-nums">
                {sale.shift.storeId !== store.id && <>{storeNameOf(network, sale.shift.storeId)} · </>}
                {dateFormat.format(new Date(sale.receipt.createdAt))}, {timeFormat.format(new Date(sale.receipt.createdAt))}
              </span>
            </div>
            <ReturnLines
              receipt={sale.receipt}
              returned={returned}
              quantities={partQty ?? quantities}
              onQuantity={partWhole ? () => {} : setQuantity}
              fixed={partWhole}
              onAll={returnAll}
            />
            {partWhole && (
              <p className="text-sm text-muted-foreground">
                {partPay.kind === 'prepay' ? 'Чек передоплати' : 'Чек часткової сплати'} замовлення — повертається лише весь: покупцю — внесені {formatUah(sale.receipt.total)}. Товар не рухається (його ще не видали).
              </p>
            )}
            {partPay?.kind === 'final' && (
              <p className="text-sm text-muted-foreground">
                Остаточний чек замовлення з передоплатою: повертаються гроші за вибраний товар — з усього внесеного за замовлення.
              </p>
            )}
            {/* До повернення → виплата тим самим способом, що й оплата */}
            <div className="surface flex flex-col gap-2 rounded-xl p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">До повернення</span>
                <span className="text-2xl font-semibold tracking-tight leading-none tabular-nums">{formatUah(total)}</span>
              </div>
              {split.cash > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Видати готівкою</span>
                  <span className="text-sm font-medium tabular-nums">{formatUah(roundCash(split.cash, cashRoundingOn(network.id)))}</span>
                </div>
              )}
              {split.card > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Повернути на картку</span>
                  <span className="text-sm font-medium tabular-nums">{formatUah(split.card)}</span>
                </div>
              )}
            </div>
            {cardDone && (
              <p className="text-sm text-muted-foreground">
                {formatUah(cardDone.amount)} уже повернено на картку{cardDone.info?.rrn ? ` (RRN ${cardDone.info.rrn})` : ''}. Проведіть
                видатковий чек — на картку вдруге не повертатимемо.
              </p>
            )}
            {(modeProblem || error) && (
              <p role="alert" className="text-sm text-destructive">
                {modeProblem || error}
              </p>
            )}
          </>
        )}

        {/* чек з іншого магазину мережі — за точним номером (сервер) */}
        {!sale && found.length === 0 && trimmed && otherStores && searched !== trimmed && (
          <DialogFooter>
            <Button type="button" disabled={searching} onClick={searchElsewhere}>
              {searching ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
              {searching ? 'Шукаємо…' : 'Шукати в інших магазинах'}
            </Button>
          </DialogFooter>
        )}

        {sale && (
          <DialogFooter>
            <Button type="button" disabled={blocked} onClick={submit}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
              {busy ? 'Проводимо…' : `${myShift ? 'Повернути' : 'Відкрити зміну й повернути'} ${formatUah(total)}`}
            </Button>
          </DialogFooter>
        )}
        {terminalPay.dialog}
      </DialogContent>
    </Dialog>
  )
}

/** Назва магазину мережі (учасник бачить не всі магазини — тоді «інший магазин»). */
function storeNameOf(network, storeId) {
  return network.stores?.find((s) => s.id === storeId)?.name ?? 'інший магазин'
}

/**
 * Позиції чека для повернення: назва → артикул → ціна × продано (і скільки вже повернено) →
 * кількість до повернення (− N +, кнопки 40px; не більше залишку) і сума.
 * Заголовок «Позиції» → «Повернути все» праворуч. Рядки 12px з лінією, у рамці.
 */
function ReturnLines({ receipt, returned, quantities, onQuantity, onAll, fixed = false }) {
  const anyLeft = receipt.lines.some((_, i) => leftToReturn(receipt, returned, i) > 0)
  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Позиції</h3>
        {anyLeft && (
          <Button type="button" variant="secondary" onClick={onAll}>
            Повернути все
          </Button>
        )}
      </div>
      <ListBox as="ul" aria-label="Позиції чека">
        {receipt.lines.map((line, index) => {
          const unit = UNITS[line.unit]?.short ?? ''
          const left = leftToReturn(receipt, returned, index)
          const quantity = quantities[index] ?? 0
          const back = returned[index] ?? 0
          return (
            <li key={`${line.productId}-${index}`} className="flex flex-col gap-2 px-3 py-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span className={cn('text-sm font-medium break-words', left === 0 && 'text-muted-foreground')}>
                  {line.name}
                </span>
                {line.sku && <span className="font-mono text-xs break-all text-muted-foreground">{line.sku}</span>}
                {/* старі чеки з унікальними номерами (прибрано 2026-12-01) — номери, як у чеку */}
                {(line.serials ?? []).map((x) => (
                  <span key={x.name} className="text-xs break-all text-muted-foreground">
                    {x.name}: <span className="font-mono">{x.value}</span>
                  </span>
                ))}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatUah(line.price)} × {amount.format(line.quantity)} {unit}
                  {back > 0 && <> · повернено {amount.format(back)} {unit}</>}
                </span>
              </div>
              {left > 0 && (
                <div className="flex items-center justify-between gap-2">
                  {/* «− N +» одним полем, одиниця — за полем; не більше, ніж продано мінус уже повернуто */}
                  <ReturnQuantity line={line} unit={unit} quantity={quantity} left={left} fixed={fixed} onQuantity={(value) => onQuantity(index, value)} />
                  <span className={cn('text-sm font-semibold tabular-nums', quantity === 0 && 'text-muted-foreground')}>
                    {formatUah(lineSum(line, quantity))}
                  </span>
                </div>
              )}
            </li>
          )
        })}
      </ListBox>
    </section>
  )
}

/**
 * Скільки повернути: «− N +», число можна ввести (вагове — 0,3 кг з 1,5 кг). Точність — за одиницею позиції (lib/units):
 * штуки лише цілі (на телефоні клавіатура без коми), кг — до 3 знаків; не більше, ніж ще можна повернути.
 */
function ReturnQuantity({ line, unit, quantity, left, fixed = false, onQuantity }) {
  const [text, setText] = useState(null) // null — не редагують, показуємо вибране
  // частина замовлення з передоплатою — повертається лише вся: число без поля
  if (fixed) return <QuantityStepper label={line.name} text={amount.format(quantity)} unit={unit} decDisabled incDisabled />
  return (
    <QuantityStepper
      label={line.name}
      unit={unit}
      measure={line.unit}
      input={{
        value: text ?? amount.format(quantity),
        'aria-label': `Повернути «${line.name}»`,
        onFocus: (event) => {
          setText(String(quantity).replace('.', ','))
          const field = event.target
          requestAnimationFrame(() => field.select())
        },
        onChange: (event) => {
          setText(event.target.value)
          const n = parseDecimal(event.target.value.trim())
          if (event.target.value.trim() !== '' && Number.isFinite(n) && n >= 0) onQuantity(n)
        },
        onBlur: () => setText(null),
        onKeyDown: (event) => event.key === 'Enter' && event.currentTarget.blur(),
      }}
      decDisabled={quantity <= 0}
      incDisabled={quantity >= left}
      onDec={() => onQuantity(quantity - 1)}
      onInc={() => onQuantity(Math.min(fitQty(quantity + 1, line.unit), left))}
    />
  )
}
