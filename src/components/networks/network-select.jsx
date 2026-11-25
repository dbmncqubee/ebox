import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Loader2, Plus, Store, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/form-field'
import { Segmented } from '@/components/segmented'
import { createNetwork, createNetworkFor, locationTotal, NetworkError } from '@/lib/networks'
import { locationPath } from '@/lib/routes'

const CREATE = '__create'

/**
 * Поле «Мережа» у «Загальних» точки (лише власник, у мережі кілька точок): її мережа і, після лінії, «Винести в нову мережу» —
 * тоді одразу сторінка точки в новій мережі.
 */
export function NetworkSelectField({ network, kind, item }) {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  if (locationTotal(network) < 2) return null
  return (
    <>
      <FormField id={`network-of-${item.id}`} label="Мережа">
        {(fieldProps) => (
          <Select value={network.id} onValueChange={(next) => next === CREATE && setCreating(true)}>
            <SelectTrigger {...fieldProps} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={network.id}>
                <Building2 aria-hidden="true" />
                {network.name}
              </SelectItem>
              <SelectSeparator />
              <SelectItem value={CREATE}>
                <Plus aria-hidden="true" />
                Винести в нову мережу
              </SelectItem>
            </SelectContent>
          </Select>
        )}
      </FormField>

      <CreateNetworkDialog
        network={network}
        kind={kind}
        item={item}
        open={creating}
        onOpenChange={setCreating}
        onCreated={({ network: created, moved }) => {
          if (moved) navigate(locationPath(created.id, kind, item.id))
        }}
      />
    </>
  )
}

/** Що в мережі — вирішує власник (рішення 2026-11-25); змінити можна в «Налаштуваннях мережі». */
const TYPES = [
  { value: 'stores', label: 'Один магазин', icon: Store },
  { value: 'warehouses', label: 'Один склад', icon: Warehouse },
  { value: 'many', label: 'Кілька точок', icon: Building2 },
]
const TYPE_TEXT = {
  stores: 'Магазин створиться одразу. Стане більше — у налаштуваннях мережі виберіть «Кілька точок».',
  warehouses: 'Склад створиться одразу. Стане більше — у налаштуваннях мережі виберіть «Кілька точок».',
  many: 'Магазини й склади додасте в налаштуваннях мережі.',
}

/**
 * Вікно «Створити мережу» до 512px: «Назва мережі» → «Що в мережі» (один магазин / один склад / кілька точок) → для однієї точки — її
 * назва (порожньо — як у мережі) й адреса → «Створити». onCreated({ network }).
 * item — «Винести в нову мережу»: лише назва, onCreated({ network, moved }).
 */
export function CreateNetworkDialog({ network, kind, item, open, onOpenChange, onCreated }) {
  const formId = `create-network-${item?.id ?? 'new'}`
  const [name, setName] = useState('')
  const [type, setType] = useState('stores')
  const [point, setPoint] = useState({ name: '', address: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const what = kind === 'stores' ? 'Магазин' : 'Склад'

  // кожне відкриття — чиста форма
  useEffect(() => {
    if (open) {
      setName(item ? item.name : '')
      setType('stores')
      setPoint({ name: '', address: '' })
      setError('')
    }
  }, [open, item])

  const submit = async (event) => {
    event.preventDefault()
    if (!name.trim()) {
      setError('Вкажіть назву мережі')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = item
        ? await createNetworkFor(network.id, kind, item.id, name)
        : { network: await createNetwork(name, { type, point }) }
      onOpenChange(false)
      onCreated?.(result)
    } catch (err) {
      setError(err instanceof NetworkError ? err.message : 'Не вдалося створити мережу. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className={item ? 'sm:max-w-md' : 'sm:max-w-lg'}>
        <DialogHeader>
          <DialogTitle>{item ? 'Винести в нову мережу' : 'Створити мережу'}</DialogTitle>
          {item && (
            <DialogDescription>
              {`${what} «${item.name}» перейде в нову мережу разом із товарами, що в ньому є, та їх залишками. ${kind === 'stores' ? 'Працівники, каси й історія змін' : 'Працівники й історія документів'} лишаться в мережі «${network.name}».`}
            </DialogDescription>
          )}
        </DialogHeader>

        <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-3">
          <FormField id={`${formId}-name`} label="Назва мережі" error={error}>
            {(fieldProps) => (
              <Input
                {...fieldProps}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={item ? undefined : 'Наприклад: Мої магазини'}
                autoComplete="off"
                maxLength={100}
              />
            )}
          </FormField>
          {!item && (
            <>
              <div className="flex flex-col gap-2">
                <Segmented showLabel label="Що в мережі" options={TYPES} value={type} onChange={setType} />
                <p className="text-xs text-muted-foreground">{TYPE_TEXT[type]}</p>
              </div>
              {type !== 'many' && (
                <>
                  <FormField id={`${formId}-point`} label={type === 'stores' ? 'Назва магазину' : 'Назва складу'} optional>
                    {(fieldProps) => (
                      <Input {...fieldProps} value={point.name} placeholder={name.trim() || 'Як у мережі'} onChange={(event) => setPoint((p) => ({ ...p, name: event.target.value }))} autoComplete="off" maxLength={100} />
                    )}
                  </FormField>
                  <FormField id={`${formId}-address`} label="Адреса" optional>
                    {(fieldProps) => (
                      <Input {...fieldProps} value={point.address} onChange={(event) => setPoint((p) => ({ ...p, address: event.target.value }))} autoComplete="street-address" maxLength={200} />
                    )}
                  </FormField>
                </>
              )}
            </>
          )}
        </form>

        <DialogFooter>
          <Button type="submit" form={formId} disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Створюємо…' : 'Створити'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
