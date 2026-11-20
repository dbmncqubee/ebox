import { useId, useState } from 'react'
import { CircleAlert, CircleCheck, CreditCard, Loader2, ScanSearch, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { Segmented, SEGMENT_ACTIVE } from '@/components/segmented'
import { setRegistrarTerminal } from '@/lib/prro'
import { checkTerminalHost, findTerminals, pingTerminal, TERMINAL_PORT, terminalLabel, terminalReachableHere, terminalsHere } from '@/lib/terminal'
import { cn } from '@/lib/utils'

const CONNECTIONS = [
  { value: 'network', label: 'Мережа', icon: Wifi },
  { value: 'usb', label: 'USB', icon: Usb },
]

/**
 * Рядок термінала під касою (вкладка «Каси»): іконка → «Термінал ПриватБанку» і адреса → «Змінити» /
 * «Під’єднати». Блок на тон темніший за картку, на всю її ширину, 48px, поле 12px.
 * canManage — може змінювати (правило «Каса» в налаштуваннях мережі).
 * Лише в програмі EBox для Windows: у браузері рядка немає (термінал там не працює).
 */
export function TerminalLine({ network, registrar, canManage }) {
  const [open, setOpen] = useState(false)
  if (!terminalsHere()) return null
  const terminal = registrar.terminal ?? null
  const Icon = terminal?.connection === 'usb' ? Usb : CreditCard
  return (
    <div className="surface flex min-h-12 items-center gap-2 rounded-[24px] px-5 py-4">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cn('truncate text-sm font-medium', !terminal && 'text-muted-foreground')}>
          {terminal ? 'Термінал ПриватБанку' : 'Термінал не під’єднано'}
        </span>
        <span className="truncate text-xs text-muted-foreground">{terminal ? terminalLabel(terminal) : 'Оплата карткою — без зв’язку з терміналом'}</span>
      </div>
      {canManage && (
        <Button type="button" size="sm" variant={terminal ? 'secondary' : 'default'} className="shrink-0" onClick={() => setOpen(true)}>
          {terminal ? 'Змінити' : 'Під’єднати'}
        </Button>
      )}
      {canManage && <TerminalDialog network={network} registrar={registrar} open={open} onOpenChange={setOpen} />}
    </div>
  )
}

/**
 * Вікно «Термінал для «Каса 1»»: «Знайти автоматично» (мережа цього комп’ютера й USB; знайдені — рядками, один вільний
 * підставляється сам) → підключення (Мережа / USB) → для мережі IP і порт (2000), для USB — пояснення
 * про драйвер банку → «Перевірити зв’язок» і результат → унизу «Відключити» ліворуч (якщо вже під’єднано) і «Зберегти».
 * Банк не обирають: поки лише ПриватБанк. Зберегти можна й без перевірки (налаштовують не з каси).
 */
export function TerminalDialog({ network, registrar, open, onOpenChange }) {
  const id = useId()
  const saved = registrar.terminal ?? null
  const [connection, setConnection] = useState(saved?.connection ?? 'network')
  const [host, setHost] = useState(saved?.connection === 'network' ? saved.host : '')
  const [port, setPort] = useState(String(saved?.connection === 'network' ? saved.port : TERMINAL_PORT.network))
  const [touched, setTouched] = useState(false)
  const [checking, setChecking] = useState(false)
  const [check, setCheck] = useState(null) // { ok, text }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [finding, setFinding] = useState(false)
  const [search, setSearch] = useState(null) // { found: [{ terminal, takenBy? }], subnets, level }

  // кожне відкриття — із збереженого
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setConnection(saved?.connection ?? 'network')
      setHost(saved?.connection === 'network' ? saved.host : '')
      setPort(String(saved?.connection === 'network' ? saved.port : TERMINAL_PORT.network))
      setTouched(false)
      setCheck(null)
      setError('')
      setSearch(null)
    }
  }

  const portNumber = Number(port)
  const hostError = connection === 'network' ? checkTerminalHost(host) : ''
  const portError = connection === 'network' && !(Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536) ? 'Від 1 до 65535' : ''
  const invalid = Boolean(hostError || portError)
  const draft = connection === 'usb' ? { connection: 'usb', port: TERMINAL_PORT.usb } : { connection: 'network', host: host.trim(), port: portNumber }
  const reachable = terminalReachableHere(draft)

  const runCheck = async () => {
    setTouched(true)
    if (invalid) return
    setChecking(true)
    setCheck(null)
    try {
      await pingTerminal(draft)
      setCheck({ ok: true, text: 'Термінал відповідає' })
    } catch (err) {
      setCheck({ ok: false, text: err?.message || 'Термінал не відповідає' })
    } finally {
      setChecking(false)
    }
  }

  const pick = (terminal) => {
    setConnection(terminal.connection)
    if (terminal.connection === 'network') {
      setHost(terminal.host)
      setPort(String(terminal.port))
    }
    setTouched(false)
    setCheck({ ok: true, text: 'Термінал відповідає' })
  }

  const isPicked = (terminal) =>
    terminal.connection === connection && (terminal.connection === 'usb' || (terminal.host === host.trim() && terminal.port === portNumber))

  const find = async () => {
    setFinding(true)
    setSearch(null)
    setCheck(null)
    // термінали інших кас мережі — не пінгуємо (там може йти оплата), лише позначаємо
    const taken = new Map()
    for (const r of (network.prro?.units ?? []).flatMap((u) => u.registrars)) {
      if (r.id !== registrar.id && !r.closed && r.terminal?.connection === 'network') taken.set(r.terminal.host, r.name)
    }
    try {
      const result = await findTerminals({ taken })
      setSearch(result)
      const free = result.found.filter((item) => !item.takenBy)
      if (free.length === 1) pick(free[0].terminal)
    } catch {
      setSearch({ found: [], subnets: [], level: 'full' })
    } finally {
      setFinding(false)
    }
  }

  const save = async () => {
    setTouched(true)
    if (invalid) return
    setBusy(true)
    setError('')
    try {
      await setRegistrarTerminal(network.id, registrar.id, {
        ...draft,
        ...(check?.ok ? { checkedAt: new Date().toISOString() } : {}),
      })
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    setBusy(true)
    setError('')
    try {
      await setRegistrarTerminal(network.id, registrar.id, null)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося відключити. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Термінал для «{registrar.name}»</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Button type="button" variant="secondary" className="w-full" disabled={finding || busy} onClick={find}>
            {finding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ScanSearch aria-hidden="true" />}
            {finding ? 'Шукаємо термінал…' : 'Знайти автоматично'}
          </Button>
          {search && <FoundTerminals search={search} isPicked={isPicked} onPick={pick} />}
        </div>

        <Segmented
          label="Підключення"
          options={CONNECTIONS}
          value={connection}
          onChange={(value) => {
            setConnection(value)
            setCheck(null)
          }}
        />

        {connection === 'network' ? (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
              <FormField id={`${id}-host`} label="IP-адреса термінала" error={touched ? hostError : ''}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    value={host}
                    onChange={(event) => {
                      setHost(event.target.value)
                      setCheck(null)
                    }}
                    onBlur={() => host.trim() && setTouched(true)}
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="192.168.1.50"
                    className="h-10 font-mono"
                  />
                )}
              </FormField>
              <FormField id={`${id}-port`} label="Порт" error={touched ? portError : ''}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    value={port}
                    onChange={(event) => {
                      setPort(event.target.value.replace(/\D/g, '').slice(0, 5))
                      setCheck(null)
                    }}
                    inputMode="numeric"
                    autoComplete="off"
                    className="h-10 font-mono"
                  />
                )}
              </FormField>
            </div>
            <p className="text-sm text-muted-foreground">
              Wi-Fi або кабель: термінал працює з будь-якого комп’ютера каси в цій мережі. IP-адресу видно в налаштуваннях термінала, порт зазвичай 2000.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Термінал під’єднано кабелем до комп’ютера каси. На цьому комп’ютері має працювати драйвер ПриватБанку (genericDriverJsonUSB) — його дає банк разом
            із терміналом, COM-порт драйвер знаходить сам. Оплата карткою працює лише на комп’ютері, до якого під’єднано термінал.
          </p>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
            <Button type="button" variant="secondary" className="shrink-0" disabled={checking || finding || !reachable} onClick={runCheck}>
              {checking ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : connection === 'usb' ? (
                <Usb aria-hidden="true" />
              ) : (
                <Wifi aria-hidden="true" />
              )}
              {checking ? 'Перевіряємо…' : 'Перевірити зв’язок'}
            </Button>
            {check && (
              <span
                role="status"
                className={cn('flex min-w-0 items-start gap-2 text-sm font-medium', check.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}
              >
                {check.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                {check.text}
              </span>
            )}
          </div>
          {!reachable && (
            <p className="text-sm text-muted-foreground">
              Оновіть програму EBox, щоб перевірити зв’язок із терміналом.
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {saved && (
            <Button type="button" variant="danger" className=" sm:mr-auto" disabled={busy} onClick={disconnect}>
              Відключити
            </Button>
          )}
          <Button type="button" disabled={busy} onClick={save}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Зберегти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Результат «Знайти автоматично»: вертикальний перемикач-сегменти — той самий вигляд, що Segmented, лише пункти один під
 * одним: смуга bg-control, заокруглення 12px, поле 4px з усіх боків і між пунктами; пункт 48px, заокруглення 8px
 * (12 = 8 + 4 — краї смуги й пункту рівні); вибраний — тло сторінки, без тіні. У пункті: значок → «Термінал ПриватБанку»
 * і адреса → зелена галочка у вибраного; вже під’єднаний до іншої каси — недоступний, з її назвою. Нічого — пояснення, що перевірено й що робити.
 */
function FoundTerminals({ search, isPicked, onPick }) {
  const { found, subnets, level } = search
  const limit =
    level === 'update'
      ? 'Термінал у мережі шукає новіша програма EBox — оновіть її. Зараз перевірено лише USB.'
      : level === 'none'
        ? 'Оновіть програму EBox, щоб шукати термінал.'
        : ''
  if (!found.length) {
    return (
      <div role="status" className="surface flex items-start gap-2 rounded-[24px] px-5 py-4">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="font-medium">Термінал не знайдено</span>
          <span className="text-muted-foreground">
            {level === 'full'
              ? `Перевірено ${subnets.length ? `мережу ${subnets.join(', ')}` : 'мережу цього комп’ютера'} і USB. Перевірте, що термінал увімкнено й він у тій самій мережі (Wi-Fi чи кабель), або введіть IP-адресу вручну.`
              : limit}
          </span>
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label="Знайдені термінали" className="flex flex-col gap-1 rounded-lg bg-control shadow-(--sunken) p-1">
        {found.map(({ terminal, takenBy }) => {
          const picked = !takenBy && isPicked(terminal)
          const Icon = terminal.connection === 'usb' ? Usb : Wifi
          return (
            <button
              key={terminal.connection === 'usb' ? 'usb' : terminal.host}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={Boolean(takenBy)}
              onClick={() => onPick(terminal)}
              className={cn(
                'flex min-h-12 items-center gap-2 rounded-sm px-3 py-2 text-left font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50',
                picked && SEGMENT_ACTIVE
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm">Термінал ПриватБанку</span>
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {terminal.connection === 'usb' ? 'USB · драйвер банку на цьому комп’ютері' : terminalLabel(terminal)}
                  {takenBy ? ` · уже під’єднано до «${takenBy}»` : ''}
                </span>
              </span>
              {picked && <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      {limit && <p className="text-sm text-muted-foreground">{limit}</p>}
    </div>
  )
}
