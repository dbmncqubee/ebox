import { useEffect, useState, useSyncExternalStore } from 'react'
import { CreditCard, Plus, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { IconBox, ListBox } from '@/components/list-box'
import { TerminalDialog } from '@/components/networks/terminal-settings'
import { useNetworks } from '@/hooks/use-networks'
import { useTerminalStatus } from '@/hooks/use-terminal-status'
import {
  getDeviceTerminalsSnapshot,
  registrarsOfTerminal,
  removeDeviceTerminal,
  saveDeviceTerminal,
  subscribeDeviceTerminals,
} from '@/lib/device-terminals'
import { isLocalRegistrar, LOCAL_REGISTRAR } from '@/lib/prro'
import { terminalLabel } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/** Уже додані (крім того, що змінюємо) — у пошуку недоступні: Map(IP → «уже додано»). */
const takenOf = (list, exceptId) => new Map(list.filter((t) => t.id !== exceptId && t.connection === 'network').map((t) => [t.host, 'уже додано']))

/**
 * Вкладка «Термінали» (група «Цей пристрій», лише програма для Windows; рішення власника 2026-12-02): термінали, під’єднані
 * САМЕ ДО ЦЬОГО КОМП’ЮТЕРА (lib/device-terminals.js), а не до кас. Список: значок (мережа / USB) → «ПриватБанк · адреса» і
 * стан («На зв’язку» зелена крапка / «Не відповідає» червона) · де вибрано («каса «…»» / «ще не вибрано на касі») →
 * «Змінити» → кошик (з підтвердженням). Під списком — «Додати термінал» і пояснення: котрим платити — вибирають на касі.
 * Немає жодного — порожній стан з тим самим «Додати термінал».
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

  if (!list.length) {
    return (
      <>
        <EmptyState icon={CreditCard} title="До цього комп’ютера терміналів не під’єднано">
          <span>Додайте термінал ПриватБанку — через мережу магазину чи кабель USB. Потім виберіть його на касі.</span>
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Додати термінал
          </Button>
        </EmptyState>
        {addDialog}
      </>
    )
  }

  return (
    <section aria-labelledby="device-terminals" className="flex flex-col gap-3">
      <h3 id="device-terminals" className="text-sm font-medium">
        Під’єднані до цього комп’ютера
      </h3>
      <ListBox as="ul">
        {list.map((terminal) => (
          <TerminalRow key={terminal.id} terminal={terminal} list={list} />
        ))}
      </ListBox>
      <div>
        <Button type="button" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          Додати термінал
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Котрим терміналом платити — вибирають на самій касі: кнопка з карткою над кошиком.</p>
      {addDialog}
    </section>
  )
}

/** Рядок термінала: значок → адреса, стан і де вибрано → «Змінити» → кошик. */
function TerminalRow({ terminal, list }) {
  const networks = useNetworks()
  const [open, setOpen] = useState(false)
  const { status, recheck } = useTerminalStatus(terminal)
  // відкрили вкладку — перевірити зв’язок один раз (далі стан оновлює каса)
  useEffect(() => {
    if (!status) recheck()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const names = registrarsOfTerminal(terminal.id)
    .map(({ networkId, registrarId }) => {
      const network = networks.find((n) => n.id === networkId)
      // «Каса без ПРРО» (магазин без кас ДПС) — у списку кас її немає
      if (isLocalRegistrar(registrarId)) {
        const store = (network?.stores ?? []).find((st) => st.id === registrarId.slice(LOCAL_REGISTRAR.length))
        return store ? `«Каса без ПРРО» у «${store.name}»` : ''
      }
      const registrar = (network?.prro?.units ?? []).flatMap((u) => u.registrars ?? []).find((r) => r.id === registrarId && !r.closed)
      return registrar ? `«${registrar.name}»` : ''
    })
    .filter(Boolean)
  const where = names.length ? `${names.length > 1 ? 'каси' : 'каса'} ${names.join(', ')}` : 'ще не вибрано на касі'
  const state = !status || status.state === 'checking' ? 'checking' : status.state
  const stateText = state === 'ok' ? 'На зв’язку' : state === 'down' ? 'Не відповідає' : 'Перевіряємо…'
  const usb = terminal.connection === 'usb'

  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-3">
      <IconBox icon={usb ? Usb : Wifi} tone={state === 'ok' ? 'success' : 'default'} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">ПриватБанк · {usb ? 'USB' : terminal.host}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              state === 'ok' ? 'bg-gs-green' : state === 'down' ? 'bg-destructive' : 'animate-pulse bg-muted-foreground/60'
            )}
          />
          <span className="truncate">{[stateText, usb ? 'кабель USB' : `мережа магазину, порт ${terminal.port}`, where].join(' · ')}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-end">
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Змінити
        </Button>
        <ConfirmDeleteButton
          iconOnly
          label={`Прибрати термінал ${terminalLabel(terminal)}`}
          title="Прибрати термінал з цього комп’ютера?"
          description={
            names.length
              ? `На ${names.length > 1 ? 'касах' : 'касі'} ${names.join(', ')} оплата карткою піде без термінала, доки не виберете інший. Додати його можна знову будь-коли.`
              : 'Додати його можна знову будь-коли.'
          }
          confirmLabel="Прибрати"
          busyLabel="Прибираємо…"
          errorMessage="Не вдалося прибрати термінал. Спробуйте ще раз."
          onDelete={async () => removeDeviceTerminal(terminal.id)}
        />
      </div>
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
    </li>
  )
}
