import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Pencil } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
import { networkNameSchema } from '@/lib/network-schema'
import { archiveLocation, can, deleteLocation, deleteNetwork, renameNetwork, soloOf, updateLocation } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networksPath, pointsPath } from '@/lib/routes'
import { cn } from '@/lib/utils'

/*
 * Назва й видалення мережі, магазину й складу — на їхніх сторінках (рішення власника 2026-11-26, варіант «В», як Shopify, GitHub,
 * Google): «✎» біля назви в заголовку — назва (й адреса) стають полями прямо там, «Зберегти» / «Скасувати»; унизу сторінки —
 * червоний блок «Видалення» (магазин і склад — «В архів» або назавжди).
 */

const configOf = (kind) => (kind === 'stores' ? STORE : WAREHOUSE)

/** Перевірка назви й адреси точки (та сама схема, що й при створенні). */
function pointValues(kind, values) {
  const parsed = configOf(kind).schema.safeParse({ name: values.name, address: values.address })
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Перевірте назву')
  return parsed.data
}

/** Що змінюють у заголовку сторінки мережі: назва; окремий магазин чи склад — ще його назва й адреса. */
export function networkEdit(network) {
  if (!network.access?.isOwner) return null
  const solo = soloOf(network)
  const what = solo?.kind === 'warehouses' ? 'складу' : 'магазину'
  return {
    label: 'Змінити назву',
    fields: [
      { key: 'name', label: solo ? 'Назва в меню' : 'Назва мережі', value: network.name, max: 100 },
      solo && { key: 'point', label: `Назва ${what} в чеках і документах`, value: solo.item.name, max: 100 },
      solo && { key: 'address', label: 'Адреса', value: solo.item.address ?? '', max: 200, autoComplete: 'street-address', optional: true },
    ].filter(Boolean),
    onSave: async (values) => {
      const parsed = networkNameSchema.safeParse({ name: values.name })
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Перевірте назву')
      const point = solo ? pointValues(solo.kind, { name: values.point, address: values.address }) : null
      if (parsed.data.name !== network.name) await renameNetwork(network.id, parsed.data.name)
      if (point && (point.name !== solo.item.name || point.address !== (solo.item.address ?? ''))) await updateLocation(network.id, solo.kind, solo.item.id, point)
    },
  }
}

/** Що змінюють у заголовку сторінки магазину чи складу: назва й адреса (правило «Змінювати точку»). */
export function pointEdit(network, kind, item) {
  if (!can(network, item.id, 'editLocation')) return null
  return {
    label: 'Змінити назву чи адресу',
    fields: [
      { key: 'name', label: configOf(kind).nameLabel, value: item.name, max: 100 },
      { key: 'address', label: 'Адреса', value: item.address ?? '', max: 200, autoComplete: 'street-address', optional: true },
    ],
    onSave: async (values) => {
      const next = pointValues(kind, values)
      if (next.name !== item.name || next.address !== (item.address ?? '')) await updateLocation(network.id, kind, item.id, next)
    },
  }
}

/** «✎» біля назви; label — що змінюємо (підказка й диктор). */
export function EditTitleButton({ label, onClick }) {
  return (
    <Hint label={label}>
      <Button type="button" variant="ghost" size="icon" aria-label={label} onClick={onClick} className="shrink-0 text-muted-foreground hover:text-foreground">
        <Pencil aria-hidden="true" />
      </Button>
    </Hint>
  )
}

/** Назва (й адреса) полями замість заголовка: Enter — зберегти, Esc — скасувати. */
export function TitleForm({ edit, onDone }) {
  const [values, setValues] = useState(() => Object.fromEntries(edit.fields.map((f) => [f.key, f.value ?? ''])))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await edit.onSave(values)
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && !busy && onDone()} aria-label={edit.label} className="flex w-full max-w-xl flex-col gap-4">
      {edit.fields.map((f, i) => (
        <FormField key={f.key} id={`title-${f.key}`} label={f.label} optional={f.optional} error={i === 0 ? error : ''}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              value={values[f.key]}
              onChange={(e) => {
                setValues((v) => ({ ...v, [f.key]: e.target.value }))
                setError('')
              }}
              autoComplete={f.autoComplete ?? 'off'}
              maxLength={f.max}
              autoFocus={i === 0}
              className={cn(i === 0 && 'h-11 text-lg font-semibold')}
            />
          )}
        </FormField>
      ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>
          Скасувати
        </Button>
      </div>
    </form>
  )
}

/** Червоний блок унизу сторінки: що станеться → кнопка (вікно підтвердження — у ній). */
function DangerZone({ title, text, children }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg p-4 shadow-[0_0_0_1px_color-mix(in_oklab,var(--destructive)_40%,transparent)] sm:px-5">
      <div className="flex min-w-60 flex-1 flex-col gap-1">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </div>
      {children}
    </div>
  )
}

const KEEP = 'В архів — можна повернути з усіма чеками й залишками. Назавжди — не можна.'

/** «Видалити мережу» (власник); окремий магазин чи склад — «Закрити або видалити»: можна й в архів. */
export function DeleteNetwork({ network }) {
  const navigate = useNavigate()
  const solo = soloOf(network)
  const parts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS), (network.memberIds?.length ?? 0) > 0 && 'працівників'].filter(Boolean)
  const what = solo?.kind === 'warehouses' ? 'склад' : 'магазин'
  return (
    <DangerZone title={solo ? `Закрити або видалити ${what}` : 'Видалити мережу'} text={solo ? KEEP : 'Зникнуть усі магазини, склади, товари й залишки. Повернути не можна.'}>
      <ConfirmDeleteButton
        label={solo ? `Видалити ${what}…` : 'Видалити мережу…'}
        title={`Видалити «${network.name}»?`}
        description={`${parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}, товари й залишки. ` : ''}Цю дію не можна скасувати.`}
        confirmText={network.name}
        errorMessage="Не вдалося видалити. Спробуйте ще раз."
        onDelete={() => deleteNetwork(network.id)}
        onArchive={solo ? () => archiveLocation(network.id, solo.kind, solo.item.id) : undefined}
        archiveHint={solo ? configOf(solo.kind).archiveHint : undefined}
        onDeleted={() => navigate(networksPath(), { replace: true })}
      />
    </DangerZone>
  )
}

/** «Закрити або видалити магазин / склад» (правило «Видаляти точку»): в архів або назавжди — і назад до мережі. */
export function DeletePoint({ network, kind, item }) {
  const navigate = useNavigate()
  const config = configOf(kind)
  return (
    <DangerZone title={`Закрити або видалити ${kind === 'stores' ? 'магазин' : 'склад'}`} text={KEEP}>
      <ConfirmDeleteButton
        label={`${config.deleteLabel}…`}
        title={config.deleteTitle(item)}
        description={config.deleteHint}
        confirmText={item.name}
        errorMessage={config.deleteError}
        onDelete={() => deleteLocation(network.id, kind, item.id)}
        onArchive={() => archiveLocation(network.id, kind, item.id)}
        archiveHint={config.archiveHint}
        onDeleted={() => navigate(pointsPath(network.id), { replace: true })}
      />
    </DangerZone>
  )
}
