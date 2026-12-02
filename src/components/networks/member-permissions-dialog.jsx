import { useId, useState } from 'react'
import {
  Boxes, Check, ChevronRight, ClipboardList, Clock, Contact, CopyPlus, History, KeyRound, Loader2, MapPin, Package, Receipt, Settings, Settings2, ShoppingCart, Store, Truck, UserCog, UserMinus, Users, Warehouse,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Pill, PillRow } from '@/components/pill'
import { Segmented } from '@/components/segmented'
import { MenuPreview } from '@/components/networks/menu-preview'
import { RolesDialog } from '@/components/networks/roles-dialog'
import { DEFAULT_TIME, ScheduleEditor, staffCommonText } from '@/components/networks/work-hours-section'
import { useAuth } from '@/hooks/use-auth'
import { useKepDirectory } from '@/hooks/use-kep'
import { canNetwork, getNetworkPeople, memberHoursOf, normalizePermissions, removeMember, setMemberHours, soloOf, updateMemberPermissions } from '@/lib/networks'
import { cashierChoices, cashierFor, openRegistrarsOf } from '@/lib/prro'
import { grantedRules, matchingPreset, NETWORK_SECTIONS, onlyHaveHere, presetRules, presetsFor, RULE_SHORT, ruleKeysFor, sectionRules, sectionsFor, STOCK_EXACT_RULES, STOCK_HERE_RULES } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { daysOf, presetDays } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

/** Продає з пристрою не в мережі магазину (server/workplace.js). */
const OUTSIDE = [
  { value: 'allow', label: 'Дозволити' },
  { value: 'notify', label: 'Зі сповіщенням' },
  { value: 'deny', label: 'Заборонити' },
]
const OUTSIDE_TEXT = {
  allow: 'Продає з будь-якого місця, без сповіщень.',
  notify: 'Програма попередить працівника, а ви отримаєте сповіщення.',
  deny: 'Продавати можна лише в мережі магазину.',
}

/** Що видно про залишки інших точок (stockOthers, stockOthersMode). */
const SIGHTS = [
  { value: 'no', label: 'Не бачить' },
  { value: 'have', label: 'Є чи немає' },
  { value: 'qty', label: 'Кількість' },
]

/** Залишок самої точки (stockMode): кількість чи лише «є / немає» (рішення власника 2026-11-26). */
const HERE_SIGHTS = [
  { value: 'qty', label: 'Кількість' },
  { value: 'have', label: 'Є чи немає' },
]

const KIND_LABEL = { stores: 'магазинів', warehouses: 'складів' }
const SECTION_ICONS = {
  sale: ShoppingCart, receipts: Receipt, customers: Users, products: Package, stock: ClipboardList, place: Settings2,
  networkStock: Boxes, suppliers: Truck, points: MapPin, people: Contact, journal: History, settings: Settings,
}
/** Розділи → [{ group, sections }] за порядком. */
const byGroup = (sections) => [...new Set(sections.map((x) => x.group))].map((group) => ({ group, sections: sections.filter((x) => x.group === group) }))
/** У точці хоч одне правило (немає — доступу до точки немає). */
const hasRules = (rules, kind) => ruleKeysFor(kind).some((key) => rules?.[key])

/** Правила точки без «Продає від імені» (воно своє в кожного учасника й магазину) і без строку тимчасового доступу. */
const withoutCashier = (rules = {}) => {
  const { cashierId: _cashier, until: _until, ...rest } = rules
  return rest
}
/** Лишити «Продає від імені» точки, якщо воно було. */
const keepCashier = (next, rules) => (rules?.cashierId ? { ...next, cashierId: rules.cashierId } : next)

/** Порівняння правил без порядку ключів (разом із «Продає від імені»). */
function sameRules(a, b) {
  const canon = (r) =>
    JSON.stringify({
      outside: r.outside ?? null,
      network: Object.keys(r.network).sort(),
      locations: Object.entries(r.locations)
        .map(([id, rules]) => [id, rules.until ?? null, Object.keys(withoutCashier(rules)).sort(), rules.cashierId ?? null, rules.discountLimit ?? null, rules.stockOthersMode ?? null, rules.stockMode ?? null, [...(rules.stockOthersIds ?? [])].sort()])
        .sort(([x], [y]) => x.localeCompare(y)),
    })
  return canon(a) === canon(b)
}

/**
 * Вікно «Що бачить і може» (власник або довірений — правило «Працівники»), рішення власника 2026-11-25: правила розділами, як
 * пункти меню. Точка — «пігулкою» (крапка — доступ є) → швидкі набори → «Продаж», «Товар», «Точка»: перемикач розділу, «Детально» —
 * окремі правила → «Скопіювати з…», «Застосувати до всіх…» → для всієї мережі: «Гроші», «Керування».
 * Праворуч (від 1024px) — «Так бачить …»: його ліва панель одразу, як вона буде.
 * Довірений бачить і змінює лише те, що має сам (lib/rules grantedRules; так само вирішує сервер).
 * staffMember — ще вкладка «Робочий час».
 */
export function MemberPermissionsDialog({ network, member, open, onOpenChange, staffMember = false }) {
  // поки вікно закривається — показуємо останнього учасника (навіть якщо його вже видалили)
  const [shown, setShown] = useState(member)
  if (member && member !== shown) setShown(member)
  // кожне відкриття — з чистого аркуша
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession((value) => value + 1)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl lg:max-w-4xl">
        {shown && (
          <MemberEditor
            key={`${shown.id}:${session}`}
            network={network}
            member={shown}
            staffMember={staffMember}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MemberEditor({ network, member, staffMember, onClose }) {
  const { currentUser } = useAuth()
  const [initial] = useState(() => normalizePermissions(network.memberPermissions?.[member.id], network))
  const [draft, setRawDraft] = useState(initial)
  // довірений: лише те, що має сам; власник — усе
  const mine = network.access?.isOwner ? null : normalizePermissions(network.memberPermissions?.[currentUser?.id], network)
  const setDraft = (fn) =>
    setRawDraft((prev) => {
      const next = fn(prev)
      return mine ? grantedRules({ before: initial, after: next, mine }) : next
    })
  // робочий час працівника: { kind: 'network' | 'own' | 'any', days }
  const [hoursInitial] = useState(() => (staffMember ? memberHoursOf(network, member.id) : null))
  const [hours, setHours] = useState(hoursInitial)
  const hoursDirty = JSON.stringify(hours) !== JSON.stringify(hoursInitial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const rulesDirty = !sameRules(draft, initial)
  const dirty = rulesDirty || hoursDirty
  // «Продає від імені»: власник (ФОП) або касири ДПС; свій касир — за РНОКПП із ключа КЕП учасника
  const directory = useKepDirectory()
  // касири — свої в кожного ФОП: у магазині сестри — касири її ФОП (lib/fop-core)
  const choicesAt = (storeId) => cashierChoices(network, directory, member.id, storeId)
  const { members } = getNetworkPeople(network)
  const others = members.filter((m) => m.id !== member.id)
  const solo = soloOf(network)
  const name = formatShortName(member)

  const locations = [
    ...network.stores.map((item) => ({ item, kind: 'stores' })),
    ...network.warehouses.map((item) => ({ item, kind: 'warehouses' })),
  ]
  const hasCash = (l) => l.kind === 'stores' && choicesAt(l.item.id).length > 0 && openRegistrarsOf(network, l.item.id).length > 0

  const [tab, setTab] = useState('access')
  // точка: перша з доступом → перша
  const [placeId, setPlaceId] = useState(() => {
    const pick = locations.find((l) => initial.locations[l.item.id]) ?? locations[0]
    return pick?.item.id ?? null
  })
  const current = locations.find((l) => l.item.id === placeId)

  const setLocation = (id, rules, kind) =>
    setDraft((prev) => {
      const next = { ...prev.locations }
      if (rules && hasRules(rules, kind)) next[id] = rules
      else delete next[id]
      return { ...prev, locations: next }
    })
  const rules = current ? draft.locations[current.item.id] : null
  const choices = current?.kind === 'stores' ? choicesAt(current.item.id) : []
  const chosen = current && hasCash(current) ? choices.find((c) => c.value === cashierFor(network, directory, member.id, rules, current.item.id)) : null
  // «Каса» без касира — продавати не вийде (чеки підписує КЕП касира)
  const needsCashier = Boolean(current && hasCash(current) && rules?.sell && !chosen)
  const copySources = current
    ? [
        // ця ж людина в інших точках того ж виду
        ...locations
          .filter((o) => o.kind === current.kind && o.item.id !== current.item.id && draft.locations[o.item.id])
          .map((o) => ({ id: `loc:${o.item.id}`, group: 'Інші точки', label: o.item.name, rules: draft.locations[o.item.id] })),
        // інші учасники в цій точці
        ...others
          .map((m) => ({ m, rules: normalizePermissions(network.memberPermissions?.[m.id], network).locations[current.item.id] }))
          .filter((x) => x.rules)
          .map(({ m, rules: r }) => ({ id: `member:${m.id}`, group: 'Інші працівники тут', label: formatShortName(m), rules: r })),
      ]
    : []
  const setHere = (next) => setLocation(current.item.id, next, current.kind)
  const applyToAll = () =>
    setDraft((prev) => {
      const next = { ...prev.locations }
      for (const o of locations) {
        if (o.kind !== current.kind) continue
        // правила — ті самі; «Продає від імені» — своє в кожного магазину, якщо вже вибране
        const own = next[o.item.id]?.cashierId ?? (hasCash(o) && choicesAt(o.item.id).some((c) => c.value === rules?.cashierId) ? rules?.cashierId : undefined)
        next[o.item.id] = { ...withoutCashier(rules), ...(own ? { cashierId: own } : {}) }
      }
      return { ...prev, locations: next }
    })

  const onSave = async () => {
    setSaving(true)
    setError('')
    // касир, підставлений сам (РНОКПП учасника = касир ДПС), зберігається явно
    const locationsNext = { ...draft.locations }
    for (const l of locations) {
      const rules = locationsNext[l.item.id]
      if (!rules || rules.cashierId || !hasCash(l)) continue
      const auto = cashierFor(network, directory, member.id, rules, l.item.id)
      if (auto) locationsNext[l.item.id] = { ...rules, cashierId: auto }
    }
    try {
      if (rulesDirty) await updateMemberPermissions(network.id, member.id, { ...draft, locations: locationsNext })
      if (hoursDirty) await setMemberHours(network.id, member.id, hours.kind === 'own' ? { days: hours.days } : hours.kind === 'any' ? 'any' : null)
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти правила. Спробуйте ще раз.')
      setSaving(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{name} — що бачить і може</DialogTitle>
      </DialogHeader>

      {staffMember && (
        <Segmented
          label={`Налаштування: ${name}`}
          options={[
            { value: 'access', label: 'Доступ', icon: KeyRound },
            { value: 'hours', label: 'Робочий час', icon: Clock },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}

      {tab === 'hours' && hours && <MemberHoursPanel network={network} name={name} hours={hours} onChange={setHours} />}

      {tab === 'access' && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="flex min-w-0 flex-col gap-3">
            {current && (
              <>
                {locations.length > 1 && (
                  <PillRow label="Точка" wrap>
                    {locations.map((l) => {
                      const Icon = l.kind === 'stores' ? Store : Warehouse
                      const open = Boolean(draft.locations[l.item.id])
                      return (
                        <Pill key={l.item.id} selected={l.item.id === placeId} onClick={() => setPlaceId(l.item.id)}>
                          <Icon aria-hidden="true" />
                          {l.item.name}
                          {open && <span role="img" aria-label="є доступ" className="size-1.5 shrink-0 rounded-full bg-gs-green" />}
                        </Pill>
                      )
                    })}
                  </PillRow>
                )}

                {/* «Дозволити на сьогодні» зі сповіщення: доступ сам зникне в кінці дня */}
                {rules?.until && (
                  <div className="surface flex flex-wrap items-center gap-3 rounded-xl p-3">
                    <Clock aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 text-sm">Тимчасовий доступ — до кінця дня</span>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        const { until: _until, ...rest } = rules
                        setHere(rest)
                      }}
                    >
                      Лишити назавжди
                    </Button>
                  </div>
                )}

                <Presets network={network} kind={current.kind} current={rules ? matchingPreset(rules, current.kind, network) : null} onPick={(p) => setHere(keepCashier(presetRules(p, current.kind), rules))} />

                <Sections
                  key={current.item.id}
                  sections={sectionsFor(current.kind).map((x) => (x.key === 'place' ? { ...x, label: solo ? 'Назва й адреса' : current.kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу' } : x))}
                  values={rules ?? {}}
                  canGive={(key) => !mine || Boolean(mine.locations[current.item.id]?.[key])}
                  onChange={setHere}
                  others={locations.filter((o) => o.item.id !== current.item.id)}
                  alerts={needsCashier ? { sale: 'Не вибрано, від чийого імені продає' } : {}}
                  extra={{
                    sale: (
                      <>
                        {hasCash(current) && (
                          <FormField id={`member-cashier-${current.item.id}`} label="Продає від імені" error={needsCashier ? 'Без цього продавати не вийде: чек підписує КЕП касира' : undefined}>
                            {(fieldProps) => (
                              <Select value={chosen?.value ?? ''} onValueChange={(value) => setHere({ ...rules, cashierId: value })}>
                                <SelectTrigger {...fieldProps} className="w-full">
                                  <SelectValue placeholder="Виберіть касира" />
                                </SelectTrigger>
                                <SelectContent>
                                  {choices.map((c) => (
                                    <SelectItem key={c.value} value={c.value}>
                                      <span className="truncate">{c.label}</span>
                                      {c.detail && <span className="truncate text-muted-foreground max-sm:in-data-[slot=select-trigger]:hidden">· {c.detail}</span>}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </FormField>
                        )}
                        {/* одне на людину в мережі: видно в кожному магазині, де вона продає */}
                        {!solo && rules?.sell && (
                          <div className="flex flex-col gap-2">
                            <Segmented
                              showLabel
                              label="Якщо пристрій не в мережі магазину"
                              options={OUTSIDE}
                              value={draft.outside ?? 'notify'}
                              onChange={(value) => setDraft(({ outside: _outside, ...prev }) => (value === 'notify' ? prev : { ...prev, outside: value }))}
                            />
                            <p className="text-xs text-muted-foreground">{OUTSIDE_TEXT[draft.outside ?? 'notify']} Мережу магазину задає його прив’язаний комп’ютер (налаштування мережі, «Магазини й склади»).</p>
                          </div>
                        )}
                      </>
                    ),
                  }}
                />

                {/* «Залишок у цьому магазині»: кількість чи лише «є / немає» — для всіх, хто тут бачить залишок */}
                {rules && STOCK_HERE_RULES.some((key) => rules[key]) && (
                  <StockHereChoice
                    rules={rules}
                    kind={current.kind}
                    // довірений сам бачить лише «є / немає» — кількості не дасть (якщо її вже дав власник — лишається)
                    qtyLocked={Boolean(mine) && onlyHaveHere(mine.locations[current.item.id]) && rules.stockMode === 'have'}
                    onChange={setHere}
                  />
                )}

                {/* «Забрати доступ» прибрано (рішення власника 2026-12-01): доступ знімають перемикачами розділів */}
                {(copySources.length > 0 || (rules && locations.filter((o) => o.kind === current.kind).length > 1)) && (
                  <div className="flex flex-wrap items-center gap-3">
                    {copySources.length > 0 && (
                      <Select
                        value=""
                        onValueChange={(value) => {
                          const source = copySources.find((x) => x.id === value)
                          if (source) setHere(keepCashier(withoutCashier(source.rules), rules))
                        }}
                      >
                        <SelectTrigger aria-label="Скопіювати правила з…" className="w-full sm:w-52">
                          <SelectValue placeholder="Скопіювати з…" />
                        </SelectTrigger>
                        <SelectContent>
                          {[...new Set(copySources.map((x) => x.group))].map((group) => (
                            <SelectGroup key={group}>
                              <SelectLabel>{group}</SelectLabel>
                              {copySources
                                .filter((x) => x.group === group)
                                .map((x) => (
                                  <SelectItem key={x.id} value={x.id}>
                                    {x.label}
                                  </SelectItem>
                                ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {rules && locations.filter((o) => o.kind === current.kind).length > 1 && (
                      <Button type="button" variant="secondary" className="max-sm:w-full" onClick={applyToAll}>
                        <CopyPlus aria-hidden="true" />
                        Застосувати до всіх {KIND_LABEL[current.kind]}
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}

            {!solo && <h3 className="border-t border-gs-a400 pt-3 text-sm font-semibold">Для всієї мережі</h3>}
            <Sections
              sections={NETWORK_SECTIONS.map((x) => (x.key === 'settings' && solo ? { ...x, label: 'Налаштування' } : x))}
              values={draft.network}
              canGive={(key) => !mine || (key !== 'members' && Boolean(mine.network[key]))}
              onChange={(next) => setDraft((prev) => ({ ...prev, network: next }))}
            />
          </div>

          <aside className="hidden min-w-0 lg:block">
            <div className="sticky top-0 flex flex-col gap-3">
              <h3 className="flex h-9 items-center text-sm font-medium">Так бачить {member.firstName || name}</h3>
              <MenuPreview network={network} rules={draft} />
            </div>
          </aside>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter split>
        <ConfirmDeleteButton
          icon={UserMinus}
          iconOnly
          look="panelIcon"
          label="Прибрати з мережі"
          title={`Прибрати «${name}» з мережі?`}
          description="Людина втратить доступ і всі свої правила. Пізніше її можна додати знову."
          errorMessage="Не вдалося прибрати. Спробуйте ще раз."
          onDelete={() => removeMember(network.id, member.id)}
          onDeleted={onClose}
        />
        <Button type="button" className="max-sm:flex-1" disabled={saving || !dirty} onClick={onSave}>
          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
          {saving ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </>
  )
}

const HOURS_KINDS = [
  { value: 'network', label: 'Загальний' },
  { value: 'own', label: 'Свій графік' },
  { value: 'any', label: 'Без обмежень' },
]

/**
 * Вкладка «Робочий час» (кожна людина мережі, крім власника): «Загальний / Свій графік / Без обмежень» →
 * «Загальний» — загальний графік коротко; «Свій графік» — редактор днів і часу (ScheduleEditor); «Без обмежень» — пояснення.
 * Поза графіком (± 30 хв) працівник не працює (пристрій блокується, профіль не відкривається). Зберігається кнопкою «Зберегти».
 */
function MemberHoursPanel({ network, name, hours, onChange }) {
  const common = daysOf(network.staffHours)
  return (
    <section className="flex flex-col gap-3" aria-label={`Робочий час: ${name}`}>
      <Segmented
        label={`Графік: ${name}`}
        options={HOURS_KINDS}
        value={hours.kind}
        onChange={(kind) =>
          onChange({ kind, days: kind === 'own' ? (hours.days ?? common ?? presetDays('weekdays', DEFAULT_TIME)) : kind === 'network' ? common : null })
        }
      />
      {hours.kind === 'own' ? (
        <ScheduleEditor id={`member-hours-${network.id}`} label={name} days={hours.days} onChange={(days) => onChange({ kind: 'own', days })} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {hours.kind === 'any'
            ? 'Може працювати будь-коли — загальний графік на нього не діє.'
            : `Як у всіх працівників: ${staffCommonText(network)}. Змінити — «Магазини й склади» → «Робочий час працівників».`}
        </p>
      )}
      <p className="text-xs text-muted-foreground">Поза графіком (із запасом 30 хв) працівник не може працювати: програма блокується, а його профіль не відкривається до початку робочого часу.</p>
    </section>
  )
}

const ROLES_ITEM = '__roles'
const CUSTOM_ITEM = '__custom'

/**
 * Роль (швидкий набір правил) — випадним списком (рішення власника 2026-12-01: «так простіше й красивіше»): «Роль» →
 * поле 40px з назвою ролі, якій точно відповідають правила (інакше «Свої правила»); у списку — ролі, а внизу за лінією —
 * «Налаштування ролей» (те саме вікно ролей, що на «Працівниках»). Роль лише проставляє галочки нижче.
 */
function Presets({ network, kind, current, onPick }) {
  const presets = presetsFor(kind, network)
  const [rolesOpen, setRolesOpen] = useState(false)
  const id = useId()
  const canRoles = canNetwork(network, 'members')
  return (
    <section aria-label="Роль" className="flex flex-col gap-2">
      <label htmlFor={id} className="text-xs font-medium text-gs-900">
        Роль
      </label>
      <Select
        value={current?.key ?? CUSTOM_ITEM}
        onValueChange={(value) => {
          if (value === ROLES_ITEM) return setRolesOpen(true)
          const preset = presets.find((p) => p.key === value)
          if (preset) onPick(preset)
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {!current && (
            <SelectItem value={CUSTOM_ITEM} disabled>
              Свої правила
            </SelectItem>
          )}
          {presets.map((p) => (
            <SelectItem key={p.key} value={p.key}>
              {p.label}
            </SelectItem>
          ))}
          {canRoles && (
            <>
              <SelectSeparator />
              <SelectItem value={ROLES_ITEM}>
                <UserCog aria-hidden="true" />
                Налаштування ролей
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      {canRoles && <RolesDialog network={network} open={rolesOpen} onOpenChange={setRolesOpen} />}
    </section>
  )
}

/**
 * Особистий максимум знижки: «Не більше» → поле 40px із «%» (з sm — 160px), порожньо — без обмежень.
 * Текст поля свій, поки вводять; у правила йде число (1–99,99) або null.
 */
function LimitField({ id, value, onChange }) {
  const [text, setText] = useState(value != null ? String(value).replace('.', ',') : '')
  const n = Number(text.trim().replace(',', '.'))
  const bad = text.trim() !== '' && !(Number.isFinite(n) && n > 0 && n < 100)
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <Label htmlFor={id} className={cn('font-normal text-muted-foreground', bad && 'text-destructive')}>
        Не більше
      </Label>
      <div className="flex flex-col gap-3 sm:w-40">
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
function PlacesPicker({ id, others, value, onChange }) {
  const picked = Array.isArray(value) ? new Set(value) : null
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label="У яких точках"
        options={[
          { value: 'all', label: 'Усі точки' },
          { value: 'some', label: 'Лише вибрані' },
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
                <label htmlFor={boxId} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-gs-a100">
                  <span className="relative flex size-4 shrink-0 items-center justify-center">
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
                      className="peer size-4 cursor-pointer appearance-none rounded-[6px] bg-input outline-none transition-shadow dark:bg-input/30 checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
                    />
                    <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-checked:block" aria-hidden="true" />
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

/**
 * «Залишок у цьому магазині / складі»: кількість чи лише «є / немає» (lib/rules stockMode). З правилами обліку (прихід, списання,
 * інвентаризація, переміщення) — завжди кількість: без неї їх не зробити.
 */
function StockHereChoice({ rules, kind, qtyLocked, onChange }) {
  const exact = STOCK_EXACT_RULES.some((key) => rules[key])
  const value = !exact && rules.stockMode === 'have' ? 'have' : 'qty'
  const note = exact
    ? 'Працює з обліком (прихід, списання, інвентаризація чи переміщення) — тому бачить точну кількість.'
    : value === 'have'
      ? 'Бачить лише, чи є товар — у касі, «Товарах» і на будь-якому пристрої. Скільки саме, програма йому не передає.'
      : 'Бачить, скільки товару є.'
  return (
    <div className="surface flex flex-col gap-2 rounded-xl p-3">
      <Segmented
        showLabel
        label={kind === 'stores' ? 'Залишок у цьому магазині' : 'Залишок на цьому складі'}
        options={HERE_SIGHTS}
        value={value}
        disabled={exact || qtyLocked}
        onChange={(sight) => {
          const { stockMode: _mode, ...rest } = rules
          onChange(sight === 'have' ? { ...rest, stockMode: 'have' } : rest)
        }}
      />
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

/** Підпис увімкненого розділу: «продаж, повернення, знижка до 10 %» (до трьох, далі — «ще N»). */
function summaryOf(section, values) {
  const on = section.rules.filter((key) => values[key]).map((key) => (key === 'discount' && values.discountLimit ? `знижка до ${String(values.discountLimit).replace('.', ',')} %` : key === 'stockOthers' && values.stockOthersMode === 'have' ? 'є чи немає в інших' : RULE_SHORT[key]))
  const text = on.length > 4 ? `${on.slice(0, 3).join(', ')} і ще ${on.length - 3}` : on.join(', ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

/**
 * Розділи правил групами («Продаж», «Товар»…): рядок — значок, назва й що саме дозволено, «Детально» (окремі правила) і перемикач.
 * Чого не можна дати (довірений сам не має) — не показуємо; якщо в людини воно є — видно, але не змінити. extra — поля всередині
 * розділу, alerts — червоний підпис.
 */
export function Sections({ sections, values, canGive, onChange, others = [], extra = {}, alerts = {} }) {
  const shown = sections.filter((x) => x.rules.some((key) => canGive(key) || values[key]))
  return byGroup(shown).map(({ group, sections: list }) => (
    <section key={group} aria-label={group} className="flex flex-col gap-1">
      <h4 className="text-xs font-medium text-gs-900">{group}</h4>
      <ul className="flex flex-col divide-y">
        {list.map((section) => (
          <SectionRow key={section.key} section={section} values={values} canGive={canGive} onChange={onChange} others={others} extra={extra[section.key]} alert={alerts[section.key]} />
        ))}
      </ul>
    </section>
  ))
}

function SectionRow({ section, values, canGive, onChange, others, extra, alert }) {
  const id = useId()
  const [open, setOpen] = useState(false)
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
    <li className="flex flex-col">
      <div className="flex min-h-12 items-center gap-3 py-1.5">
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', !on && 'text-muted-foreground')} />
        <label htmlFor={`${id}-on`} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5">
          <span className={cn('truncate text-sm', on ? 'font-medium' : 'text-muted-foreground')}>{section.label}</span>
          {on && (alert ? <span className="text-xs text-destructive">{alert}</span> : <span className="truncate text-xs text-muted-foreground">{summaryOf(section, values)}</span>)}
        </label>
        {more && (
          <Button type="button" variant="secondary" size="sm" aria-expanded={open} aria-controls={`${id}-rules`} aria-label={`${section.label}: детально`} onClick={() => setOpen((v) => !v)}>
            <span className="max-sm:hidden">Детально</span>
            <ChevronRight aria-hidden="true" className={cn('transition-transform', open && 'rotate-90')} />
          </Button>
        )}
        <Switch id={`${id}-on`} aria-label={section.label} checked={on} disabled={givable.length === 0} onCheckedChange={toggle} />
      </div>
      {more && open && (
        <div id={`${id}-rules`} className="flex flex-col gap-3 pt-1 pb-3 pl-7">
          {extra}
          <ul className="flex flex-col divide-y">
            {rules.map((rule) => {
              const ruleId = `${id}-${rule.key}`
              const active = Boolean(values[rule.key])
              return (
                <li key={rule.key} className="flex flex-col gap-3 py-1">
                  {rule.places ? (
                    <Segmented
                      showLabel
                      label="Залишки в інших точках"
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
                    <div className="flex min-h-9 items-center justify-between gap-3">
                      <Label htmlFor={ruleId} className="min-w-0 cursor-pointer font-normal">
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
