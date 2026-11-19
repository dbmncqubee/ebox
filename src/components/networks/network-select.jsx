import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Loader2, Plus, Store, Warehouse } from '@/components/icons'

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
import {
  createNetwork,
  createNetworkFor,
  dropNetworkOf,
  locationTotal,
  NetworkError,
  soloOf,
} from '@/lib/networks'
import { locationPath } from '@/lib/routes'

const NONE = '__none'
const CREATE = '__create'

/**
 * Поле «Мережа» у «Загальних» магазину / складу (лише власник): випадний список 40px —
 * поточна мережа (точка без мережі — «Без мережі»), останнім пунктом після лінії «Створити мережу»
 * (вікно з назвою). Мережа з однієї точки, створена тут, — ще й «Без мережі», щоб повернути як було.
 * Магазин у мережі з іншими точками виноситься в нову мережу — тоді одразу його сторінка в ній.
 */
export function NetworkSelectField({ network, kind, item }) {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = `network-of-${item.id}`
  const isSolo = Boolean(soloOf(network))
  const value = isSolo ? NONE : network.id
  const canDrop = !isSolo && locationTotal(network) === 1
  const Icon = kind === 'stores' ? Store : Warehouse

  const onChange = async (next) => {
    if (next === CREATE) {
      setCreating(true)
      return
    }
    if (next !== NONE || !canDrop) return
    setBusy(true)
    setError('')
    try {
      await dropNetworkOf(network.id)
    } catch (err) {
      setError(err instanceof NetworkError ? err.message : 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <FormField id={id} label="Мережа" error={error}>
        {(fieldProps) => (
          <Select value={value} onValueChange={onChange} disabled={busy}>
            <SelectTrigger {...fieldProps} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(isSolo || canDrop) && (
                <SelectItem value={NONE} className="min-h-10">
                  <Icon aria-hidden="true" />
                  Без мережі
                </SelectItem>
              )}
              {!isSolo && (
                <SelectItem value={network.id} className="min-h-10">
                  <Building2 aria-hidden="true" />
                  {network.name}
                </SelectItem>
              )}
              <SelectSeparator />
              <SelectItem value={CREATE} className="min-h-10">
                <Plus aria-hidden="true" />
                Створити мережу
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

/**
 * Вікно «Створення мережі» до 448px: пояснення → «Назва мережі» → «Створити». Шапка → поле → кнопки: 16px.
 *   item — мережа для цієї точки (за замовчуванням «Мережа {назва}»), onCreated({ network, moved });
 *   без item — порожня мережа (сторінка мереж), onCreated({ network }).
 */
export function CreateNetworkDialog({ network, kind, item, open, onOpenChange, onCreated }) {
  const formId = `create-network-${item?.id ?? 'new'}`
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const moving = item && locationTotal(network) > 1
  const what = kind === 'stores' ? 'Магазин' : 'Склад'

  // кожне відкриття — чиста форма
  useEffect(() => {
    if (open) {
      setName(item ? `Мережа ${item.name}`.slice(0, 100) : '')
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
        : { network: await createNetwork(name) }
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Створення мережі</DialogTitle>
          <DialogDescription>
            {!item
              ? 'Мережа об’єднує магазини й склади: спільні товари, учасники й переміщення між точками. Магазини й склади додасте на її сторінці.'
              : moving
              ? `${what} «${item.name}» перейде в нову мережу разом із товарами, що в ньому є, та їх залишками. ${kind === 'stores' ? 'Учасники, каси й історія змін' : 'Учасники й історія документів'} лишаться в мережі «${network.name}».`
              : `${what} «${item.name}» стане першою точкою мережі. Потім до неї можна підключати інші магазини й склади.`}
          </DialogDescription>
        </DialogHeader>

        <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <FormField id={`${formId}-name`} label="Назва мережі" error={error}>
            {(fieldProps) => (
              <Input
                {...fieldProps}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={item ? undefined : 'Наприклад: Мої магазини'}
                className="h-11"
                autoComplete="off"
                maxLength={100}
              />
            )}
          </FormField>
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
