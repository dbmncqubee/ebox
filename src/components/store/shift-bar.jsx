import { useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ChevronDown, FileText, Loader2, Lock, LockOpen, Receipt, Undo2, WifiOff } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ReceiptDialog } from '@/components/store/receipt-dialog'
import { KasaTerminalButton } from '@/components/store/terminal-button'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useShifts } from '@/hooks/use-shifts'
import { useTerminalStatus } from '@/hooks/use-terminal-status'
import { getPublicProfile } from '@/lib/auth'
import { useCartDesks } from '@/hooks/use-cart'
import { sellersHere } from '@/lib/sellers'
import { formatUah } from '@/lib/currencies'
import { can, canNetwork } from '@/lib/networks'
import { pointSettingsPath } from '@/lib/routes'
import { noDpsParts } from '@/lib/kasy-core'
import { showNotice } from '@/lib/notices'
import { receiptPlace, REGISTRAR_MODES, registrarsHere } from '@/lib/prro'
import { terminalsHere } from '@/lib/terminal'
import { askTill, chooseTill, getTillChoiceSnapshot, subscribeTillChoice } from '@/lib/till-choice'
import { deviceTerminalFor, getDeviceTerminalsSnapshot, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { cashInDrawer, closeShift, openShift, serviceCash, shiftNumberOf, shiftTotals } from '@/lib/shifts'
import { isMyShift, pickRegistrar, useCashStatus, useServerOnline } from '@/lib/cash'
import { isFiscalMode, modeOf } from '@/lib/fiscal/docs'
import { formatShortName } from '@/lib/user-name'
import { cn, newId } from '@/lib/utils'
import { tillsElsewhere } from '@/lib/workplace'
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
 * Каса (lib/cash pickRegistrar): вибрана на початку роботи, коли їх кілька (store/till-picker.jsx, власник 2026-12-16) → каса з терміналом цього
 * комп’ютера → каса з відкритою зміною → перша; від чийого
 * імені продають — касир ДПС каси (налаштування магазину → «Каса», lib/kasy-core.js).
 * Немає каси в магазині → «Немає каси», продавати не можна.
 */
// inline — у рядок зліва (у вікні «Повернення»), а не праворуч від пошуку.
// layout: 'bar' — рядок; 'center' — по центру кошика, поки продавати не можна; 'header' — кнопка зміни
// з меню в шапці кошика; 'status' — лише офлайн режим над товарами кошика (сторінка «Каса»)
// onReturn — «Повернення» першим у меню зміни (власник 2026-12-16: «возврат только в открытой смене»)
// onSwitchTill — «Змінити касу» (store/till-picker.jsx), коли кас більше однієї; switchDisabled — йде оплата, касу не міняють
export function ShiftBar({ network, store, inline = false, layout = 'bar', onSwitchTill, switchDisabled = false, onReturn = null }) {
  const shifts = useShifts()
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
  // каса для мене: вибрана тут → з терміналом цього комп’ютера → з відкритою зміною → перша
  // (перерисувати, коли змінився список терміналів цього комп’ютера)
  useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  useSyncExternalStore(subscribeTillChoice, getTillChoiceSnapshot, getTillChoiceSnapshot)
  const registrar = pickRegistrar(registrars, shifts)
  // «Змінити касу» — завжди, коли кас більше однієї: у цьому магазині чи в інших, де людина продає (till-picker useTills), і коли
  // зміну відкрито, і коли каса не підключена до ДПС (власник 2026-12-16: «кнопку в любом случае нужно показывать»)
  const canSwitch = Boolean(onSwitchTill) && (registrars.length > 1 || tillsElsewhere(network, store.id).length > 0)
  const shift = registrar ? shifts[registrar.id] : null
  const isMine = isMyShift(shift, { cashierId: myCashierId, mineIds: cash.mineIds })
  // чеки підписує ключ касира на сервері
  const keyReady = Boolean(cash.cashier?.hasKey)
  const [busy, setBusy] = useState(false)
  // помилка відкриття — з касою, на якій сталася: змінили касу — чужої помилки не видно
  const [failed, setFailed] = useState(null)
  const error = failed && failed.till === registrar?.id ? failed.text : ''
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
    if (layout === 'header') return null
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
          {canSwitch && <SwitchTillButton disabled={switchDisabled} onClick={onSwitchTill} />}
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
  const noDpsRegister = !shift ? cash.registers?.find((r) => r.registrarId === registrar.id) : null
  const dpsBlock = noDpsRegister?.noDps ? noDpsParts(noDpsRegister.noDps, noDpsRegister.cashier?.cashierName) : null
  if (dpsBlock) {
    if (layout === 'header') return null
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
          {/* не тупик: інша каса цього чи іншого свого магазину */}
          {canSwitch && <SwitchTillButton disabled={switchDisabled} onClick={onSwitchTill} />}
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
    setFailed(null)
    try {
      await openShift({ networkId: network.id, storeId: store.id, registrarId: registrar.id, moveDevice })
    } catch (err) {
      const text = err?.message || 'Не вдалося відкрити зміну. Спробуйте ще раз.'
      setFailed({ till: registrar.id, text, move: err?.code === 'DPS_OTHER_DEVICE' })
      // меню «Зміна» вже закрилось — причину каже сповіщення
      if (layout === 'header' && canSwitch) showNotice({ title: 'Зміну не відкрито', text, tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const totals = shift ? shiftTotals(shift) : null
  // чужу зміну закриває лише той, хто має правило «Закривати чужу зміну»
  const canClose = Boolean(shift) && (isMine || can(network, store.id, 'closeOthersShift'))
  // можна продавати: моя зміна (мій касир), ключ КЕП касира є і є зв’язок із сервером EBox
  const offlineFromServer = !serverOnline
  const selling = Boolean(keyReady && canClose && isMine) && !offlineFromServer
  // зміни ще немає, але вона відкриється сама з першим чеком (lib/cash autoOpenRegistrar): кошик уже працює
  const autoOpen = !shift && keyReady && !offlineFromServer && Boolean(cash.cashier)
  const mode = shift?.mode ?? registrar.mode
  // вимкнена каса (чи робоча, яку EBox ще не фіскалізує) — документи не йдуть у ДПС
  const noDps = !isFiscalMode(mode)
  // режим зміни — той, у якому її відкрили (у ДПС зміна не міняє режиму); касу перемкнули, поки зміна відкрита, — чеки цієї
  // зміни все одно в старому режимі (власник 2026-12-05: «включенный боевой режим… но чек тестовый»): кажемо й пропонуємо закрити
  // (каса «off» у стані сервера буває й тоді, коли в цього касира немає ключа, — тоді не кажемо)
  const staleMode = Boolean(shift) && registrar.mode !== 'off' && modeOf(shift.mode) !== registrar.mode

  // ---- частини ----

  // кнопка відкритої зміни з меню: крапка → «Зміна» → ⌄; назва завжди «Зміна», відкрита вона чи ні — стан каже крапка: зелена, жовта
  // (тестова чи без ДПС — словами в меню), сіра — закрита
  // (власник 2026-12-17: «просто зміна её название должно быть всегда открыта смена или нет без разницы»), ширина за текстом, як кнопка «Excel»
  // (власник 2026-12-16: «выравнивание текста по центру кнопки сделай и стрелочку»); у шапці меню —
  // «Зміна №…», каса · режим, коли відкрито, чий ключ КЕП підписує; далі касові операції й закриття зміни
  const shiftMenu = selling && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          aria-label={`Зміна відкрита: №${shiftNumberOf(shift)}, ${openedLabel(shift.openedAt)}, ${registrar.name}, ${REGISTRAR_MODES[mode].toLowerCase()} — касові операції`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', mode === 'test' || noDps ? 'bg-gs-amber' : 'bg-gs-green')} />
            <span className="truncate">Зміна</span>
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      {/* як усі списки: від краю кнопки, 8px від неї; 208px — щоб «Службове внесення» було в один рядок */}
      <DropdownMenuContent side="bottom" align={layout === 'header' ? 'end' : 'start'} collisionPadding={12} className="w-52 rounded-md">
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
          {/* чеки підписує ключ касира зміни; вимкнена каса (без ДПС) нічого не підписує */}
          <span className="text-xs font-normal break-words text-muted-foreground">
            {shift.fiscal ? 'Касир (підпис КЕП)' : 'Касир'}: {shift.cashierName}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {onReturn && (
          <>
            <DropdownMenuItem onSelect={onReturn}>
              <Undo2 aria-hidden="true" />
              Повернення
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {/* проміжні підсумки зміни: зміну не закриває, у ДПС не йде (працює й офлайн); окремі правила — власник 2026-12-20 */}
        {can(network, store.id, 'xReport') && (
        <DropdownMenuItem
          onSelect={() => {
            setZReport({ doc: { kind: 'x', shift, at: new Date().toISOString() }, place: receiptPlace(network, store.id, registrar.id, shift.prroId ?? null) })
            setZOpen(true)
          }}
        >
          <FileText aria-hidden="true" />
          X-звіт
        </DropdownMenuItem>
        )}
        {can(network, store.id, 'cashInOut') && (
        <>
        <DropdownMenuItem onSelect={() => setServiceType('in')}>
          <ArrowDownToLine aria-hidden="true" />
          Службове внесення
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setServiceType('out')}>
          <ArrowUpFromLine aria-hidden="true" />
          Службова видача
        </DropdownMenuItem>
        </>
        )}
        <DropdownMenuSeparator />
        {canSwitch && (
          <DropdownMenuItem disabled={switchDisabled} onSelect={onSwitchTill}>
            <ArrowLeftRight aria-hidden="true" />
            Змінити касу
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setClosing(true)}>
          <Lock aria-hidden="true" />
          Закрити зміну
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  // дія, коли продавати ще не можна: касир / ключ КЕП / відкрити / закрити чужу
  const centered = layout === 'center' && 'min-w-52'
  const noCashier = !cash.loading && !cash.cashier
  const action = noCashier ? null : !keyReady ? (
    cash.loading ? null : (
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

  // офлайн режим каси (ДПС недоступна) — що каже сервер
  const serverRegister = cash.registers.find((r) => r.registrarId === registrar.id)
  const serverOffline = serverRegister?.offline ?? null
  // у каси є касир ДПС, але його ключ КЕП не завантажено — продаємо, а чеки не фіскальні
  const keyMissing = serverRegister?.cashier?.keyMissing ? serverRegister.cashier.cashierName || 'каси' : null
  const fiscalStatus =
    keyMissing && !(shift && shift.fiscal) ? (
      <p className={cn('text-sm text-gs-amber-fg', layout === 'center' && 'text-center')}>
        Ключ КЕП касира {keyMissing} не завантажено в EBox — нових чеків не буде, закрийте зміну
      </p>
    ) : serverOffline ? (
      <p className={cn('text-sm text-gs-amber-fg', layout === 'center' && 'text-center')}>
        ДПС не відповідає — каса працює офлайн з {timeFormat.format(new Date(serverOffline.since))}, документів: {serverOffline.docs}. Сервер EBox надішле їх сам.
      </p>
    ) : null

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
      {error && failed.move && (
        <Button type="button" variant="secondary" className={cn(layout === 'bar' && 'self-start sm:self-end')} disabled={busy} onClick={() => onOpen({ moveDevice: true })}>
          Перенести касу на сервер EBox і відкрити зміну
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
          details={[['Чеків', totals.count], ['Готівкою', formatUah(totals.cash)], ['Карткою', formatUah(totals.card)], ['Разом', formatUah(totals.total)], ['Має бути в касі', formatUah(cashInDrawer(shift)), true]]}
          description={`Чеків: ${totals.count} · разом ${formatUah(totals.total)} (готівка ${formatUah(totals.cash)}, картка ${formatUah(totals.card)})`}
          confirmLabel="Закрити зміну"
          onConfirm={async () => {
            // зміна перейшла через північ: каса — сьогоднішня, інакше замість Z-звіту одразу стане «На якій касі працюєте?»
            chooseTill(store.id, registrar.id)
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
        onOpenChange={(open) => {
          setZOpen(open)
          // зміну закрито, Z-звіт подивились — знову початок роботи: кас кілька — питаємо, на якій далі
          if (!open && zReport?.doc.kind === 'z') askTill(store.id)
        }}
      />
      {isMine && (
        <ServiceCashDialog
          type={serviceType}
          onOpenChange={(open) => !open && setServiceType(null)}
          shift={shift}
          onDone={(op) => {
            setServiceType(null)
            setZReport({ doc: { kind: 'service', op, shift }, place: receiptPlace(network, store.id, registrar.id) })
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
        {/* термінал каси (програма для Windows): кнопка-іконка ліворуч від кнопки зміни, і до відкриття зміни; меню — стан,
            «Перевірити зв’язок» і «Змінити термінал…» (правило «Каси»). Немає термінала — та сама кнопка без крапки, відкриває вибір
            термінала (лише з правилом «Каси») */}
        {(selling || autoOpen) && terminalsHere() && (
          <KasaTerminalButton network={network} store={store} terminal={terminal} kasaId={registrar.id} status={terminalStatus.status} onCheck={terminalStatus.recheck} />
        )}
        {autoOpen && (canSwitch ? <ClosedShiftMenu registrar={registrar} busy={busy} error={error} onOpen={() => onOpen()} onSwitch={onSwitchTill} switchDisabled={switchDisabled} /> : <AutoOpenButton busy={busy} error={error} onOpen={() => onOpen()} />)}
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
      : isMine
        ? `Зміна №${shiftNumberOf(shift)}`
        : `Відкрита зміна касира ${shift.cashierName}`
    const text = noCashier
      ? 'Ви не продаєте в цьому магазині. Права на продаж дає власник на сторінці «Працівники».'
      : !keyReady && !cash.loading
        ? `Ключ КЕП касира${cash.cashier?.name ? ` ${cash.cashier.name}` : ''} не завантажено в EBox`
        : `${registrar.name} · ${REGISTRAR_MODES[mode] ?? REGISTRAR_MODES.test}${noDps ? ' · чеки не йдуть у податкову' : ''}`
    return (
      <CenterState icon={Receipt} title={title} text={text}>
        {action}
        {canSwitch && !cash.loading && <SwitchTillButton disabled={switchDisabled} onClick={onSwitchTill} />}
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
            самій кнопці (рядок лишається лише для чужої зміни й без ключа КЕП) */}
        {!selling && !(keyReady && !shift) && (
          <div className="flex min-h-9 items-center gap-2">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-muted-foreground/50" />
            <span className="text-sm">
              <span className="font-medium">{registrar.name}</span>
              {' · '}
              {shift ? `Відкрита зміна касира ${shift.cashierName}` : 'Зміну не відкрито'}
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
 * Шапка кошика, поки зміни немає (вона відкриється сама з першим чеком): кнопка 40px — сіра крапка → «Зміна».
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
        Зміна
      </Button>
    </Hint>
  )
}

/**
 * Те саме, коли кас кілька — тут чи в інших своїх магазинах (власник 2026-12-16: «если касс больше чем 1 и смена закрыта то она не сразу открывается а
 * показывается выпадающий список и там кнопку открыть смену или смену кассу»): «Зміна» ⌄ → каса й режим → дві дії.
 */
function ClosedShiftMenu({ registrar, busy, error, onOpen, onSwitch, switchDisabled }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" disabled={busy} aria-label={`Зміна закрита: ${registrar.name} — відкрити зміну або змінити касу${error ? `. ${error}` : ''}`}>
          <span className="flex min-w-0 items-center gap-2">
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', error ? 'bg-destructive' : 'bg-muted-foreground/60')} />
            )}
            <span className="truncate">Зміна</span>
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" collisionPadding={12} className="w-52 rounded-md">
        <DropdownMenuLabel className="h-auto flex-col items-stretch gap-1 py-2">
          <span className="truncate text-sm font-medium">{registrar.name}</span>
          <span className="text-xs font-normal break-words text-muted-foreground">{REGISTRAR_MODES[registrar.mode]} · зміну не відкрито</span>
          {error && <span className="text-xs font-normal break-words text-destructive">{error}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpen}>
          <LockOpen aria-hidden="true" />
          Відкрити зміну
        </DropdownMenuItem>
        <DropdownMenuItem disabled={switchDisabled} onSelect={onSwitch}>
          <ArrowLeftRight aria-hidden="true" />
          Змінити касу
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** «Змінити касу», коли на цій продавати не можна (чужа зміна, немає ключа, каса без ДПС) — не тупик. */
const SwitchTillButton = ({ disabled, onClick }) => (
  <Button type="button" variant="secondary" disabled={disabled} onClick={onClick}>
    <ArrowLeftRight aria-hidden="true" />
    Змінити касу
  </Button>
)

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
