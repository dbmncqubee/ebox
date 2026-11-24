import { useState } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { useSuppliers } from '@/hooks/use-suppliers'
import { smartMatch } from '@/lib/smart-search'
import { canAddSupplier, createSupplier, findSupplier } from '@/lib/suppliers'
import { cn } from '@/lib/utils'

const ROW =
  'flex min-h-9 w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 [&_svg]:size-4 [&_svg]:shrink-0'

/**
 * Поле «Постачальник» (прихід, замовлення): кнопка з назвою → список карток мережі з пошуком; немає такого —
 * «Створити «…»» одразу тут (картку можна доповнити на сторінці «Постачальники»).
 * value — { id, name } (старий документ — лише name без id); onChange({ id, name }).
 */
export function SupplierField({ id, network, value, onChange }) {
  const suppliers = useSuppliers()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const own = suppliers.filter((s) => s.networkId === network.id).sort((a, b) => a.name.localeCompare(b.name, 'uk'))
  const needle = query.trim()
  const shown = needle ? own.filter((s) => smartMatch(needle, [s.name, s.phone, s.contact, s.taxId])) : own
  const canCreate = Boolean(needle) && canAddSupplier(network) && !findSupplier(own, network.id, needle)

  const pick = (next) => {
    onChange(next)
    setOpen(false)
  }
  const create = () => {
    try {
      const s = createSupplier(network.id, { name: needle })
      pick({ id: s.id, name: s.name })
    } catch (err) {
      setError(err?.message || 'Не вдалося створити постачальника.')
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          // старий документ із назвою без картки — одразу шукаємо її
          setQuery(value.id ? '' : (value.name ?? ''))
          setError('')
        }
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-haspopup="listbox"
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md bg-gs-bg px-3 text-left text-sm shadow-gs-border outline-none transition-[color,box-shadow] hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
        >
          <span className={cn('min-w-0 flex-1 truncate', !value.name && 'text-muted-foreground')}>{value.name || 'Не вказано'}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverContent className="flex w-(--radix-popover-trigger-width) min-w-64 max-w-[calc(100vw-1.5rem)] flex-col gap-1 p-1">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setError('')
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (shown.length) pick({ id: shown[0].id, name: shown[0].name })
              else if (canCreate) create()
            }}
            placeholder="Знайти або створити"
            aria-label="Пошук постачальника"
            className="pl-9"
            maxLength={100}
            autoComplete="off"
          />
        </div>
        <div role="listbox" aria-label="Постачальники" className="flex max-h-64 flex-col overflow-y-auto">
          {value.name && !needle && (
            <button type="button" role="option" aria-selected={false} className={cn(ROW, 'text-muted-foreground')} onClick={() => pick({ id: null, name: '' })}>
              <X aria-hidden="true" />
              Без постачальника
            </button>
          )}
          {shown.map((s) => (
            <button key={s.id} type="button" role="option" aria-selected={s.id === value.id} className={ROW} onClick={() => pick({ id: s.id, name: s.name })}>
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.id === value.id && <Check aria-hidden="true" />}
            </button>
          ))}
          {canCreate && (
            <button type="button" className={ROW} onClick={create}>
              <Plus aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Створити «{needle}»</span>
            </button>
          )}
          {shown.length === 0 && !canCreate && <p className="px-3 py-2 text-sm text-muted-foreground">{needle ? 'Нічого не знайдено' : 'Введіть назву — створиться картка'}</p>}
        </div>
        {error && (
          <p role="alert" className="px-3 pb-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
