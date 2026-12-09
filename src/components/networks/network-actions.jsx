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
import { archiveLocation, can, deleteLocation, deleteNetwork, renameNetwork, updateLocation } from '@/lib/networks'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { networksPath, pointsPath } from '@/lib/routes'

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

/** Назва мережі (власник): так бізнес називається в меню. Назва й адреса магазину — на його сторінці. */
export function networkEdit(network) {
  if (!network.access?.isOwner) return null
  return {
    label: 'Змінити назву мережі',
    fields: [{ key: 'name', label: 'Назва мережі', value: network.name, max: 100 }],
    onSave: async (values) => {
      const parsed = networkNameSchema.safeParse({ name: values.name })
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Перевірте назву')
      if (parsed.data.name !== network.name) await renameNetwork(network.id, parsed.data.name)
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
      <Button type="button" variant="secondary" size="icon" aria-label={label} onClick={onClick} className="shrink-0">
        <Pencil aria-hidden="true" />
      </Button>
    </Hint>
  )
}

/** Назва (й адреса) полями замість заголовка — на всю ширину сторінки, одне під одним через 24px (власник 2026-12-09); Enter — зберегти, Esc — скасувати. */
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
    <form noValidate onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && !busy && onDone()} aria-label={edit.label} className="flex w-full flex-col gap-6">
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
            />
          )}
        </FormField>
      ))}
      {/* як у вікнах: у правому краю, другорядна ліворуч, головна — остання; між кнопками 12px */}
      <div className="flex justify-end gap-3">
        <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>
          Скасувати
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </div>
    </form>
  )
}

/**
 * «Видалення» внизу сторінки — рядок, як усі (як у налаштуваннях Claude, 2026-12-04): що станеться ліворуч → червона кнопка праворуч
 * (вікно підтвердження — у ній). Без рамки: червоні — назва розділу й кнопка.
 */
function DangerZone({ title, text, children }) {
  return (
    <div className="@container">
      <div className="flex flex-col gap-x-8 gap-y-3 py-3 @xl:flex-row @xl:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">{title}</span>
          <span className="max-w-[42rem] text-xs text-muted-foreground">{text}</span>
        </div>
        <div className="flex shrink-0 justify-end">{children}</div>
      </div>
    </div>
  )
}

const KEEP = 'В архів — можна повернути з усіма чеками й залишками. Назавжди — не можна.'

/** «Видалити мережу» (власник) — уся мережа разом із точками; закрити один магазин чи склад (в архів) — на його сторінці. */
export function DeleteNetwork({ network }) {
  const navigate = useNavigate()
  const parts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS), (network.memberIds?.length ?? 0) > 0 && 'працівників'].filter(Boolean)
  return (
    <DangerZone title="Видалити мережу" text="Зникнуть усі магазини, склади, товари й залишки. Повернути не можна. Закрити один магазин чи склад — на його сторінці.">
      <ConfirmDeleteButton
        label="Видалити мережу…"
        title={`Видалити «${network.name}»?`}
        description={`${parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}, товари й залишки. ` : ''}Цю дію не можна скасувати.`}
        confirmText={network.name}
        errorMessage="Не вдалося видалити. Спробуйте ще раз."
        onDelete={() => deleteNetwork(network.id)}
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
