import { useId, useState } from 'react'
import { Boxes, CalendarDays, Check, ClipboardList, Contact, History, MapPin, Package, Receipt, Settings, Settings2, ShoppingCart, Store, Truck, Users, Warehouse } from 'lucide-react'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { CHECKBOX } from '@/components/checkbox-style'
import { ChoiceCards } from '@/components/choice-cards'
import { RULE_SHORT, sectionRules } from '@/lib/rules'
import { cn } from '@/lib/utils'

/*
 * Частини правил доступу: розділи з перемикачами (вікно ролей — roles-dialog), максимум знижки, вибір точок залишків. Доступ працівника
 * тепер — підсторінки панелі «Працівники» (member-access.jsx, власник 2026-12-20); вікна «Доступ» більше немає.
 */

/** Що видно про залишки інших точок (stockOthers, stockOthersMode) — картками (власник 2026-12-10). */
export const SIGHTS = [
  { value: 'no', label: 'Не бачить', description: 'Лише залишки своєї точки' },
  { value: 'have', label: 'Є чи немає', description: 'Видно, чи є товар в інших точках, — без кількості' },
  { value: 'qty', label: 'Кількість', description: 'Видно, скільки товару в інших точках' },
]

export const SECTION_ICONS = {
  sale: ShoppingCart, receipts: Receipt, customers: Users, products: Package, stock: ClipboardList, place: Settings2,
  networkStock: Boxes, suppliers: Truck, points: MapPin, people: Contact, schedule: CalendarDays, journal: History, settings: Settings,
}
/** Розділи → [{ group, sections }] за порядком. */
const byGroup = (sections) => [...new Set(sections.map((x) => x.group))].map((group) => ({ group, sections: sections.filter((x) => x.group === group) }))

/**
 * Особистий максимум знижки: «Не більше» над полем 40px із «%» (з sm — 160px), порожньо — без обмежень (назва над полем — 2026-12-09).
 * Текст поля свій, поки вводять; у правила йде число (1–99,99) або null.
 */
export function LimitField({ id, value, onChange }) {
  const [text, setText] = useState(value != null ? String(value).replace('.', ',') : '')
  const n = Number(text.trim().replace(',', '.'))
  const bad = text.trim() !== '' && !(Number.isFinite(n) && n > 0 && n < 100)
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className={cn(bad && 'text-destructive')}>
        Не більше
      </Label>
      <div className="flex flex-col gap-2">
        <AddonField>
          <AddonInput
            id={id}
            value={text}
            inputMode="decimal"
            autoComplete="off"
            placeholder="без обмежень"
            aria-invalid={bad || undefined}
            onChange={(event) => {
              const next = event.target.value
              setText(next)
              const v = Number(next.trim().replace(',', '.'))
              if (next.trim() === '') onChange(null)
              else if (Number.isFinite(v) && v > 0 && v < 100) onChange(Math.round(v * 100) / 100)
            }}
          />
          <AddonText>%</AddonText>
        </AddonField>
        {bad && <p className="text-sm text-destructive">Від 0,01 до 99,99</p>}
      </div>
    </div>
  )
}

/**
 * Вибір точок для «Бачити залишки в інших точках мережі»: «Усі точки» (stockOthersIds немає — і нові точки теж)
 * або «Лише вибрані» → галочки біля кожного магазину й складу мережі (крім цієї точки).
 */
export function PlacesPicker({ id, others, value, onChange }) {
  const picked = Array.isArray(value) ? new Set(value) : null
  return (
    <div className="flex flex-col gap-3">
      <ChoiceCards
        title="У яких точках"
        options={[
          { value: 'all', label: 'Усі точки', description: 'І ті, що з’являться потім' },
          { value: 'some', label: 'Лише вибрані', description: 'Позначте точки нижче' },
        ]}
        value={picked ? 'some' : 'all'}
        onChange={(mode) => onChange(mode === 'all' ? null : [])}
      />
      {picked && (
        <ul className="flex flex-col gap-3" aria-label="Точки, де видно залишки">
          {others.map((o) => {
            const Icon = o.kind === 'stores' ? Store : Warehouse
            const boxId = `${id}-${o.item.id}`
            return (
              <li key={o.item.id}>
                <label htmlFor={boxId} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-ctl px-2 text-sm hover:bg-gs-a100">
                  <span className="relative flex size-5 shrink-0 items-center justify-center">
                    <input
                      id={boxId}
                      type="checkbox"
                      checked={picked.has(o.item.id)}
                      onChange={(event) => {
                        const next = new Set(picked)
                        if (event.target.checked) next.add(o.item.id)
                        else next.delete(o.item.id)
                        onChange([...next])
                      }}
                      className={CHECKBOX}
                    />
                    <Check className="pointer-events-none absolute hidden size-3.5 stroke-[3] text-gs-accent-fg peer-checked:block" aria-hidden="true" />
                  </span>
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 truncate">{o.item.name}</span>
                </label>
              </li>
            )
          })}
          {picked.size === 0 && <li className="px-2 text-xs text-muted-foreground">Нічого не вибрано — інших точок не видно</li>}
        </ul>
      )}
    </div>
  )
}

/** Підпис увімкненого розділу: «продаж, повернення, знижка до 10 %» (до трьох, далі — «ще N»). */
export function summaryOf(section, values) {
  const on = section.rules.filter((key) => values[key]).map((key) => (key === 'discount' && values.discountLimit ? `знижка до ${String(values.discountLimit).replace('.', ',')} %` : key === 'stockOthers' && values.stockOthersMode === 'have' ? 'є чи немає в інших' : RULE_SHORT[key]))
  const text = on.length > 4 ? `${on.slice(0, 3).join(', ')} і ще ${on.length - 3}` : on.join(', ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

/**
 * Розділи правил групами («Продаж», «Товар»…): рядок — значок, назва й перемикач; увімкнений — одразу під ним окремі правила.
 * Чого не можна дати (довірений сам не має) — не показуємо; якщо в людини воно є — видно, але не змінити. extra — поля всередині
 * розділу.
 * Розділювачі (власник 2026-12-10: «все сливается … разделителями сделай»): суцільна лінія між розділами й між групами, назва групи —
 * як назва розділу сторінки (18/600); від лінії до вмісту — 12px з обох боків.
 */
export function Sections({ sections, values, canGive, onChange, others = [], extra = {} }) {
  const shown = sections.filter((x) => x.rules.some((key) => canGive(key) || values[key]))
  return byGroup(shown).map(({ group, sections: list }, index) => (
    <section key={group} aria-label={group} className={cn('flex flex-col gap-3', index > 0 && 'border-t border-gs-line pt-3')}>
      <h4 className="text-lg leading-6 font-semibold">{group}</h4>
      <ul className="flex flex-col divide-y divide-gs-line">
        {list.map((section) => (
          <SectionRow key={section.key} section={section} values={values} canGive={canGive} onChange={onChange} others={others} extra={extra[section.key]} />
        ))}
      </ul>
    </section>
  ))
}

function SectionRow({ section, values, canGive, onChange, others, extra }) {
  const id = useId()
  // розділ без свого значка (новий) — загальний, щоб вікно не падало
  const Icon = SECTION_ICONS[section.key] ?? Settings
  const rules = sectionRules(section).filter((r) => canGive(r.key) || values[r.key])
  const givable = section.rules.filter(canGive)
  const on = section.rules.some((key) => values[key])
  const more = on && (rules.length > 1 || Boolean(extra))
  const toggle = (value) => {
    const next = { ...values }
    if (value) {
      const start = section.start.filter((key) => givable.includes(key))
      for (const key of start.length ? start : givable) next[key] = true
    } else for (const key of givable) delete next[key]
    if (!next.stockOthers) {
      delete next.stockOthersIds
      delete next.stockOthersMode
    }
    if (!next.discount) delete next.discountLimit
    onChange(next)
  }
  const set = (key, value) => {
    const next = { ...values }
    if (value) next[key] = true
    else delete next[key]
    // вимкнули «Бачити залишки в інших точках» — вибір точок теж геть
    if (key === 'stockOthers' && !value) {
      delete next.stockOthersIds
      delete next.stockOthersMode
    }
    if (key === 'discount' && !value) delete next.discountLimit
    onChange(next)
  }
  return (
    <li className="flex flex-col py-3 first:pt-0 last:pb-0">
      <div className="flex min-h-10 items-center gap-3">
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', !on && 'text-muted-foreground')} />
        <label htmlFor={`${id}-on`} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5">
          <span className={cn('truncate text-sm', on ? 'font-medium' : 'text-muted-foreground')}>{section.label}</span>
          {/* підпис «що дозволено» — лише коли окремих правил під рядком немає (інакше їх і так видно) */}
          {on && !more && <span className="truncate text-xs text-muted-foreground">{summaryOf(section, values)}</span>}
        </label>
        <Switch id={`${id}-on`} aria-label={section.label} checked={on} disabled={givable.length === 0} onCheckedChange={toggle} />
      </div>
      {/* окремі правила — одразу під увімкненим розділом, поки він увімкнений (власник 2026-12-10: «когда включается параметр оно
          само разворачивается … кнопку детально удали») */}
      {more && (
        <div id={`${id}-rules`} className="flex flex-col gap-3 pt-3">
          {extra}
          {/* єдине правило розділу — сам перемикач розділу, вдруге його не показуємо (поле під ним — так) */}
          <ul className="flex flex-col gap-3 empty:hidden">
            {(rules.length > 1 ? rules : rules.filter((r) => r.places || r.limit)).map((rule) => {
              const ruleId = `${id}-${rule.key}`
              const active = Boolean(values[rule.key])
              return (
                <li key={rule.key} className="flex flex-col gap-3">
                  {rule.places ? (
                    <ChoiceCards
                      title="Залишки в інших точках"
                      options={SIGHTS}
                      value={!active ? 'no' : values.stockOthersMode === 'have' ? 'have' : 'qty'}
                      onChange={(sight) => {
                        if (!canGive(rule.key)) return
                        const { stockOthersMode: _mode, ...rest } = values
                        if (sight === 'no') {
                          delete rest.stockOthers
                          delete rest.stockOthersIds
                        } else {
                          rest.stockOthers = true
                          if (sight === 'have') rest.stockOthersMode = 'have'
                        }
                        onChange(rest)
                      }}
                    />
                  ) : (
                    <div className="flex min-h-10 items-center justify-between gap-3">
                      <Label htmlFor={ruleId} className="min-w-0 cursor-pointer leading-5 font-normal text-foreground">
                        {rule.label}
                      </Label>
                      <Switch id={ruleId} checked={active} disabled={!canGive(rule.key)} onCheckedChange={(value) => set(rule.key, value)} />
                    </div>
                  )}
                  {/* «Бачити залишки в інших точках мережі»: у яких саме (нічого окремо — усі) */}
                  {rule.places && active && others.length > 0 && (
                    <PlacesPicker
                      id={`${ruleId}-places`}
                      others={others}
                      value={values.stockOthersIds}
                      onChange={(ids) => {
                        const next = { ...values }
                        if (ids == null) delete next.stockOthersIds
                        else next.stockOthersIds = ids
                        onChange(next)
                      }}
                    />
                  )}
                  {/* «Давати знижку»: особистий максимум, % (порожньо — без обмежень) */}
                  {rule.limit && active && (
                    <LimitField
                      id={`${ruleId}-limit`}
                      value={values.discountLimit}
                      onChange={(limit) => {
                        const next = { ...values }
                        if (limit == null) delete next.discountLimit
                        else next.discountLimit = limit
                        onChange(next)
                      }}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </li>
  )
}
