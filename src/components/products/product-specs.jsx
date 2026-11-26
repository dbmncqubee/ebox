import { useMemo, useState, useSyncExternalStore } from 'react'
import { Plus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { getProductsSnapshot, MAX_SPECS, subscribe } from '@/lib/products'
import { cn, newId } from '@/lib/utils'

/*
 * Вкладка «Характеристики» вікна товару (рішення власника 2026-11-26): «назва → значення» (Бренд → Bosch, Країна → Німеччина).
 * Окремого довідника немає: назви й значення, які вже вписували в товарах мережі, пропонуються самі — за частотою (як у
 * Shopify й Prom). Порожні рядки не зберігаються. Варіанти товару мають спільні характеристики.
 */

/** Для початку, поки в мережі нічого не вписано. */
const STARTERS = ['Бренд', 'Виробник', 'Країна виробництва', 'Модель', 'Гарантія', 'Матеріал']
const CHIPS = 8
const lower = (s) => String(s ?? '').trim().toLocaleLowerCase('uk')

/** Рядок форми: { key — лише для React, name, value }. */
export const specRow = (name = '', value = '') => ({ key: newId(), name, value })

/** Характеристики мережі з товарів: [{ name, values: [значення за частотою] }] за частотою; варіанти одного товару — один раз. */
function useSpecCatalog(networkId) {
  const products = useSyncExternalStore(subscribe, getProductsSnapshot)
  return useMemo(() => {
    const names = new Map()
    const seenGroups = new Set()
    for (const p of products) {
      if (p.networkId !== networkId || !p.specs?.length) continue
      const group = p.variant?.groupId
      if (group) {
        if (seenGroups.has(group)) continue
        seenGroups.add(group)
      }
      for (const s of p.specs) {
        const k = lower(s.name)
        if (!k) continue
        const entry = names.get(k) ?? { name: s.name.trim(), count: 0, values: new Map() }
        entry.count += 1
        const v = lower(s.value)
        if (v) {
          const val = entry.values.get(v) ?? { value: s.value.trim(), count: 0 }
          val.count += 1
          entry.values.set(v, val)
        }
        names.set(k, entry)
      }
    }
    const byCount = (a, b) => b.count - a.count || a.name?.localeCompare?.(b.name, 'uk') || 0
    return [...names.values()]
      .sort(byCount)
      .map((e) => ({ name: e.name, values: [...e.values.values()].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'uk')).map((v) => v.value) }))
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
 * Вкладка «Характеристики»: рядки «Назва · Значення · ×» → «Додати» → швидкі назви, які в мережі вже є (або для початку:
 * Бренд, Країна…). rows — [{ key, name, value }]; onChange(rows).
 */
export function SpecsTab({ networkId, rows, onChange }) {
  const catalog = useSpecCatalog(networkId)
  const [focusKey, setFocusKey] = useState(null)
  // рядок, у якому зараз пишуть: «без значення» підсвічуємо, лише коли з нього пішли
  const [activeKey, setActiveKey] = useState(null)
  const unfinished = (r) => r.key !== activeKey && r.name.trim() && !r.value.trim()
  const used = new Set(rows.map((r) => lower(r.name)).filter(Boolean))
  const known = catalog.map((c) => c.name)
  const chips = [...known, ...STARTERS.filter((s) => !known.some((k) => lower(k) === lower(s)))].filter((n) => !used.has(lower(n))).slice(0, CHIPS)
  const full = rows.length >= MAX_SPECS
  const add = (name = '') => {
    const row = specRow(name)
    onChange([...rows, row])
    // назву вибрали — одразу пишемо значення
    setFocusKey(`${row.key}:${name ? 'value' : 'name'}`)
  }
  const change = (key, patch) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const valuesOf = (name) => catalog.find((c) => lower(c.name) === lower(name))?.values ?? []

  return (
    <div className="flex flex-col gap-4 pt-2">
      <p className="text-sm text-muted-foreground">
        Бренд, країна, гарантія — те, що питають про товар. Назви й значення, які ви вже вписували, програма пропонує сама.
      </p>

      {rows.length > 0 && (
        <div role="table" aria-label="Характеристики товару" className="flex flex-col gap-2">
          <div role="row" className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem] gap-2 text-xs font-medium text-muted-foreground">
            <span role="columnheader">Назва</span>
            <span role="columnheader">Значення</span>
            <span role="columnheader" className="sr-only">
              Прибрати
            </span>
          </div>
          {rows.map((r) => (
            <div key={r.key} role="row" className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem] items-start gap-2">
              <SuggestInput
                value={r.name}
                onChange={(name) => change(r.key, { name })}
                options={known.filter((n) => !used.has(lower(n)) || lower(n) === lower(r.name))}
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
              <Button type="button" variant="ghost" size="icon" aria-label={`Прибрати «${r.name || 'рядок'}»`} className="text-muted-foreground" onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-gs-1000 shadow-gs-border outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-3.5 [&_svg]:text-muted-foreground"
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
  const specs = product?.specs ?? []
  if (!specs.length) return null
  return (
    <section aria-label="Характеристики" className="flex flex-col gap-2">
      <h3 className={headingClass}>Характеристики</h3>
      <dl className="text-sm">
        {specs.map((s) => (
          <div key={s.name} className="flex items-baseline justify-between gap-4 py-2.5 shadow-[inset_0_-1px_0_var(--gs-alpha-400)]">
            <dt className="min-w-0 flex-1 text-muted-foreground">{s.name}</dt>
            <dd className="max-w-[60%] text-right break-words">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
