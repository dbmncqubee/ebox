import { useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ArrowDownToLine, ArrowUpFromLine, ChevronDown, FileText, Loader2, Lock, Receipt, WifiOff } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { FiscalStatus } from '@/components/store/fiscal-offline'
import { ReceiptDialog } from '@/components/store/receipt-dialog'
import { KasaTerminalButton } from '@/components/store/terminal-button'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useKep } from '@/hooks/use-kep'
import { useShifts } from '@/hooks/use-shifts'
import { useTerminalStatus } from '@/hooks/use-terminal-status'
import { getPublicProfile } from '@/lib/auth'
import { useCartDesks } from '@/hooks/use-cart'
import { sellersHere } from '@/lib/sellers'
import { formatUah } from '@/lib/currencies'
import { can, canNetwork } from '@/lib/networks'
import { pointSettingsPath } from '@/lib/routes'
import { noDpsParts } from '@/lib/kasy-core'
import { receiptPlace, REGISTRAR_MODES, registrarsHere } from '@/lib/prro'
import { deviceTerminalFor, getDeviceTerminalsSnapshot, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { cashInDrawer, closeShift, isShiftHere, openShift, serviceCash, shiftNumberOf, shiftTotals } from '@/lib/shifts'
import { isMyShift, isServerShift, pickRegistrar, useCashStatus, useServerOnline } from '@/lib/cash'
import { isFiscalMode } from '@/lib/fiscal/receipts'
import { modeOf } from '@/lib/fiscal/docs'
import { formatShortName } from '@/lib/user-name'
import { cn, newId } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const dayFormat = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })

/**
 * Мітка режиму каси в кнопці зміни («Тест», «Без ДПС»): звичайний текст того самого розміру, що й назва кнопки, — стоїть з нею
 * на одній лінії (власник 2026-12-03: дрібна мітка 12px була «не на одному рівні з основним текстом»).
 */
const ModeMark = ({ className, children }) => <span className={cn('shrink-0 font-normal', className)}>{children}</span>

/** «о 10:28» — сьогодні; «13 листопада о 22:10» — відкрита раніше. */
function openedLabel(iso) {
  const date = new Date(iso)
  const today = new Date().toDateString() === date.toDateString()
  return today ? `о ${timeFormat.format(date)}` : `${dayFormat.format(date)} о ${timeFormat.format(date)}`
}

/**
 * Зміна — рядок праворуч від пошуку: стан (крапка → «Каса 1 · Зміну не відкрито») → режим →
 * «Відкрити зміну» / «Закрити зміну». Між частинами 16px; на телефоні — під пошуком,
 * з переносом. Без ключа КЕП зміну не відкрити. Закрили зміну — одразу вікно з чеком Z-звіту.
 * Касу НЕ вибирають (lib/cash pickRegistrar): каса з терміналом цього комп’ютера → каса з відкритою зміною → перша; від чийого
 * імені продають — касир ДПС каси (налаштування магазину → «Каса», lib/kasy-core.js).
 * Немає каси в магазині → «Немає каси», продавати не можна.
 */
// inline — у рядок зліва (у вікні «Повернення»), а не праворуч від пошуку.
// layout: 'bar' — рядок; 'center' — по центру кошика, поки продавати не можна; 'header' — кнопка зміни
// з меню в шапці кошика; 'status' — лише офлайн режим над товарами кошика (сторінка «Каса»)
export function ShiftBar({ network, store, inline = false, layout = 'bar', afterTerminal = null }) {
  const shifts = useShifts()
  const key = useKep()
  const { currentUser } = useAuth()
  // «Продавець» у меню зміни — хто продає зараз (хазяїн вибраного столу, lib/sellers), а не обов’язково той, хто ввійшов
  const deskSeller = useCartDesks(store.id).seller
  const sellerPerson = deskSeller && deskSeller !== currentUser?.id && sellersHere(network, store.id, currentUser?.id).includes(deskSeller) ? getPublicProfile(deskSeller) ?? currentUser : currentUser
  const openAccountSettings = useAccountSettings()
  // каса на сервері: чи можна мені тут продавати і стан кас магазину (касир каси, ключ КЕП, зміна)
  const cash = useCashStatus(network.id, store.id, shifts)
  // каси магазину (lib/kasy-core.js)
  const registrars = registrarsHere(network, store.id, cash)
  const serverOnline = useServerOnline(cash)
  const myCashierId = cash.cashier?.cashierId ?? null
  // каса для мене: з терміналом цього комп’ютера → з відкритою зміною → перша
  // (перерисувати, коли змінився список терміналів цього комп’ютера)
  useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const registrar = pickRegistrar(registrars, shifts, { userId: currentUser?.id, legacyHere: isShiftHere })
  const shift = registrar ? shifts[registrar.id] : null
  const serverCash = registrar?.runtime !== 'device'
  // стара зміна (каса на пристрої), відкрита деінде, — вести й закрити її можна лише там; серверна — будь-де
  const elsewhere = Boolean(shift) && !isServerShift(shift) && !isShiftHere(shift)
  const isMine = isMyShift(shift, { userId: currentUser?.id, cashierId: myCashierId, mineIds: cash.mineIds, legacyHere: !elsewhere })
  // ключ, яким підписуються чеки: каса на сервері — ключ касира на сервері; на пристрої — мій ключ тут
  const keyReady = serverCash ? Boolean(cash.cashier?.hasKey) : Boolean(key)
  // ДПС ще пам’ятає касу за попереднім пристроєм — перенести туди явною кнопкою
  const [moveAsk, setMoveAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [closing, setClosing] = useState(false)
  // службове внесення ('in') / видача ('out') — вікно суми
  const [serviceType, setServiceType] = useState(null)
  // Z-звіт щойно закритої зміни — одразу у вікні чека
  const [zReport, setZReport] = useState(null)
  const [zOpen, setZOpen] = useState(false)
  // термінал каси (лише в програмі для Windows): на зв’язку чи ні. Перевіряє сам лише вигляд 'header'
  // (кнопка зміни в шапці кошика) — одразу, далі раз на 2 хв (і без відкритої зміни); решта виглядів лише читає стан
  // термінал — прив’язаний до цієї каси в налаштуваннях магазину й під’єднаний до цього комп’ютера (lib/device-terminals.js;
  // рішення власника 2026-12-02); змінити — «Змінити термінал…» у меню кнопки (власник 2026-12-09).
  const terminal = registrar ? deviceTerminalFor(network, registrar.id) : null
  // і коли зміну ще не відкрито (відкриється з першим чеком) — касир одразу бачить, чи термінал на зв’язку
  const terminalStatus = useTerminalStatus(terminal, { poll: layout === 'header' })

  // ---- немає каси (pickRegistrar дає касу, щойно в магазині є хоч одна) ----
  if (!registrar) {
    // сторінка «Каса» без каси: «Повернення» лишається видно (недоступна, причина в підказці)
    if (layout === 'header') return afterTerminal || null
    if (layout === 'status') return null
    if (layout === 'center') {
      // не тупик: хто налаштовує каси — одразу кнопка в розділ «Каса» сторінки магазину; інші — кого попросити
      const canCash = canNetwork(network, 'cash')
      return (
        <CenterState
          icon={AlertCircle}
          danger
          title="Немає каси"
          text={canCash ? 'Підключіть програмну касу (ПРРО) з податкової — і можна продавати' : 'Попросіть власника підключити касу (ПРРО) до цього магазину'}
        >
          {canCash && (
            <Button asChild>
              <Link to={pointSettingsPath(network.id, 'stores', store.id)}>Підключити касу</Link>
            </Button>
          )}
        </CenterState>
      )
    }
    return (
      <div role="group" aria-label="Зміна" className="flex h-10 items-center gap-2 sm:ml-auto">
        <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
        <span className="text-sm font-medium text-destructive">Немає каси</span>
      </div>
    )
  }

  // ---- каса без ДПС (власник 2026-12-12: «открытие смены и продажа не возможна!»): зміна не відкриється — замість
  // «Відкрити зміну» причина і, кому можна, кнопка в налаштування каси (не тупик) ----
  const noDpsRegister = !shift && serverCash ? cash.registers?.find((r) => r.registrarId === registrar.id) : null
  const dpsBlock = noDpsRegister?.noDps ? noDpsParts(noDpsRegister.noDps, noDpsRegister.cashier?.cashierName) : null
  if (dpsBlock) {
    if (layout === 'header') return afterTerminal || null
    if (layout === 'status') return null
    const canCash = canNetwork(network, 'cash')
    if (layout === 'center') {
      return (
        <CenterState icon={AlertCircle} danger title={dpsBlock.title} text={canCash ? dpsBlock.hint : 'Продавати поки не можна — попросіть власника налаштувати касу'}>
          {canCash && (
            <Button asChild>
              <Link to={pointSettingsPath(network.id, 'stores', store.id)}>Налаштувати касу</Link>
            </Button>
          )}
        </CenterState>
      )
    }
    return (
      <div role="group" aria-label="Зміна" className="flex h-10 min-w-0 items-center gap-2 sm:ml-auto">
        <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />
        <span className="truncate text-sm font-medium text-destructive" title={dpsBlock.title}>{dpsBlock.title}</span>
      </div>
    )
  }

  const onOpen = async ({ moveDevice = false } = {}) => {
    setBusy(true)
    setError('')
    setMoveAsk(false)
    try {
      await openShift({ networkId: network.id, storeId: store.id, registrarId: registrar.id, moveDevice })
    } catch (err) {
      setError(err?.message || 'Не вдалося відкрити зміну. Спробуйте ще раз.')
      setMoveAsk(err?.code === 'DPS_OTHER_DEVICE')
    } finally {
      setBusy(false)
    }
  }

  const totals = shift ? shiftTotals(shift) : null
  // чужу зміну закриває лише той, хто має правило «Закривати чужу зміну»
  const canClose = Boolean(shift) && !elsewhere && (isMine || can(network, store.id, 'closeOthersShift'))
  // можна продавати: моя зміна (мій касир), ключ КЕП касира є і є зв’язок із сервером EBox
  const offlineFromServer = serverCash && !serverOnline
  const selling = Boolean(keyReady && canClose && isMine) && !offlineFromServer
  // зміни ще немає, але вона відкриється сама з першим чеком (lib/cash autoOpenRegistrar): кошик уже працює
  const autoOpen = !shift && serverCash && keyReady && !offlineFromServer && Boolean(cash.cashier)
  const mode = shift?.mode ?? registrar.mode
  // вимкнена каса (чи робоча, яку EBox ще не фіскалізує) — документи не йдуть у ДПС
  const noDps = !isFiscalMode(mode)
  // режим зміни — той, у якому її відкрили (у ДПС зміна не міняє режиму); касу перемкнули, поки зміна відкрита, — чеки цієї
  // зміни все одно в старому режимі (власник 2026-12-05: «включенный боевой режим… но чек тестовый»): кажемо й пропонуємо закрити
  // (каса «off» у стані сервера буває й тоді, коли в цього касира немає ключа, — тоді не кажемо)
  const staleMode = Boolean(shift) && !elsewhere && registrar.mode !== 'off' && modeOf(shift.mode) !== registrar.mode

  // ---- частини ----

  // кнопка відкритої зміни з меню: зелена крапка → «Зміна відкрита» (тестова — «Тест») → ⌄; у шапці меню —
  // «Зміна №…», каса · режим, коли відкрито, чий ключ КЕП підписує; далі касові операції й закриття зміни
  const shiftMenu = selling && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* пункти меню (ширина як у кнопки) — в один рядок: у рядку зміни 208px, у шапці кошика 192px */}
        <Button
          type="button"
          variant="secondary"
          className={cn('justify-between', layout === 'header' ? 'min-w-48' : 'min-w-52')}
          aria-label={`Зміна відкрита: №${shiftNumberOf(shift)}, ${openedLabel(shift.openedAt)}, ${registrar.name}, ${REGISTRAR_MODES[mode].toLowerCase()} — касові операції`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-gs-green" />
            <span className="truncate">Зміна відкрита</span>
            {mode === 'test' && <ModeMark className="text-muted-foreground">Тест</ModeMark>}
            {noDps && <ModeMark className="text-gs-amber-fg">Без ДПС</ModeMark>}
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      {/* як усі списки: від краю кнопки, ширина — як у кнопки, 8px від неї */}
      <DropdownMenuContent side="bottom" align={layout === 'header' ? 'end' : 'start'} className="w-(--radix-dropdown-menu-trigger-width) rounded-md">
        {/* h-auto: заголовок у кілька рядків (стандартна мітка меню — 32px, решта рядків обрізалась) */}
        <DropdownMenuLabel className="h-auto flex-col items-stretch gap-1 py-2">
          <span className="truncate text-sm font-medium">Зміна №{shiftNumberOf(shift)}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {registrar.name} · {REGISTRAR_MODES[mode]}
            {noDps ? ' · без ДПС' : ''}
          </span>
          <span className="truncate text-xs font-normal text-muted-foreground">Відкрита {openedLabel(shift.openedAt)}</span>
          {/* тестова каса — навчання: товар не списується (власник 2026-12-12: «на тестовом режиме просто реальное списание не происходит») */}
          {modeOf(mode) === 'test' && <span className="text-xs font-normal break-words text-muted-foreground">Тестовий режим: чеки не фіскальні, залишки не змінюються</span>}
          {sellerPerson && <span className="truncate text-xs font-normal text-muted-foreground">Продавець: {formatShortName(sellerPerson)}</span>}
          {isServerShift(shift) ? (
            // каса на сервері: чеки підписує ключ касира зміни
            <span className="text-xs font-normal break-words text-muted-foreground">
              {/* вимкнена каса (без ДПС) нічого не підписує */}
              {shift.fiscal ? 'Касир (підпис КЕП)' : 'Касир'}: {shift.cashierName}
            </span>
          ) : (
            key?.owner && (
              // повне ім’я — з переносом (не обрізаємо: видно, чий підпис)
              <span className="text-xs font-normal break-words text-muted-foreground">
                Підпис КЕП: {key.owner}
                {key.issuer ? ` · ${key.issuer}` : ''}
              </span>
            )
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {/* проміжні підсумки зміни: зміну не закриває, у ДПС не йде (працює й офлайн) */}
        <DropdownMenuItem
          onSelect={() => {
            setZReport({ doc: { kind: 'x', shift, at: new Date().toISOString() }, place: receiptPlace(network, store.id, registrar.id, shift.prroId ?? null) })
            setZOpen(true)
          }}
        >
          <FileText aria-hidden="true" />
          X-звіт
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setServiceType('in')}>
          <ArrowDownToLine aria-hidden="true" />
          Службове внесення
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setServiceType('out')}>
          <ArrowUpFromLine aria-hidden="true" />
          Службова видача
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setClosing(true)}>
          <Lock aria-hidden="true" />
          Закрити зміну
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  // дія, коли продавати ще не можна: касир / ключ КЕП / відкрити / закрити чужу
  const centered = layout === 'center' && 'min-w-52'
  const noCashier = serverCash && !cash.loading && !cash.cashier
  const action = noCashier ? null : !keyReady ? (
    cash.loading && serverCash ? null : (
      <Button type="button" variant="secondary" className={cn(centered)} onClick={openAccountSettings}>
        Завантажити ключ КЕП
      </Button>
    )
  ) : !shift ? (
    // зміну не відкрито: одна кнопка; каса й режим — у підказці, тестова каса — мітка «Тест» усередині
    <Hint label={`Каса «${registrar.name}» · ${REGISTRAR_MODES[registrar.mode]}`}>
    <Button
      type="button"
      className="min-w-52"
      disabled={busy}
      onClick={() => onOpen()}
      aria-label={`Відкрити зміну на касі «${registrar.name}», ${REGISTRAR_MODES[registrar.mode].toLowerCase()}`}
    >
      {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
      {busy ? 'Відкриваємо…' : 'Відкрити зміну'}
      {!busy && registrar.mode !== 'production' && (
        <ModeMark className="opacity-70">{registrar.mode === 'off' ? 'Без ДПС' : 'Тест'}</ModeMark>
      )}
    </Button>
    </Hint>
  ) : !selling && canClose ? (
    <Button type="button" variant="secondary" className={cn(centered)} onClick={() => setClosing(true)}>
      Закрити чужу зміну
    </Button>
  ) : null

  // офлайн режим каси (ДПС недоступна): на сервері — що каже сервер; на пристрої — движок пристрою
  const serverRegister = serverCash ? cash.registers.find((r) => r.registrarId === registrar.id) : null
  const serverOffline = serverRegister?.offline ?? null
  // у каси є касир ДПС, але його ключ КЕП не завантажено — продаємо, а чеки не фіскальні
  const keyMissing = serverRegister?.cashier?.keyMissing ? serverRegister.cashier.cashierName || 'каси' : null
  const fiscalStatus = serverCash ? (
    keyMissing && !(shift && shift.fiscal) ? (
      <p className={cn('text-sm text-gs-amber-fg', layout === 'center' && 'text-center')}>
        Ключ КЕП касира {keyMissing} не завантажено в EBox — нових чеків не буде, закрийте зміну
      </p>
    ) : serverOffline ? (
      <p className={cn('text-sm text-gs-amber-fg', layout === 'center' && 'text-center')}>
        ДПС не відповідає — каса працює офлайн з {timeFormat.format(new Date(serverOffline.since))}, документів: {serverOffline.docs}. Сервер EBox надішле їх сам.
      </p>
    ) : null
  ) : (
    <FiscalStatus
      networkId={network.id}
      storeId={store.id}
      registrarId={registrar.id}
      mode={mode}
      cashierName={shift?.cashierName ?? (currentUser ? formatShortName(currentUser) : null)}
      className={cn(layout === 'bar' && !inline && 'sm:items-end', layout === 'center' && 'items-center')}
    />
  )

  const notices = (
    <>
      {staleMode && (
        <div role="alert" className={cn('flex flex-col gap-2 text-sm text-gs-amber-fg', layout === 'bar' && 'sm:items-end sm:text-right')}>
          <p>
            Зміну №{shiftNumberOf(shift)} відкрито в режимі «{REGISTRAR_MODES[modeOf(shift.mode)]}», а каса вже «{REGISTRAR_MODES[registrar.mode]}» — чеки цієї
            зміни {modeOf(shift.mode) === 'production' ? 'фіскальні' : modeOf(shift.mode) === 'test' ? 'тестові' : 'без ДПС'}. Закрийте зміну — наступна відкриється в новому режимі.
          </p>
          {canClose && (
            <Button type="button" variant="secondary" className="self-start sm:self-auto" onClick={() => setClosing(true)}>
              Закрити зміну №{shiftNumberOf(shift)}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {/* ДПС пам’ятає касу за іншим пристроєм (там зміну вже закрито, чеки надіслано) — перенести явно */}
      {moveAsk && (
        <Button type="button" variant="secondary" className={cn(layout === 'bar' && 'self-start sm:self-end')} disabled={busy} onClick={() => onOpen({ moveDevice: true })}>
          {serverCash ? 'Перенести касу на сервер EBox і відкрити зміну' : 'Перенести касу в ДПС сюди й відкрити зміну'}
        </Button>
      )}
    </>
  )

  const dialogs = (
    <>
      {canClose && (
        <ConfirmDialog
          open={closing}
          onOpenChange={setClosing}
          title={isMine ? `Закрити зміну №${shiftNumberOf(shift)}?` : `Закрити зміну №${shiftNumberOf(shift)} касира ${shift.cashierName}?`}
          description={`Чеків: ${totals.count} · разом ${formatUah(totals.total)} (готівка ${formatUah(totals.cash)}, картка ${formatUah(totals.card)})`}
          confirmLabel="Закрити зміну"
          onConfirm={async () => {
            const closed = await closeShift(registrar.id)
            if (closed) {
              setZReport({ doc: { kind: 'z', shift: closed }, place: receiptPlace(network, store.id, registrar.id, closed.prroId ?? null) })
              setZOpen(true)
            }
          }}
        />
      )}
      {/* Z-звіт, X-звіт, внесення / видача; після Z-звіту пристрій НЕ блокується (рішення власника 2026-11-16) */}
      <ReceiptDialog
        doc={zReport?.doc}
        place={zReport?.place}
        open={zOpen}
        onOpenChange={setZOpen}
      />
      {isMine && (
        <ServiceCashDialog
          type={serviceType}
          onOpenChange={(open) => !open && setServiceType(null)}
          shift={shift}
          onDone={(op) => {
            setServiceType(null)
            setZReport({ doc: { kind: 'service', op }, place: receiptPlace(network, store.id, registrar.id) })
            setZOpen(true)
          }}
          network={network}
          store={store}
          registrar={registrar}
        />
      )}
    </>
  )

  // ---- вигляди ----

  // шапка кошика: стан термінала (кнопка-іконка) ліворуч від кнопки зміни з меню (коли можна продавати) і вікна (Z-звіт, внесення / видача).
  // Сторінка «Каса» тримає цей вигляд завжди — Z-звіт показується й після закриття зміни
  if (layout === 'header') {
    return (
      <>
        {/* термінал каси (програма для Windows): кнопка-іконка ліворуч від кнопки зміни — стан і «Змінити термінал…» (правило «Каси»). Немає
            термінала — та сама кнопка без крапки, відкриває вибір термінала (лише з правилом «Каси»). Телефон і сайт — кнопка
            «Термінали магазину» поруч із пошуком (pages/sale-page.jsx) */}
        {(selling || autoOpen) && registrar && (
          <KasaTerminalButton network={network} store={store} terminal={terminal} kasaId={registrar.id} kasaName={registrar.name} status={terminalStatus.status} onCheck={terminalStatus.recheck} />
        )}
        {afterTerminal}
        {autoOpen && <AutoOpenButton busy={busy} error={error} onOpen={() => onOpen()} />}
        {shiftMenu}
        {dialogs}
      </>
    )
  }

  // над товарами в кошику: лише офлайн режим (коли він є); стан термінала — лише значок у шапці (рішення власника)
  if (layout === 'status') return selling ? fiscalStatus : null

  // кошик, поки продавати не можна: по центру — що зі зміною і що зробити
  if (layout === 'center') {
    if (selling) return null
    // немає зв’язку із сервером EBox: каса на сервері — продавати не можна (кошик збережено)
    if (offlineFromServer) {
      return (
        <CenterState
          icon={WifiOff}
          danger
          title="Немає зв’язку з сервером EBox"
          text="Без зв’язку чек не провести. Кошик збережено — продаж відновиться, щойно з’явиться інтернет."
        />
      )
    }
    const title = !shift
      ? 'Зміну не відкрито'
      : elsewhere
        ? `Зміна №${shiftNumberOf(shift)} відкрита на «${shift.deviceName || 'іншому пристрої'}»`
        : isMine
          ? `Зміна №${shiftNumberOf(shift)}`
          : `Відкрита зміна касира ${shift.cashierName}`
    const text = noCashier
      ? 'Ви не продаєте в цьому магазині. Права на продаж дає власник на сторінці «Працівники».'
      : !keyReady && !(cash.loading && serverCash)
        ? serverCash
          ? `Ключ КЕП касира${cash.cashier?.name ? ` ${cash.cashier.name}` : ''} не завантажено в EBox`
          : 'Щоб відкрити зміну, потрібен ваш ключ КЕП'
        : elsewhere
          ? 'Ця зміна працює на тому пристрої — закрийте її там'
          : `${registrar.name} · ${REGISTRAR_MODES[mode] ?? REGISTRAR_MODES.test}${noDps ? ' · чеки не йдуть у податкову' : ''}`
    return (
      <CenterState icon={Receipt} title={title} text={text}>
        {action}
        {notices}
        {fiscalStatus}
        {/* закрити чужу зміну — вікно тут; Z-звіт своєї зміни — у вигляді 'header' */}
        {!isMine && dialogs}
      </CenterState>
    )
  }

  // рядок (вікно «Повернення» та інші місця)
  return (
    <div role="group" aria-label="Зміна" className={cn('flex flex-col gap-2', !inline && 'sm:ml-auto sm:items-end')}>
      <div className="flex flex-wrap items-center gap-2">
        {/* Стан: крапка → каса · текст → режим каси, через 8px. Моя відкрита зміна і «Відкрити зміну» — усе в
            самій кнопці (рядок лишається лише для чужої зміни, зміни на іншому пристрої й без ключа КЕП) */}
        {!selling && !(keyReady && !shift) && (
          <div className="flex min-h-9 items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-muted-foreground/50" />
            <span className="text-sm">
              <span className="font-medium">{registrar.name}</span>
              {' · '}
              {!shift
                ? 'Зміну не відкрито'
                : elsewhere
                  ? `Зміна №${shiftNumberOf(shift)} відкрита на «${shift.deviceName || 'іншому пристрої'}»`
                  : `Відкрита зміна касира ${shift.cashierName}`}
            </span>
            <Badge variant={registrar.mode === 'production' ? 'secondary' : 'outline'} className="shrink-0">
              {REGISTRAR_MODES[registrar.mode]}
            </Badge>
          </div>
        )}
        {selling ? shiftMenu : action}
      </div>
      {fiscalStatus}
      {notices}
      {dialogs}
    </div>
  )
}

/**
 * Шапка кошика, поки зміни немає (вона відкриється сама з першим чеком): кнопка 40px — сіра крапка → «Зміна закрита».
 * Натиснути — відкрити зміну зараз (напр. для службового внесення розмінної монети). Підказка пояснює; помилка — у підказці й червона крапка.
 */
function AutoOpenButton({ busy, error, onOpen }) {
  return (
    <Hint label={error || 'Зміна відкриється сама з першим чеком. Натисніть, щоб відкрити зараз'}>
      <Button type="button" variant="secondary" className="px-4" disabled={busy} onClick={onOpen} aria-label="Зміна закрита — відкриється з першим чеком. Відкрити зараз">
        {busy ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', error ? 'bg-destructive' : 'bg-muted-foreground/60')} />
        )}
        {busy ? 'Відкриваємо…' : 'Зміна закрита'}
      </Button>
    </Hint>
  )
}

/**
 * Стан зміни по центру кошика (поки продавати не можна): коло 48px з іконкою → назва (жирна) і
 * пояснення (4px) → дії 40px; між блоками 16px. Кошик у цей час більше нічого не показує.
 */
function CenterState({ icon: Icon, danger = false, title, text, children }) {
  return (
    <div role="group" aria-label="Зміна" className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
      <span
        aria-hidden="true"
        className={cn('flex size-12 items-center justify-center rounded-md', danger ? 'bg-destructive/15 text-destructive' : 'bg-gs-100 text-muted-foreground')}
      >
        <Icon className="size-6" />
      </span>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{title}</p>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
      </div>
      {children}
    </div>
  )
}

const uahFormat = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Службове внесення / видача готівки: «Сума» — одне поле 40px з «₴» праворуч (для видачі під полем —
 * «Готівки в касі: …»), помилка → «Внести» або
 * «Видати» (40px, через 16px). Провели — вікно службового чека (як після продажу).
 */
function ServiceCashDialog({ type, onOpenChange, shift, onDone, network, store, registrar }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [shownType, setShownType] = useState(type)
  if (type && type !== shownType) {
    setShownType(type)
    setValue('')
    setError('')
  }
  // мітка цього відкриття вікна (lib/pay-attempts): «ще раз» у тому ж вікні — та сама операція (відповідь загубилась), а відкрили
  // вікно знову — нова, навіть на ту саму суму (раніше та сама сума за 15 хв отримувала id минулої операції)
  const [session, setSession] = useState(() => (type ? newId() : null))
  const [wasOpen, setWasOpen] = useState(Boolean(type))
  if (Boolean(type) !== wasOpen) {
    setWasOpen(Boolean(type))
    if (type) setSession(newId())
  }
  const isIn = shownType === 'in'
  const inDrawer = shift ? cashInDrawer(shift) : 0
  const id = 'service-cash-amount'

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const text = String(value).replace(/\s/g, '')
      if (!/^\d{1,9}([.,]\d{1,2})?$/.test(text)) throw new Error('Введіть суму, наприклад: 500 або 250,50')
      const amount = Number(text.replace(',', '.'))
      const op = await serviceCash({ networkId: network.id, storeId: store.id, registrarId: registrar.id, type: shownType, amount, session })
      onDone(op)
    } catch (err) {
      setError(err?.message || 'Не вдалося провести операцію. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={Boolean(type)} onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isIn ? 'Службове внесення' : 'Службова видача'}</DialogTitle>
        </DialogHeader>
        <form id="service-cash-form" onSubmit={submit} className="flex flex-col gap-2">
          <FormField
            id={id}
            label="Сума"
            description={isIn ? undefined : `Готівки в касі: ${uahFormat.format(inDrawer)} грн`}
            error={error || undefined}
          >
            {(fieldProps) => (
              <AddonField>
                <AddonInput {...fieldProps} value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0,00" autoFocus />
                <AddonText>₴</AddonText>
              </AddonField>
            )}
          </FormField>
        </form>
        <DialogFooter>
          <Button type="submit" form="service-cash-form" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isIn ? 'Внести' : 'Видати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
