import { useState, useSyncExternalStore } from 'react'
import { CircleCheck, CircleOff, Loader2, Plus, Search, Usb, Wifi } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { FieldRow, FormBox } from '@/components/list-box'
import { SEGMENT_ACTIVE, SEGMENT_TRACK } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { bindKasaTerminal, getDeviceTerminalsSnapshot, kasaTerminalHere, sameTerminal, saveDeviceTerminal, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { allKasy, kasyOf } from '@/lib/kasy-core'
import { canNetwork } from '@/lib/networks'
import { patchKasa } from '@/lib/prro'
import { checkTerminalHost, findTerminals, pingTerminal, TERMINAL_PORT, terminalAddress, terminalsHere, terminalTitle } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/*
 * «Змінити термінал» на касі (власник 2026-12-09: «на кассе владелец и у кого есть права может сменить терминал нажав на кнопку
 * сменить терминал страница остается кассы откроектся окно с доступными терминалами просто нужно выбрать»). Право — правило
 * мережі «Каси» (як у налаштуваннях магазину; сервер перевіряє його ж). Вибрали рядок — прив’язка каси змінюється одразу.
 *   Програма для Windows: термінали ЦЬОГО комп’ютера (через інший комп’ютер ця каса платити не вміє) і «Знайти в мережі» —
 *     знайдений термінал додається до цього комп’ютера («Термінал N») і прив’язується; «Додати вручну» — IP-адреса, додається
 *     лише якщо термінал відповів;
 *   телефон і сайт: термінали комп’ютерів цього магазину (ті, що вже прив’язані до його кас) — оплата й так іде через комп’ютер
 *     каси. Таких немає — пункту в меню немає.
 * Завжди є «Без термінала».
 */

const NONE = 'none'
const bindingKey = (b) => `${b.deviceId}:${b.terminalId ?? terminalAddress(b)}`

/**
 * Прив’язки терміналів кас цього магазину (по разу на термінал): що можна вибрати з телефона. І відв’язані («Без
 * термінала») — каса їх пам’ятає, інакше з телефона термінал уже не повернути.
 */
function storeTerminals(network, storeId) {
  const out = new Map()
  for (const k of allKasy(network)) {
    if (k.storeId !== storeId) continue
    for (const b of [k.terminal, k.lastTerminal]) {
      if (!b?.deviceId) continue
      const key = bindingKey(b)
      if (!out.has(key)) out.set(key, b)
    }
  }
  return [...out.values()]
}

/** Чи показувати «Змінити термінал…»: є право й є з чого вибирати. */
export function canChangeTerminal(network, store) {
  if (!canNetwork(network, 'cash') || !store) return false
  return terminalsHere() || storeTerminals(network, store.id).length > 0
}

/** Лише поля прив’язки (без зайвого з мережі). */
const cleanBinding = ({ deviceId, deviceName, terminalId, name, connection, host, port }) => ({
  deviceId,
  deviceName,
  terminalId,
  name,
  connection,
  ...(connection === 'network' ? { host } : {}),
  port,
})

/**
 * Вибір — як «Знайдені термінали» в налаштуваннях термінала (власник 2026-12-09: «выбор терминала сделай красивей типо такого»):
 * смуга сегментів, поле 4px; пункт 48px — значок → назва й адреса → зелена галочка у вибраного; вибраний — тло сегмента.
 */
function TerminalChoices({ label, children }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-col gap-1 rounded-md p-1', SEGMENT_TRACK)}>
      {children}
    </div>
  )
}

function TerminalRow({ icon: Icon, title, description, current, busy, disabled, onPick }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={current}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        'flex min-h-12 items-center gap-2 rounded-sm px-3 py-2 text-left font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none',
        disabled && !busy && 'opacity-50',
        current && SEGMENT_ACTIVE
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm">{title}</span>
        <span className="truncate text-xs font-normal text-muted-foreground">{description}</span>
      </span>
      {busy ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Зберігаємо…" />
      ) : current ? (
        <CircleCheck className="size-4 shrink-0 text-gs-green-fg" aria-label="Зараз" />
      ) : null}
    </button>
  )
}

/** Порт — як electron/terminal.cjs: від 1024 до 65535. */
const portError = (port) => (Number.isInteger(port) && port >= 1024 && port <= 65535 ? '' : 'Від 1024 до 65535')

/**
 * «Додати вручну» (власник 2026-12-09: «можно добавить кнопку добавить вручную … откроется окно для заполнения терминал
 * добавится только в том случае если действительно будет ответ от терминала»). Лише мережа (Wi-Fi чи кабель до роутера):
 * USB знаходить «Знайти в мережі». «Додати» → перевіряємо зв’язок; відповів (чи зайнятий оплатою — теж відповідь) — термінал
 * додається до цього комп’ютера й одразу прив’язується до каси; не відповів — нічого не додаємо, кажемо чому.
 */
function ManualTerminalDialog({ open, onOpenChange, list, onAdded }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [port, setPort] = useState(String(TERMINAL_PORT.network))
  const [error, setError] = useState('') // під IP-адресою: адреса чи «не відповідає»
  const [portWrong, setPortWrong] = useState('')
  const [checking, setChecking] = useState(false)

  const close = (next) => {
    if (checking) return
    if (!next) {
      setName('')
      setAddress('')
      setPort(String(TERMINAL_PORT.network))
      setError('')
      setPortWrong('')
    }
    onOpenChange(next)
  }

  const submit = async (event) => {
    event.preventDefault()
    const hostError = checkTerminalHost(address)
    const wrongPort = portError(Number(port))
    setError(hostError)
    setPortWrong(wrongPort)
    if (hostError || wrongPort) return
    const terminal = { connection: 'network', host: address.trim(), port: Number(port) }
    if (list.some((t) => sameTerminal(t, terminal))) return setError('Цей термінал уже додано — виберіть його в списку.')
    setError('')
    setChecking(true)
    let reply
    try {
      reply = await pingTerminal(terminal, { waitMs: 6000 })
    } catch (err) {
      if (!err?.busy) {
        setChecking(false)
        return setError(`Термінал за адресою ${terminalAddress(terminal)} не відповідає. Перевірте IP-адресу й чи він увімкнений.`)
      }
      reply = null // зайнятий оплатою — значить, відповідає
    }
    try {
      const tid = reply?.terminalId ?? ''
      await onAdded({ ...terminal, name: name.trim(), checkedAt: new Date().toISOString(), ...(tid ? { tid, pingTid: true } : {}) })
      setChecking(false)
      close(false)
    } catch (err) {
      setChecking(false)
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Додати термінал</DialogTitle>
        </DialogHeader>
        <form id="manual-terminal" onSubmit={submit} className="flex flex-col gap-6">
          <FormField id="manual-terminal-name" label="Назва" optional>
            {(field) => <Input {...field} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" placeholder="Наприклад, Біля входу" disabled={checking} />}
          </FormField>
          {/* IP і порт — в один ряд (власник 2026-12-09: «сделай айпи поле короче и размести с права порт»): порт своєї ширини, між ними 12px */}
          <div className="grid grid-cols-[minmax(0,1fr)_8rem] items-start gap-3">
            <FormField id="manual-terminal-ip" label="IP-адреса" error={error} description="Видно в налаштуваннях термінала">
              {(field) => (
                <Input
                  {...field}
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value.replace(/[^0-9.]/g, ''))
                    setError('')
                  }}
                  inputMode="decimal"
                  filter={false}
                  maxLength={15}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="192.168.1.50"
                  className="font-mono"
                  disabled={checking}
                />
              )}
            </FormField>
            <FormField id="manual-terminal-port" label="Порт" error={portWrong} description="Зазвичай 2000">
              {(field) => (
                <Input
                  {...field}
                  value={port}
                  onChange={(e) => {
                    setPort(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))
                    setPortWrong('')
                    setError('')
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  className="font-mono"
                  disabled={checking}
                />
              )}
            </FormField>
          </div>
        </form>
        <DialogFooter>
          <Button type="submit" form="manual-terminal" disabled={checking || !address.trim() || !port}>
            {checking && <Loader2 className="animate-spin" aria-hidden="true" />}
            {checking ? 'Перевіряємо зв’язок…' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Вікно «Термінал каси». kasaId — каса цього місця; на телефоні в магазині з кількома касами вгорі — поле «Каса».
 */
export function TerminalChangeDialog({ open, onOpenChange, network, store, kasaId }) {
  const app = terminalsHere()
  const { list } = useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const storeKasy = kasyOf(network, store.id)
  // програма — каса цього комп’ютера (вибір каси лише на телефоні й сайті)
  const kasy = app && storeKasy.some((k) => k.id === kasaId) ? storeKasy.filter((k) => k.id === kasaId) : storeKasy
  const [chosenKasa, setChosenKasa] = useState(null)
  const kasa = kasy.find((k) => k.id === (chosenKasa ?? kasaId)) ?? kasy[0] ?? null
  const [busy, setBusy] = useState(null) // ключ рядка, що зберігається
  const [error, setError] = useState('')
  const [search, setSearch] = useState(null) // null | { loading } | { found }
  const [manual, setManual] = useState(false)

  const reset = (next) => {
    if (!next) {
      setChosenKasa(null)
      setBusy(null)
      setError('')
      setSearch(null)
      setManual(false)
    }
    onOpenChange(next)
  }

  const run = async (key, job) => {
    setBusy(key)
    setError('')
    try {
      await job()
      reset(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setBusy(null)
    }
  }

  const find = async () => {
    setSearch({ loading: true })
    setError('')
    // термінали цього комп’ютера не пінгуємо (на них може йти оплата)
    const taken = new Map(list.filter((t) => t.connection === 'network').map((t) => [t.host, t.name]))
    try {
      const { found } = await findTerminals({ taken })
      setSearch({ found: found.filter((f) => !f.takenBy && !list.some((t) => sameTerminal(t, f.terminal))) })
    } catch {
      setSearch({ found: [] })
    }
  }

  if (!kasa) return null
  const bound = kasa.terminal
  const here = app ? kasaTerminalHere(kasa) : null
  const locked = Boolean(busy)

  const rows = app
    ? list.map((t) => ({
        key: `local:${t.id}`,
        icon: t.connection === 'usb' ? Usb : Wifi,
        title: terminalTitle(t),
        description: terminalAddress(t),
        current: here?.id === t.id,
        pick: () => bindKasaTerminal(network.id, store.id, kasa.id, t.id),
      }))
    : storeTerminals(network, store.id).map((b) => ({
        key: bindingKey(b),
        icon: b.connection === 'usb' ? Usb : Wifi,
        title: terminalTitle(b),
        description: `${terminalAddress(b)} · комп’ютер «${b.deviceName || 'каси'}»`,
        current: Boolean(bound) && bound.deviceId === b.deviceId && (bound.terminalId === b.terminalId || sameTerminal(bound, b)),
        pick: () => patchKasa(network.id, store.id, kasa.id, { terminal: cleanBinding(b) }),
      }))

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent
        // фокус — на рядку, вибраному зараз (а не на першому: інакше перший здається вибраним)
        onOpenAutoFocus={(event) => {
          const current = event.currentTarget.querySelector('[role=radio][aria-checked=true]')
          if (!current) return
          event.preventDefault()
          current.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{kasy.length > 1 ? 'Термінал каси' : `Термінал каси «${kasa.name}»`}</DialogTitle>
        </DialogHeader>
        {kasy.length > 1 && (
          <FormBox>
            <FieldRow id="terminal-kasa" label="Каса">
              {(field) => (
                <Select value={kasa.id} onValueChange={setChosenKasa} disabled={locked}>
                  <SelectTrigger {...field} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kasy.map((k) => (
                      <SelectItem key={k.id} value={k.id}>
                        {k.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FieldRow>
          </FormBox>
        )}
        <TerminalChoices label={`Термінал каси «${kasa.name}»`}>
          {rows.map((row) => (
            <TerminalRow
              key={row.key}
              icon={row.icon}
              title={row.title}
              description={row.description}
              current={row.current}
              busy={busy === row.key}
              disabled={locked}
              onPick={() => (row.current ? reset(false) : run(row.key, row.pick))}
            />
          ))}
          <TerminalRow
            icon={CircleOff}
            title="Без термінала"
            description="Оплату карткою проводять на терміналі вручну"
            current={!bound}
            busy={busy === NONE}
            disabled={locked}
            onPick={() => (!bound ? reset(false) : run(NONE, () => patchKasa(network.id, store.id, kasa.id, { terminal: null })))}
          />
        </TerminalChoices>
        {app && list.length === 0 && !search && <p className="text-sm text-muted-foreground">До цього комп’ютера ще не під’єднано терміналів — знайдіть їх у мережі.</p>}
        {search?.loading && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Шукаємо термінали в мережі цього комп’ютера…
          </p>
        )}
        {search?.found && search.found.length === 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            Нових терміналів не знайдено. Перевірте, що термінал увімкнено й він у тій самій мережі (Wi-Fi чи кабель).
          </p>
        )}
        {search?.found?.length > 0 && (
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">Знайдено в мережі</h3>
            <TerminalChoices label="Знайдені термінали">
              {search.found.map(({ terminal, terminalId }) => {
                const key = `found:${terminal.connection === 'usb' ? 'usb' : terminal.host}`
                return (
                  <TerminalRow
                    key={key}
                    icon={terminal.connection === 'usb' ? Usb : Wifi}
                    title="Термінал ПриватБанку"
                    description={terminalId ? `${terminalAddress(terminal)} · TID ${terminalId}` : terminalAddress(terminal)}
                    current={false}
                    busy={busy === key}
                    disabled={locked}
                    onPick={() =>
                      run(key, async () => {
                        // знайдений — спершу до цього комп’ютера («Термінал N»), далі прив’язка каси
                        const id = saveDeviceTerminal({ ...terminal, ...(terminalId ? { tid: terminalId, pingTid: true } : {}) })
                        await bindKasaTerminal(network.id, store.id, kasa.id, id)
                      })
                    }
                  />
                )
              })}
            </TerminalChoices>
          </section>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {app && (
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={locked} onClick={() => setManual(true)}>
              <Plus aria-hidden="true" />
              Додати вручну
            </Button>
            <Button type="button" variant="secondary" disabled={locked || Boolean(search?.loading)} onClick={find}>
              {search?.loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
              Знайти в мережі
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
      {app && (
        <ManualTerminalDialog
          open={manual}
          onOpenChange={setManual}
          list={list}
          onAdded={async (terminal) => {
            // відповів — до цього комп’ютера й одразу до каси; вікно каси теж закривається
            const id = saveDeviceTerminal(terminal)
            await bindKasaTerminal(network.id, store.id, kasa.id, id)
            reset(false)
          }}
        />
      )}
    </Dialog>
  )
}
