import { Check, Minus, Store, Warehouse } from 'lucide-react'

import { ListBox } from '@/components/list-box'
import { linkedPlaceIds, placeSummary, workplaceRules } from '@/lib/rules'
import { cn } from '@/lib/utils'

/** Точки мережі з видом: [{ id, name, kind }]. */
export const placesOf = (network) => [...network.stores.map((s) => ({ ...s, kind: 'stores' })), ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' }))]

/**
 * Вибрали чи зняли точку (рішення власника 2026-12-03): магазин тягне за собою свої склади (зв’язки «Склади» магазину) — вибрали
 * магазин, вибрано і його склади; зняли — зняті й вони (крім складів, які має ще один вибраний магазин). Склад — сам по собі.
 */
export function togglePlace(network, picked, id) {
  const next = new Set(picked)
  const isStore = network.stores.some((s) => s.id === id)
  if (!next.has(id)) {
    next.add(id)
    if (isStore) for (const w of linkedPlaceIds(network, id)) next.add(w)
    return next
  }
  next.delete(id)
  if (isStore) {
    for (const w of linkedPlaceIds(network, id)) {
      if (!linkedPlaceIds(network, w).some((storeId) => next.has(storeId))) next.delete(w)
    }
  }
  return next
}

/** Галочка в стилі програми (як components/checkbox-cell), але без власного label — натискається весь рядок. */
function Tick({ checked, indeterminate = false, onChange, disabled }) {
  return (
    <span className="relative flex size-5 shrink-0 items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate
        }}
        onChange={onChange}
        className="peer size-5 cursor-pointer appearance-none rounded-[0.375rem] bg-gs-a400 outline-none transition-colors group-hover/place:bg-gs-500 checked:bg-gs-accent group-hover/place:checked:bg-gs-accent-hover indeterminate:bg-gs-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:cursor-default"
      />
      <Check className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-checked:block" aria-hidden="true" />
      <Minus className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-indeterminate:block" aria-hidden="true" />
    </span>
  )
}

/**
 * Рядок вибору: галочка → значок → назва; пояснення — праворуч, а на телефоні під назвою (довга назва не обрізається).
 * У вікні список плаский (index.css [data-list-box]: без рамки й бічних полів) — рядок стоїть урівень з полями форми.
 */
function Row({ icon: Icon, name, note, nested = false, locked = false, ...tick }) {
  return (
    <label className={cn('group/place flex min-h-10 items-center gap-3 py-2', nested && 'pl-8', !locked && 'cursor-pointer')}>
      <Tick {...tick} disabled={locked} />
      {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      <span className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0 text-sm font-medium break-words">{name}</span>
        {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
      </span>
    </label>
  )
}

/**
 * «Де працюватиме» (рішення власника 2026-12-03): місце роботи з уже створених магазинів і складів. Рамка з рядками 40px:
 * «Уся мережа» (усі точки одразу) → магазин, під ним з відступом — його склади («склад цього магазину») → склади без магазину.
 * picked — Set id; onChange(Set). Мережа з однією точкою — один рядок із галочкою, яку не зняти.
 */
export function PlacePicker({ network, picked, onChange, label = 'Де працюватиме' }) {
  const places = placesOf(network)
  const only = places.length === 1
  const stores = network.stores
  const linkedOf = (storeId) => network.warehouses.filter((w) => linkedPlaceIds(network, storeId).includes(w.id))
  const free = network.warehouses.filter((w) => !linkedPlaceIds(network, w.id).length)
  const all = places.length > 0 && places.every((p) => picked.has(p.id))
  const toggle = (id) => onChange(togglePlace(network, picked, id))
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <ListBox>
        {places.length > 2 && (
          <div className="flex flex-col">
            <Row name="Уся мережа" note="усі магазини й склади" checked={all} indeterminate={!all && picked.size > 0} onChange={() => onChange(new Set(all ? [] : places.map((p) => p.id)))} />
          </div>
        )}
        {stores.map((store) => (
          <div key={store.id} className="flex flex-col">
            <Row icon={Store} name={store.name} note={only ? 'єдина точка' : 'магазин'} locked={only} checked={picked.has(store.id)} onChange={() => toggle(store.id)} />
            {linkedOf(store.id).map((w) => (
              <Row key={w.id} nested icon={Warehouse} name={w.name} note="склад цього магазину" checked={picked.has(w.id)} onChange={() => toggle(w.id)} />
            ))}
          </div>
        ))}
        {free.map((w) => (
          <div key={w.id} className="flex flex-col">
            <Row icon={Warehouse} name={w.name} note={only ? 'єдина точка' : 'склад'} locked={only} checked={picked.has(w.id)} onChange={() => toggle(w.id)} />
          </div>
        ))}
      </ListBox>
      {only && <p className="mt-2 text-sm text-muted-foreground">У вас одна точка. Додасте ще магазин чи склад — вибиратимете місце тут.</p>}
    </fieldset>
  )
}

/**
 * «Що зможе» — підсумок простими словами під вибором місця й ролі: рядок на кожну вибрану точку.
 * Магазин і склад, де людина працює, — розділи меню («Каса, Чеки, Товари»); склад свого магазину без обліку — «лише залишки».
 * role — роль мережі або null; locations — готові правила (якщо їх рахували інакше, ніж роллю).
 */
export function PlaceSummary({ network, picked, role, locations = null }) {
  const rules = locations ?? workplaceRules(network, [...picked], role)
  const rows = placesOf(network)
    .filter((p) => picked.has(p.id))
    .map((p) => {
      const mine = rules[p.id]
      if (mine) return { ...p, text: placeSummary(mine, p.kind) || 'доступу ще немає' }
      const seen = Object.values(rules).some((r) => r.stockOthers && (!Array.isArray(r.stockOthersIds) || r.stockOthersIds.includes(p.id)))
      return { ...p, text: seen ? 'лише залишки: скільки товару є на складі' : 'доступу ще немає' }
    })
  if (!rows.length) return null
  const everywhere = placesOf(network).every((p) => picked.has(p.id))
  // роль із «Бачити залишки в інших точках» без переліку точок (бухгалтер) — залишки видно всюди
  const allStock = Object.values(rules).some((r) => r.stockOthers && !Array.isArray(r.stockOthersIds))
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">Що зможе</span>
      <ListBox as="ul">
        {rows.map((row) => {
          const Icon = row.kind === 'stores' ? Store : Warehouse
          return (
            <li key={row.id} className="flex min-h-10 items-center gap-3 py-2 text-sm">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{row.name}</span>
                <span className="text-muted-foreground"> — {row.text}</span>
              </span>
            </li>
          )
        })}
      </ListBox>
      {!everywhere && (
        <p className="text-sm text-muted-foreground">
          {allStock
            ? 'Ще бачить залишки інших точок мережі — так задано в ролі. Їхніх чеків і документів не побачить.'
            : 'Решти мережі — інших магазинів і складів, їхніх чеків, залишків і документів — не побачить.'}
        </p>
      )}
    </div>
  )
}
