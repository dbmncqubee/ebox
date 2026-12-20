import { useState } from 'react'
import { ChevronRight, Loader2, Plus, RotateCcw, Trash2, UserCog } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { FormField } from '@/components/form-field'
import { ListBox, ListRow } from '@/components/list-box'
import { Sections } from '@/components/networks/rule-parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { saveNetworkRoles } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { ROLE_LABEL_MAX, RULE_PRESETS, roleToSaved, rolesOf, sectionsFor } from '@/lib/rules'

const RULE_FORMS = ['правило', 'правила', 'правил']
// усі розділи точки: магазину — усі, складу — частина з них
const ROLE_SECTIONS = sectionsFor('stores')

/**
 * «Налаштування ролей» — ОДНЕ вікно ролей (рішення власника 2026-11-29): кнопка на сторінці «Працівники» (ліворуч від «Запросити») і
 * в «Що бачить і може», пункт у кінці списку «Роль» у «Запросити працівника». Базові ролі (Продавець, Комірник, Адміністратор,
 * Бухгалтер) можна змінити й скинути до стандартних, видалити — ні; свої — додати, змінити, видалити.
 * Роль у точці людини зберігається (з 2026-12-20, lib/rules role + own): змінили роль — змінилось у всіх з нею, крім їхнього «свого».
 */
export const ROLES_TITLE = 'Налаштування ролей'

export function RolesButton({ network, className, variant = 'secondary', size }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant={variant} size={size} aria-haspopup="dialog" className={className} onClick={() => setOpen(true)}>
        <UserCog aria-hidden="true" />
        {/* на телефоні — коротко, щоб поруч уміщалась «Новий працівник» (власник 2026-12-10: шапка «Працівників» ламалась) */}
        <span className="sm:hidden">Ролі</span>
        <span className="max-sm:hidden">{ROLES_TITLE}</span>
      </Button>
      <RolesDialog network={network} open={open} onOpenChange={setOpen} />
    </>
  )
}

export function RolesDialog({ network, open, onOpenChange }) {
  // роль, що відкрита: { role } — наявна, { role: null } — нова
  const [editing, setEditing] = useState(null)
  const roles = rolesOf(network)
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{ROLES_TITLE}</DialogTitle>
            <DialogDescription>Змінили роль — змінюється в усіх, хто з нею працює; «свої правила» людей лишаються. Роль не обов’язкова: людині можна дати лише свої правила.</DialogDescription>
          </DialogHeader>
          <ListBox as="ul" aria-label="Ролі">
            {roles.map((role) => (
              <li key={role.key}>
                <ListRow
                  as="button"
                  onClick={() => setEditing({ role })}
                  icon={UserCog}
                  title={role.label}
                  description={[plural(role.rules.length, RULE_FORMS), role.custom ? 'своя роль' : role.changed ? 'змінено' : 'стандартна'].join(' · ')}
                  end={<ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />}
                />
              </li>
            ))}
          </ListBox>
          <DialogFooter>
            <Button type="button" onClick={() => setEditing({ role: null })}>
              <Plus aria-hidden="true" />
              Додати роль
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RoleDialog network={network} roles={roles} state={editing} onOpenChange={(value) => !value && setEditing(null)} />
    </>
  )
}

/** Вікно ролі: назва → розділи правил (як у «Що бачить і може») → ліворуч «Скинути до стандартних» / «Видалити», праворуч «Зберегти». */
function RoleDialog({ network, roles, state, onOpenChange }) {
  const open = Boolean(state)
  // що відкрито — фіксуємо, поки вікно закривається
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const role = shown?.role ?? null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{role ? `Роль «${role.label}»` : 'Нова роль'}</DialogTitle>
        </DialogHeader>
        {shown && <RoleForm key={role?.key ?? 'new'} network={network} roles={roles} role={role} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function RoleForm({ network, roles, role, onDone }) {
  const [label, setLabel] = useState(role?.label ?? '')
  const [values, setValues] = useState(() => Object.fromEntries((role?.rules ?? []).map((key) => [key, true])))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const preset = role?.base ? RULE_PRESETS.find((p) => p.key === role.key) : null

  const write = async (key, saved) => {
    const next = { ...(network.roles ?? {}) }
    if (saved) next[key] = saved
    else delete next[key]
    await saveNetworkRoles(network.id, next)
  }

  const submit = async (event) => {
    event.preventDefault()
    const name = label.trim()
    const rules = Object.keys(values).filter((key) => values[key] === true)
    if (!name) return setError('Впишіть назву ролі')
    if (roles.some((r) => r.key !== role?.key && r.label.toLocaleLowerCase('uk') === name.toLocaleLowerCase('uk'))) return setError('Роль з такою назвою вже є')
    if (!rules.length) return setError('Увімкніть хоча б один розділ')
    setBusy(true)
    setError('')
    try {
      const key = role?.key ?? `role-${crypto.randomUUID().slice(0, 8)}`
      await write(key, roleToSaved({ key, label: name, rules }))
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    try {
      await write(role.key, null)
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
      setBusy(false)
    }
  }

  return (
    <>
      <form id="role-form" noValidate onSubmit={submit} className="flex flex-col gap-6">
        <FormField id="role-label" label="Назва" error={error && !label.trim() ? error : ''}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              value={label}
              maxLength={ROLE_LABEL_MAX}
              autoComplete="off"
              placeholder="Наприклад: Старший продавець"
              onChange={(e) => {
                setLabel(e.target.value)
                setError('')
              }}
            />
          )}
        </FormField>
        <div className="flex flex-col gap-3">
          <Sections
            sections={ROLE_SECTIONS}
            values={values}
            canGive={() => true}
            onChange={(next) => {
              setValues(next)
              setError('')
            }}
          />
        </div>
        {error && label.trim() && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      <DialogFooter split>
        {preset && role.changed ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={reset}>
            <RotateCcw aria-hidden="true" />
            Скинути до стандартних
          </Button>
        ) : role?.custom ? (
          <Button type="button" variant="danger" disabled={busy} onClick={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            Видалити
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" form="role-form" disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : role ? 'Зберегти' : 'Створити'}
        </Button>
      </DialogFooter>
      {role?.custom && (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Видалити роль «${role.label}»?`}
          description="У людей, що вже працюють, правила лишаються. Запрошення з цією роллю, які ще не відкрили, дадуть лише вхід — правила потім."
          confirmLabel="Видалити"
          onConfirm={async () => {
            await write(role.key, null)
            onDone()
          }}
        />
      )}
    </>
  )
}
