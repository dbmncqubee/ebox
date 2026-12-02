import { useState } from 'react'
import { CreditCard, Receipt, Store, Usb } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/empty-state'
import { IconBox, ListBox } from '@/components/list-box'
import { TerminalDialog } from '@/components/networks/terminal-settings'
import { useNetworks } from '@/hooks/use-networks'
import { canNetwork } from '@/lib/networks'
import { prroOf, unitOfStore } from '@/lib/prro'
import { terminalLabel } from '@/lib/terminal'

/** Каси всіх мереж, де можна керувати касою (правило «Каса»), — по магазинах: [{ network, store, registrars }]. */
export function terminalPlaces(networks) {
  const places = []
  for (const network of networks) {
    if (!prroOf(network) || !canNetwork(network, 'cash')) continue
    for (const store of network.stores ?? []) {
      const registrars = (unitOfStore(network, store.id)?.registrars ?? []).filter((r) => !r.closed)
      if (registrars.length) places.push({ network, store, registrars })
    }
  }
  return places
}

/**
 * Вкладка «Термінали» (група «Цей пристрій», лише програма для Windows; рішення власника 2026-12-02: «усі термінали — туди ж,
 * розділи візуально»): банківські термінали всіх кас в одному місці. Кожен магазин — окремий розділ (24px між ними): заголовок
 * (значок, назва; під нею мережа, якщо мереж кілька, і адреса) → список кас, каса — один рядок: «Каса 1» і стан термінала
 * (адреса / «не під’єднано») → «Змінити» / «Під’єднати» (те саме вікно, що в налаштуваннях магазину).
 * Термінал і далі належить касі (зберігається в мережі), тут — лише зручний вхід.
 */
export function TerminalsTab() {
  const networks = useNetworks()
  const places = terminalPlaces(networks)
  const manyNetworks = new Set(places.map((p) => p.network.id)).size > 1

  if (!places.length) {
    return (
      <EmptyState icon={CreditCard} title="Кас поки немає">
        Каси беруться з кабінету податкової — у налаштуваннях магазину, розділ «Каса». Потім тут можна під’єднати до кожної термінал.
      </EmptyState>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {places.map(({ network, store, registrars }) => {
        const headingId = `terminals-${network.id}-${store.id}`
        const sub = [manyNetworks && network.name, store.address].filter(Boolean).join(' · ')
        return (
          <section key={`${network.id}:${store.id}`} aria-labelledby={headingId} className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <IconBox icon={Store} />
              <h3 id={headingId} className="min-w-0 truncate text-sm font-medium">
                {store.name}
              </h3>
              {sub && <span className="min-w-0 truncate text-xs text-muted-foreground">{sub}</span>}
            </div>
            <ListBox as="ul">
              {registrars.map((registrar) => (
                <TerminalRow key={registrar.id} network={network} registrar={registrar} />
              ))}
            </ListBox>
          </section>
        )
      })}
    </div>
  )
}

/** Рядок каси: значок → «Каса 1 · ФН …» і стан термінала → «Змінити» / «Під’єднати» (на телефоні — під назвою). */
function TerminalRow({ network, registrar }) {
  const [open, setOpen] = useState(false)
  const terminal = registrar.terminal ?? null
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-3">
      <IconBox icon={terminal?.connection === 'usb' ? Usb : terminal ? CreditCard : Receipt} tone={terminal ? 'success' : 'default'} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">
          {registrar.name}
          <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">ФН {registrar.fiscalNumber}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {terminal ? `Термінал ПриватБанку · ${terminalLabel(terminal)}` : 'Термінал не під’єднано — оплата карткою без зв’язку з терміналом'}
        </span>
      </div>
      <Button type="button" size="sm" variant={terminal ? 'secondary' : 'default'} className="shrink-0 max-sm:w-full" onClick={() => setOpen(true)}>
        {terminal ? 'Змінити' : 'Під’єднати'}
      </Button>
      <TerminalDialog network={network} registrar={registrar} open={open} onOpenChange={setOpen} />
    </li>
  )
}

