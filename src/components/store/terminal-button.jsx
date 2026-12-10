import { useState } from 'react'
import { ArrowLeftRight, CreditCard, QrCode, RefreshCw, Smartphone, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Hint } from '@/components/ui/tooltip'
import { canChangeTerminal, TerminalChangeDialog } from '@/components/store/terminal-change-dialog'
import { TerminalPairDialog } from '@/components/store/terminal-pair-dialog'
import { TerminalPhonesDialog } from '@/components/store/terminal-phones-dialog'
import { allKasy } from '@/lib/kasy-core'
import { sameTerminal } from '@/lib/device-terminals'
import { terminalAddress, terminalTitle } from '@/lib/terminal'
import { findRemoteTerminals, remoteTroubleText } from '@/lib/terminal-remote'
import { cn } from '@/lib/utils'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const DOT = { ok: 'bg-gs-green', busy: 'bg-gs-amber', down: 'bg-destructive', checking: 'bg-muted-foreground/60 animate-pulse' }
// «ПриватБанк · назва» (рішення власника 2026-12-02)
const terminalName = terminalTitle

/** Що показувати: під час перевірки — попередній стан (щоб значок не блимав раз на 2 хв), уперше — «перевіряємо». */
export function shownTerminalState(status) {
  if (!status) return 'checking'
  return status.state === 'checking' ? (status.previous ?? 'checking') : status.state
}

/** Стан термінала словами. */
export function terminalStateText(status) {
  const state = shownTerminalState(status)
  const at = status?.at && status.state !== 'checking' ? ` · перевірено о ${timeFormat.format(new Date(status.at))}` : ''
  return state === 'ok' ? `Термінал на зв’язку${at}` : state === 'down' ? `Термінал не відповідає${at}` : 'Перевіряємо термінал…'
}

/**
 * «Змінити термінал…» (власник 2026-12-09): лишаємося на касі — відкривається вікно з доступними терміналами
 * (components/store/terminal-change-dialog.jsx). Лише з правилом мережі «Каси» і коли є з чого вибирати.
 */
function ChangeItem({ network, store, onOpen }) {
  if (!canChangeTerminal(network, store)) return null
  return (
    <DropdownMenuItem onSelect={onOpen}>
      <ArrowLeftRight aria-hidden="true" />
      Змінити термінал…
    </DropdownMenuItem>
  )
}

/**
 * Кнопка термінала на касі (програма для Windows): іконка 40px — картка з крапкою 8px (зелена «на зв’язку», червона «не
 * відповідає»); під час перевірки — стрілки, що крутяться. Меню: «Термінал каси «…»» → термінал і його стан → «Перевірити
 * зв’язок» → «Змінити термінал…» (власник 2026-12-09: власник і хто має правило «Каси» міняють термінал тут же, у вікні) →
 * «Телефони каси…» (власник 2026-12-10, варіант B: які телефони підключені й QR, щоб додати ще один).
 */
function TerminalButton({ network, store, terminal, kasaId, kasaName, status, onCheck, onChange }) {
  const [phones, setPhones] = useState(false)
  const state = shownTerminalState(status)
  const checking = status?.state === 'checking' || !status
  const label = terminalStateText(status)
  const Icon = terminal.connection === 'usb' ? Usb : Wifi
  return (
    <>
      <DropdownMenu>
        <Hint label={checking ? 'Перевіряємо зв’язок з терміналом…' : label}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="secondary" size="icon" className="relative text-muted-foreground" aria-label={`${label}. Термінал каси`}>
              {checking ? (
                <RefreshCw className="animate-spin" aria-hidden="true" />
              ) : (
                <>
                  <CreditCard aria-hidden="true" />
                  <span aria-hidden="true" className={cn('absolute top-2 right-1.5 size-2 rounded-full', DOT[state])} />
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent side="bottom" align="end" className="w-72 rounded-md">
          <DropdownMenuLabel className="h-auto py-2 text-xs font-medium text-muted-foreground">Термінал каси «{kasaName}»</DropdownMenuLabel>
          <div className="flex items-start gap-2 px-2 py-2">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm font-medium">{terminalName(terminal)}</span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[state])} />
                {state === 'ok' ? 'На зв’язку' : state === 'down' ? 'Не відповідає' : 'Перевіряємо…'}
                {status?.at && status.state !== 'checking' ? ` · перевірено о ${timeFormat.format(new Date(status.at))}` : ''}
              </span>
            </span>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={checking} onSelect={onCheck}>
            <RefreshCw aria-hidden="true" />
            Перевірити зв’язок
          </DropdownMenuItem>
          <ChangeItem network={network} store={store} onOpen={onChange} />
          <DropdownMenuItem onSelect={() => setPhones(true)}>
            <Smartphone aria-hidden="true" />
            Телефони каси…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TerminalPhonesDialog open={phones} onOpenChange={setPhones} networkId={network.id} kasaId={kasaId} kasaName={kasaName} terminalName={terminalName(terminal)} />
    </>
  )
}

/**
 * Каса без термінала на цьому комп’ютері (програма для Windows): та сама кнопка-картка, без крапки — натиснули, і відразу вікно
 * вибору термінала (власник 2026-12-09: вкладку «Термінали» й рядок «Термінал» у магазині прибрано — термінал підключають лише
 * тут). Лише з правилом мережі «Каси»; з телефона й сайту термінали не змінюють (власник 2026-12-10, безпека).
 */
function NoTerminalButton({ network, store, onChange }) {
  if (!canChangeTerminal(network, store)) return null
  return (
    <Hint label="Термінал не підключено — підключити">
      <Button type="button" variant="secondary" size="icon" className="shrink-0 text-muted-foreground" aria-label="Термінал не підключено. Підключити термінал" onClick={onChange}>
        <CreditCard aria-hidden="true" />
      </Button>
    </Hint>
  )
}

/**
 * Термінал каси на касі (програма для Windows): кнопка з терміналом чи без — і ОДНЕ вікно «Термінал каси» для обох. Видалили
 * вибраний термінал — кнопка стає «без термінала», а вікно лишається відкритим (власник 2026-12-10: «при удаление терминала
 * окно закрывать не нужно»).
 */
export function KasaTerminalButton({ network, store, terminal, kasaId, kasaName, status, onCheck }) {
  const [changing, setChanging] = useState(false)
  const open = () => setChanging(true)
  return (
    <>
      {terminal ? (
        <TerminalButton network={network} store={store} terminal={terminal} kasaId={kasaId} kasaName={kasaName} status={status} onCheck={onCheck} onChange={open} />
      ) : (
        <NoTerminalButton network={network} store={store} onChange={open} />
      )}
      <TerminalChangeDialog open={changing} onOpenChange={setChanging} network={network} store={store} kasaId={kasaId} />
    </>
  )
}

/**
 * Стан терміналів магазину з телефона чи сайту (рішення власника 2026-12-02). Телефон бачить і платить лише на термінал каси,
 * до якої його підключили QR-кодом на її комп’ютері (власник 2026-12-10, варіант B): каса ще не підключена — рядок «Цей телефон
 * ще не підключено» і «Підключити до термінала» (вікно з кроками, камера або код вручну; lib/terminal-remote.js). Натиснули — перевіряємо;
 * меню: каси магазину з терміналом і стан кожного («На зв’язку» / «Зайнятий» / «Не відповідає») або «Перевірити не вдалося»
 * (телефон не в мережі магазину чи на комп’ютері каси EBox не відкрита) → «Перевірити ще раз». У каси — лише один термінал:
 * прив’язаний зараз, а відв’язали («Без термінала») — останній, «відключено від каси» (власник 2026-12-10: «проверить соединение
 * только того терминала который был подключенный последний или сейчас»). Змінити термінал з телефона не можна нікому (безпека).
 */
export function RemoteTerminalButton({ network, store }) {
  const [view, setView] = useState(null) // null | { loading } | { rows } | { failed }
  const [pairing, setPairing] = useState(null) // каса, до якої підключаємо
  // кнопка є завжди (власник 2026-12-10: «на телефоне пропадает кнопка терминалы … она вообще не должна пропадать»):
  // термінал видалили на комп’ютері каси — у меню «Термінал не підключено» і де його підключають
  const kasy = allKasy(network).filter((k) => k.storeId === store.id && (k.terminal || k.lastTerminal))

  const check = async () => {
    setView({ loading: true })
    try {
      const found = await findRemoteTerminals({ networkId: network.id, storeId: store.id })
      const paired = new Set(found.paired ?? [])
      // жодна каса не підключена — це не помилка: рядки з «Підключити до термінала»
      if (found.configured !== false && !paired.size) return setView({ rows: kasy.map((k) => ({ kasa: k, state: null, unpaired: true })), at: Date.now() })
      const trouble = remoteTroubleText(found)
      if (trouble) return setView({ failed: true, text: trouble, paired })
      const stateOf = (k) => {
        if (!k.terminal) return found.last?.find((t) => t.registrarId === k.id)?.state ?? 'down'
        const direct = found.terminals.find((t) => t.registrarId === k.id)
        if (direct) return direct.state
        // той самий термінал на кількох касах — сервер показує його раз
        const twin = found.terminals.find((t) => sameTerminal(kasy.find((x) => x.id === t.registrarId)?.terminal, k.terminal))
        return twin?.state ?? 'down'
      }
      setView({ rows: kasy.map((k) => (paired.has(k.id) ? { kasa: k, state: stateOf(k) } : { kasa: k, state: null, unpaired: true })), at: Date.now() })
    } catch {
      setView({ failed: true, text: remoteTroubleText(null) })
    }
  }
  const checked = view?.rows?.filter((r) => !r.unpaired) ?? []
  const dot = checked.length ? (checked.every((r) => r.state !== 'down') ? 'ok' : 'down') : null
  const unpaired = (view?.rows ?? []).filter((r) => r.unpaired && r.kasa.terminal)

  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && kasy.length > 0 && check()}>
        <Hint label="Термінали магазину — перевірити зв’язок">
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="secondary" size="icon-lg" className="relative shrink-0 text-muted-foreground" aria-label="Термінали магазину: перевірити зв’язок">
              {view?.loading ? <RefreshCw className="animate-spin" aria-hidden="true" /> : <CreditCard aria-hidden="true" />}
              {dot && !view?.loading && <span aria-hidden="true" className={cn('absolute top-2 right-1.5 size-2 rounded-full', DOT[dot])} />}
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent side="bottom" align="end" className="w-72 rounded-md">
          <DropdownMenuLabel className="h-auto py-2 text-xs font-medium text-muted-foreground">Термінали магазину «{store.name}»</DropdownMenuLabel>
          {!kasy.length && (
            <div role="status" className="flex flex-col gap-1 px-2 py-2">
              <span className="text-sm font-medium">Термінал не підключено</span>
              <span className="text-xs text-muted-foreground">Його підключають на комп’ютері каси: кнопка з карткою → «Змінити термінал». Потім тут — «Підключити до термінала».</span>
            </div>
          )}
          {kasy.length > 0 && view?.loading && (
            <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
              Питаємо комп’ютери каси…
            </p>
          )}
          {view?.failed && (
            <div role="status" className="flex flex-col gap-1 px-2 py-2">
              <span className="text-sm font-medium">Перевірити не вдалося</span>
              <span className="text-xs text-muted-foreground">
                {view.text}
              </span>
            </div>
          )}
          {/* який термінал — видно й тоді, коли перевірити не вдалося */}
          {(view?.rows ?? (view?.failed ? kasy.map((kasa) => ({ kasa, state: null, unpaired: !view.paired?.has(kasa.id) })) : [])).map(({ kasa, state, unpaired: notYet }) => (
            <div key={kasa.id} className="flex flex-col gap-1 px-2 py-2">
              <span className="truncate text-sm font-medium">
                Каса «{kasa.name}» · {(kasa.terminal ?? kasa.lastTerminal).name || terminalAddress(kasa.terminal ?? kasa.lastTerminal)}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {state && <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[state])} />}
                {notYet
                  ? 'Цей телефон ще не підключено'
                  : [state === 'ok' ? 'На зв’язку' : state === 'busy' ? 'Зайнятий оплатою' : state ? 'Не відповідає' : '', kasa.terminal ? '' : 'відключено від каси'].filter(Boolean).join(' · ') || 'Не перевірено'}
              </span>
            </div>
          ))}
          {kasy.length > 0 && <DropdownMenuSeparator />}
          {unpaired.map(({ kasa }) => (
            <DropdownMenuItem key={`pair:${kasa.id}`} onSelect={() => setPairing(kasa)}>
              <QrCode aria-hidden="true" />
              {unpaired.length > 1 ? `Підключити до каси «${kasa.name}»` : 'Підключити до термінала'}
            </DropdownMenuItem>
          ))}
          {kasy.length > 0 && (
          <DropdownMenuItem
            disabled={Boolean(view?.loading)}
            onSelect={(event) => {
              event.preventDefault()
              check()
            }}
          >
            <RefreshCw aria-hidden="true" />
            Перевірити ще раз
          </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <TerminalPairDialog
        kasa={pairing}
        onOpenChange={(open) => !open && setPairing(null)}
        onPaired={() => {
          setPairing(null)
          check()
        }}
      />
    </>
  )
}
