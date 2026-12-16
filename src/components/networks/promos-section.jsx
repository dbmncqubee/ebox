import { useMemo, useState, useSyncExternalStore } from 'react'
import { BadgePercent, Loader2, Plus, X } from 'lucide-react'

import { AddonField, AddonInput, AddonSelect } from '@/components/addon-field'
import { Checkbox } from '@/components/checkbox-cell'
import { EmptyState } from '@/components/empty-state'
import { FIELD_BUTTON } from '@/components/field-button'
import { DateField, isoOf, parseIso } from '@/components/date-picker'
import { FormField } from '@/components/form-field'
import { ListBox, ListRow } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'
import { SearchBox } from '@/components/search-box'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useUrlAction } from '@/hooks/use-url-action'
import { cleanPromo, groupPath, groupsOf, groupTree, kyivDay, promosOf } from '@/lib/discounts'
import { savePromos } from '@/lib/product-groups'
import { productMatcher } from '@/lib/product-search'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { cn } from '@/lib/utils'

const UNITS = [
  { value: 'percent', label: '%' },
  { value: 'amount', label: '₴ за од.' },
]
const TARGETS = [
  { value: 'all', label: 'Усі товари' },
  { value: 'groups', label: 'Групи' },
  { value: 'products', label: 'Товари' },
]
const dayFmt = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })
const yearFmt = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', year: 'numeric' })
const dayOf = (iso) => new Date(`${iso}T12:00:00`)
const num = (v) => String(v).replace('.', ',')

/** «1 — 30 листопада», рік — якщо не поточний. */
function periodText(p) {
  const fmt = p.to.slice(0, 4) === String(new Date().getFullYear()) ? dayFmt : yearFmt
  return p.from === p.to ? fmt.format(dayOf(p.from)) : `${dayFmt.format(dayOf(p.from))} — ${fmt.format(dayOf(p.to))}`
}

/** Стан акції сьогодні: діє / буде / завершилась / вимкнено (колір — як у решті програми). */
function stateOf(p, today) {
  if (!p.on) return { text: 'Вимкнено', tone: 'text-muted-foreground' }
  if (today < p.from) return { text: 'Буде', tone: 'text-muted-foreground' }
  if (today > p.to) return { text: 'Завершилась', tone: 'text-muted-foreground' }
  return { text: 'Діє', tone: 'text-gs-green-fg' }
}

// готові акції для порожнього списку: натиснули — вікно «Нова акція» з цими полями (дати — від сьогодні)
const PRESETS = [
  { label: 'Вихідні −10 %', name: 'Вихідні', type: 'percent', value: 10, days: 2 },
  { label: 'Розпродаж на 2 тижні −20 %', name: 'Розпродаж', type: 'percent', value: 20, days: 13 },
  { label: 'Тиждень новинок −50 ₴', name: 'Тиждень новинок', type: 'amount', value: 50, days: 6 },
]
const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Картинка порожніх «Акцій»: два цінники зі знижкою на м’якому колі. */
function TagsArt() {
  return (
    <svg aria-hidden="true" width="168" height="104" viewBox="0 0 168 104" fill="none" className="text-gs-accent-ink">
      <circle cx="84" cy="54" r="46" fill="currentColor" opacity=".14" />
      <g transform="rotate(-10 62 52)">
        <rect x="28" y="30" width="68" height="40" rx="9" className="fill-gs-bg" stroke="currentColor" strokeWidth="2.5" />
        <circle cx="39" cy="50" r="4" fill="currentColor" />
        <text x="47" y="55" fontSize="14" fontWeight="700" fill="currentColor" fontFamily="inherit">
          −10%
        </text>
      </g>
      <g transform="rotate(9 110 52)">
        <rect x="84" y="36" width="54" height="36" rx="9" fill="currentColor" />
        <text x="94" y="60" fontSize="14" fontWeight="700" fill="#fff" fontFamily="inherit">
          −50₴
        </text>
      </g>
      <circle cx="30" cy="22" r="4" fill="currentColor" opacity=".5" />
      <circle cx="146" cy="18" r="3" fill="currentColor" opacity=".6" />
    </svg>
  )
}

/**
 * «Акції» (рішення власника 2026-11-30; сторінка «Знижки й бонуси», правило «Групи товарів і знижки»): автоматична знижка на
 * період — на всі товари, групи (з підгрупами) чи окремі товари, у % чи ₴ за одиницю, у всіх чи вибраних магазинах. На касі
 * ставиться сама (рядок «Акції» в кошику, «акція «…»» під позицією); зі знижкою покупця не сумується — береться більша.
 * Список — рядки: назва → період · на що · знижка, стан праворуч; рядок відкриває вікно. «Нова акція» — праворуч від назви розділу.
 */
export function PromosSection({ network }) {
  const [editing, setEditing] = useState(null) // null | 'new' | акція
  // «Нова акція» з пошуку Ctrl+K (?new=promo)
  useUrlAction('promo', () => setEditing('new'))
  const promos = promosOf(network)
  const today = kyivDay()
  const groups = groupsOf(network)
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const nameOf = useMemo(() => new Map(products.filter((p) => p.networkId === network.id).map((p) => [p.id, p.name])), [products, network.id])
  const sorted = [...promos].sort((a, b) => (b.to > a.to ? 1 : b.to < a.to ? -1 : 0))

  const targetText = (p) =>
    p.all
      ? 'усі товари'
      : [
          p.groupIds.length && `групи: ${p.groupIds.map((id) => groupPath(groups, id) || 'видалена').join(', ')}`,
          p.productIds.length && (p.productIds.length > 2 ? `товарів: ${p.productIds.length}` : p.productIds.map((id) => `«${nameOf.get(id) ?? 'видалений'}»`).join(', ')),
        ]
          .filter(Boolean)
          .join(' · ')

  return (
    <div className="flex flex-col gap-3">
      <HeaderAction>
        <Button type="button" aria-haspopup="dialog" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" />
          Нова акція
        </Button>
      </HeaderAction>
      {sorted.length === 0 ? (
        <EmptyState art={<TagsArt />} title="Запустіть першу акцію">
          <p>Знижка на період сама ставиться на касі — продавцю нічого натискати не треба. Почніть з готової:</p>
          <div className="flex flex-wrap justify-center gap-2">
            {PRESETS.map((p) => (
              <Button key={p.name} type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setEditing({ preset: p })}>
                {p.label}
              </Button>
            ))}
          </div>
        </EmptyState>
      ) : (
        <ListBox as="ul" aria-label="Акції">
          {sorted.map((p) => {
            const state = stateOf(p, today)
            return (
              <ListRow
                key={p.id}
                as="button"
                aria-haspopup="dialog"
                onClick={() => setEditing(p)}
                icon={BadgePercent}
                iconTone={state.text === 'Діє' ? 'primary' : 'default'}
                title={`${p.name} · −${num(p.discount.value)}${p.discount.type === 'percent' ? ' %' : ' ₴ за од.'}`}
                description={`${periodText(p)} · ${targetText(p)}${p.storeIds.length ? ` · магазинів: ${p.storeIds.length}` : ''}`}
                end={<span className={cn('shrink-0 text-sm', state.tone)}>{state.text}</span>}
              />
            )
          })}
        </ListBox>
      )}
      <PromoDialog network={network} promo={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function PromoDialog({ network, promo, onClose }) {
  return (
    <Dialog open={Boolean(promo)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{promo === 'new' || promo?.preset ? 'Нова акція' : 'Акція'}</DialogTitle>
        </DialogHeader>
        {promo && <PromoForm key={promo === 'new' ? 'new' : promo.preset ? `preset:${promo.preset.name}` : promo.id} network={network} promo={promo === 'new' || promo.preset ? null : promo} preset={promo.preset ?? null} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

/** Вікно акції: назва → з / по → знижка (число й «% / ₴ за од.») → на що (усі / групи / товари) → магазини → «Діє» → Видалити · Зберегти. */
function PromoForm({ network, promo, preset = null, onClose }) {
  const today = kyivDay()
  const [name, setName] = useState(promo?.name ?? preset?.name ?? '')
  const [from, setFrom] = useState(promo?.from ?? today)
  const [to, setTo] = useState(promo?.to ?? (preset ? addDays(today, preset.days) : today))
  const [type, setType] = useState(promo?.discount.type ?? preset?.type ?? 'percent')
  const [value, setValue] = useState(promo ? num(promo.discount.value) : preset ? num(preset.value) : '')
  const [target, setTarget] = useState(promo ? (promo.all ? 'all' : promo.productIds.length && !promo.groupIds.length ? 'products' : 'groups') : 'all')
  const [groupIds, setGroupIds] = useState(promo?.groupIds ?? [])
  const [productIds, setProductIds] = useState(promo?.productIds ?? [])
  const [storeIds, setStoreIds] = useState(promo?.storeIds ?? [])
  const [on, setOn] = useState(promo?.on ?? true)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const tree = useMemo(() => groupTree(groupsOf(network)), [network])
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const mine = useMemo(() => products.filter((p) => p.networkId === network.id), [products, network.id])
  const byId = useMemo(() => new Map(mine.map((p) => [p.id, p])), [mine])
  const found = useMemo(() => {
    const match = productMatcher(query.trim())
    if (!match) return []
    const out = []
    for (const p of mine) {
      if (productIds.includes(p.id) || !match(p)) continue
      out.push(p)
      if (out.length === 8) break
    }
    return out
  }, [query, mine, productIds])
  const stores = network.stores ?? []

  const write = async (list) => {
    setBusy(true)
    setError('')
    try {
      await savePromos(network.id, list)
      onClose()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти')
    } finally {
      setBusy(false)
    }
  }
  const others = promosOf(network).filter((p) => p.id !== promo?.id)
  const save = (event) => {
    event.preventDefault()
    const clean = cleanPromo({
      id: promo?.id,
      name,
      on,
      from,
      to,
      storeIds,
      all: target === 'all',
      groupIds: target === 'groups' ? groupIds : [],
      productIds: target === 'products' ? productIds : [],
      discount: { type, value: Number(String(value).replace(',', '.')) },
    })
    if (!from || !to || to < from) return setError('Перевірте дати: «по» не раніше за «з»')
    if (!(Number(String(value).replace(',', '.')) > 0) || (type === 'percent' && Number(String(value).replace(',', '.')) > 100)) return setError(type === 'percent' ? 'Відсоток — від 0,01 до 100' : 'Впишіть суму знижки за одиницю')
    if (target === 'groups' && !groupIds.length) return setError('Виберіть хоча б одну групу')
    if (target === 'products' && !productIds.length) return setError('Додайте хоча б один товар')
    if (!clean) return setError('Перевірте поля акції')
    write([...others, clean])
  }
  const toggle = (list, set, id, yes) => set(yes ? [...list, id] : list.filter((x) => x !== id))

  return (
    <>
      <form id="promo-form" noValidate onSubmit={save} className="flex flex-col gap-6">
        <FormField id="promo-name" label="Назва">
          {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Напр. Чорна п’ятниця" maxLength={80} autoComplete="off" />}
        </FormField>
        <div className="flex flex-col gap-6">
          <FormField id="promo-from" label="З">
            {(p) => <DateField {...p} title="Діє з" value={parseIso(from)} max={parseIso(to)} onChange={(d) => setFrom(isoOf(d))} />}
          </FormField>
          <FormField id="promo-to" label="По (включно)">
            {(p) => <DateField {...p} title="Діє по (включно)" value={parseIso(to)} min={parseIso(from)} onChange={(d) => setTo(isoOf(d))} />}
          </FormField>
        </div>
        <FormField id="promo-value" label="Знижка">
          {(p) => (
            <AddonField className="sm:w-56">
              <AddonInput {...p} inputMode="decimal" placeholder="0" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.,]/g, ''))} />
              <AddonSelect label="Знижка: одиниця" value={type} onValueChange={setType} options={UNITS} />
            </AddonField>
          )}
        </FormField>
        <div className="flex flex-col gap-2">
          <Segmented label="На що" showLabel options={TARGETS} value={target} onChange={setTarget} stretch={false} />
          {target === 'groups' &&
            (tree.length ? (
              <ul className="flex max-h-56 flex-col overflow-y-auto">
                {tree.map((g) => (
                  <li key={g.id} className="flex items-center gap-1 text-sm" style={{ paddingLeft: `${g.depth * 1.25}rem` }}>
                    <Checkbox label={g.name} checked={groupIds.includes(g.id)} onChange={(yes) => toggle(groupIds, setGroupIds, g.id, yes)} />
                    <span className="min-w-0 truncate">{g.name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Груп товарів немає — їх створюють у «Товарах», кнопка «Групи».</p>
            ))}
          {target === 'groups' && <p className="text-xs text-muted-foreground">Група — разом з її підгрупами.</p>}
          {target === 'products' && (
            <>
              {productIds.map((id) => (
                <div key={id} className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{byId.get(id)?.name ?? 'Товар (видалено)'}</span>
                  <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label="Прибрати товар" onClick={() => setProductIds(productIds.filter((x) => x !== id))}>
                    <X aria-hidden="true" />
                  </Button>
                </div>
              ))}
              <SearchBox value={query} onChange={setQuery} placeholder="Знайти товар: назва, артикул, штрихкод" label="Додати товар" />
              {found.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {found.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="flex min-h-10 w-full items-center gap-2 rounded-ctl px-3 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100"
                        onClick={() => {
                          setProductIds([...productIds, p.id])
                          setQuery('')
                        }}
                      >
                        <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
                        {p.sku && <span className="text-xs text-muted-foreground">{p.sku}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
        {stores.length > 1 && (
          <div className="flex flex-col gap-2">
            <Segmented
              label="Де"
              showLabel
              options={[
                { value: 'all', label: 'Усі магазини' },
                { value: 'some', label: 'Вибрані' },
              ]}
              value={storeIds.length ? 'some' : 'all'}
              onChange={(v) => setStoreIds(v === 'all' ? [] : stores.map((s) => s.id))}
              stretch={false}
            />
            {storeIds.length > 0 && (
              <ul className="flex flex-col">
                {stores.map((s) => (
                  <li key={s.id} className="flex items-center gap-1 text-sm">
                    <Checkbox label={s.name} checked={storeIds.includes(s.id)} onChange={(yes) => toggle(storeIds, setStoreIds, s.id, yes)} />
                    <span className="min-w-0 truncate">{s.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <label htmlFor="promo-on" className="flex cursor-pointer items-center justify-between gap-3">
          <span className="flex flex-col gap-1">
            <span className="text-sm font-medium">Діє</span>
            <span className="text-xs text-muted-foreground">Вимкнена акція зберігається, але на касі не ставиться. Зі знижкою покупця не сумується — береться більша.</span>
          </span>
          <Switch id="promo-on" checked={on} onCheckedChange={setOn} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      <DialogFooter split>
        {promo ? (
          <ConfirmDeleteButton
            label="Видалити акцію"
            title={`Видалити акцію «${promo.name}»?`}
            description="На касі вона більше не ставитиметься. Чеки, що вже пробиті зі знижкою, не зміняться."
            errorMessage="Не вдалося. Спробуйте ще раз."
            onDelete={() => write(others)}
          />
        ) : (
          <span />
        )}
        <Button type="submit" form="promo-form" disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {promo ? 'Зберегти' : 'Створити акцію'}
        </Button>
      </DialogFooter>
    </>
  )
}
