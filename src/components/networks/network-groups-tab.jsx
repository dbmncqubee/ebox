import { useId, useMemo, useState } from 'react'
import { AlertCircle, Folder, FolderTree, Loader2, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AddonField, AddonInput, AddonSelect } from '@/components/addon-field'
import { EmptyState } from '@/components/empty-state'
import { FormField } from '@/components/form-field'
import { ChoiceCards } from '@/components/choice-cards'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useNetworkProducts } from '@/hooks/use-products'
import { groupsOf, groupTree, policyOf, withDescendants } from '@/lib/discounts'
import { limitText } from '@/components/networks/seller-discounts'
import { deleteGroup, deleteGroups, emptyGroupIds, GroupError, saveGroup } from '@/lib/product-groups'
import { Checkbox } from '@/components/checkbox-cell'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { IconBox, ListBox } from '@/components/list-box'

const NO_PARENT = '__top'

/**
 * Вікно «Групи товарів» (сторінка «Товари», кнопка «Групи»; правило «Групи товарів і знижки», sm:max-w-2xl — як «Сповіщення»):
 * дерево рядками (підгрупа — з відступом 24px за рівень): квадрат 40px із папкою → назва і «N товарів · Знижка …» →
 * «⋯» (Додати підгрупу, Змінити, Видалити); рядок натискається — вікно групи. Унизу — «Додати групу».
 */
export function GroupsDialog({ network, open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Групи товарів</DialogTitle>
        </DialogHeader>
        {open && <GroupsManager network={network} />}
      </DialogContent>
    </Dialog>
  )
}

function GroupsManager({ network }) {
  const groups = useMemo(() => groupsOf(network), [network])
  const tree = useMemo(() => groupTree(groups), [groups])
  const products = useNetworkProducts(network.id)
  const counts = useMemo(() => {
    const map = new Map()
    const seen = new Set() // товар з варіантами — один, як на «пігулках» груп у «Товарах»
    for (const p of products) {
      const set = p.variant?.groupId
      if (set && seen.has(set)) continue
      if (set) seen.add(set)
      if (p.groupId) map.set(p.groupId, (map.get(p.groupId) ?? 0) + 1)
    }
    return map
  }, [products])
  // порожні групи (немає товарів ні в групі, ні в підгрупах; без свого правила знижки) — «Вибрати порожні»
  const empty = useMemo(() => emptyGroupIds(groups, products), [groups, products])
  // вікно групи: { group?, parentId? } — нова (з батьком) або наявна
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  // галочки (рішення власника 2026-11-27): вибрати групи по одній, порожні чи всі — і видалити разом
  const [picked, setPicked] = useState(() => new Set())
  // що видаляємо — знімок на момент «Видалити (N)»: текст вікна не змінюється, поки воно закривається
  const [removingPicked, setRemovingPicked] = useState(null)
  const ids = new Set(groups.map((g) => g.id))
  const chosen = [...picked].filter((id) => ids.has(id))
  const allOn = chosen.length > 0 && chosen.length === groups.length
  // група разом із підгрупами: вибрали батька — вибрані й підгрупи; зняли — зняті
  const toggle = (id, on) =>
    setPicked((prev) => {
      const next = new Set(prev)
      for (const x of withDescendants(groups, id)) (on ? next.add(x) : next.delete(x))
      return next
    })
  const [shownRemove, setShownRemove] = useState(null)
  if (removingPicked && removingPicked !== shownRemove) setShownRemove(removingPicked)
  const toRemove = shownRemove ?? []
  const movedProducts = toRemove.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0)

  return (
    <>
      {tree.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox
            checked={allOn}
            indeterminate={chosen.length > 0 && !allOn}
            onChange={(on) => setPicked(on ? new Set(groups.map((g) => g.id)) : new Set())}
            label="Вибрати всі групи"
          />
          <span className="text-sm text-muted-foreground">{chosen.length ? `Вибрано: ${chosen.length}` : 'Вибрати всі'}</span>
          <div className="ml-auto flex flex-wrap gap-3">
            {empty.size > 0 && (
              <Button type="button" variant="secondary" onClick={() => setPicked(new Set(empty))}>
                Вибрати порожні ({empty.size})
              </Button>
            )}
            {chosen.length > 0 && (
              <Button type="button" variant="danger" onClick={() => setRemovingPicked(chosen)}>
                <Trash2 aria-hidden="true" />
                Видалити ({chosen.length})
              </Button>
            )}
          </div>
        </div>
      )}
      {tree.length === 0 ? (
        <EmptyState icon={FolderTree} title="Груп поки немає" />
      ) : (
        <ListBox as="ul" aria-label="Групи товарів">
          {tree.map((g) => {
            const own = counts.get(g.id) ?? 0
            return (
              <li key={g.id} className="flex items-center gap-2 py-2 pr-2 transition-colors hover:bg-gs-a100" style={{ paddingLeft: `${0.25 + g.depth * 1.5}rem` }}>
                <Checkbox checked={picked.has(g.id)} onChange={(on) => toggle(g.id, on)} label={`Вибрати «${g.name}»`} />
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
                  onClick={() => setEditing({ group: g })}
                >
                  <IconBox>
                    <Folder className="size-4" aria-hidden="true" />
                  </IconBox>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm font-medium">{g.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[own > 0 ? plural(own, PRODUCT_FORMS) : empty.has(g.id) && 'Порожня', g.discount.mode !== 'inherit' && `Знижка: ${limitText(g.discount).toLowerCase()}`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label={`Дії: ${g.name}`}>
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-56">
                    <DropdownMenuItem onSelect={() => setEditing({ parentId: g.id })}>
                      <Plus aria-hidden="true" />
                      Додати підгрупу
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setEditing({ group: g })}>
                      <Pencil aria-hidden="true" />
                      Змінити
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(g)}>
                      <Trash2 aria-hidden="true" />
                      Видалити
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            )
          })}
        </ListBox>
      )}

      <GroupDialog
        network={network}
        groups={groups}
        tree={tree}
        state={editing}
        onOpenChange={(open) => !open && setEditing(null)}
        onDelete={(g) => {
          setEditing(null)
          setRemoving(g)
        }}
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Видалити групу «${removing.name}»?` : ''}
        description={removing ? removeText(removing, groups, counts) : ''}
        confirmLabel="Видалити"
        onConfirm={() => deleteGroup(network.id, removing.id)}
      />
      <ConfirmDialog
        open={Boolean(removingPicked)}
        onOpenChange={(open) => !open && setRemovingPicked(null)}
        title={`Видалити ${plural(toRemove.length, ['групу', 'групи', 'груп'])}?`}
        description={
          movedProducts > 0
            ? `Товари не видаляються: ${plural(movedProducts, PRODUCT_FORMS)} з цих груп ${
                new Intl.PluralRules('uk').select(movedProducts) === 'one' ? 'перейде в групу вище або стане' : 'перейдуть у групу вище або стануть'
              } «Без групи».`
            : 'Товарів у цих групах немає. Самі товари ніколи не видаляються.'
        }
        confirmLabel="Видалити"
        onConfirm={async () => {
          await deleteGroups(network.id, toRemove)
          setPicked(new Set())
        }}
      />
      <DialogFooter>
        <Button type="button" onClick={() => setEditing({ parentId: null })}>
          <Plus aria-hidden="true" />
          Додати групу
        </Button>
      </DialogFooter>
    </>
  )
}

/** Що станеться з товарами й підгрупами видаленої групи. */
function removeText(group, groups, counts) {
  const parent = groups.find((g) => g.id === group.parentId)
  const where = parent ? `у групу «${parent.name}»` : 'на верхній рівень'
  const subs = groups.filter((g) => g.parentId === group.id).length
  const own = counts.get(group.id) ?? 0
  const parts = [own > 0 && plural(own, PRODUCT_FORMS), subs > 0 && plural(subs, ['підгрупа', 'підгрупи', 'підгруп'])].filter(Boolean)
  if (!parts.length) return 'Групу буде видалено.'
  return `${parts.join(' і ')} перейдуть ${where}.`
}

/* ---------- вікно групи ---------- */

// ті самі плитки й слова, що в «Знижки й бонуси» (власник 2026-12-18, варіант А: «один вибір — одні плитки й слова»)
const modesOf = (above) => [
  { value: 'inherit', label: 'Як у всіх', description: `Діє: ${above}` },
  { value: 'off', label: 'Не можна', description: 'Продавець не знизить ціну цих товарів' },
  { value: 'limit', label: 'До межі', description: 'Своя межа для групи — відсоток чи сума' },
]
const UNITS = [
  { value: 'percent', label: '%' },
  { value: 'amount', label: '₴ за од.' },
]

/**
 * «Нова група» / «Група «Назва»» (sm:max-w-md): «Назва» → «Входить у» (дерево; без самої групи й її підгруп) →
 * «Знижка на касі» сегментами «Як вище / Заборонено / Обмежити» → «Обмежити»: поле «Не більше» з вибором «% / ₴ за од.».
 * Унизу: «Видалити» ліворуч (наявна група), «Зберегти» / «Створити» праворуч.
 */
function GroupDialog({ network, groups, tree, state, onOpenChange, onDelete }) {
  const open = Boolean(state)
  // що відкрито — фіксуємо, поки вікно закривається
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const group = shown?.group ?? null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{group ? `Група «${group.name}»` : 'Нова група'}</DialogTitle>
        </DialogHeader>
        {shown && (
          <GroupForm
            key={group?.id ?? `new-${shown.parentId ?? ''}`}
            network={network}
            groups={groups}
            tree={tree}
            group={group}
            parentId={group ? group.parentId : (shown.parentId ?? null)}
            onDone={() => onOpenChange(false)}
            onDelete={onDelete}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function GroupForm({ network, groups, tree, group, parentId: initialParent, onDone, onDelete }) {
  const id = useId()
  const rule = group?.discount ?? { mode: 'inherit', value: 0 }
  const [name, setName] = useState(group?.name ?? '')
  const [parentId, setParentId] = useState(initialParent ?? null)
  const [mode, setMode] = useState(rule.mode === 'percent' || rule.mode === 'amount' ? 'limit' : rule.mode)
  const [unit, setUnit] = useState(rule.mode === 'amount' ? 'amount' : 'percent')
  const [value, setValue] = useState(rule.mode === 'percent' || rule.mode === 'amount' ? String(rule.value).replace('.', ',') : '')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  // куди можна вкласти: не в саму себе й не в свою підгрупу
  const blocked = group ? withDescendants(groups, group.id) : new Set()
  const parents = tree.filter((g) => !blocked.has(g.id))
  // що діє «як вище» — правило найближчої батьківської групи або мережі
  const above = (() => {
    let p = parentId
    const byId = new Map(groups.map((g) => [g.id, g]))
    while (p && byId.has(p)) {
      const g = byId.get(p)
      if (g.discount.mode !== 'inherit') return limitText(g.discount).toLowerCase()
      p = g.parentId
    }
    const policy = policyOf(network)
    if (!policy.enabled) return 'знижки вимкнено'
    if (policy.maxPercent != null) return `до ${String(policy.maxPercent).replace('.', ',')}%`
    return policy.maxAmount != null ? `до ${String(policy.maxAmount).replace('.', ',')} ₴ за од.` : 'без обмежень'
  })()

  const submit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!name.trim()) next.name = 'Введіть назву групи'
    let discount = { mode, value: 0 }
    if (mode === 'limit') {
      const n = Number(value.trim().replace(',', '.'))
      if (!(Number.isFinite(n) && n > 0 && (unit === 'amount' || n <= 100))) {
        next.value = unit === 'percent' ? 'Введіть відсоток від 0,01 до 100' : 'Введіть суму, наприклад: 10'
      }
      discount = { mode: unit, value: n }
    }
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      await saveGroup(network.id, { id: group?.id, name, parentId, discount })
      onDone()
    } catch (err) {
      if (err instanceof GroupError && err.field) setErrors({ [err.field]: err.message })
      else setErrors({ root: err?.message || 'Не вдалося зберегти. Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form id={`${id}-form`} noValidate onSubmit={submit} className="flex flex-col gap-6">
        {errors.root && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root}</AlertDescription>
          </Alert>
        )}
        <FormField id={`${id}-name`} label="Назва" error={errors.name}>
          {(fieldProps) => (
            <Input {...fieldProps} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={100} placeholder="Наприклад: Напої" />
          )}
        </FormField>
        <FormField id={`${id}-parent`} label="Входить у" error={errors.parentId}>
          {(fieldProps) => (
            <Select value={parentId ?? NO_PARENT} onValueChange={(v) => setParentId(v === NO_PARENT ? null : v)}>
              <SelectTrigger id={fieldProps.id} aria-describedby={fieldProps['aria-describedby']} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={NO_PARENT}>
                  Верхній рівень
                </SelectItem>
                {parents.map((g) => (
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
        <ChoiceCards title="Знижка від продавця" options={modesOf(above)} value={mode} onChange={setMode} />
        {mode === 'limit' && (
          <FormField id={`${id}-value`} label="Не більше" error={errors.value}>
            {(fieldProps) => (
              <AddonField>
                <AddonInput {...fieldProps} value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" autoComplete="off" placeholder={unit === 'percent' ? '10' : '0,00'} />
                <AddonSelect value={unit} onValueChange={setUnit} label="Одиниця обмеження" options={UNITS} />
              </AddonField>
            )}
          </FormField>
        )}
      </form>
      <DialogFooter split>
        {group ? (
          <Button type="button" variant="danger" disabled={busy} onClick={() => onDelete(group)}>
            <Trash2 aria-hidden="true" />
            Видалити
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" form={`${id}-form`} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : group ? 'Зберегти' : 'Створити'}
        </Button>
      </DialogFooter>
    </>
  )
}
