import { useState } from 'react'
import { ArrowLeftRight, CreditCard, RefreshCw, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Hint } from '@/components/ui/tooltip'
import { canChangeTerminal, TerminalChangeDialog } from '@/components/store/terminal-change-dialog'
import { terminalTitle } from '@/lib/terminal'
import { findRemoteTerminals, remoteTroubleText } from '@/lib/terminal-remote'
import { cn } from '@/lib/utils'

const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })
const DOT = { ok: 'bg-gs-green', busy: 'bg-gs-amber', down: 'bg-destructive', checking: 'bg-muted-foreground/60 animate-pulse' }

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

/** Рядок меню: значок → назва термінала → крапка й стан словами. */
function TerminalLine({ terminal, icon: Icon = CreditCard, dot, text }) {
  return (
    <div className="flex items-start gap-2 px-2 py-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium break-words">{terminalTitle(terminal)}</span>
        <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
          {dot && <span aria-hidden="true" className={cn('mt-1 size-2 shrink-0 rounded-full', DOT[dot])} />}
          {text}
        </span>
      </span>
    </div>
  )
}

/**
 * Кнопка термінала на касі (програма для Windows): іконка 40px — картка з крапкою 8px (зелена «на зв’язку», червона «не
 * відповідає»); під час перевірки — стрілки, що крутяться. Меню — ЛИШЕ термінал (власник 2026-12-16: «там только терминал должен
 * быть и проверить соединение»): назва і стан → «Перевірити зв’язок» → «Змінити термінал…» (власник 2026-12-09: власник і хто має
 * правило «Каси» міняють термінал тут же, у вікні). Касу вибирають на початку роботи (store/till-picker.jsx), принтер — у вікні чека.
 */
function TerminalButton({ network, store, terminal, status, onCheck, onChange }) {
  const state = shownTerminalState(status)
  const checking = status?.state === 'checking' || !status
  const label = terminalStateText(status)
  const at = status?.at && status.state !== 'checking' ? ` · перевірено о ${timeFormat.format(new Date(status.at))}` : ''
  return (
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
        <TerminalLine
          terminal={terminal}
          icon={terminal.connection === 'usb' ? Usb : Wifi}
          dot={state}
          text={`${state === 'ok' ? 'На зв’язку' : state === 'down' ? 'Не відповідає' : 'Перевіряємо…'}${at}`}
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={checking} onSelect={onCheck}>
          <RefreshCw aria-hidden="true" />
          Перевірити зв’язок
        </DropdownMenuItem>
        <ChangeItem network={network} store={store} onOpen={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const REMOTE_STATE = { ok: 'На зв’язку', busy: 'Зайнятий оплатою', down: 'Не відповідає' }

/**
 * Та сама кнопка на телефоні (у ряду столів, праворуч) й сайті (поруч із пошуком): термінал вибраної каси — стан і «Перевірити зв’язок»; змінити його можна
 * лише на комп’ютері каси (безпека, власник 2026-12-10). У каси немає термінала — кнопки немає.
 */
export function RemoteTerminalButton({ network, store, till }) {
  const [view, setView] = useState(null) // null | { tillId, loading | state | trouble — чому не перевірити }
  if (!till?.terminal) return null
  const check = async () => {
    setView({ tillId: till.id, loading: true })
    let next
    try {
      const found = await findRemoteTerminals({ networkId: network.id, storeId: store.id, kasaId: till.id })
      const trouble = remoteTroubleText(found)
      next = trouble ? { trouble, state: 'down' } : { state: found.terminals[0]?.state ?? 'down' }
    } catch {
      next = { trouble: remoteTroubleText(null), state: 'down' }
    }
    // поки питали, вибрали іншу касу — ця відповідь уже не про неї
    setView((current) => (current?.tillId === till.id ? { tillId: till.id, ...next } : current))
  }
  const now = view?.tillId === till.id ? view : null
  const label = now?.state ? `Термінал: ${REMOTE_STATE[now.state].toLowerCase()}` : 'Термінал каси'
  return (
    <DropdownMenu onOpenChange={(open) => open && check()}>
      <Hint label={label}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon-lg" className="relative shrink-0 text-muted-foreground" aria-label={label}>
            {now?.loading ? <RefreshCw className="animate-spin" aria-hidden="true" /> : <CreditCard aria-hidden="true" />}
            {now?.state && <span aria-hidden="true" className={cn('absolute top-2 right-1.5 size-2 rounded-full', DOT[now.state])} />}
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent side="bottom" align="end" className="w-72 rounded-md">
        <div role="status">
          <TerminalLine terminal={till.terminal} dot={now?.state ?? 'checking'} text={now?.trouble ?? REMOTE_STATE[now?.state] ?? 'Перевіряємо…'} />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={Boolean(now?.loading)}
          onSelect={(event) => {
            event.preventDefault()
            check()
          }}
        >
          <RefreshCw aria-hidden="true" />
          Перевірити зв’язок
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
export function KasaTerminalButton({ network, store, terminal, kasaId, status, onCheck }) {
  const [changing, setChanging] = useState(false)
  const open = () => setChanging(true)
  return (
    <>
      {terminal ? (
        <TerminalButton network={network} store={store} terminal={terminal} status={status} onCheck={onCheck} onChange={open} />
      ) : (
        <NoTerminalButton network={network} store={store} onChange={open} />
      )}
      <TerminalChangeDialog open={changing} onOpenChange={setChanging} network={network} store={store} kasaId={kasaId} />
    </>
  )
}
