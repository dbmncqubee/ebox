import { useState, useSyncExternalStore } from 'react'
import { CircleCheck, CircleOff, Loader2, Plus, Search, Trash2, Usb, Wifi } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { FormField } from '@/components/form-field'
import { FieldRow, FormBox } from '@/components/list-box'
import { Segmented, SEGMENT_ACTIVE, SEGMENT_TRACK } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  bindKasaTerminal,
  getDeviceTerminalsSnapshot,
  kasaTerminalHere,
  kasyOfTerminal,
  removeDeviceTerminal,
  sameTerminal,
  saveDeviceTerminal,
  subscribeDeviceTerminals,
} from '@/lib/device-terminals'
import { kasyOf } from '@/lib/kasy-core'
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
 *   телефон і сайт — нічого не змінюють, лише бачать стан (власник 2026-12-10, безпека).
 * Завжди є «Без термінала».
 */

const NONE = 'none'

/** «2 каси», «5 кас», «21 каса». */
const kasyWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'каса' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'каси' : 'кас')

/**
 * Чи показувати «Змінити термінал…»: лише програма для Windows (термінали цього комп’ютера) і правило мережі «Каси». З телефона
 * й сайту термінали не змінює ніхто (власник 2026-12-10: «сделай чтобы с телефона нельзя была изменять терминалы никому в целях
 * безопасности»).
 */
export function canChangeTerminal(network, store) {
  return terminalsHere() && Boolean(store) && canNetwork(network, 'cash')
}

/**
 * Вибір — як «Знайдені термінали» в налаштуваннях термінала (власник 2026-12-09: «выбор терминала сделай красивей типо такого»):
 * смуга, поле 12px, між рядками 12px і всередині рядка 12px, кошик 12px від правого краю — як скрізь (власник 2026-12-10: «отступы
 * … как от краев везде и между кнопками», «отсутпы между елментами и от краев в самом елементе меньше чем везде»); пункт — значок → назва й адреса → зелена галочка у вибраного; вибраний — тло сегмента.
 */
function TerminalChoices({ label, children }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-col gap-3 rounded-md p-3', SEGMENT_TRACK)}>
      {children}
    </div>
  )
}

/**
 * Рядок термінала. onRemove — кошик праворуч (власник 2026-12-10: «не хватает удаление терминалов кнопка в виде иконки
 * корзинки»); кошик — окрема кнопка поруч із рядком-вибором (кнопка в кнопці не можна), тло вибраного — на всьому рядку.
 */
function TerminalRow({ icon: Icon, title, description, current, busy, disabled, onPick, onRemove }) {
  const pick = (
    <button
      type="button"
      role="radio"
      aria-checked={current}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        'flex min-h-12 items-center gap-3 rounded-md px-3 py-3 text-left font-medium text-muted-foreground outline-none transition-colors hover:text-foreground disabled:pointer-events-none',
        // рамка фокусу — на всьому рядку (з кошиком — на обгортці, інакше тло вибраного виходить за рамку)
        !onRemove && 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue',
        disabled && !busy && 'opacity-50',
        // наведення — тло всього рядка, не лише текст (власник 2026-12-10: «при наведение … и сам фон елемента чтобы было понятнее»)
        onRemove ? cn('min-w-0 flex-1', current && 'text-gs-seg-active-fg hover:text-gs-seg-active-fg') : current ? SEGMENT_ACTIVE : 'hover:bg-gs-a200'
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
  if (!onRemove) return pick
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-md pr-3 has-[[role=radio]:focus-visible]:outline-2 has-[[role=radio]:focus-visible]:-outline-offset-2 has-[[role=radio]:focus-visible]:outline-gs-blue',
        current ? SEGMENT_ACTIVE : 'hover:bg-gs-a200'
      )}
    >
      {pick}
      <Button type="button" variant="bare" size="icon" disabled={disabled} onClick={onRemove} aria-label={`Видалити термінал «${title}»`} className="text-muted-foreground hover:text-gs-red-fg">
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}

/** Порт — як electron/terminal.cjs: від 1024 до 65535. */
const portError = (port) => (Number.isInteger(port) && port >= 1024 && port <= 65535 ? '' : 'Від 1024 до 65535')

/**
 * «Додати вручну» (власник 2026-12-09: «можно добавить кнопку добавить вручную … откроется окно для заполнения терминал
 * добавится только в том случае если действительно будет ответ от терминала»). Лише мережа (Wi-Fi чи кабель до роутера):
 * USB — вкладка «USB» (власник 2026-12-10: «через провод разве ничего ненужно выбирать?! … сделай 2 вкладки переключатели вайфай
 * и усб»): термінал кабелем до ЦЬОГО комп’ютера, зв’язок — через драйвер ПриватБанку тут же (localhost), вибрати лише порт драйвера.
 * «Додати» → перевіряємо зв’язок; відповів (чи зайнятий оплатою — теж відповідь) — термінал
 * додається до цього комп’ютера й одразу прив’язується до каси; не відповів — нічого не додаємо, кажемо чому.
 */
const KINDS = [
  { value: 'network', label: 'Wi-Fi чи мережа', icon: Wifi },
  { value: 'usb', label: 'USB', icon: Usb },
]

function ManualTerminalDialog({ open, onOpenChange, list, onAdded }) {
  const [kind, setKind] = useState('network')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [port, setPort] = useState(String(TERMINAL_PORT.network))
  const [error, setError] = useState('') // під IP-адресою: адреса чи «не відповідає»
  const [portWrong, setPortWrong] = useState('')
  const [checking, setChecking] = useState(false)

  const close = (next) => {
    if (checking) return
    if (!next) {
      setKind('network')
      setName('')
      setAddress('')
      setPort(String(TERMINAL_PORT.network))
      setError('')
      setPortWrong('')
    }
    onOpenChange(next)
  }

  const usb = kind === 'usb'
  const pickKind = (next) => {
    setKind(next)
    setPort(String(TERMINAL_PORT[next]))
    setError('')
    setPortWrong('')
  }

  const submit = async (event) => {
    event.preventDefault()
    const hostError = usb ? '' : checkTerminalHost(address)
    const wrongPort = portError(Number(port))
    setError(hostError)
    setPortWrong(wrongPort)
    if (hostError || wrongPort) return
    const terminal = usb ? { connection: 'usb', port: Number(port) } : { connection: 'network', host: address.trim(), port: Number(port) }
    if (list.some((t) => sameTerminal(t, terminal))) return setError('Цей термінал уже додано — виберіть його в списку.')
    setError('')
    setChecking(true)
    let reply
    try {
      reply = await pingTerminal(terminal, { waitMs: 6000 })
    } catch (err) {
      if (!err?.busy) {
        setChecking(false)
        return setError(
          usb
            ? 'Термінал через USB не відповідає. Перевірте кабель і що драйвер ПриватБанку запущений на цьому комп’ютері.'
            : `Термінал за адресою ${terminalAddress(terminal)} не відповідає. Перевірте IP-адресу й чи він увімкнений.`
        )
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
          <Segmented label="Як під’єднано термінал" options={KINDS} value={kind} onChange={pickKind} disabled={checking} />
          <FormField id="manual-terminal-name" label="Назва" optional>
            {(field) => <Input {...field} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" placeholder="Наприклад, Біля входу" disabled={checking} />}
          </FormField>
          {usb ? (
            <FormField id="manual-terminal-usb-port" label="Порт драйвера" error={portWrong || error} description="Термінал під’єднано кабелем до цього комп’ютера. Порт видно в драйвері ПриватБанку, зазвичай 3000">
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
          ) : (
          // IP і порт — в один ряд (власник 2026-12-09: «сделай айпи поле короче и размести с права порт»): порт своєї ширини, між ними 12px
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
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form="manual-terminal" disabled={checking || (!usb && !address.trim()) || !port}>
            {checking && <Loader2 className="animate-spin" aria-hidden="true" />}
            {checking ? 'Перевіряємо зв’язок…' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Вікно «Термінал каси» (лише програма для Windows). kasaId — каса цього комп’ютера; кілька кас магазину — вгорі поле «Каса».
 */
export function TerminalChangeDialog({ open, onOpenChange, network, store, kasaId }) {
  const app = terminalsHere()
  const { list } = useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const storeKasy = kasyOf(network, store.id)
  // каса цього комп’ютера; її немає серед кас магазину — вибір каси
  const kasy = app && storeKasy.some((k) => k.id === kasaId) ? storeKasy.filter((k) => k.id === kasaId) : storeKasy
  const [chosenKasa, setChosenKasa] = useState(null)
  const kasa = kasy.find((k) => k.id === (chosenKasa ?? kasaId)) ?? kasy[0] ?? null
  const [busy, setBusy] = useState(null) // ключ рядка, що зберігається
  const [error, setError] = useState('')
  const [search, setSearch] = useState(null) // null | { loading } | { found }
  const [manual, setManual] = useState(false)
  const [removing, setRemoving] = useState(null) // термінал цього комп’ютера, який видаляємо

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

  if (!kasa || !app) return null
  const bound = kasa.terminal
  const here = app ? kasaTerminalHere(kasa) : null
  const locked = Boolean(busy)

  const rows = list.map((t) => ({
    key: `local:${t.id}`,
    icon: t.connection === 'usb' ? Usb : Wifi,
    title: terminalTitle(t),
    description: terminalAddress(t),
    current: here?.id === t.id,
    pick: () => bindKasaTerminal(network.id, store.id, kasa.id, t.id),
    terminal: t,
  }))
  // скільки кас залишиться без термінала (цей комп’ютер може обслуговувати кілька кас)
  const removingKasy = removing ? kasyOfTerminal(removing.id).length : 0

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent
        // фокус — на самому вікні: без синьої рамки на рядку при відкритті (власник 2026-12-10: «не окантовку а именно фон»);
        // вибраний видно за тлом, Tab веде до рядків
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          event.currentTarget.focus()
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
              onRemove={() => setRemoving(row.terminal)}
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
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={removing ? `Видалити термінал «${terminalTitle(removing)}»?` : ''}
        description={
          removingKasy > 1
            ? `Його буде прибрано з цього комп’ютера. ${removingKasy} ${kasyWord(removingKasy)}, де він вибраний, лишаться без термінала, підключені телефони буде відключено.`
            : removingKasy === 1
              ? 'Його буде прибрано з цього комп’ютера, каса лишиться без термінала, підключені телефони буде відключено. Додати знову — «Знайти в мережі».'
              : 'Його буде прибрано з цього комп’ютера. Додати знову — «Знайти в мережі».'
        }
        confirmLabel="Видалити"
        onConfirm={() => removeDeviceTerminal(removing.id)}
      />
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
