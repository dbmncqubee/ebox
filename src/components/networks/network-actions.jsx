import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ellipsis, Loader2, Pencil, Trash2 } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { networkNameSchema } from '@/lib/network-schema'
import { archiveLocation, can, deleteLocation, deleteNetwork, renameNetwork, soloOf, updateLocation } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networksPath } from '@/lib/routes'

/*
 * Перейменувати й видалити — без сторінок налаштувань (рішення власника 2026-11-26): мережу — з меню плитки вгорі лівої панелі,
 * магазин і склад — з меню «⋯» у рядку «Магазинів і складів» і біля назви на сторінці точки. Вікно коротке: поле(я) і «Зберегти».
 */

const configOf = (kind) => (kind === 'stores' ? STORE : WAREHOUSE)
const FAIL = 'Не вдалося зберегти. Спробуйте ще раз.'

/** Вікно з полями й «Зберегти»: fields — [{ key, label, value, max, autoComplete?, optional? }]; onSave(values) кидає помилку з message. */
function EditDialog({ open, onOpenChange, title, description, fields, onSave }) {
  const [values, setValues] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const formId = `edit-${title}`
  // кожне відкриття — поточні значення
  useEffect(() => {
    if (open) {
      setValues(Object.fromEntries(fields.map((f) => [f.key, f.value ?? ''])))
      setError('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSave(values)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || FAIL)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-3">
          {fields.map((f, i) => (
            <FormField key={f.key} id={`${formId}-${f.key}`} label={f.label} optional={f.optional} error={i === 0 ? error : ''}>
              {(fieldProps) => (
                <Input
                  {...fieldProps}
                  value={values[f.key] ?? ''}
                  onChange={(e) => {
                    setValues((v) => ({ ...v, [f.key]: e.target.value }))
                    setError('')
                  }}
                  autoComplete={f.autoComplete ?? 'off'}
                  maxLength={f.max}
                  autoFocus={i === 0}
                />
              )}
            </FormField>
          ))}
        </form>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Перевірка назви й адреси точки (та сама схема, що й при створенні). */
function pointValues(kind, values) {
  const parsed = configOf(kind).schema.safeParse({ name: values.name, address: values.address })
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Перевірте назву')
  return parsed.data
}

/** «Перейменувати мережу»: назва; окремий магазин чи склад — ще його назва й адреса. */
export function RenameNetworkDialog({ network, open, onOpenChange }) {
  const solo = soloOf(network)
  const what = solo?.kind === 'warehouses' ? 'складу' : 'магазину'
  const fields = [
    { key: 'name', label: 'Назва мережі', value: network.name, max: 100 },
    solo && { key: 'point', label: `Назва ${what}`, value: solo.item.name, max: 100 },
    solo && { key: 'address', label: 'Адреса', value: solo.item.address ?? '', max: 200, autoComplete: 'street-address', optional: true },
  ].filter(Boolean)
  const save = async (values) => {
    const parsed = networkNameSchema.safeParse({ name: values.name })
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Перевірте назву')
    const point = solo ? pointValues(solo.kind, { name: values.point, address: values.address }) : null
    if (parsed.data.name !== network.name) await renameNetwork(network.id, parsed.data.name)
    if (point && (point.name !== solo.item.name || point.address !== (solo.item.address ?? ''))) await updateLocation(network.id, solo.kind, solo.item.id, point)
  }
  return <EditDialog open={open} onOpenChange={onOpenChange} title={solo ? 'Назва й адреса' : 'Перейменувати мережу'} description="Так ваш бізнес називається в меню — для вас і працівників." fields={fields} onSave={save} />
}

/** «Видалити мережу» (власник); один магазин чи склад — можна й в архів. */
export function DeleteNetworkDialog({ network, open, onOpenChange }) {
  const navigate = useNavigate()
  const solo = soloOf(network)
  const parts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS), (network.memberIds?.length ?? 0) > 0 && 'працівників'].filter(Boolean)
  return (
    <ConfirmDeleteButton
      trigger={false}
      open={open}
      onOpenChange={onOpenChange}
      label="Видалити мережу"
      title={`Видалити мережу «${network.name}»?`}
      description={`${parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}, товари й залишки. ` : ''}Цю дію не можна скасувати.`}
      confirmText={network.name}
      errorMessage="Не вдалося видалити мережу. Спробуйте ще раз."
      onDelete={() => deleteNetwork(network.id)}
      onArchive={solo ? () => archiveLocation(network.id, solo.kind, solo.item.id) : undefined}
      archiveHint={solo ? configOf(solo.kind).archiveHint : undefined}
      onDeleted={() => navigate(networksPath(), { replace: true })}
    />
  )
}

/** «Змінити назву чи адресу» магазину чи складу. */
function RenamePointDialog({ network, kind, item, open, onOpenChange }) {
  const config = configOf(kind)
  const fields = [
    { key: 'name', label: config.nameLabel, value: item.name, max: 100 },
    { key: 'address', label: 'Адреса', value: item.address ?? '', max: 200, autoComplete: 'street-address', optional: true },
  ]
  const save = async (values) => {
    const next = pointValues(kind, values)
    if (next.name !== item.name || next.address !== (item.address ?? '')) await updateLocation(network.id, kind, item.id, next)
  }
  return <EditDialog open={open} onOpenChange={onOpenChange} title={kind === 'stores' ? 'Магазин' : 'Склад'} fields={fields} onSave={save} />
}

/** Що людина може зробити з точкою: змінити назву (editLocation), видалити чи в архів (deleteLocation). */
export const pointActionsOf = (network, item) => ({ rename: can(network, item.id, 'editLocation'), remove: can(network, item.id, 'deleteLocation') })

/**
 * «⋯» магазину чи складу: «Змінити назву чи адресу» → «Видалити…» (в архів або назавжди). Немає прав — кнопки немає.
 * leaveTo — куди піти після видалення (сторінка точки — до списку).
 */
export function PointActionsMenu({ network, kind, item, className, leaveTo = null }) {
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { rename, remove } = pointActionsOf(network, item)
  if (!rename && !remove) return null
  const config = configOf(kind)
  // меню й вікна — порталами, але події React однаково доходять до рядка таблиці: далі не пускаємо, щоб рядок не відкривався
  const stop = (e) => e.stopPropagation()
  return (
    <span className="contents" onClick={stop} onKeyDown={stop}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" aria-label={`Дії: ${item.name}`} className={className}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-60">
          {rename && (
            <DropdownMenuItem onSelect={() => setRenaming(true)}>
              <Pencil aria-hidden="true" />
              Змінити назву чи адресу
            </DropdownMenuItem>
          )}
          {rename && remove && <DropdownMenuSeparator />}
          {remove && (
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
              <Trash2 aria-hidden="true" />
              {config.deleteLabel}…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {rename && <RenamePointDialog network={network} kind={kind} item={item} open={renaming} onOpenChange={setRenaming} />}
      {remove && (
        <ConfirmDeleteButton
          trigger={false}
          open={deleting}
          onOpenChange={setDeleting}
          label={config.deleteLabel}
          title={config.deleteTitle(item)}
          description={config.deleteHint}
          confirmText={item.name}
          errorMessage={config.deleteError}
          onDelete={() => deleteLocation(network.id, kind, item.id)}
          onArchive={() => archiveLocation(network.id, kind, item.id)}
          archiveHint={config.archiveHint}
          onDeleted={() => leaveTo && navigate(leaveTo, { replace: true })}
        />
      )}
    </span>
  )
}
