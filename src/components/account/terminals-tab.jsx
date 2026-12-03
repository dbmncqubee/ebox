import { useEffect, useState, useSyncExternalStore } from 'react'
import { CreditCard, Plus, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { IconBox, ListBox, NoteRow, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderAction } from '@/components/networks/settings-header'
import { TerminalDialog } from '@/components/networks/terminal-settings'
import { useNetworks } from '@/hooks/use-networks'
import { useTerminalStatus } from '@/hooks/use-terminal-status'
import { getDeviceTerminalsSnapshot, kasyOfTerminal, removeDeviceTerminal, saveDeviceTerminal, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { terminalAddress, terminalTitle } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/** Уже додані (крім того, що змінюємо) — у пошуку недоступні: Map(IP → «уже додано»). */
const takenOf = (list, exceptId) => new Map(list.filter((t) => t.id !== exceptId && t.connection === 'network').map((t) => [t.host, 'уже додано']))

/**
 * Вкладка «Термінали» (група «Цей пристрій», лише програма для Windows; рішення власника 2026-12-02): термінали, під’єднані
 * САМЕ ДО ЦЬОГО КОМП’ЮТЕРА (lib/device-terminals.js), а не до кас. Будова — як у всіх налаштувань (DESIGN.md «Одна будова
 * налаштувань»): розділ «Під’єднані до цього комп’ютера», праворуч від назви — кнопка розділу «Додати термінал» → картка-список:
 * значок (мережа / USB) → «ПриватБанк · назва» і під ним стан та адреса («● На зв’язку · 192.168.0.189:2000») → «Змінити» → кошик
 * (з підтвердженням). До якої каси прив’язано, тут не показуємо — прив’язують у налаштуваннях магазину (рішення власника 2026-12-02).
 * Немає жодного — у картці рядок-примітка «Терміналів ще не під’єднано», кнопка та сама, на тому самому місці.
 */
export function TerminalsTab() {
  const { list } = useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const [adding, setAdding] = useState(false)

  const addDialog = (
    <TerminalDialog
      title="Додати термінал"
      taken={takenOf(list, null)}
      open={adding}
      onOpenChange={setAdding}
      onSave={async (terminal) => {
        saveDeviceTerminal(terminal)
      }}
    />
  )

  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          {
            title: 'Під’єднані до цього комп’ютера',
            titled: true,
            text: 'Термінал ПриватБанку під’єднують через мережу магазину або кабель USB. До каси його прив’язують у налаштуваннях магазину.',
            content: (
              <>
                <HeaderAction>
                  <Button type="button" onClick={() => setAdding(true)}>
                    <Plus aria-hidden="true" />
                    Додати термінал
                  </Button>
                </HeaderAction>
                {list.length ? (
                  <ListBox as="ul">
                    {list.map((terminal) => (
                      <TerminalRow key={terminal.id} terminal={terminal} list={list} />
                    ))}
                  </ListBox>
                ) : (
                  <ListBox>
                    <NoteRow icon={CreditCard}>Терміналів ще не під’єднано.</NoteRow>
                  </ListBox>
                )}
              </>
            ),
          },
        ]}
      />
      {addDialog}
    </div>
  )
}

/** Рядок термінала: значок → «ПриватБанк · назва», під ним стан і адреса → «Змінити» → кошик. */
function TerminalRow({ terminal, list }) {
  const networks = useNetworks()
  const [open, setOpen] = useState(false)
  const { status, recheck } = useTerminalStatus(terminal)
  // відкрили вкладку — перевірити зв’язок один раз (далі стан оновлює каса)
  useEffect(() => {
    if (!status) recheck()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // каси, до яких прив’язано цей термінал, — лише для попередження в «Прибрати» (у рядку не показуємо, рішення власника 2026-12-02)
  const names = kasyOfTerminal(terminal.id, networks).map(({ store, kasa }) => `«${kasa.name}»${store ? ` у «${store.name}»` : ''}`)
  const state = !status || status.state === 'checking' ? 'checking' : status.state
  const stateText = state === 'ok' ? 'На зв’язку' : state === 'down' ? 'Не відповідає' : 'Перевіряємо…'
  const usb = terminal.connection === 'usb'

  return (
    <SettingRow
      as="li"
      inline
      media={<IconBox icon={usb ? Usb : Wifi} tone={state === 'ok' ? 'success' : 'default'} />}
      label={terminalTitle(terminal)}
      hint={
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn('size-2 shrink-0 rounded-full', state === 'ok' ? 'bg-gs-green' : state === 'down' ? 'bg-destructive' : 'animate-pulse bg-muted-foreground/60')}
          />
          <span className="truncate">
            {stateText} · {terminalAddress(terminal)}
          </span>
        </span>
      }
      control={
        <div className="flex shrink-0 items-center gap-3">
          <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
            Змінити
          </Button>
          <ConfirmDeleteButton
            iconOnly
            label={`Прибрати термінал ${terminalTitle(terminal)}`}
            title="Прибрати термінал з цього комп’ютера?"
            description={
              names.length
                ? `На ${names.length > 1 ? 'касах' : 'касі'} ${names.join(', ')} оплата карткою піде без термінала, доки не прив’яжете інший. Додати його можна знову будь-коли.`
                : 'Додати його можна знову будь-коли.'
            }
            confirmLabel="Прибрати"
            busyLabel="Прибираємо…"
            errorMessage="Не вдалося прибрати термінал. Спробуйте ще раз."
            onDelete={async () => removeDeviceTerminal(terminal.id)}
          />
        </div>
      }
    >
      <TerminalDialog
        title="Термінал ПриватБанку"
        saved={terminal}
        taken={takenOf(list, terminal.id)}
        open={open}
        onOpenChange={setOpen}
        onSave={async (next) => {
          saveDeviceTerminal(next, terminal.id)
        }}
        onRemove={async () => removeDeviceTerminal(terminal.id)}
      />
    </SettingRow>
  )
}
