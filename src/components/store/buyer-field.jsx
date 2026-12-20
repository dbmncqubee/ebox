import { useState } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { Check, ChevronDown, Plus, Search } from 'lucide-react'

import { CounterpartyAddDialog } from '@/components/counterparties/partner-parts'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { useCustomers } from '@/hooks/use-customers'
import { isPartner } from '@/lib/customer-debts'
import { canCreateCustomers, customerName, phoneLabel } from '@/lib/customers'
import { smartMatch } from '@/lib/smart-search'
import { cn } from '@/lib/utils'

const ROW =
  'flex min-h-10 w-full shrink-0 items-center gap-2 rounded-ctl px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 [&_svg]:size-4 [&_svg]:shrink-0'

/** Як покупця назвати в документі: назва підприємця (ФОП, ТОВ), інакше ім’я. */
export const buyerName = (c) => String(c?.legalName ?? '').trim() || customerName(c)

/**
 * Поле «Покупець» видаткової накладної — як «Постачальник» у приході: кнопка з назвою → список ПАРТНЕРІВ мережі з пошуком
 * (назва, ім’я, телефон, код). Немає такого — «Додати «…»» відкриває «Новий контрагент» (власник 2026-12-20, варіант А:
 * нового покупця — не виходячи з відвантаження).
 * value — { id, name }; onChange(customer | null).
 */
export function BuyerField({ id, network, value, onChange }) {
  const customers = useCustomers()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const own = customers.filter((c) => c.networkId === network.id && isPartner(c)).sort((a, b) => buyerName(a).localeCompare(buyerName(b), 'uk'))
  const needle = query.trim()
  const shown = (needle ? own.filter((c) => smartMatch(needle, [buyerName(c), customerName(c), c.phone, c.taxId])) : own).slice(0, 100)
  const [adding, setAdding] = useState(null) // що вписали → вікно «Новий контрагент»
  const canAdd = Boolean(needle) && canCreateCustomers(network) && !own.some((c) => c.taxId === needle.replace(/\s/g, '') || buyerName(c).toLocaleLowerCase('uk') === needle.toLocaleLowerCase('uk'))
  const add = () => {
    setOpen(false)
    setAdding(needle)
  }

  const pick = (next) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setQuery('')
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-haspopup="listbox"
          className="flex h-10 w-full min-w-0 items-center gap-2 rounded-ctl bg-gs-field px-4 text-left text-sm outline-none transition-colors hover:bg-gs-field-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
        >
          <span className={cn('min-w-0 flex-1 truncate', !value.name && 'text-muted-foreground')}>{value.name || 'Оберіть покупця'}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverContent className="flex w-(--radix-popover-trigger-width) min-w-64 max-w-[calc(100vw-1.5rem)] flex-col gap-2 p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(shown.length || canAdd)) return
              event.preventDefault()
              if (shown.length) pick(shown[0])
              else add()
            }}
            placeholder="Назва, телефон або код"
            aria-label="Пошук покупця"
            className="pl-9"
            maxLength={100}
            autoComplete="off"
          />
        </div>
        <div role="listbox" aria-label="Покупці" className="flex max-h-64 flex-col gap-2 overflow-y-auto">
          {shown.map((c) => (
            <button key={c.id} type="button" role="option" aria-selected={c.id === value.id} className={ROW} onClick={() => pick(c)}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{buyerName(c)}</span>
                <span className="truncate text-xs text-muted-foreground">{[c.taxId, c.phone && phoneLabel(c.phone)].filter(Boolean).join(' · ')}</span>
              </span>
              {c.id === value.id && <Check aria-hidden="true" />}
            </button>
          ))}
          {canAdd && (
            <button type="button" className={ROW} aria-haspopup="dialog" onClick={add}>
              <Plus aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Додати «{needle}»</span>
            </button>
          )}
          {shown.length === 0 && !canAdd && <p className="px-2 py-2 text-sm text-muted-foreground">{needle ? 'Нічого не знайдено' : 'Покупців ще немає — впишіть назву або код'}</p>}
        </div>
      </PopoverContent>
      <CounterpartyAddDialog
        open={adding !== null}
        network={network}
        initial={adding ?? ''}
        needPartner
        onOpenChange={(next) => !next && setAdding(null)}
        onSaved={(saved) => saved.partner && onChange(saved.partner)}
      />
    </Popover>
  )
}
