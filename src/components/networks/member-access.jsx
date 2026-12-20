import { useId, useState } from 'react'
import { ChevronRight, Clock, CopyPlus, Eye, Network, RotateCcw, Settings, Store, Warehouse } from 'lucide-react'

import { ChoiceCards } from '@/components/choice-cards'
import { ListBox, ListRow, NoteRow, SwitchRow } from '@/components/list-box'
import { LimitField, PlacesPicker, SECTION_ICONS, SIGHTS, summaryOf } from '@/components/networks/rule-parts'
import { MenuPreview } from '@/components/networks/menu-preview'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { normalizePermissions, soloOf, updateMemberPermissions } from '@/lib/networks'
import { pluralWord } from '@/lib/plural'
import { NETWORK_SECTIONS, presetRules, presetsFor, ruleKeysFor, sectionRules, sectionsFor } from '@/lib/rules'
import { cn } from '@/lib/utils'

/*
 * ДОСТУП ПРАЦІВНИКА В ПАНЕЛІ — варіант 1 «Роль + розділи», роль не обов’язкова (власник 2026-12-20: «нравится 1 вариант но сделай чтобы
 * роль и правила или только правила которые нужно роль не обязательная»). Замість вікна «Доступ» — підсторінки панелі «Працівники»:
 *   картка → «Де працює й ким»: рядок на кожну точку («Продавець · 2 свої правила» / «Без ролі» / «Немає доступу») і «Уся мережа»;
 *   точка → «Роль» (першим — «Без ролі», останнім — «Немає доступу») і розділи «Каса · Знижки · Чеки…» рядками зі станом;
 *   розділ → перемикачі; не як у ролі — «своє» синім, «Як у ролі» повертає; «Зберегти» внизу праворуч.
 * Роль у точці зберігається (lib/rules normalizeRules: role + own) — змінили роль, змінилось у всіх, крім «свого».
 * Довірений дає лише те, що має сам (lib/rules grantedRules; так само вирішує сервер).
 */

const NO_ROLE = '__norole'
const NO_ACCESS = '__none'
const OWN_FORMS = ['своє правило', 'свої правила', 'своїх правил']

/** Точки мережі: [{ item, kind }]. */
export const placesOf = (network) => [...network.stores.map((item) => ({ item, kind: 'stores' })), ...network.warehouses.map((item) => ({ item, kind: 'warehouses' }))]

/** Підрозділи точки з назвою «Налаштування магазину / складу». */
const sectionsAt = (network, kind) =>
  sectionsFor(kind).map((x) => (x.key === 'place' ? { ...x, label: soloOf(network) ? 'Назва й адреса' : kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу' } : x))

const roleOf = (network, kind, key) => (key ? (presetsFor(kind, network).find((r) => r.key === key) ?? null) : null)
const ownCount = (rules) => Object.keys(rules?.own ?? {}).length

/** Підпис точки в картці: «Продавець · 2 свої правила» / «Без ролі» / «Немає доступу». */
export function placeLine(network, kind, rules) {
  if (!rules) return 'Немає доступу'
  const role = roleOf(network, kind, rules.role)
  const n = ownCount(rules)
  if (!role) return ruleKeysFor(kind).some((k) => rules[k]) ? 'Без ролі · свої правила' : 'Без ролі · нічого не ввімкнено'
  return n ? `${role.label} · ${n} ${pluralWord(n, OWN_FORMS)}` : role.label
}

/** Правила розділу, яких «своє» (не як у ролі). */
const ownIn = (section, rules) => section.rules.filter((k) => rules?.own && k in rules.own)

/** Нові правила точки → own щодо ролі (лише різниця). */
function withOwn(network, kind, next) {
  const role = roleOf(network, kind, next.role)
  if (!role) return next
  const base = presetRules(role, kind)
  const own = {}
  for (const key of ruleKeysFor(kind)) if (Boolean(next[key]) !== Boolean(base[key])) own[key] = Boolean(next[key])
  const { own: _old, ...rest } = next
  return Object.keys(own).length ? { ...rest, own } : rest
}

/**
 * Шлях у назві панелі: «Мельник О. › Магазин на Соборній › Каса» — кожен крок, крім останнього, натискається.
 * На телефоні — як шлях на сторінках сайту (components/breadcrumbs): дрібний шрифт, один рядок, довгі кроки скорочуються «…»
 * (власник 2026-12-20: «на телефоне путь очень большой сделай меньше в стиле сайта шрифт»).
 */
export function AccessTitle({ steps }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 max-sm:flex-nowrap max-sm:text-sm max-sm:font-medium max-sm:tracking-normal">
      {/* «›» — разом із кроком після нього: переноситься «› Каса», а не самотня стрілка в кінці рядка */}
      {steps.map((step, i) => (
        <span key={step.label} className={cn('flex min-w-0 items-center gap-x-2', i === steps.length - 1 ? 'max-sm:shrink-0 max-sm:max-w-[60%]' : 'max-sm:shrink')}>
          {i > 0 && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          {i < steps.length - 1 ? (
            <button type="button" className="min-w-0 truncate text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground" onClick={step.onClick}>
              {step.label}
            </button>
          ) : (
            <span className="min-w-0 break-words max-sm:truncate max-sm:text-gs-1000">{step.label}</span>
          )}
        </span>
      ))}
    </span>
  )
}

/** Назва підсторінки (для шляху): точка, розділ, «Уся мережа», «Так бачить». */
export function subLabel(network, sub, firstName) {
  if (!sub) return []
  if (sub.preview) return [`Так бачить ${firstName}`]
  if (sub.network) return ['Уся мережа']
  const place = placesOf(network).find((p) => p.item.id === sub.place)
  if (!place) return []
  const section = sub.section ? sectionsAt(network, place.kind).find((s) => s.key === sub.section) : null
  return [place.item.name, ...(section ? [section.label] : [])]
}

/** «Де працює й ким» у картці: точки й «Уся мережа» рядками зі станом, далі — «Так бачить …». */
export function AccessRows({ network, rules, firstName, onOpen }) {
  const solo = soloOf(network)
  const netOn = NETWORK_SECTIONS.filter((s) => s.rules.some((k) => rules.network[k])).map((s) => s.label)
  return (
    <>
      <section aria-label="Де працює й ким" className="flex flex-col gap-3">
        <h3 className="text-small font-medium text-muted-foreground">{solo ? 'Що може' : 'Де працює й ким'}</h3>
        <ListBox>
          {placesOf(network).map(({ item, kind }) => (
            <ListRow
              key={item.id}
              as="button"
              icon={kind === 'stores' ? Store : Warehouse}
              title={item.name}
              description={<span className={cn(ownCount(rules.locations[item.id]) > 0 && 'text-gs-blue')}>{placeLine(network, kind, rules.locations[item.id])}</span>}
              end={<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              onClick={() => onOpen({ place: item.id })}
            />
          ))}
          <ListRow
            as="button"
            icon={Network}
            title={solo ? 'Загальне' : 'Уся мережа'}
            description={netOn.length ? netOn.join(', ') : 'Нічого'}
            end={<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            onClick={() => onOpen({ network: true })}
          />
          <ListRow
            as="button"
            icon={Eye}
            title={`Так бачить ${firstName}`}
            description="Меню з цими правилами"
            end={<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            onClick={() => onOpen({ preview: true })}
          />
        </ListBox>
      </section>
    </>
  )
}

/**
 * Підсторінка доступу в панелі. sub: { place } | { place, section } | { network: true } | { preview: true }.
 * editable — чи може поточна людина змінювати (власник; довірений — не себе й не іншого довіреного). formId — форма розділу
 * («Зберегти» в нижній панелі SidePanel). onOpen — перейти на іншу підсторінку (null — картка).
 */
export function AccessPage({ network, member, mine, sub, editable, formId, onOpen, onError }) {
  const rules = normalizePermissions(network.memberPermissions?.[member.id], network)
  const save = async (next) => {
    onError?.('')
    try {
      await updateMemberPermissions(network.id, member.id, next)
      return true
    } catch (err) {
      onError?.(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      return false
    }
  }
  const saveLocation = (id, location) => {
    const locations = { ...rules.locations }
    if (location) locations[id] = location
    else delete locations[id]
    return save({ ...rules, locations })
  }

  if (sub.preview) return <MenuPreview network={network} rules={rules} />
  if (sub.network) return <NetworkPage key="network" network={network} rules={rules} mine={mine} editable={editable} formId={formId} onSave={async (n) => (await save({ ...rules, network: n })) && onOpen(null)} />
  const place = placesOf(network).find((p) => p.item.id === sub.place)
  if (!place) return null
  const here = rules.locations[place.item.id] ?? null
  const canGive = (key) => editable && (!mine || Boolean(mine.locations[place.item.id]?.[key]))
  if (sub.section) {
    const section = sectionsAt(network, place.kind).find((s) => s.key === sub.section)
    if (!section || !here) return null
    return (
      <SectionPage
        key={`${place.item.id}-${section.key}`}
        network={network}
        place={place}
        section={section}
        rules={here}
        canGive={canGive}
        formId={formId}
        firstName={member.firstName}
        onSave={async (next) => (await saveLocation(place.item.id, next)) && onOpen({ place: place.item.id })}
      />
    )
  }
  return (
    <PlacePage
      network={network}
      place={place}
      rules={here}
      editable={editable}
      canGive={canGive}
      firstName={member.firstName}
      onSection={(key) => onOpen({ place: place.item.id, section: key })}
      onSave={(next) => saveLocation(place.item.id, next)}
      onAll={() => {
        const locations = { ...rules.locations }
        for (const other of placesOf(network).filter((p) => p.kind === place.kind && p.item.id !== place.item.id)) {
          const { cashierId: _c, until: _u, keep: _k, ...same } = here
          locations[other.item.id] = { ...same, ...(locations[other.item.id]?.cashierId ? { cashierId: locations[other.item.id].cashierId } : {}) }
        }
        return save({ ...rules, locations })
      }}
    />
  )
}

/** Точка: роль (не обов’язкова) і розділи рядками зі станом. */
function PlacePage({ network, place, rules, editable, canGive, firstName, onSection, onSave, onAll }) {
  const id = useId()
  const { kind } = place
  const roles = presetsFor(kind, network)
  const role = roleOf(network, kind, rules?.role)
  const [busy, setBusy] = useState(false)
  const value = !rules ? NO_ACCESS : role ? role.key : NO_ROLE
  const pick = async (next) => {
    if (next === value) return
    setBusy(true)
    const keepPlace = rules?.cashierId ? { cashierId: rules.cashierId } : {}
    let location = null
    if (next === NO_ROLE) {
      // без ролі — лишається все, що людина могла
      const { role: _r, own: _o, ...flags } = rules ?? {}
      location = { ...flags, role: null }
    } else if (next !== NO_ACCESS) {
      const picked = roles.find((r) => r.key === next)
      const base = presetRules(picked, kind)
      // роль на роль — «своє» лишається; з «Без ролі» — своїм стає лише те, що людина могла понад роль
      const own = role ? { ...(rules.own ?? {}) } : Object.fromEntries(ruleKeysFor(kind).filter((k) => rules?.[k] && !base[k]).map((k) => [k, true]))
      const flags = { ...base }
      for (const [k, on] of Object.entries(own)) if (on) flags[k] = true; else delete flags[k]
      location = { ...flags, role: picked.key, ...(Object.keys(own).length ? { own } : {}), ...keepPlace }
      if (rules?.discountLimit && flags.discount) location.discountLimit = rules.discountLimit
      if (rules?.stockOthers && flags.stockOthers) Object.assign(location, rules.stockOthersIds ? { stockOthersIds: rules.stockOthersIds } : {}, rules.stockOthersMode ? { stockOthersMode: rules.stockOthersMode } : {})
    }
    await onSave(location ? withOwn(network, kind, location) : null)
    setBusy(false)
  }
  const sameKind = placesOf(network).filter((p) => p.kind === kind)
  return (
    <>
      {rules?.until && (
        <NoteRow icon={Clock}>
          <span className="flex flex-wrap items-center justify-between gap-3">
            Тимчасовий доступ — до кінця дня
            {editable && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  const { until: _until, keep: _keep, ...rest } = rules
                  onSave(rest)
                }}
              >
                Лишити назавжди
              </Button>
            )}
          </span>
        </NoteRow>
      )}
      <section aria-label="Роль" className="flex flex-col gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          Роль
        </label>
        <Select value={value} onValueChange={pick} disabled={!editable || busy}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={NO_ROLE}>Без ролі — лише свої правила</SelectItem>
            {roles.map((r) => (
              <SelectItem key={r.key} value={r.key}>
                {r.label}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value={NO_ACCESS}>Немає доступу</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {!rules
            ? `${firstName || 'Людина'} цієї точки не бачить.`
            : role
              ? 'Роль вмикає правила. Змінити щось лише цій людині — у розділі нижче, сама роль від цього не зміниться.'
              : `Роль не обов’язкова: ${firstName || 'людина'} може лише те, що ввімкнено в розділах нижче.`}
        </p>
      </section>
      {rules && (
        <ListBox>
          {sectionsAt(network, kind)
            .filter((s) => s.rules.some((k) => canGive(k) || rules[k]))
            .map((section) => {
              const Icon = SECTION_ICONS[section.key] ?? Settings
              const own = ownIn(section, rules)
              const text = summaryOf(section, rules)
              return (
                <ListRow
                  key={section.key}
                  as="button"
                  icon={Icon}
                  title={section.label}
                  description={
                    <span className={cn(own.length > 0 && 'text-gs-blue')}>
                      {text ? text : 'Вимкнено'}
                      {own.length > 0 ? ' · своє' : ''}
                    </span>
                  }
                  end={<ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  onClick={() => onSection(section.key)}
                />
              )
            })}
        </ListBox>
      )}
      {editable && rules && sameKind.length > 1 && (
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={onAll}>
            <CopyPlus aria-hidden="true" />
            Так само {kind === 'stores' ? 'в усіх магазинах' : 'на всіх складах'}
          </Button>
        </div>
      )}
    </>
  )
}

/** Розділ точки: перемикачі; не як у ролі — «своє» синім. */
function SectionPage({ network, place, section, rules, canGive, formId, firstName, onSave }) {
  const id = useId()
  const { kind } = place
  const role = roleOf(network, kind, rules.role)
  const base = role ? presetRules(role, kind) : null
  const [values, setValues] = useState(rules)
  const list = sectionRules(section).filter((r) => canGive(r.key) || values[r.key])
  const differs = base ? section.rules.some((k) => Boolean(values[k]) !== Boolean(base[k])) : false
  const set = (key, on) =>
    setValues((prev) => {
      const next = { ...prev }
      if (on) next[key] = true
      else delete next[key]
      if (key === 'stockOthers' && !on) {
        delete next.stockOthersIds
        delete next.stockOthersMode
      }
      if (key === 'discount' && !on) delete next.discountLimit
      return next
    })
  const others = placesOf(network).filter((p) => p.item.id !== place.item.id)
  return (
    <form
      id={formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(withOwn(network, kind, values))
      }}
    >
      <ListBox>
        {list.map((rule) => {
          const on = Boolean(values[rule.key])
          const mine = base && on !== Boolean(base[rule.key])
          const note = base ? (mine ? `своє · у ролі «${role.label}» ${base[rule.key] ? 'увімкнено' : 'вимкнено'}` : 'як у ролі') : null
          return (
            <SwitchRow
              key={rule.key}
              id={`${id}-${rule.key}`}
              label={rule.label}
              description={note ? <span className={cn(mine && 'font-medium text-gs-blue')}>{note}</span> : null}
              checked={on}
              disabled={!canGive(rule.key)}
              onChange={(v) => set(rule.key, v)}
            >
              {rule.limit && on && (
                <div className="pt-2 pb-1">
                  <LimitField
                    id={`${id}-limit`}
                    value={values.discountLimit}
                    onChange={(limit) =>
                      setValues((prev) => {
                        const next = { ...prev }
                        if (limit == null) delete next.discountLimit
                        else next.discountLimit = limit
                        return next
                      })
                    }
                  />
                </div>
              )}
              {rule.places && on && (
                <div className="flex flex-col gap-3 pt-2 pb-1">
                  <ChoiceCards
                    title="Що видно"
                    options={SIGHTS.filter((s) => s.value !== 'no')}
                    value={values.stockOthersMode === 'have' ? 'have' : 'qty'}
                    onChange={(sight) =>
                      setValues((prev) => {
                        const { stockOthersMode: _m, ...rest } = prev
                        return sight === 'have' ? { ...rest, stockOthersMode: 'have' } : rest
                      })
                    }
                  />
                  {others.length > 0 && (
                    <PlacesPicker
                      id={`${id}-places`}
                      others={others}
                      value={values.stockOthersIds}
                      onChange={(ids) =>
                        setValues((prev) => {
                          const next = { ...prev }
                          if (ids == null) delete next.stockOthersIds
                          else next.stockOthersIds = ids
                          return next
                        })
                      }
                    />
                  )}
                </div>
              )}
            </SwitchRow>
          )
        })}
      </ListBox>
      {list.length === 0 && <p className="text-sm text-muted-foreground">Тут немає правил, які ви можете дати.</p>}
      {differs && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setValues((prev) => {
                const next = { ...prev }
                for (const k of section.rules) {
                  if (!canGive(k)) continue
                  if (base[k]) next[k] = true
                  else delete next[k]
                }
                return next
              })
            }
          >
            <RotateCcw aria-hidden="true" />
            Як у ролі
          </Button>
        </div>
      )}
      {!role && <p className="text-xs text-muted-foreground">Без ролі: {firstName || 'людина'} може лише те, що ввімкнено.</p>}
    </form>
  )
}

/** «Уся мережа»: правила на всю мережу групами розділів. */
function NetworkPage({ network, rules, mine, editable, formId, onSave }) {
  const id = useId()
  const [values, setValues] = useState(rules.network)
  const canGive = (key) => editable && (!mine || (key !== 'members' && Boolean(mine.network[key])))
  const sections = NETWORK_SECTIONS.map((s) => ({ ...s, list: sectionRules(s).filter((r) => canGive(r.key) || values[r.key]) })).filter((s) => s.list.length)
  return (
    <form
      id={formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(values)
      }}
    >
      {sections.map((section) => (
        <section key={section.key} aria-label={section.label} className="flex flex-col gap-2">
          <h3 className="text-small font-medium text-muted-foreground">{section.label}</h3>
          <ListBox>
            {section.list.map((rule) => (
              <SwitchRow
                key={rule.key}
                id={`${id}-${rule.key}`}
                label={rule.label}
                checked={Boolean(values[rule.key])}
                disabled={!canGive(rule.key)}
                onChange={(on) =>
                  setValues((prev) => {
                    const next = { ...prev }
                    if (on) next[rule.key] = true
                    else delete next[rule.key]
                    return next
                  })
                }
              />
            ))}
          </ListBox>
        </section>
      ))}
    </form>
  )
}

/** Чи має підсторінка форму («Зберегти» внизу). */
export const subHasForm = (sub) => Boolean(sub && (sub.network || sub.section))
