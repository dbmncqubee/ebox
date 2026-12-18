import { useId, useMemo, useState } from 'react'
import { AlertCircle, BadgePercent, Folder, Gift, Loader2, Package, Plus, Tag, Trash2, UserRound, X } from 'lucide-react'
import { Link } from 'react-router-dom'

import { AddonField, AddonInput, AddonSelect } from '@/components/addon-field'
import { EmptyState } from '@/components/empty-state'
import { FIELD_BUTTON } from '@/components/field-button'
import { FormField } from '@/components/form-field'
import { FieldPair, FormBox, ListBox, ListRow, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'
import { SearchBox } from '@/components/search-box'
import { Segmented } from '@/components/segmented'
import { ChoiceCards } from '@/components/choice-cards'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCustomers } from '@/hooks/use-customers'
import { useNetworkProducts } from '@/hooks/use-products'
import { bonusProgramOf } from '@/lib/bonuses'
import { groupsOf, groupTree, kyivDay, normalizeRule, policyOf, promosOf } from '@/lib/discounts'
import { savePolicy, saveGroup } from '@/lib/product-groups'
import { productMatcher } from '@/lib/product-search'
import { updateProduct } from '@/lib/products'
import { customersPath, peoplePath } from '@/lib/routes'
import { workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

const UNITS = [
  { value: 'percent', label: '%' },
  { value: 'amount', label: '₴ за од.' },
]
// скільки може знизити продавець — одна відповідь замість двох перемикачів і поля
const LEVELS = [
  { value: 'off', label: 'Не можна', description: 'Продавець не дає знижку на касі' },
  { value: 'limit', label: 'До межі', description: 'Не більше за межу нижче — відсоток чи сума' },
  { value: 'free', label: 'Без меж', description: 'Будь-яку знижку на позицію чека' },
]
// виняток — ті самі плитки й слова, що й загальне правило (власник 2026-12-18, варіант А: «один вибір — одні плитки й слова»)
const EXCEPTION_LEVELS = [
  { value: 'off', label: 'Не можна', description: 'Продавець не знизить ціну. Акція й знижка покупця діють' },
  { value: 'limit', label: 'До межі', description: 'Своя межа замість загальної — відсоток чи сума' },
  { value: 'free', label: 'Без меж', description: 'Будь-яку знижку, навіть більшу за загальну межу' },
]
const num = (v) => String(v).replace('.', ',')
const toNumber = (text) => Number(String(text).trim().replace(/\s/g, '').replace(',', '.'))

/** Правило знижки коротко: «Не можна», «до 5 %», «до 10 ₴ за од.», «без меж» (100 % — виняток «Без меж»). */
export function limitText(rule) {
  const r = normalizeRule(rule)
  if (r.mode === 'off') return 'Не можна'
  if (r.mode === 'percent') return r.value >= 100 ? 'Без меж' : `До ${num(r.value)} %`
  if (r.mode === 'amount') return `До ${num(r.value)} ₴ за од.`
  return 'Як у всіх'
}

/**
 * «Як рахується на касі» (рішення власника 2026-11-30: «логіка знижок заплутана — зроби просто й зрозуміло»): три кроки
 * карточками з номером, як у Square / Poster — 1) сама: акція або знижка покупця (більша з двох), 2) продавець додає свою
 * в межах ліміту, 3) бонусами оплачують частину чека. У кожній — що зараз налаштовано; states={false} — без стану (на сторінці
 * «Знижки й бонуси» стан уже в рядках зведення вгорі, 2026-12-09) — лише як рахується.
 */
export function DiscountFlow({ network, states = true }) {
  const customers = useCustomers()
  const today = kyivDay()
  const promos = promosOf(network).filter((p) => p.on && p.from <= today && today <= p.to)
  const buyers = customers.filter((c) => c.networkId === network.id && Number(c.discount) > 0).length
  const policy = policyOf(network)
  const exceptions = groupsOf(network).filter((g) => g.discount.mode !== 'inherit').length
  const bonus = bonusProgramOf(network)
  const seller = !policy.enabled
    ? 'Не можна'
    : policy.maxPercent != null
      ? `До ${num(policy.maxPercent)} %`
      : policy.maxAmount != null
        ? `До ${num(policy.maxAmount)} ₴ за од.`
        : 'Без меж'
  const steps = [
    {
      icon: BadgePercent,
      title: 'Ставиться сама',
      text: 'Акція або знижка покупця — більша з двох, разом не додаються.',
      state: [promos.length ? `акцій зараз: ${promos.length}` : 'акцій зараз немає', buyers ? `покупців зі знижкою: ${buyers}` : null].filter(Boolean).join(' · '),
      on: promos.length > 0 || buyers > 0,
    },
    {
      icon: UserRound,
      title: 'Додає продавець',
      text: 'Свою знижку понад ту, що стала сама, — у межах ліміту.',
      state: `${seller}${exceptions ? ` · винятків: ${exceptions}` : ''}`,
      on: policy.enabled,
    },
    {
      icon: Gift,
      title: 'Платить бонусами',
      text: 'Частину чека покупець оплачує бонусами: 1 бонус = 1 ₴.',
      state: bonus.enabled ? (bonus.type === 'percent' ? `нараховуємо ${num(bonus.percent)} % з чека` : `${num(bonus.amount)} бонусів за чек`) : 'вимкнено',
      on: bonus.enabled,
    },
  ]
  // три кроки — рядки однієї рамки (будова «Рядки», 2026-12-03): номер → що відбувається й пояснення → стан праворуч
  return (
    <ListBox as="ol">
      {steps.map((s, i) => (
        <li key={s.title} className="flex min-h-15 items-center gap-3 p-3">
          <span aria-hidden="true" className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums', s.on && states ? 'accent-fill text-white' : 'bg-gs-100 text-gs-900')}>
            {i + 1}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">{s.title}</span>
            <span className="text-xs text-muted-foreground">{s.text}</span>
          </span>
          {states && <span className={cn('shrink-0 text-right text-sm font-medium @xl:w-60', s.on ? 'text-gs-green-fg' : 'text-muted-foreground')}>{s.state}</span>}
        </li>
      ))}
    </ListBox>
  )
}

/** Підказка про знижку покупця: де її ставлять (у картці покупця). */
export function CustomerDiscountNote({ network }) {
  return (
    <ListBox>
      <NoteRow icon={UserRound}>
        Постійному покупцю знижку у відсотках ставлять у його картці —{' '}
        <Link to={customersPath(network.id)} className="text-foreground underline underline-offset-2">
          «Покупці»
        </Link>
        . Вона діє сама, щойно продавець вибрав покупця в кошику.
      </NoteRow>
    </ListBox>
  )
}

/**
 * «Знижка від продавця» (рішення власника 2026-11-30, спрощення): одне питання «Скільки може знизити продавець» —
 * сегменти «Не можна / До межі / Без меж» (межа — поле з «% / ₴ за од.») → «Не нижче ціни закупівлі» →
 * «Винятки» — групи й товари зі своєю межею, ВСІ в одному місці (раніше — у вікні групи й у картці товару окремо).
 * Кнопка «Додати виняток» — праворуч від назви розділу. Особиста межа працівника — у «Працівниках» (посилання).
 */
export function NetworkDiscountsTab({ network }) {
  const id = useId()
  const policy = policyOf(network)
  const level = !policy.enabled ? 'off' : policy.maxPercent != null || policy.maxAmount != null ? 'limit' : 'free'
  const [unit, setUnit] = useState(policy.maxAmount != null ? 'amount' : 'percent')
  const [maxText, setMaxText] = useState(num(policy.maxPercent ?? policy.maxAmount ?? 10))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [editing, setEditing] = useState(null) // null | 'new' | { kind, item }

  const save = async (patch) => {
    setBusy(true)
    setError('')
    try {
      await savePolicy(network.id, { ...policy, ...patch })
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  const parseMax = (as = unit) => {
    const n = toNumber(maxText)
    if (!(Number.isFinite(n) && n > 0 && (as === 'amount' || n <= 100))) {
      setFieldError(as === 'amount' ? 'Введіть суму, наприклад: 50' : 'Введіть відсоток від 0,01 до 100')
      return null
    }
    setFieldError('')
    return Math.round(n * 100) / 100
  }
  const limitPatch = (n, as = unit) => (as === 'amount' ? { maxPercent: null, maxAmount: n } : { maxPercent: n, maxAmount: null })
  const setLevel = (next) => {
    if (next === 'off') return save({ enabled: false })
    if (next === 'free') return save({ enabled: true, maxPercent: null, maxAmount: null })
    const n = parseMax()
    if (n != null) save({ enabled: true, ...limitPatch(n) })
  }

  return (
    <div className="flex flex-col gap-3">
      <HeaderAction>
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" />
          Додати виняток
        </Button>
      </HeaderAction>
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FormBox aria-busy={busy || undefined}>
        <FieldPair>
          <SettingRow
            label="Скільки може знизити продавець"
            hint={
              <>
                Для всіх товарів, крім винятків нижче. Кому з працівників можна давати знижку —{' '}
                <Link to={peoplePath(network.id)} className="text-foreground underline underline-offset-2">
                  «Працівники»
                </Link>
                .
              </>
            }
            control={<ChoiceCards label="Скільки може знизити продавець" options={LEVELS} value={level} onChange={setLevel} disabled={busy} />}
          />
          {level === 'limit' && (
            <SettingRow
              label="Межа"
              hint={fieldError || 'На одну позицію чека: відсоток від ціни або сума за одиницю'}
              tone={fieldError ? 'warning' : undefined}
              inline
              control={
                  <AddonField className="w-48">
                    <AddonInput
                      id={`${id}-max`}
                      aria-label="Межа знижки"
                      value={maxText}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={fieldError ? true : undefined}
                      onChange={(event) => setMaxText(event.target.value)}
                      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                      onBlur={() => {
                        const n = parseMax()
                        if (n != null && n !== (policy.maxPercent ?? policy.maxAmount)) save(limitPatch(n))
                      }}
                    />
                    <AddonSelect
                      label="Межа знижки: одиниця"
                      value={unit}
                      onValueChange={(next) => {
                        setUnit(next)
                        const n = parseMax(next)
                        if (n != null) save(limitPatch(n, next))
                      }}
                      options={UNITS}
                    />
                  </AddonField>
              }
            />
          )}
        </FieldPair>
        {policy.enabled && (
          <SwitchRow
            id={`${id}-cost`}
            label="Не нижче ціни закупівлі"
            description="Щоб не продати собі в збиток — діє і для винятків."
            checked={policy.notBelowCost}
            disabled={busy}
            onChange={(notBelowCost) => save({ notBelowCost })}
          />
        )}
      </FormBox>
      <Exceptions network={network} onEdit={setEditing} />
      <ExceptionDialog network={network} state={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

/** Винятки: групи й товари зі своєю межею, рядком — назва, що це, межа праворуч; рядок відкриває вікно. */
function Exceptions({ network, onEdit }) {
  const groups = groupsOf(network)
  const tree = useMemo(() => groupTree(groups), [groups])
  const products = useNetworkProducts(network.id)
  const items = [
    ...tree.filter((g) => g.discount.mode !== 'inherit').map((g) => ({ kind: 'group', item: g, title: g.path ?? g.name, rule: g.discount })),
    ...products.filter((p) => normalizeRule(p.discount).mode !== 'inherit').map((p) => ({ kind: 'product', item: p, title: p.name, rule: normalizeRule(p.discount) })),
  ]
  if (!items.length) {
    return (
      <EmptyState icon={Folder} title="Винятків немає">
        Межа однакова для всіх товарів. Виняток — коли, наприклад, на тютюн знижок не можна, а на сезонний товар можна більше.
      </EmptyState>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Винятки</h3>
      <ListBox as="ul" aria-label="Винятки">
        {items.map((x) => (
          <li key={`${x.kind}:${x.item.id}`}>
            <ListRow
              as="button"
              aria-haspopup="dialog"
              onClick={() => onEdit({ kind: x.kind, item: x.item })}
              icon={x.kind === 'group' ? Folder : Package}
              title={x.title}
              description={x.kind === 'group' ? 'Група з підгрупами' : 'Товар'}
              end={<span className={cn('shrink-0 text-sm font-medium', x.rule.mode === 'off' ? 'text-gs-amber-fg' : 'text-foreground')}>{limitText(x.rule)}</span>}
            />
          </li>
        ))}
      </ListBox>
    </div>
  )
}

function ExceptionDialog({ network, state, onClose }) {
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const s = state ?? shown
  return (
    <Dialog open={Boolean(state)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{s === 'new' || !s ? 'Новий виняток' : s.kind === 'group' ? `Група «${s.item.name}»` : `«${s.item.name}»`}</DialogTitle>
        </DialogHeader>
        {s && <ExceptionForm key={s === 'new' ? 'new' : `${s.kind}:${s.item.id}`} network={network} state={s} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Вікно винятку: (новий) «Група / Товар» → вибір групи зі списку чи товару пошуком → «Знижка від продавця»:
 * плитки «Не можна / До межі / Без меж», як у загальному правилі (межа — поле з «% / ₴ за од.»). Унизу: «Прибрати виняток» (наявний) і «Зберегти».
 */
function ExceptionForm({ network, state, onDone }) {
  const id = useId()
  const isNew = state === 'new'
  const groups = groupsOf(network)
  const tree = useMemo(() => groupTree(groups), [groups])
  const products = useNetworkProducts(network.id)
  const start = isNew ? { mode: 'off', value: 0 } : normalizeRule(state.item.discount)
  const [kind, setKind] = useState(isNew ? (tree.length ? 'group' : 'product') : state.kind)
  const [groupId, setGroupId] = useState(isNew ? '' : state.kind === 'group' ? state.item.id : '')
  const [product, setProduct] = useState(isNew ? null : state.kind === 'product' ? state.item : null)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState(start.mode === 'off' ? 'off' : start.mode === 'percent' && start.value >= 100 ? 'free' : 'limit')
  const [unit, setUnit] = useState(start.mode === 'amount' ? 'amount' : 'percent')
  const [value, setValue] = useState(start.mode === 'percent' && start.value < 100 ? num(start.value) : start.mode === 'amount' ? num(start.value) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const found = useMemo(() => {
    const match = productMatcher(query.trim())
    if (!match) return []
    return products.filter((p) => match(p)).slice(0, 8)
  }, [query, products])

  const write = async (rule) => {
    if (kind === 'group') {
      const g = groups.find((x) => x.id === groupId)
      if (!g) throw new Error('Виберіть групу')
      await saveGroup(network.id, { id: g.id, name: g.name, parentId: g.parentId, discount: rule })
    } else {
      if (!product) throw new Error('Знайдіть і виберіть товар')
      const storeId = workplaceOf(network).storeId
      const p = product
      await updateProduct(p.id, storeId, {
        name: p.name, sku: p.sku, code: p.code, unit: p.unit, purchasePrice: p.purchasePrice, purchaseCurrency: p.purchaseCurrency,
        salePrice: p.salePrice, saleCurrency: p.saleCurrency, vat: p.vat, groupId: p.groupId ?? '', photos: p.photos ?? [], mainPhoto: p.mainPhoto, discount: rule,
      })
    }
  }
  const run = async (rule) => {
    setBusy(true)
    setError('')
    try {
      await write(rule)
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  const submit = (event) => {
    event.preventDefault()
    if (level === 'off') return run({ mode: 'off', value: 0 })
    if (level === 'free') return run({ mode: 'percent', value: 100 })
    const n = toNumber(value)
    if (!(Number.isFinite(n) && n > 0 && (unit === 'amount' || n < 100))) return setError(unit === 'percent' ? 'Введіть відсоток від 0,01 до 99,99' : 'Введіть суму, наприклад: 10')
    run({ mode: unit, value: Math.round(n * 100) / 100 })
  }

  return (
    <>
      <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
        {isNew && (
          <>
            <Segmented
              label="Для чого виняток"
              showLabel
              options={[
                { value: 'group', label: 'Група товарів', icon: Folder },
                { value: 'product', label: 'Окремий товар', icon: Package },
              ]}
              value={kind}
              onChange={setKind}
            />
            {kind === 'group' ? (
              tree.length === 0 ? (
                <p className="text-sm text-muted-foreground">Груп поки немає — їх створюють у «Товарах», кнопка «Групи».</p>
              ) : (
                <FormField id={`${id}-group`} label="Група">
                  {(fieldProps) => (
                    <Select value={groupId} onValueChange={setGroupId}>
                      <SelectTrigger id={fieldProps.id} className="w-full">
                        <SelectValue placeholder="Виберіть групу" />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {tree.map((g) => (
                          <SelectItem key={g.id} value={g.id}>
                            <span className="truncate in-data-[slot=select-trigger]:hidden" style={{ paddingLeft: `${g.depth}rem` }}>
                              {g.name}
                            </span>
                            <span className="hidden truncate in-data-[slot=select-trigger]:inline">{g.path}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>
              )
            ) : product ? (
              <div className="flex items-center gap-3 rounded-md bg-gs-100 py-1 pr-1 pl-3">
                <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{product.name}</span>
                <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label="Вибрати інший товар" onClick={() => setProduct(null)}>
                  <X aria-hidden="true" />
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <SearchBox value={query} onChange={setQuery} placeholder="Назва, артикул чи штрихкод" label="Знайти товар" />
                {found.length > 0 && (
                  <ul className="flex flex-col">
                    {found.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          className="flex min-h-10 w-full items-center gap-2 rounded-ctl px-3 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100"
                          onClick={() => {
                            setProduct(p)
                            setQuery('')
                          }}
                        >
                          <Tag className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{p.name}</span>
                          {p.sku && <span className="text-xs text-muted-foreground">{p.sku}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
        {/* назва → плитки → (межа) → пояснення: одне поле, 8px усередині */}
        <div className="flex flex-col gap-2">
          <ChoiceCards title="Знижка від продавця" options={EXCEPTION_LEVELS} value={level} onChange={setLevel} />
          {level === 'limit' && (
            <AddonField className="w-48">
              <AddonInput aria-label="Не більше" value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" autoComplete="off" placeholder={unit === 'percent' ? '10' : '0,00'} />
              <AddonSelect value={unit} onValueChange={setUnit} label="Одиниця" options={UNITS} />
            </AddonField>
          )}
          {kind === 'group' && <p className="text-xs text-muted-foreground">Діє й на підгрупи, якщо в них немає свого винятку.</p>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      <DialogFooter split>
        {!isNew ? (
          <Button type="button" variant="danger" disabled={busy} onClick={() => run({ mode: 'inherit', value: 0 })}>
            <Trash2 aria-hidden="true" />
            Прибрати виняток
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" form={`${id}-form`} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </>
  )
}
