import { useState } from 'react'
import { Loader2, Plus, Store, Warehouse } from '@/components/icons'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { CreateLocationDialog, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { can, canCreateIn, linkedLocations, setLinkedLocations } from '@/lib/networks'
import { EmptyState } from '@/components/empty-state'
import { IconBox, ListBox } from '@/components/list-box'

/**
 * Вкладка «Склади» магазину / «Магазини» складу: які склади постачають цей магазин
 * (і навпаки — це один і той самий зв’язок, видно з обох боків; багато до багатьох).
 * Рамка з рядками через лінію: іконка 40px → назва й адреса → перемикач навпроти; знизу «Зберегти».
 * «Створити склад / магазин» — новий одразу пов’язаний з цим; у магазині без мережі друга точка
 * робить мережу (у вікні створення — поле «Назва мережі»).
 * Без права «Редагування» точки — лише перегляд (перемикачі недоступні).
 */
export function LinkedLocationsTab({ network, kind, item }) {
  const otherKind = kind === 'stores' ? 'warehouses' : 'stores'
  const others = network[otherKind]
  const initial = linkedLocations(network, kind, item.id).map((l) => l.id)
  const [chosen, setChosen] = useState(() => new Set(initial))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const canEdit = can(network, item.id, 'editLocation')
  const canCreate = canEdit && canCreateIn(network, otherKind)
  const dirty = initial.length !== chosen.size || initial.some((id) => !chosen.has(id))
  const Icon = otherKind === 'stores' ? Store : Warehouse

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await setLinkedLocations(network.id, kind, item.id, [...chosen])
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {others.length === 0 ? (
        <EmptyState icon={Icon} title={otherKind === 'warehouses' ? 'Складів поки немає' : 'Інших магазинів поки немає'} />
      ) : (
        <ListBox as="ul">
          {others.map((other) => {
            const id = `link-${item.id}-${other.id}`
            return (
              <li key={other.id} className="flex items-center gap-4 px-4 py-3">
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
                  onCheckedChange={(on) =>
                    setChosen((current) => {
                      const next = new Set(current)
                      if (on) next.add(other.id)
                      else next.delete(other.id)
                      return next
                    })
                  }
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
      {canCreate && (
        <Button type="button" variant="secondary" className="self-start max-sm:w-full" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          {otherKind === 'warehouses' ? 'Створити склад' : 'Створити магазин'}
        </Button>
      )}
      {canEdit && others.length > 0 && (
        <DialogFooter>
          <Button type="button" disabled={busy || !dirty} onClick={save}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </Button>
        </DialogFooter>
      )}

      {canCreate && (
        <CreateLocationDialog
          config={otherKind === 'warehouses' ? WAREHOUSE : STORE}
          network={network}
          linkTo={item.id}
          open={creating}
          onOpenChange={setCreating}
          // новий зв’язок уже збережено — показуємо його ввімкненим
          onCreated={(location) => setChosen((current) => new Set([...current, location.id]))}
        />
      )}
    </div>
  )
}
