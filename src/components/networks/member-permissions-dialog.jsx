import { useId, useState } from 'react'
import { Check, ChevronRight, Clock, CopyPlus, Loader2, Network, Store, UserMinus, Warehouse } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Segmented, SEGMENT_ACTIVE, SEGMENT_BAR, SEGMENT_ITEM } from '@/components/segmented'
import { DEFAULT_TIME, ScheduleEditor } from '@/components/networks/work-hours-section'
import { useKepDirectory } from '@/hooks/use-kep'
import {
  getNetworkPeople,
  memberHoursOf,
  normalizePermissions,
  removeMember,
  setMemberHours,
  soloOf,
  updateMemberPermissions,
} from '@/lib/networks'
import { cashierChoices, cashierFor, openRegistrarsOf } from '@/lib/prro'
import { groupsFor, matchingPreset, NETWORK_RULES, presetRules, presetsFor, ruleCount } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { daysOf, hoursSummary, presetDays } from '@/lib/work-hours'
import { cn } from '@/lib/utils'
import { IconBox } from '@/components/list-box'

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

const KIND_LABEL = { stores: 'магазинів', warehouses: 'складів' }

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
        .map(([id, rules]) => [id, rules.until ?? null, Object.keys(withoutCashier(rules)).sort(), rules.cashierId ?? null, rules.discountLimit ?? null, [...(rules.stockOthersIds ?? [])].sort()])
        .sort(([x], [y]) => x.localeCompare(y)),
    })
  return canon(a) === canon(b)
}

/**
 * Вікно «Учасник» (власник або учасник із правилом «Учасники»). Ролей немає — одне вікно на все:
 *   список магазинів і складів галочками (доступ) → у відміченої точки (розгортається) швидкі набори
 *   «Продавець», «Комірник», «Адміністратор», «Бухгалтер» (лише проставляють галочки) → «Продає від
 *   імені» (магазин із касами: чий КЕП підписує його чеки — власника-ФОП чи касира ДПС) → групи правил
 *   (згорнуті: назва → «N з M» → «усе в групі») → «Скопіювати з…» | «Застосувати до всіх …»;
 *   нижче — правила на всю мережу (у магазині без мережі — «Загальні правила»).
 *   Унизу: «Видалити учасника» (іконка ліворуч) і «Зберегти» праворуч.
 * defaultTab: 'network' | id точки | 'stores' / 'warehouses' — що розгорнути одразу.
 * staffMember — працівник власника: ще вкладка «Робочий час» (загальний графік / свій / без обмежень).
 */
export function MemberPermissionsDialog({ network, member, open, onOpenChange, defaultTab, staffMember = false }) {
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
      <DialogContent className="sm:max-w-2xl">
        {shown && (
          <MemberEditor
            key={`${shown.id}:${session}`}
            network={network}
            member={shown}
            defaultTab={defaultTab}
            staffMember={staffMember}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MemberEditor({ network, member, defaultTab, staffMember, onClose }) {
  const [initial] = useState(() => normalizePermissions(network.memberPermissions?.[member.id], network))
  const [draft, setDraft] = useState(initial)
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
  const choices = cashierChoices(network, directory, member.id)
  const { members } = getNetworkPeople(network)
  const others = members.filter((m) => m.id !== member.id)
  const solo = soloOf(network)
  const name = formatShortName(member)

  const locations = [
    ...network.stores.map((item) => ({ item, kind: 'stores' })),
    ...network.warehouses.map((item) => ({ item, kind: 'warehouses' })),
  ]
  const hasCash = (l) => l.kind === 'stores' && choices.length > 0 && openRegistrarsOf(network, l.item.id).length > 0

  // вкладка: точка з defaultTab (id точки або вид) → перша з доступом → перша; 'network' — «Уся мережа»
  const [tab, setTab] = useState(() => {
    if (defaultTab === 'network') return 'network'
    const byKind = defaultTab === 'stores' || defaultTab === 'warehouses' ? locations.filter((l) => l.kind === defaultTab) : []
    const pick =
      locations.find((l) => l.item.id === defaultTab) ??
      byKind.find((l) => initial.locations[l.item.id]) ??
      byKind[0] ??
      locations.find((l) => initial.locations[l.item.id]) ??
      locations[0]
    return pick ? pick.item.id : 'network'
  })
  const current = locations.find((l) => l.item.id === tab)
  const tabs = [
    ...locations.map((l) => ({ value: l.item.id, label: l.item.name, icon: l.kind === 'stores' ? Store : Warehouse, access: Boolean(draft.locations[l.item.id]) })),
    { value: 'network', label: solo ? 'Загальні правила' : 'Уся мережа', icon: Network },
    ...(staffMember ? [{ value: 'hours', label: 'Робочий час', icon: Clock }] : []),
  ]

  const setLocation = (id, rules) =>
    setDraft((prev) => {
      const next = { ...prev.locations }
      if (rules) next[id] = rules
      else delete next[id]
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
      const auto = cashierFor(network, directory, member.id, rules)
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
        <DialogTitle>Учасник «{name}»</DialogTitle>
      </DialogHeader>

      <PermissionTabs label={`Правила учасника «${name}»`} tabs={tabs} value={tab} onChange={setTab} />

      {current &&
        (() => {
          const l = current
          const rules = draft.locations[l.item.id]
          return (
            <LocationPanel
              key={l.item.id}
              kind={l.kind}
              item={l.item}
              rules={rules}
              others={locations.filter((o) => o.item.id !== l.item.id)}
              multi={!solo}
              outside={draft.outside ?? 'notify'}
              onOutside={(value) => setDraft(({ outside: _outside, ...prev }) => (value === 'notify' ? prev : { ...prev, outside: value }))}
              onAccess={(on) => setLocation(l.item.id, on ? {} : undefined)}
              onChange={(next) => setLocation(l.item.id, next)}
              choices={hasCash(l) ? choices : null}
              cashier={hasCash(l) ? cashierFor(network, directory, member.id, rules) : null}
              copySources={[
                // ця ж людина в інших точках того ж виду
                ...locations
                  .filter((o) => o.kind === l.kind && o.item.id !== l.item.id && draft.locations[o.item.id])
                  .map((o) => ({ id: `loc:${o.item.id}`, group: 'Інші точки', label: o.item.name, rules: draft.locations[o.item.id] })),
                // інші учасники в цій точці
                ...others
                  .map((m) => ({ m, rules: normalizePermissions(network.memberPermissions?.[m.id], network).locations[l.item.id] }))
                  .filter((x) => x.rules)
                  .map(({ m, rules: r }) => ({ id: `member:${m.id}`, group: 'Інші учасники тут', label: formatShortName(m), rules: r })),
              ]}
              applyLabel={
                locations.filter((o) => o.kind === l.kind).length > 1 ? `Застосувати до всіх ${KIND_LABEL[l.kind]}` : null
              }
              onApplyToAll={() =>
                setDraft((prev) => {
                  const next = { ...prev.locations }
                  for (const o of locations) {
                    if (o.kind !== l.kind) continue
                    // правила — ті самі; «Продає від імені» — своє в кожного магазину, якщо вже вибране
                    const own = next[o.item.id]?.cashierId ?? (hasCash(o) ? rules?.cashierId : undefined)
                    next[o.item.id] = { ...withoutCashier(rules), ...(own ? { cashierId: own } : {}) }
                  }
                  return { ...prev, locations: next }
                })
              }
            />
          )
        })()}

      {tab === 'network' && (
        <RuleGroup
          title={solo ? 'Загальні правила' : 'Уся мережа'}
          rules={NETWORK_RULES}
          values={draft.network}
          defaultOpen
          onChange={(next) => setDraft((prev) => ({ ...prev, network: next }))}
        />
      )}

      {tab === 'hours' && hours && <MemberHoursPanel network={network} name={name} hours={hours} onChange={setHours} />}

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
          label="Видалити учасника"
          title={`Видалити учасника «${name}»?`}
          description="Користувач втратить доступ і всі свої правила. Пізніше його можна запросити знову."
          errorMessage="Не вдалося видалити учасника. Спробуйте ще раз."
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

/**
 * Вкладка точки: блок (іконка 40px → назва й підсумок → перемикач «Доступ») → з доступом: швидкі набори →
 * «Продає від імені» → групи правил → «Скопіювати з…» | «Застосувати до всіх …». Усе через 16px.
 */
function LocationPanel({
  kind,
  item,
  rules,
  others = [],
  multi = false,
  outside = 'notify',
  onOutside,
  onAccess,
  onChange,
  choices,
  cashier,
  copySources,
  applyLabel,
  onApplyToAll,
}) {
  const id = useId()
  const access = Boolean(rules)
  const Icon = kind === 'stores' ? Store : Warehouse
  const preset = access ? matchingPreset(rules, kind) : null
  const { on, total } = ruleCount(rules, kind)
  const chosen = choices?.find((c) => c.value === cashier)
  // «Каса» без касира — продавати не вийде (чеки підписує КЕП касира)
  const needsCashier = access && Boolean(choices) && Boolean(rules.sell) && !chosen
  const summary = access
    ? [on === 0 ? 'Без правил' : preset ? preset.label : `Правил: ${on} з ${total}`, chosen && `від імені: ${chosen.label}`]
        .filter(Boolean)
        .join(' · ')
    : item.address || 'Без доступу'

  return (
    <div className="flex flex-col gap-2">
      <div className="surface flex min-h-14 items-center gap-2 rounded-[24px] px-5 py-4">
        <IconBox>
          <Icon className="size-4" aria-hidden="true" />
        </IconBox>
        <label htmlFor={`${id}-access`} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1">
          <span className="truncate text-sm font-medium">{item.name}</span>
          <span className="truncate text-xs text-muted-foreground">{summary}</span>
          {needsCashier && <span className="text-xs text-destructive">Не вибрано, від чийого імені продає</span>}
        </label>
        <Switch id={`${id}-access`} aria-label={`Доступ: ${item.name}`} checked={access} onCheckedChange={onAccess} />
      </div>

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
              onChange(rest)
            }}
          >
            Лишити назавжди
          </Button>
        </div>
      )}

      {access && (
        <>
          <Presets kind={kind} current={preset} onPick={(p) => onChange(keepCashier(presetRules(p, kind), rules))} />

          {choices && (
            <FormField
              id={`${id}-cashier`}
              label="Продає від імені"
              error={needsCashier ? 'Без цього продавати не вийде: чек підписує КЕП касира' : undefined}
            >
              {(fieldProps) => (
                <Select value={chosen ? cashier : ''} onValueChange={(value) => onChange({ ...rules, cashierId: value })}>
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
          {multi && kind === 'stores' && rules.sell && (
            <div className="flex flex-col gap-2">
              <Segmented showLabel label="Якщо пристрій не в мережі магазину" options={OUTSIDE} value={outside} onChange={onOutside} />
              <p className="text-xs text-muted-foreground">{OUTSIDE_TEXT[outside]} Мережу магазину задає його прив’язаний комп’ютер («Точки»).</p>
            </div>
          )}

          <div className="flex flex-col gap-2">
            {groupsFor(kind).filter((group) => !group.hidden).map((group) => (
              <RuleGroup key={group.key} title={group.label} rules={group.rules} values={rules} onChange={onChange} others={others} />
            ))}
          </div>

          {(copySources.length > 0 || applyLabel) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              {copySources.length > 0 ? (
                <Select
                  value=""
                  onValueChange={(value) => {
                    const source = copySources.find((s) => s.id === value)
                    if (source) onChange(keepCashier(withoutCashier(source.rules), rules))
                  }}
                >
                  <SelectTrigger aria-label="Скопіювати правила з…" className="w-full sm:w-64">
                    <SelectValue placeholder="Скопіювати з…" />
                  </SelectTrigger>
                  <SelectContent>
                    {[...new Set(copySources.map((s) => s.group))].map((group) => (
                      <SelectGroup key={group}>
                        <SelectLabel>{group}</SelectLabel>
                        {copySources
                          .filter((s) => s.group === group)
                          .map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.label}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span />
              )}
              {applyLabel && (
                <Button type="button" variant="secondary" onClick={onApplyToAll}>
                  <CopyPlus aria-hidden="true" />
                  {applyLabel}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Вкладки вікна «Учасник» — вигляд `Segmented` (смуга `bg-control`, поле 4px, вибрана — тло сторінки): іконка → назва →
 * зелена крапка, якщо в точці є доступ. До трьох — на всю ширину порівну; більше — за вмістом, прокрутка вбік.
 */
const HOURS_KINDS = [
  { value: 'network', label: 'Загальний' },
  { value: 'own', label: 'Свій графік' },
  { value: 'any', label: 'Без обмежень' },
]

/**
 * Вкладка «Робочий час» (лише працівник власника): «Загальний / Свій графік / Без обмежень» →
 * «Загальний» — графік з «Команди» коротко; «Свій графік» — редактор днів і часу (ScheduleEditor); «Без обмежень» — пояснення.
 * Поза графіком (± 30 хв) працівник не працює (пристрій блокується, профіль не відкривається). Зберігається кнопкою «Зберегти».
 */
function MemberHoursPanel({ network, name, hours, onChange }) {
  const common = daysOf(network.staffHours)
  return (
    <section className="flex flex-col gap-2" aria-label={`Робочий час: ${name}`}>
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
            : common
              ? `Як у всіх працівників: ${hoursSummary(common)}. Змінити загальний графік — у вкладці «Команда».`
              : 'Загальний графік не задано — працює без обмежень. Задати його можна у вкладці «Команда».'}
        </p>
      )}
      <p className="text-xs text-muted-foreground">Поза графіком (із запасом 30 хв) працівник не може працювати: програма блокується, а його профіль не відкривається до початку робочого часу.</p>
    </section>
  )
}

function PermissionTabs({ label, tabs, value, onChange }) {
  const stretch = tabs.length <= 3
  return (
    <div className="no-scrollbar -mx-2 shrink-0 overflow-x-auto overflow-y-hidden px-2">
      <div
        role="tablist"
        aria-label={label}
        className={cn(SEGMENT_BAR, stretch ? 'grid w-full' : 'inline-flex min-w-full')}
        style={stretch ? { gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` } : undefined}
      >
        {tabs.map((t) => {
          const Icon = t.icon
          const active = t.value === value
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(t.value)}
              className={cn(SEGMENT_ITEM, active && SEGMENT_ACTIVE, !stretch && 'flex-1')}
            >
              <Icon aria-hidden="true" />
              <span className="truncate">{t.label}</span>
              {t.access && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="є доступ" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Швидкі набори: кнопки 40px (телефон — 2 в ряд, з sm — усі в ряд), через 16px. Набір лише проставляє
 * галочки; набір, якому точно відповідають правила, — підсвічений (з галочкою).
 */
function Presets({ kind, current, onPick }) {
  const presets = presetsFor(kind)
  return (
    <div role="group" aria-label="Швидкий набір правил" className={cn('grid grid-cols-2 gap-2', presets.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
      {presets.map((p) => {
        const active = current?.key === p.key
        return (
          <Button
            key={p.key}
            type="button"
            variant="secondary"
            aria-pressed={active}
            className={cn('min-w-0 px-2', active && 'border-primary bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary dark:border-primary dark:bg-primary/15')}
            onClick={() => onPick(p)}
          >
            {active && <Check aria-hidden="true" />}
            <span className="truncate">{p.label}</span>
          </Button>
        )
      })}
    </div>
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
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
      <Label htmlFor={id} className={cn('font-normal text-muted-foreground', bad && 'text-destructive')}>
        Не більше
      </Label>
      <div className="flex flex-col gap-2 sm:w-40">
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
    <div className="flex flex-col gap-2">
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
        <ul className="flex flex-col gap-1" aria-label="Точки, де видно залишки">
          {others.map((o) => {
            const Icon = o.kind === 'stores' ? Store : Warehouse
            const boxId = `${id}-${o.item.id}`
            return (
              <li key={o.item.id}>
                <label htmlFor={boxId} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-xl px-2 text-sm hover:bg-accent">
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
                      className="peer size-4 cursor-pointer appearance-none rounded-[6px] bg-input outline-none transition-shadow dark:bg-input/30 checked:bg-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
 * Група правил у рамці: шапка від 48px (стрілка й назва — розгорнути → «N з M» → перемикач «усе в
 * групі»); розгорнута — правила рядками від 40px через лінію, перемикач навпроти.
 */
function RuleGroup({ title, rules, values = {}, onChange, defaultOpen = false, others = [] }) {
  const id = useId()
  const [open, setOpen] = useState(defaultOpen)
  const on = rules.filter((r) => values[r.key]).length
  const all = rules.length > 0 && rules.every((r) => values[r.key])
  const set = (key, value) => {
    const next = { ...values }
    if (value) next[key] = true
    else delete next[key]
    // вимкнули «Бачити залишки в інших точках» — вибір точок теж геть
    if (key === 'stockOthers' && !value) delete next.stockOthersIds
    onChange(next)
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col divide-y overflow-hidden surface rounded-[24px]">
      <div className="flex min-h-12 items-center gap-2 py-1 pr-2 pl-1">
        <Button
          type="button"
          variant="bare"
          className="h-10 min-w-0 flex-1 justify-start gap-2 px-3"
          aria-expanded={open}
          aria-controls={`${id}-rules`}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight aria-hidden="true" className={cn('text-muted-foreground transition-transform', open && 'rotate-90')} />
          <h4 id={`${id}-title`} className="truncate text-sm font-semibold">
            {title}
          </h4>
        </Button>
        <span className="text-xs text-muted-foreground tabular-nums">
          {on} з {rules.length}
        </span>
        <Switch
          aria-label={`Усе в групі «${title}»`}
          checked={all}
          onCheckedChange={(value) => {
            const next = { ...values }
            for (const r of rules) {
              if (value) next[r.key] = true
              else delete next[r.key]
            }
            onChange(next)
          }}
        />
      </div>
      {open && (
        <ul id={`${id}-rules`} className="flex flex-col divide-y">
          {rules.map((rule) => {
            const ruleId = `${id}-${rule.key}`
            const on = Boolean(values[rule.key])
            return (
              <li key={rule.key} className="flex flex-col gap-2 p-2">
                <div className="flex min-h-10 items-center justify-between gap-2">
                  <Label htmlFor={ruleId} className="min-w-0 cursor-pointer font-normal">
                    {rule.label}
                  </Label>
                  <Switch id={ruleId} checked={on} onCheckedChange={(value) => set(rule.key, value)} />
                </div>
                {/* «Бачити залишки в інших точках мережі»: у яких саме (нічого окремо — усі) */}
                {rule.places && on && others.length > 0 && (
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
                {rule.limit && on && (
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
      )}
    </section>
  )
}
