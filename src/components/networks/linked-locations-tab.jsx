import { useState } from 'react'
import { Plus, Store, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { CreateLocationDialog, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { can, canCreateIn, linkedLocations, setLinkedLocations } from '@/lib/networks'
import { EmptyState } from '@/components/empty-state'
import { IconBox, ListBox } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'

/**
 * Вкладка «Склади» магазину / «Магазини» складу: які склади постачають цей магазин
 * (і навпаки — це один і той самий зв’язок, видно з обох боків; багато до багатьох).
 * Рамка з рядками через лінію: іконка 40px → назва й адреса → перемикач навпроти; зберігається одразу.
 * «Створити склад / магазин» — новий одразу пов’язаний з цим; друга точка робить мережу
 * «Кілька точок».
 * Без права «Редагування» точки — лише перегляд (перемикачі недоступні).
 */
export function LinkedLocationsTab({ network, kind, item }) {
  const otherKind = kind === 'stores' ? 'warehouses' : 'stores'
  const others = network[otherKind]
  const initial = linkedLocations(network, kind, item.id).map((l) => l.id)
  const chosen = new Set(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const canEdit = can(network, item.id, 'editLocation')
  const canCreate = canEdit && canCreateIn(network, otherKind)
  const Icon = otherKind === 'stores' ? Store : Warehouse

  const toggle = async (otherId, on) => {
    setBusy(true)
    setError('')
    try {
      await setLinkedLocations(network.id, kind, item.id, on ? [...initial, otherId] : initial.filter((x) => x !== otherId))
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  const createButton = (
    <Button type="button" variant="secondary" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {otherKind === 'warehouses' ? 'Створити склад' : 'Створити магазин'}
    </Button>
  )
  return (
    <div className="flex flex-col gap-3">
      {others.length === 0 ? (
        // порожньо — «Створити …» у тому ж рядку праворуч (варіант «А · Рядки — точно», 2026-12-03)
        <EmptyState icon={Icon} title={otherKind === 'warehouses' ? 'Складів поки немає' : 'Інших магазинів поки немає'}>
          {canCreate && createButton}
        </EmptyState>
      ) : (
        <ListBox as="ul">
          {others.map((other) => {
            const id = `link-${item.id}-${other.id}`
            return (
              <li key={other.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <IconBox>
                  <Icon className="size-4" aria-hidden="true" />
                </IconBox>
                <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1">
                  <span className="truncate text-sm font-medium">{other.name}</span>
                  {other.address && <span className="truncate text-xs text-muted-foreground">{other.address}</span>}
                </label>
                <Switch
                  id={id}
                  checked={chosen.has(other.id)}
                  disabled={!canEdit || busy}
                  onCheckedChange={(on) => toggle(other.id, on)}
                />
              </li>
            )
          })}
        </ListBox>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {/* є що зв’язати — кнопка розділу праворуч від його назви (рішення власника 2026-12-01) */}
      {canCreate && others.length > 0 && <HeaderAction>{createButton}</HeaderAction>}
      {canCreate && (
        <CreateLocationDialog
          config={otherKind === 'warehouses' ? WAREHOUSE : STORE}
          network={network}
          linkTo={item.id}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </div>
  )
}
