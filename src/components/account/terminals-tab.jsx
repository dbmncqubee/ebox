import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CreditCard, Plus, Usb, Wifi } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { IconBox, ListBox } from '@/components/list-box'
import { TerminalDialog } from '@/components/networks/terminal-settings'
import { useNetworks } from '@/hooks/use-networks'
import { useTerminalStatus } from '@/hooks/use-terminal-status'
import { getDeviceTerminalsSnapshot, kasyOfTerminal, removeDeviceTerminal, saveDeviceTerminal, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { canNetwork } from '@/lib/networks'
import { pointsPath } from '@/lib/routes'
import { terminalLabel } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/** Уже додані (крім того, що змінюємо) — у пошуку недоступні: Map(IP → «уже додано»). */
const takenOf = (list, exceptId) => new Map(list.filter((t) => t.id !== exceptId && t.connection === 'network').map((t) => [t.host, 'уже додано']))

/**
 * Вкладка «Термінали» (група «Цей пристрій», лише програма для Windows; рішення власника 2026-12-02): термінали, під’єднані
 * САМЕ ДО ЦЬОГО КОМП’ЮТЕРА (lib/device-terminals.js), а не до кас. Список: значок (мережа / USB) → «ПриватБанк · адреса» і
 * стан («На зв’язку» зелена крапка / «Не відповідає» червона) · до якої каси прив’язано («Каса 1» у «Центр» / «ще не
 * прив’язано до каси») → «Змінити» → кошик (з підтвердженням). Під списком — «Додати термінал» і підказка: прив’язують до
 * каси в налаштуваннях магазину («Відкрити магазини»). Тут до каси не прив’язують (рішення власника 2026-12-02).
 * Немає жодного — порожній стан з тим самим «Додати термінал».
 */
export function TerminalsTab({ onClose }) {
  const { list } = useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const [adding, setAdding] = useState(false)
  const networks = useNetworks()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // мережа, де зараз працюють (з адреси), інакше перша, де можна налаштовувати каси
  const fromPath = pathname.match(/^\/networks\/([^/]+)/)?.[1]
  const network = networks.find((n) => n.id === fromPath && canNetwork(n, 'cash')) ?? networks.find((n) => canNetwork(n, 'cash')) ?? null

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
          <span>Додайте термінал ПриватБанку — через мережу магазину чи кабель USB. Потім прив’яжіть його до каси в налаштуваннях магазину.</span>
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
      {/* до каси тут не прив’язують — підказка, де це зробити */}
      <div className="surface flex flex-wrap items-center gap-3 rounded-xl p-3">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">Прив’язати термінал до каси</span>
          <span className="text-xs text-muted-foreground">«Магазини» → виберіть магазин → розділ «Каса» → у потрібної каси «Термінал».</span>
        </span>
        {network && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="shrink-0"
            onClick={() => {
              onClose?.()
              navigate(pointsPath(network.id))
            }}
          >
            Відкрити магазини
          </Button>
        )}
      </div>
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

  // каси, до яких прив’язано цей термінал (налаштування магазину → «Каса»): «Каса 1» у «Центр»
  const names = kasyOfTerminal(terminal.id, networks).map(({ store, kasa }) => `«${kasa.name}»${store ? ` у «${store.name}»` : ''}`)
  const where = names.length ? names.join(', ') : 'ще не прив’язано до каси'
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
              ? `На ${names.length > 1 ? 'касах' : 'касі'} ${names.join(', ')} оплата карткою піде без термінала, доки не прив’яжете інший. Додати його можна знову будь-коли.`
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
