import { useId, useState } from 'react'
import {
  Boxes, Check, ClipboardList, Clock, Contact, CopyPlus, Eye, History, Loader2, MapPin, Network, Package, Receipt, Settings, Settings2, ShoppingCart, Store, Truck, UserCog, UserMinus, Users, Warehouse,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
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
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Segmented } from '@/components/segmented'
import { FormBox, NoteRow, SettingRow } from '@/components/list-box'
import { SettingsDialog, SettingsLayout } from '@/components/settings-dialog'
import { PAGE } from '@/components/networks/settings-blocks'
import { MenuPreview } from '@/components/networks/menu-preview'
import { RolesDialog } from '@/components/networks/roles-dialog'
import { DEFAULT_TIME, ScheduleEditor } from '@/components/networks/work-hours-section'
import { useAuth } from '@/hooks/use-auth'
import { setMemberStatus } from '@/lib/members'
import { getNetworkPeople, memberHoursAt, normalizePermissions, setMemberHours, soloOf, updateMemberPermissions } from '@/lib/networks'
import { grantedRules, matchingPreset, NETWORK_SECTIONS, onlyHaveHere, presetRules, presetsFor, RULE_SHORT, ruleKeysFor, sectionRules, sectionsFor, STOCK_EXACT_RULES, STOCK_HERE_RULES, workplaceOf } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { hoursSummary, pointHoursOf, presetDays } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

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

const KIND_LABEL = { stores: 'в усіх магазинах', warehouses: 'на всіх складах' }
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
 * Вікно «Доступ» працівника — варіант B (власник 2026-12-10: «обьедени эти кнопки в 1 окно … настройка ролей и действий в каждом
 * магазине может быть разной»; вибрав «вариант Б»). Замість двох вікон («Місце роботи й роль» і «Що бачить і може») — одне, як
 * «Налаштування»: ліворуч магазини й склади мережі (крапка — доступ є), у кожному — своя роль, розділи (увімкнений — одразу з окремими правилами),
 * залишок і робочий час; нижче — «Уся мережа» (Гроші, Керування) і «Так бачить …» (його ліва панель). «Звільнити» — внизу ліворуч.
 * placeId — відкрити одразу на цій точці (необов’язково).
 * Довірений бачить і змінює лише те, що має сам (lib/rules grantedRules; так само вирішує сервер). Робочий час — лише власник.
 */
export function MemberPermissionsDialog({ network, member, open, onOpenChange, staffMember = false, placeId = null }) {
  return (
    <SettingsDialog item={member} open={open} onOpenChange={onOpenChange}>
      {(shown) => <MemberEditor network={network} member={shown} staffMember={staffMember} placeId={placeId} onClose={() => onOpenChange(false)} />}
    </SettingsDialog>
  )
}

const NONE_ITEM = '__none'

function MemberEditor({ network, member, staffMember, placeId, onClose }) {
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
  // робочий час людини змінює лише власник (сервер інших не приймає — server/access.js mergeNetwork)
  const withHours = staffMember && Boolean(network.access?.isOwner)
  const [hoursInitial] = useState(() => (withHours ? memberHoursAt(network, member.id) : null))
  const [hours, setHours] = useState(hoursInitial)
  // старе «Без обмежень» (до 2026-12-04) — збереження прибере його
  const legacyAny = withHours && network.staffAccess?.[member.id]?.hours === 'any'
  const hoursDirty = withHours && (legacyAny || JSON.stringify(hours) !== JSON.stringify(hoursInitial))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const rulesDirty = !sameRules(draft, initial)
  const dirty = rulesDirty || hoursDirty
  const { members } = getNetworkPeople(network)
  const others = members.filter((m) => m.id !== member.id)
  const solo = soloOf(network)
  const name = formatShortName(member)
  const seen = new Set(workplaceOf(network, draft).sees)

  const locations = [
    ...network.stores.map((item) => ({ item, kind: 'stores' })),
    ...network.warehouses.map((item) => ({ item, kind: 'warehouses' })),
  ]
  // відкрити: точка, з якої прийшли → перша з доступом → перша
  const [startTab] = useState(() => (locations.some((l) => l.item.id === placeId) ? placeId : (locations.find((l) => initial.locations[l.item.id]) ?? locations[0])?.item.id ?? 'network'))

  const setLocation = (id, rules, kind) =>
    setDraft((prev) => {
      const next = { ...prev.locations }
      if (rules && hasRules(rules, kind)) next[id] = rules
      else delete next[id]
      return { ...prev, locations: next }
    })

  const onSave = async () => {
    setSaving(true)
    setError('')
    try {
      if (rulesDirty) await updateMemberPermissions(network.id, member.id, draft)
      if (hoursDirty) await setMemberHours(network.id, member.id, hours)
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setSaving(false)
    }
  }

  const placeTab = (current) => {
    const id = current.item.id
    const rules = draft.locations[id] ?? null
    const setHere = (next) => setLocation(id, next, current.kind)
    const sameKind = locations.filter((o) => o.kind === current.kind)
    const copySources = [
      // ця ж людина в інших точках того ж виду
      ...sameKind
        .filter((o) => o.item.id !== id && draft.locations[o.item.id])
        .map((o) => ({ id: `loc:${o.item.id}`, group: 'Інші точки', label: o.item.name, rules: draft.locations[o.item.id] })),
      // інші працівники в цій точці
      ...others
        .map((m) => ({ m, rules: normalizePermissions(network.memberPermissions?.[m.id], network).locations[id] }))
        .filter((x) => x.rules)
        .map(({ m, rules: r }) => ({ id: `member:${m.id}`, group: 'Інші працівники тут', label: formatShortName(m), rules: r })),
    ]
    const applyToAll = () =>
      setDraft((prev) => {
        const next = { ...prev.locations }
        // правила — ті самі; старий «Продає від імені» точки — як був
        for (const o of sameKind) next[o.item.id] = keepCashier(withoutCashier(rules), next[o.item.id])
        return { ...prev, locations: next }
      })
    // з якого магазину видно залишки цього складу (lib/rules workplaceOf: склад свого магазину без обліку)
    const seenFrom = !rules && seen.has(id) ? network.stores.filter((s) => draft.locations[s.id]?.stockOthersIds?.includes(id)).map((s) => s.name) : []
    return (
      <div className={PAGE}>
        {/* «Дозволити на сьогодні» зі сповіщення: доступ сам зникне в кінці дня */}
        {rules?.until && (
          <NoteRow icon={Clock}>
            <span className="flex flex-wrap items-center justify-between gap-3">
              Тимчасовий доступ — до кінця дня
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
            </span>
          </NoteRow>
        )}

        <Presets
          network={network}
          kind={current.kind}
          none={!rules}
          current={rules ? matchingPreset(rules, current.kind, network) : null}
          onPick={(p) => setHere(p ? keepSees(keepCashier(presetRules(p, current.kind), rules), rules) : null)}
          hint={seenFrom.length ? `Бачить залишки цього складу з «${seenFrom.join('», «')}». Роль дасть роботу на складі.` : 'Роль вмикає розділи нижче. Змінили перемикач — стане «Свої правила».'}
        />

        <div className="flex flex-col gap-3">
          <Sections
            key={id}
            sections={sectionsFor(current.kind).map((x) => (x.key === 'place' ? { ...x, label: solo ? 'Назва й адреса' : current.kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу' } : x))}
            values={rules ?? {}}
            canGive={(key) => !mine || Boolean(mine.locations[id]?.[key])}
            onChange={setHere}
            others={locations.filter((o) => o.item.id !== id)}
            alerts={{}}
            extra={{
              // «Продає від імені» прибрано (рішення власника 2026-12-02): від чийого імені — вирішує каса
              sale: current.kind === 'stores' && rules?.sell ? <p className="text-xs text-muted-foreground">Від чийого імені продає — залежить від каси, за якою працює (налаштування магазину → «Каса»).</p> : null,
            }}
          />

          {/* «Залишок у цьому магазині»: кількість чи лише «є / немає» — для всіх, хто тут бачить залишок; лінія — як між групами */}
          {rules && STOCK_HERE_RULES.some((key) => rules[key]) && (
            <div className="border-t border-gs-line pt-3">
              <StockHereChoice
                rules={rules}
                kind={current.kind}
                // довірений сам бачить лише «є / немає» — кількості не дасть (якщо її вже дав власник — лишається)
                qtyLocked={Boolean(mine) && onlyHaveHere(mine.locations[id]) && rules.stockMode === 'have'}
                onChange={setHere}
              />
            </div>
          )}

          {withHours && rules && hours && (
            <div className="border-t border-gs-line pt-3">
              <PlaceHours network={network} name={name} place={current} hours={hours} legacyAny={legacyAny} onChange={setHours} />
            </div>
          )}
        </div>

        {(copySources.length > 0 || (rules && sameKind.length > 1)) && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {copySources.length > 0 && (
              <Select
                value=""
                onValueChange={(value) => {
                  const source = copySources.find((x) => x.id === value)
                  if (source) setHere(keepCashier(withoutCashier(source.rules), rules))
                }}
              >
                <SelectTrigger aria-label="Скопіювати правила з…" className="w-full sm:w-56">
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
            {rules && sameKind.length > 1 && (
              <Button type="button" variant="ghost" className="max-sm:w-full" onClick={applyToAll}>
                <CopyPlus aria-hidden="true" />
                Так само {KIND_LABEL[current.kind]}
              </Button>
            )}
          </div>
        )}
      </div>
    )
  }

  const tabs = [
    ...locations.map((l) => ({
      value: l.item.id,
      group: solo ? undefined : 'Магазини й склади',
      label: l.item.name,
      icon: l.kind === 'stores' ? Store : Warehouse,
      keywords: ['роль', 'каса', 'чеки', 'товари', 'облік', 'робочий час'],
      // крапка — тут є доступ (як «пігулки» раніше)
      badge: draft.locations[l.item.id] ? <span role="img" aria-label="є доступ" className="ml-auto size-1.5 shrink-0 rounded-full bg-gs-green" /> : null,
      content: placeTab(l),
    })),
    {
      value: 'network',
      group: solo ? undefined : 'Мережа',
      label: solo ? 'Загальне' : 'Уся мережа',
      icon: Network,
      keywords: ['постачальники', 'працівники', 'журнал', 'налаштування'],
      content: (
        <div className={PAGE}>
          <div className="flex flex-col gap-3">
            <Sections
              sections={NETWORK_SECTIONS.map((x) => (x.key === 'settings' && solo ? { ...x, label: 'Налаштування' } : x))}
              values={draft.network}
              canGive={(key) => !mine || (key !== 'members' && Boolean(mine.network[key]))}
              onChange={(next) => setDraft((prev) => ({ ...prev, network: next }))}
            />
          </div>
        </div>
      ),
    },
    {
      value: 'preview',
      group: solo ? undefined : 'Мережа',
      label: `Так бачить ${member.firstName || name}`,
      icon: Eye,
      content: (
        <div className={PAGE}>
          <p className="text-sm text-muted-foreground">Меню працівника з тим, що вибрано, ще до збереження.</p>
          <MenuPreview network={network} rules={draft} />
        </div>
      ),
    },
  ]

  return (
    <SettingsLayout
      titlePrefix={`${name} — доступ: `}
      place={{ icon: Contact, name, sub: 'Доступ працівника' }}
      tabs={tabs}
      defaultTab={startTab}
      search={false}
      // те саме, що «⋯ → Звільнити» в панелі: людей прибирає лише сервер (server/members.js)
      bottomAction={
        <ConfirmDeleteButton
          look="panel"
          icon={UserMinus}
          label="Звільнити"
          title={`Звільнити ${name}?`}
          description={
            member.staffOf === network.id
              ? `Акаунт ${name} буде видалено: увійти в EBox більше не вийде. Ім’я в чеках і журналі лишається. Повернути — новим посиланням.`
              : `${name} більше не бачитиме цієї мережі. Ім’я в чеках і журналі лишається. Повернути — новим посиланням.`
          }
          errorMessage="Не вдалося звільнити. Спробуйте ще раз."
          confirmLabel="Звільнити"
          busyLabel="Звільняємо…"
          onDelete={() => setMemberStatus(network.id, member.id, 'fired')}
          onDeleted={onClose}
        />
      }
      footer={
        <DialogFooter>
          {error && (
            <p role="alert" className="text-sm text-destructive sm:me-auto">
              {error}
            </p>
          )}
          <Button type="button" className="max-sm:flex-1" disabled={saving || !dirty} onClick={onSave}>
            {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
            {saving ? 'Зберігаємо…' : 'Зберегти'}
          </Button>
        </DialogFooter>
      }
    />
  )
}

/** Роль змінили — «бачить залишки складу свого магазину» (місце роботи, lib/rules workplaceRules) лишається. */
function keepSees(next, rules) {
  if (!next || next.stockOthers || !rules?.stockOthers || !Array.isArray(rules.stockOthersIds)) return next
  return { ...next, stockOthers: true, stockOthersIds: rules.stockOthersIds }
}

/**
 * Робочий час у цій точці (рішення власника 2026-12-04: «завжди як у магазину, якщо вручну не вказано; час людини налаштовується на
 * кожному магазині окремо»): «Як у магазину» (його графік коротко) / «Свій графік» → дні й час нижче. hours — { [точка]: days } лише свої.
 * Поза графіком (± 30 хв) працівник не працює (пристрій блокується, профіль не відкривається). Зберігається кнопкою «Зберегти».
 */
function PlaceHours({ network, name, place, hours, legacyAny, onChange }) {
  const { item, kind } = place
  const point = pointHoursOf(network, item).days
  const own = hours[item.id]
  const as = kind === 'stores' ? 'Як у магазину' : 'Як у складу'
  const set = (days) => {
    const next = { ...hours }
    if (days) next[item.id] = days
    else delete next[item.id]
    onChange(next)
  }
  return (
    <FormBox>
      <SettingRow
        label="Робочий час"
        hint={
          legacyAny
            ? `Зараз ${name} може працювати будь-коли (старе налаштування). Збережіть — і діятиме графік.`
            : own
              ? 'Поза графіком (із запасом 30 хв) програма блокується.'
              : `${as}: ${point ? hoursSummary(point) : 'цілодобово'}`
        }
        control={
          <Segmented
            label={`Робочий час: ${name}, ${item.name}`}
            options={[
              { value: 'point', label: as },
              { value: 'own', label: 'Свій графік' },
            ]}
            value={own ? 'own' : 'point'}
            onChange={(v) => set(v === 'own' ? (point ?? presetDays('weekdays', DEFAULT_TIME)) : null)}
          />
        }
      />
      {own && <ScheduleEditor id={`member-hours-${item.id}`} label={`${name}, ${item.name}`} days={own} onChange={set} />}
    </FormBox>
  )
}

const ROLES_ITEM = '__roles'
const CUSTOM_ITEM = '__custom'

/**
 * Роль (швидкий набір правил) — випадним списком (рішення власника 2026-12-01: «так простіше й красивіше»): «Роль» →
 * поле 40px з назвою ролі, якій точно відповідають правила (інакше «Свої правила»); у списку — ролі, а внизу за лінією —
 * «Налаштування ролей» (те саме вікно ролей, що на «Працівниках»). Роль лише проставляє галочки нижче.
 */
function Presets({ network, kind, current, none = false, hint, onPick }) {
  const presets = presetsFor(kind, network)
  const [rolesOpen, setRolesOpen] = useState(false)
  const id = useId()
  // шаблони ролей змінює лише власник (server/access.js NETWORK_FIELDS — аудит 2026-12-04)
  const canRoles = Boolean(network?.access?.isOwner)
  return (
    // назва над полем, пояснення під ним (CLAUDE.md, правило 5); «Без доступу» — точку прибрати (рішення 2026-12-10, вікно «Доступ»)
    <section aria-label="Роль" className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {kind === 'stores' ? 'Роль у цьому магазині' : 'Роль на цьому складі'}
      </label>
      <Select
        value={none ? NONE_ITEM : (current?.key ?? CUSTOM_ITEM)}
        onValueChange={(value) => {
          if (value === ROLES_ITEM) return setRolesOpen(true)
          if (value === NONE_ITEM) return onPick(null)
          const preset = presets.find((p) => p.key === value)
          if (preset) onPick(preset)
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {!current && !none && (
            <SelectItem value={CUSTOM_ITEM} disabled>
              Свої правила
            </SelectItem>
          )}
          {presets.map((p) => (
            <SelectItem key={p.key} value={p.key}>
              {p.label}
            </SelectItem>
          ))}
          <SelectItem value={NONE_ITEM}>Без доступу</SelectItem>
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
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {canRoles && <RolesDialog network={network} open={rolesOpen} onOpenChange={setRolesOpen} />}
    </section>
  )
}

/**
 * Особистий максимум знижки: «Не більше» над полем 40px із «%» (з sm — 160px), порожньо — без обмежень (назва над полем — 2026-12-09).
 * Текст поля свій, поки вводять; у правила йде число (1–99,99) або null.
 */
function LimitField({ id, value, onChange }) {
  const [text, setText] = useState(value != null ? String(value).replace('.', ',') : '')
  const n = Number(text.trim().replace(',', '.'))
  const bad = text.trim() !== '' && !(Number.isFinite(n) && n > 0 && n < 100)
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className={cn(bad && 'text-destructive')}>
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
                <label htmlFor={boxId} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-gs-a100">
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
    // без своєї картки — по тому ж краю, що й інші перемикачі вікна (власник 2026-12-10)
    <div className="flex flex-col gap-2">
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
 * Розділи правил групами («Продаж», «Товар»…): рядок — значок, назва й перемикач; увімкнений — одразу під ним окремі правила.
 * Чого не можна дати (довірений сам не має) — не показуємо; якщо в людини воно є — видно, але не змінити. extra — поля всередині
 * розділу, alerts — червоний підпис.
 * Розділювачі (власник 2026-12-10: «все сливается … разделителями сделай»): суцільна лінія між розділами й між групами, назва групи —
 * як назва розділу сторінки (18/600); від лінії до вмісту — 12px з обох боків.
 */
export function Sections({ sections, values, canGive, onChange, others = [], extra = {}, alerts = {} }) {
  const shown = sections.filter((x) => x.rules.some((key) => canGive(key) || values[key]))
  return byGroup(shown).map(({ group, sections: list }, index) => (
    <section key={group} aria-label={group} className={cn('flex flex-col gap-3', index > 0 && 'border-t border-gs-line pt-3')}>
      <h4 className="text-lg leading-6 font-semibold">{group}</h4>
      <ul className="flex flex-col divide-y divide-gs-line">
        {list.map((section) => (
          <SectionRow key={section.key} section={section} values={values} canGive={canGive} onChange={onChange} others={others} extra={extra[section.key]} alert={alerts[section.key]} />
        ))}
      </ul>
    </section>
  ))
}

function SectionRow({ section, values, canGive, onChange, others, extra, alert }) {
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
          {on && (alert ? <span className="text-xs text-destructive">{alert}</span> : !more && <span className="truncate text-xs text-muted-foreground">{summaryOf(section, values)}</span>)}
        </label>
        <Switch id={`${id}-on`} aria-label={section.label} checked={on} disabled={givable.length === 0} onCheckedChange={toggle} />
      </div>
      {/* окремі правила — одразу під увімкненим розділом, поки він увімкнений (власник 2026-12-10: «когда включается параметр оно
          само разворачивается … кнопку детально удали») */}
      {more && (
        <div id={`${id}-rules`} className="flex flex-col gap-3 pt-3">
          {extra}
          <ul className="flex flex-col gap-3">
            {rules.map((rule) => {
              const ruleId = `${id}-${rule.key}`
              const active = Boolean(values[rule.key])
              return (
                <li key={rule.key} className="flex flex-col gap-3">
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
