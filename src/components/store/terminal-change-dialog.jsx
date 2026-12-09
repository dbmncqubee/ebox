import { useState, useSyncExternalStore } from 'react'
import { CircleCheck, CircleOff, Loader2, Search, Usb, Wifi } from 'lucide-react'

import { FieldRow, FormBox } from '@/components/list-box'
import { SEGMENT_ACTIVE, SEGMENT_TRACK } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { bindKasaTerminal, getDeviceTerminalsSnapshot, kasaTerminalHere, sameTerminal, saveDeviceTerminal, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { allKasy, kasyOf } from '@/lib/kasy-core'
import { canNetwork } from '@/lib/networks'
import { patchKasa } from '@/lib/prro'
import { findTerminals, terminalAddress, terminalsHere, terminalTitle } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/*
 * «Змінити термінал» на касі (власник 2026-12-09: «на кассе владелец и у кого есть права может сменить терминал нажав на кнопку
 * сменить терминал страница остается кассы откроектся окно с доступными терминалами просто нужно выбрать»). Право — правило
 * мережі «Каси» (як у налаштуваннях магазину; сервер перевіряє його ж). Вибрали рядок — прив’язка каси змінюється одразу.
 *   Програма для Windows: термінали ЦЬОГО комп’ютера (через інший комп’ютер ця каса платити не вміє) і «Знайти в мережі» —
 *     знайдений термінал додається до цього комп’ютера («Термінал N») і прив’язується;
 *   телефон і сайт: термінали комп’ютерів цього магазину (ті, що вже прив’язані до його кас) — оплата й так іде через комп’ютер
 *     каси. Таких немає — пункту в меню немає.
 * Завжди є «Без термінала».
 */

const NONE = 'none'
const bindingKey = (b) => `${b.deviceId}:${b.terminalId ?? terminalAddress(b)}`

/** Прив’язки терміналів кас цього магазину (по разу на термінал): що можна вибрати з телефона. */
function storeTerminals(network, storeId) {
  const out = new Map()
  for (const k of allKasy(network)) {
    if (k.storeId !== storeId || !k.terminal?.deviceId) continue
    const key = bindingKey(k.terminal)
    if (!out.has(key)) out.set(key, k.terminal)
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

  const reset = (next) => {
    if (!next) {
      setChosenKasa(null)
      setBusy(null)
      setError('')
      setSearch(null)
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
            <Button type="button" variant="secondary" disabled={locked || Boolean(search?.loading)} onClick={find}>
              {search?.loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
              Знайти в мережі
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
