import { useState } from 'react'
import { Loader2 } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { PlacePicker, PlaceSummary } from '@/components/networks/place-picker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { normalizePermissions, updateMemberPermissions } from '@/lib/networks'
import { linkedPlaceIds, matchingPreset, rolesOf, workplaceOf, workplaceRules } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'

const KEEP = '__keep' // «Свої правила (не змінювати)»: наявні точки лишаються, як є
const NONE = '__none' // «Без доступу»: точки є, правил немає

/** Правила точки без того, що в кожної точки своє («Продає від імені», строк тимчасового доступу, перелік точок із залишками). */
const copied = ({ cashierId: _c, until: _u, stockOthersIds: _ids, ...rest } = {}) => rest

/**
 * Роль людини за її правилами: одна й та сама в усіх її точках — ключ ролі; інакше (правила підправляли вручну чи в точках
 * різні ролі) — KEEP; точок немає — роль за замовчуванням.
 */
function roleValueOf(network, rules, works) {
  if (!works.length) return network.stores.length ? 'seller' : 'keeper'
  const kindOf = (id) => (network.stores.some((s) => s.id === id) ? 'stores' : 'warehouses')
  const keys = works.map((id) => (Object.keys(rules.locations[id]).length ? (matchingPreset(rules.locations[id], kindOf(id), network)?.key ?? KEEP) : NONE))
  return keys.every((key) => key === keys[0]) ? keys[0] : KEEP
}

/** Правила точок після зміни місця роботи без зміни ролі (KEEP): зняті точки — геть, нові — як у такої самої точки людини. */
function keptLocations(network, rules, initial, picked) {
  const kindOf = (id) => (network.stores.some((s) => s.id === id) ? 'stores' : 'warehouses')
  const next = {}
  for (const [id, r] of Object.entries(rules.locations)) if (picked.has(id)) next[id] = r
  // склади, де людина лише бачила залишки: зняли — прибираємо з переліку магазину
  for (const [id, r] of Object.entries(next)) {
    if (!r.stockOthers || !Array.isArray(r.stockOthersIds)) continue
    const ids = r.stockOthersIds.filter((other) => !initial.sees.includes(other) || picked.has(other))
    if (ids.length === r.stockOthersIds.length) continue
    const { stockOthers: _s, stockOthersIds: _i, stockOthersMode: _m, ...rest } = r
    next[id] = ids.length ? { ...r, stockOthersIds: ids } : rest
  }
  const sourceOf = (kind) => Object.entries(rules.locations).find(([id, r]) => kindOf(id) === kind && Object.keys(r).length)?.[1]
  for (const id of picked) {
    if (next[id] || initial.sees.includes(id)) continue
    const kind = kindOf(id)
    const source = sourceOf(kind)
    if (source) {
      next[id] = copied(source)
      continue
    }
    // склад свого магазину, а на складах людина ще не працювала — лише залишки, з магазину
    const stores = kind === 'warehouses' ? linkedPlaceIds(network, id).filter((storeId) => next[storeId] && Object.keys(next[storeId]).length) : []
    if (!stores.length) {
      next[id] = { productsView: true }
      continue
    }
    for (const storeId of stores) {
      const r = next[storeId]
      if (r.stockOthers && !Array.isArray(r.stockOthersIds)) continue // уже бачить залишки всіх точок
      next[storeId] = { ...r, stockOthers: true, stockOthersIds: [...(r.stockOthersIds ?? []), id] }
    }
  }
  return next
}

/**
 * «Місце роботи й роль» у картці працівника (рішення власника 2026-12-03: те саме, що у вікні «Новий працівник», можна змінити
 * пізніше): де працює (магазин разом зі своїми складами) → роль → «Що зможе». Роль вибрали — у всіх вибраних точках правила
 * ролі (lib/rules workplaceRules; «Продає від імені» лишається); «Свої правила (не змінювати)» — наявні точки не чіпаємо, зняті
 * прибираємо, нові — як у такої самої точки людини. Довірений дає лише те, що має сам (lib/networks updateMemberPermissions,
 * так само сервер). Тонке налаштування — як і раніше у «Що бачить і може».
 */
export function WorkplaceDialog({ network, member, open, onOpenChange }) {
  const [shown, setShown] = useState(member)
  if (member && member !== shown) setShown(member)
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession((value) => value + 1)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{shown && <Editor key={`${shown.id}:${session}`} network={network} member={shown} onClose={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  )
}

function Editor({ network, member, onClose }) {
  const [rules] = useState(() => normalizePermissions(network.memberPermissions?.[member.id], network))
  const [initial] = useState(() => workplaceOf(network, rules))
  const [initialRole] = useState(() => roleValueOf(network, rules, initial.works))
  const [picked, setPicked] = useState(() => new Set([...initial.works, ...initial.sees]))
  const [roleValue, setRoleValue] = useState(initialRole)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const name = formatShortName(member)
  const roles = rolesOf(network)
  const options = [...(initialRole === KEEP ? [{ value: KEEP, label: 'Свої правила (не змінювати)' }] : []), ...roles.map((r) => ({ value: r.key, label: r.label })), { value: NONE, label: 'Без доступу' }]
  const role = roles.find((r) => r.key === roleValue) ?? null

  const before = new Set([...initial.works, ...initial.sees])
  const dirty = roleValue !== initialRole || picked.size !== before.size || [...picked].some((id) => !before.has(id))
  const locations = (() => {
    if (!dirty) return rules.locations
    if (roleValue === KEEP) return keptLocations(network, rules, initial, picked)
    const next = workplaceRules(network, [...picked], role)
    // «Продає від імені» (старі каси) — своє в кожної людини й магазину: роль його не стирає
    for (const id of Object.keys(next)) if (rules.locations[id]?.cashierId && next[id].sell) next[id] = { ...next[id], cashierId: rules.locations[id].cashierId }
    return next
  })()

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      await updateMemberPermissions(network.id, member.id, { ...rules, locations })
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Місце роботи й роль</DialogTitle>
        <DialogDescription>{name}: де працює і ким. Окремі дозволи — у «Що бачить і може».</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-6">
        <PlacePicker network={network} picked={picked} onChange={setPicked} label="Де працює" />
        <FormField id="workplace-role" label="Роль" description={roleValue === KEEP ? 'Зараз у людини свої правила. Виберете роль — у всіх вибраних точках стануть правила ролі.' : undefined}>
          {(fieldProps) => (
            <Select value={roleValue} onValueChange={setRoleValue}>
              <SelectTrigger {...fieldProps} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        {picked.size === 0 ? (
          <p className="text-sm text-muted-foreground">Місця роботи немає — людина нічого не побачить, поки його не вибрати.</p>
        ) : (
          <PlaceSummary network={network} picked={picked} role={role} locations={locations} />
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" disabled={saving || !dirty} onClick={save}>
          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
          {saving ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </>
  )
}
