import { useId, useState } from 'react'
import { CircleAlert, CircleCheck, Loader2, ScanSearch, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { Segmented, SEGMENT_ACTIVE, SEGMENT_TRACK } from '@/components/segmented'
import { checkTerminalHost, findTerminals, pingTerminal, TERMINAL_PORT, terminalLabel, terminalReachableHere } from '@/lib/terminal'
import { cn } from '@/lib/utils'

const CONNECTIONS = [
  { value: 'network', label: 'Мережа', icon: Wifi },
  { value: 'usb', label: 'USB', icon: Usb },
]

/**
 * Вікно «Додати термінал» / «Термінал ПриватБанку» (термінали цього комп’ютера — lib/device-terminals.js): «Назва термінала»
 * (порожня — «Термінал N»; так його видно в «Терміналах» і в касі, рішення власника 2026-12-02) → «Знайти
 * автоматично» (мережа цього комп’ютера й USB; знайдені — рядками, один вільний підставляється сам) → підключення
 * (Мережа / USB) → для мережі IP і порт (2000), для USB — пояснення про драйвер банку → «Перевірити зв’язок» і результат →
 * унизу «Прибрати» ліворуч (якщо термінал уже додано) і «Зберегти». Банк не обирають: поки лише ПриватБанк.
 * saved — термінал, який змінюємо (немає — додаємо); taken — Map(адреса IP → чий) уже доданих: у пошуку недоступні;
 * onSave(terminal) / onRemove() — async, помилка — під формою.
 */
export function TerminalDialog({ title, saved = null, taken = new Map(), open, onOpenChange, onSave, onRemove }) {
  const id = useId()
  const [name, setName] = useState(saved?.name ?? '')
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
      setName(saved?.name ?? '')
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
  const portError = connection === 'network' && !(Number.isInteger(portNumber) && portNumber >= 1024 && portNumber < 65536) ? 'Від 1024 до 65535' : '' // як electron/terminal.cjs
  const invalid = Boolean(hostError || portError)
  const draft = connection === 'usb' ? { connection: 'usb', port: TERMINAL_PORT.usb } : { connection: 'network', host: host.trim(), port: portNumber }
  const reachable = terminalReachableHere(draft)

  const runCheck = async () => {
    setTouched(true)
    if (invalid) return
    setChecking(true)
    setCheck(null)
    try {
      const reply = await pingTerminal(draft)
      setCheck({ ok: true, text: reply?.terminalId ? `Термінал відповідає · TID ${reply.terminalId}` : 'Термінал відповідає', raw: reply?.raw ?? '', tid: reply?.terminalId ?? '' })
    } catch (err) {
      setCheck({ ok: false, text: err?.message || 'Термінал не відповідає' })
    } finally {
      setChecking(false)
    }
  }

  const pick = (terminal, tid = '') => {
    setConnection(terminal.connection)
    if (terminal.connection === 'network') {
      setHost(terminal.host)
      setPort(String(terminal.port))
    }
    setTouched(false)
    setCheck({ ok: true, text: tid ? `Термінал відповідає · TID ${tid}` : 'Термінал відповідає', tid })
  }

  const isPicked = (terminal) =>
    terminal.connection === connection && (terminal.connection === 'usb' || (terminal.host === host.trim() && terminal.port === portNumber))

  const find = async () => {
    setFinding(true)
    setSearch(null)
    setCheck(null)
    // уже додані термінали — не пінгуємо (там може йти оплата), лише позначаємо
    try {
      const result = await findTerminals({ taken })
      setSearch(result)
      const free = result.found.filter((item) => !item.takenBy)
      if (free.length === 1) pick(free[0].terminal, free[0].terminalId)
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
      await onSave({ ...draft, name: name.trim(), ...(check?.ok ? { checkedAt: new Date().toISOString() } : {}), ...(check?.ok && check.tid ? { tid: check.tid, pingTid: true } : {}) })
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
      await onRemove()
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося прибрати. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <FormField id={`${id}-name`} label="Назва термінала" description="Так його видно в «Терміналах» і в налаштуваннях каси. Не ввели — «Термінал 1», «Термінал 2»…">
          {(fieldProps) => (
            <Input
              {...fieldProps}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={60}
              autoComplete="off"
              placeholder="Наприклад, Каса біля входу"
            />
          )}
        </FormField>

        <div className="flex flex-col gap-3">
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
            <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
              <FormField id={`${id}-host`} label="IP-адреса термінала" error={touched ? hostError : ''}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    value={host}
                    onChange={(event) => {
                      // адреса терміналу: цифри й крапки (IP «192.168.1.50») або ім’я в мережі — латиниця, «-», «.»
                      setHost(event.target.value.replace(/[^0-9A-Za-z.-]/g, ''))
                      setCheck(null)
                    }}
                    onBlur={() => host.trim() && setTouched(true)}
                    inputMode="decimal"
                    filter={false}
                    maxLength={100}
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

        <div className="flex flex-col gap-3">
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
                className={cn('flex min-w-0 items-start gap-2 text-sm font-medium', check.ok ? 'text-gs-green-fg' : 'text-destructive')}
              >
                {check.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                {check.text}
              </span>
            )}
          </div>
          {/* тимчасово (2026-12-09): що саме відповідає термінал — шукаємо в ній TID, щоб впізнавати термінал не за IP */}
          {check?.raw && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Відповідь термінала: <span className="font-mono">{check.raw}</span></p>}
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
          {saved && onRemove && (
            <Button type="button" variant="danger" className="sm:mr-auto" disabled={busy} onClick={disconnect}>
              Прибрати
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
 * і адреса → зелена галочка у вибраного; вже доданий на цьому комп’ютері — недоступний, з позначкою «уже додано». Нічого — пояснення, що перевірено й що робити.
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
      <div role="status" className="surface flex items-start gap-2 rounded-xl p-3">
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
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Знайдені термінали" className={cn("flex flex-col gap-1 rounded-md p-1", SEGMENT_TRACK)}>
        {found.map(({ terminal, takenBy, terminalId }) => {
          const picked = !takenBy && isPicked(terminal)
          const Icon = terminal.connection === 'usb' ? Usb : Wifi
          return (
            <button
              key={terminal.connection === 'usb' ? 'usb' : terminal.host}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={Boolean(takenBy)}
              onClick={() => onPick(terminal, terminalId)}
              className={cn(
                'flex min-h-12 items-center gap-2 rounded-sm px-3 py-2 text-left font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue disabled:pointer-events-none disabled:opacity-50',
                picked && SEGMENT_ACTIVE
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm">Термінал ПриватБанку</span>
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {terminal.connection === 'usb' ? 'USB · драйвер банку на цьому комп’ютері' : terminalLabel(terminal)}
                  {takenBy ? ` · ${takenBy}` : ''}
                </span>
              </span>
              {picked && <CircleCheck className="size-4 shrink-0 text-gs-green-fg" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      {limit && <p className="text-sm text-muted-foreground">{limit}</p>}
    </div>
  )
}
