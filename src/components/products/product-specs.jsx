import { useMemo, useState, useSyncExternalStore } from 'react'
import { Plus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { getProductsSnapshot, MAX_SPECS, specSections, subscribe } from '@/lib/products'
import { cn, newId } from '@/lib/utils'

/*
 * Вкладка «Характеристики» вікна товару (рішення власника 2026-11-26): «назва → значення» (Бренд → Bosch, Країна → Німеччина).
 * Розділи (рішення власника 2026-11-27): «Розміри» → Ширина, Довжина, Товщина; у всіх товарів — за абеткою (розділи, у них
 * назви; lib/products sortSpecs). Окремого довідника немає: розділи, назви й значення, які вже вписували в товарах мережі,
 * пропонуються самі — за частотою (як у Shopify й Prom); вибрали назву — розділ підставляється той, що в неї найчастіше.
 * Порожні рядки не зберігаються. Варіанти товару мають спільні характеристики.
 */

/** Для початку, поки в мережі нічого не вписано. */
const STARTERS = ['Бренд', 'Виробник', 'Країна виробництва', 'Модель', 'Гарантія', 'Матеріал']
const GROUP_STARTERS = ['Загальні', 'Розміри']
const CHIPS = 8
const lower = (s) => String(s ?? '').trim().toLocaleLowerCase('uk')

/** Рядок форми: { key — лише для React, group, name, value }. */
export const specRow = (name = '', value = '', group = '') => ({ key: newId(), group, name, value })

const byCount = (a, b) => b.count - a.count || a.text.localeCompare(b.text, 'uk')
const ranked = (map) => [...map.values()].sort(byCount).map((x) => x.text)
const bump = (map, text) => {
  const k = lower(text)
  if (!k) return
  const e = map.get(k) ?? { text: text.trim(), count: 0 }
  e.count += 1
  map.set(k, e)
}

/**
 * Характеристики мережі з товарів (варіанти одного товару — один раз), усе за частотою:
 * { names: [{ name, group — найчастіший розділ, values }], groups: [розділи] }.
 */
function useSpecCatalog(networkId) {
  const products = useSyncExternalStore(subscribe, getProductsSnapshot)
  return useMemo(() => {
    const names = new Map()
    const groups = new Map()
    const seenGroups = new Set()
    for (const p of products) {
      if (p.networkId !== networkId || !p.specs?.length) continue
      const variantGroup = p.variant?.groupId
      if (variantGroup) {
        if (seenGroups.has(variantGroup)) continue
        seenGroups.add(variantGroup)
      }
      for (const s of p.specs) {
        const k = lower(s.name)
        if (!k) continue
        const entry = names.get(k) ?? { text: s.name.trim(), count: 0, values: new Map(), groups: new Map() }
        entry.count += 1
        bump(entry.values, s.value ?? '')
        bump(entry.groups, s.group ?? '')
        bump(groups, s.group ?? '')
        names.set(k, entry)
      }
    }
    return {
      names: [...names.values()].sort(byCount).map((e) => ({ name: e.text, group: ranked(e.groups)[0] ?? '', values: ranked(e.values) })),
      groups: ranked(groups),
    }
  }, [products, networkId])
}

const OPTION =
  'flex min-h-9 w-full items-center rounded-md px-3 py-1.5 text-left text-sm outline-none transition-colors hover:bg-gs-a100 data-[active=true]:bg-gs-a100'

/**
 * Поле з підказками: пишете — нижче варіанти, що вже були (стрілки ↑ / ↓ і Enter — вибрати, Esc — сховати). Можна вписати своє.
 */
function SuggestInput({ value, onChange, options, label, placeholder, autoFocus = false, className, onFocus, onBlur }) {
  const [focused, setFocused] = useState(false)
  const [active, setActive] = useState(-1)
  const [hidden, setHidden] = useState(false)
  const q = lower(value)
  const list = options.filter((o) => lower(o) !== q && (!q || lower(o).includes(q))).slice(0, 8)
  const open = focused && !hidden && list.length > 0
  const pick = (option) => {
    onChange(option)
    setHidden(true)
    setActive(-1)
  }
  return (
    <Popover open={open}>
      <PopoverAnchor asChild>
        <Input
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            setHidden(false)
            setActive(-1)
          }}
          onFocus={() => {
            setFocused(true)
            setHidden(false)
            onFocus?.()
          }}
          onBlur={() => {
            setFocused(false)
            onBlur?.()
          }}
          onKeyDown={(e) => {
            if (!open) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length))
            } else if (e.key === 'Enter' && active >= 0) {
              e.preventDefault()
              pick(list[active])
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setHidden(true)
            }
          }}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label={label}
          placeholder={placeholder}
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={200}
          className={className}
        />
      </PopoverAnchor>
      <PopoverContent
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-(--radix-popover-trigger-width) min-w-48 p-1"
      >
        <div role="listbox" aria-label={label} className="flex max-h-64 flex-col overflow-y-auto">
          {list.map((option, i) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={i === active}
              data-active={i === active}
              tabIndex={-1}
              className={OPTION}
              // фокус лишається в полі
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(option)}
            >
              <span className="min-w-0 truncate">{option}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Вкладка «Характеристики»: рядки «Розділ · Назва · Значення · ×» → «Додати» → швидкі назви, які в мережі вже є (або для
 * початку: Бренд, Країна…). rows — [{ key, group, name, value }]; onChange(rows). Порядок за абеткою — після збереження.
 */
export function SpecsTab({ networkId, rows, onChange }) {
  const catalog = useSpecCatalog(networkId)
  const [focusKey, setFocusKey] = useState(null)
  // рядок, у якому зараз пишуть: «без значення» підсвічуємо, лише коли з нього пішли
  const [activeKey, setActiveKey] = useState(null)
  const unfinished = (r) => r.key !== activeKey && r.name.trim() && !r.value.trim()
  const rowKey = (group, name) => `${lower(group)}\u0000${lower(name)}`
  const used = new Set(rows.filter((r) => r.name.trim()).map((r) => rowKey(r.group, r.name)))
  const usedNames = new Set(rows.map((r) => lower(r.name)).filter(Boolean))
  const known = catalog.names.map((c) => c.name)
  const groupOf = (name) => catalog.names.find((c) => lower(c.name) === lower(name))?.group ?? ''
  const groupOptions = [...catalog.groups, ...GROUP_STARTERS.filter((g) => !catalog.groups.some((x) => lower(x) === lower(g)))]
  const chips = [...known, ...STARTERS.filter((s) => !known.some((k) => lower(k) === lower(s)))].filter((n) => !usedNames.has(lower(n))).slice(0, CHIPS)
  const full = rows.length >= MAX_SPECS
  const add = (name = '') => {
    const row = specRow(name, '', name ? groupOf(name) : '')
    onChange([...rows, row])
    // назву вибрали — одразу пишемо значення
    setFocusKey(`${row.key}:${name ? 'value' : 'name'}`)
  }
  const change = (key, patch) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  // назву взяли зі знайомих — розділ підставляємо той, що в неї найчастіше (якщо свого ще не вписали)
  const changeName = (r, name) => change(r.key, { name, ...(!String(r.group ?? '').trim() && groupOf(name) ? { group: groupOf(name) } : {}) })
  const valuesOf = (name) => catalog.names.find((c) => lower(c.name) === lower(name))?.values ?? []
  const GRID = 'grid grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_minmax(0,2.5fr)_2.25rem] gap-2'

  return (
    <div className="flex flex-col gap-4 pt-2">
      <p className="text-sm text-muted-foreground">
        Бренд, розміри, гарантія — те, що питають про товар. Розділ збирає схожі разом: «Розміри» → Ширина, Довжина. У всіх
        товарів — за абеткою. Що ви вже вписували, програма пропонує сама.
      </p>

      {rows.length > 0 && (
        <div role="table" aria-label="Характеристики товару" className="flex flex-col gap-2">
          <div role="row" className={cn(GRID, 'text-xs font-medium text-muted-foreground')}>
            <span role="columnheader">Розділ</span>
            <span role="columnheader">Назва</span>
            <span role="columnheader">Значення</span>
            <span role="columnheader" className="sr-only">
              Прибрати
            </span>
          </div>
          {rows.map((r) => (
            <div key={r.key} role="row" className={cn(GRID, 'items-start')}>
              <SuggestInput
                value={r.group ?? ''}
                onChange={(group) => change(r.key, { group })}
                options={groupOptions}
                label="Розділ характеристики"
                placeholder="Без розділу"
                onFocus={() => setActiveKey(r.key)}
                onBlur={() => setActiveKey(null)}
              />
              <SuggestInput
                value={r.name}
                onChange={(name) => changeName(r, name)}
                options={known.filter((n) => !used.has(rowKey(r.group, n)) || lower(n) === lower(r.name))}
                label="Назва характеристики"
                placeholder="Наприклад: Бренд"
                autoFocus={focusKey === `${r.key}:name`}
                onFocus={() => setActiveKey(r.key)}
                onBlur={() => setActiveKey(null)}
              />
              <SuggestInput
                value={r.value}
                onChange={(value) => change(r.key, { value })}
                options={valuesOf(r.name)}
                label={r.name ? `Значення: ${r.name}` : 'Значення'}
                placeholder={r.name ? 'Значення' : '—'}
                autoFocus={focusKey === `${r.key}:value`}
                onFocus={() => setActiveKey(r.key)}
                onBlur={() => setActiveKey(null)}
                className={cn(unfinished(r) && 'ring-1 ring-amber-500/60')}
              />
              <Button type="button" variant="secondary" size="icon" aria-label={`Прибрати «${r.name || 'рядок'}»`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
          {rows.some(unfinished) && <p className="text-xs text-amber-600 dark:text-amber-400">Рядок без значення не збережеться.</p>}
        </div>
      )}

      <div className="flex flex-col gap-3">
        <Button type="button" variant="secondary" className="self-start" disabled={full} onClick={() => add()}>
          <Plus aria-hidden="true" />
          Додати характеристику
        </Button>
        {chips.length > 0 && !full && (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">{known.length ? 'Часто вписуєте' : 'Для початку'}</span>
            <div className="flex flex-wrap gap-2">
              {chips.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => add(name)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-gs-bg px-3 text-sm text-gs-1000 shadow-gs-border outline-none transition-colors hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-3.5 [&_svg]:text-muted-foreground"
                >
                  <Plus aria-hidden="true" />
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Характеристики в панелі товару: «Характеристики» → назва · значення рядками, як інші рядки панелі (тонка лінія під
 * рядком, назва сіра ліворуч, значення праворуч). Не спільна сітка PANEL_DL: там ширину назв задає найдовша назва, і на
 * довгих назвах («Міжцентрові отвори кріплення головки») значенню лишалась ширина однієї літери — кожен рядок свій:
 * назва й значення переносяться за словами, значенню — до 60 % ширини.
 */
export function SpecsList({ product, headingClass }) {
  const sections = specSections(product?.specs)
  if (!sections.length) return null
  return (
    <section aria-label="Характеристики" className="flex flex-col gap-2">
      <h3 className={headingClass}>Характеристики</h3>
      {sections.map((section) => (
        <div key={section.group || '—'} className="flex flex-col">
          {/* розділ («Розміри») — підзаголовок над своїми рядками */}
          {section.group && <h4 className="pt-3 pb-1 text-xs font-medium text-muted-foreground">{section.group}</h4>}
          <dl className="text-sm">
            {section.items.map((s) => (
              <div key={s.name} className="flex items-baseline justify-between gap-4 py-2.5 shadow-[inset_0_-1px_0_var(--gs-alpha-400)]">
                <dt className="min-w-0 flex-1 text-muted-foreground">{s.name}</dt>
                <dd className="max-w-[60%] text-right break-words">{s.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  )
}
