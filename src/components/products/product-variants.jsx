import { useEffect, useId, useRef, useState } from 'react'
import { Box, Layers, Plus, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { FormField } from '@/components/form-field'
import { PILL, PILL_OFF, PILL_ON } from '@/components/pill'
import { ProductThumb } from '@/components/product-thumb'
import { plural, VARIANT_FORMS } from '@/lib/plural'
import { cn } from '@/lib/utils'
import { combine, combineCount, labelOf, MAX_OPTIONS, MAX_VARIANTS, optionsKey } from '@/lib/variants'

/*
 * Вікно товару з варіантами (власник 2026-12-16, варіант Б): «чтобы вариантный товар сперва нужно было включить … полное
 * перестроение окна что каждая вкладка отвечает за каждый свой вариант». Перемикач угорі вмикає варіанти; далі вікно —
 * вкладки: «Загальне» (назва, група, одиниця, загальні фото й унизу «Додати варіант») і кожен варіант зі своїми полями.
 * На ПК вкладки — стовпцем ліворуч, на телефоні — рядком угорі (лишається видно під час прокрутки). 
 * Стан варіантів і збереження — у product-dialogs.
 */

/** Перший рядок вікна: «Товар з варіантами». note — чому зараз не вимкнути. */
export function VariantsSwitch({ on, onChange, disabled = false, note }) {
  const id = useId()
  return (
    <div className="flex min-h-10 items-center gap-3">
      <Layers aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <label htmlFor={id} className={cn('flex min-w-0 flex-1 flex-col gap-0.5', !disabled && 'cursor-pointer')}>
        <span className="text-sm font-medium">Товар з варіантами</span>
        <span className="text-xs text-muted-foreground">
          {note ?? (on ? 'У кожного варіанта свої коди, ціна, залишок, УКТЗЕД, характеристики й фото' : 'Кілька кольорів, розмірів чи об’ємів одного товару')}
        </span>
      </label>
      <Switch id={id} checked={on} onCheckedChange={onChange} disabled={disabled} />
    </div>
  )
}

const FOCUS = 'outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue'

/** Рядок вкладки. onRemove — корзинка праворуч (власник 2026-12-16: «с правой стороны корзинку прямо тут с подтверждением»). */
function SideTab({ selected, media, title, sub, dot, bad, onRemove, ...props }) {
  const tab = (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      {...props}
      className={cn('flex min-h-14 w-full min-w-0 shrink-0 items-center gap-3 rounded-md p-2 text-left transition-colors', FOCUS, onRemove ? 'flex-1 shrink' : selected ? 'accent-fill text-gs-accent-fg' : 'hover:bg-gs-a200')}
    >
      {/* перші літери замість фото на синьому — білі */}
      <span className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[0.75rem]', selected && '[&>span]:border-transparent [&>span]:bg-white/20 [&>span]:text-gs-accent-fg')}>{media}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('truncate text-sm font-medium', bad && !selected && 'text-destructive')}>{title}</span>
        {sub && (
          <span className={cn('flex min-w-0 items-center gap-1.5 text-xs tabular-nums', !selected && 'text-muted-foreground')}>
            {dot && <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', selected ? 'bg-current' : dot)} />}
            <span className="truncate">{sub}</span>
          </span>
        )}
      </span>
    </button>
  )
  if (!onRemove) return tab
  return (
    <div role="presentation" className={cn('flex shrink-0 items-center rounded-md pr-2 transition-colors', selected ? 'accent-fill text-gs-accent-fg' : 'hover:bg-gs-a200')}>
      {tab}
      {/* клавіатурою — корзинка вибраного варіанта (стрілки міняють варіант), мишкою — будь-якого */}
      <Button type="button" variant="danger" size="icon" tabIndex={selected ? 0 : -1} aria-label={`Видалити варіант «${title}»`} aria-haspopup="dialog" className={selected ? 'text-gs-accent-fg' : undefined} onClick={onRemove}>
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}

/**
 * Вкладки — лише коли варіанти вже є (власник 2026-12-18: «кнопку добавить варианты обьедени с загальное чтобы все на 1 вкладке
 * было, а сами варианты показывай ниже»; «не хочу чтобы кнопки были в панели сделай просто как вкладки без панели раздели их
 * текстом … как в панели слева»): «Загальне», під ним назва групи «Варіанти» і варіанти — без тла, як розділи лівої панелі;
 * «Додати варіант» — унизу вкладки «Загальне», окремої вкладки немає. Режим варіантів увімкнено — вкладки є завжди, навіть поки
 * варіантів немає (тоді під назвою групи — порожньо).
 * items — [{ key, label, sub, state: 'ok' | 'low' | 'out', photos, mainPhoto, bad, removable }]; tab — 'all' | key.
 * onRemove(key) — корзинка: на ПК у рядку кожного варіанта, на телефоні — праворуч від рядка вкладок, для відкритого варіанта.
 * allSub — підпис «Загального».
 */
export function VariantNav({ phone, items, tab, onTab, onRemove, allSub, panelId }) {
  const ref = useRef(null)
  const keys = ['all', ...items.map((x) => x.key)]
  // вибрана вкладка — видно
  useEffect(() => {
    ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [tab, phone])
  // стрілки — попередня / наступна вкладка
  const onKeyDown = (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const root = ref.current
    onTab(keys[(keys.indexOf(tab) + step + keys.length) % keys.length])
    requestAnimationFrame(() => root?.querySelector('[aria-selected=true]')?.focus())
  }
  const common = (key) => ({ onClick: () => onTab(key), 'aria-controls': panelId, 'data-variant-tab': key })

  if (phone) {
    const opened = items.find((x) => x.key === tab)
    const pill = (key, text, extra) => (
      <button key={key} type="button" role="tab" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} {...common(key)} className={cn(PILL, tab === key ? PILL_ON : PILL_OFF, extra)}>
        {text}
      </button>
    )
    return (
      <div ref={ref} onKeyDown={onKeyDown} role="tablist" aria-label="Варіанти товару" className="sticky -top-1 z-10 -my-3 flex items-center gap-3 bg-gs-bg py-3">
        <div className="no-scrollbar flex min-w-0 flex-1 gap-3 overflow-x-auto">
          {pill('all', 'Загальне')}
          {items.map((x) => pill(x.key, x.label, x.bad && tab !== x.key && 'text-destructive'))}
        </div>
        {opened?.removable && (
          <Button type="button" variant="danger" size="icon" aria-label={`Видалити варіант «${opened.label}»`} aria-haspopup="dialog" onClick={() => onRemove(opened.key)}>
            <Trash2 aria-hidden="true" />
          </Button>
        )}
      </div>
    )
  }
  return (
    // без тла, як ліва панель: між вкладками 12px, від назви групи до вкладок — теж 12px («отступы между названием группы и кнопками
    // должно быть такое как между кнопками»)
    <div ref={ref} onKeyDown={onKeyDown} role="tablist" aria-label="Варіанти товару" aria-orientation="vertical" className="sticky top-0 flex max-h-[min(40rem,calc(100dvh-12rem))] flex-col gap-3 self-start">
      <SideTab selected={tab === 'all'} {...common('all')} media={<Box aria-hidden="true" className="size-5" />} title="Загальне" sub={allSub} />
      <div aria-hidden="true" className="px-2 text-2xs font-bold tracking-wider text-muted-foreground uppercase">
        Варіанти
      </div>
      {/* багато варіантів — гортаються самі, «Загальне» завжди на місці */}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        {items.map((x) => (
          <SideTab
            key={x.key}
            selected={tab === x.key}
            {...common(x.key)}
            media={<ProductThumb product={{ id: x.key, name: x.label, photos: x.photos, mainPhoto: x.mainPhoto }} />}
            title={x.label}
            sub={x.sub}
            bad={x.bad}
            onRemove={x.removable ? () => onRemove(x.key) : undefined}
            dot={x.state === 'out' ? 'bg-destructive' : x.state === 'low' ? 'bg-gs-amber' : null}
          />
        ))}
      </div>
    </div>
  )
}

/** «Додати варіант» — унизу вкладки «Загальне»: заголовок, як у рядка розділу, і поля характеристик під ним. */
export function VariantAddSection({ id, children }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-3 flex-col gap-6">
      <div className="flex min-h-10 items-center gap-3">
        <Plus aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={`${id}-title`} className="text-sm font-medium">Додати варіант</span>
          <span className="text-xs text-muted-foreground">Колір, розмір, об’єм — кожне поєднання значень стане варіантом</span>
        </span>
      </div>
      {children}
    </section>
  )
}

/** Значення характеристики плашками в одному полі 40px (як «Штрихкоди»): Enter, кома чи вихід з поля — плашка. */
function ValuesInput({ fieldProps, values, onChange, placeholder }) {
  const [text, setText] = useState('')
  const inputRef = useRef(null)
  const stripRef = useRef(null)
  const lower = (t) => t.toLocaleLowerCase('uk')
  const add = (raw) => {
    const have = new Set(values.map(lower))
    const fresh = []
    // «0,5 л»: кома між цифрами — частина значення, а не роздільник
    for (const part of raw.split(/[;\n\t]+|,(?!\d)|(?<!\d),/)) {
      const value = part.trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!value || have.has(lower(value))) continue
      have.add(lower(value))
      fresh.push(value)
    }
    setText('')
    if (fresh.length) onChange([...values, ...fresh])
  }
  useEffect(() => {
    const strip = stripRef.current
    if (strip) strip.scrollLeft = strip.scrollWidth
  }, [values.length])
  return (
    <div
      data-addon-field=""
      className={cn('relative flex h-10 w-full min-w-0 cursor-text items-center overflow-hidden rounded-ctl bg-gs-field transition-[color,box-shadow,background-color] hover:bg-gs-field-hover has-[:focus-visible]:bg-gs-field-hover', fieldProps['aria-invalid'] && 'ring-2 ring-destructive')}
      onClick={(event) => event.target === event.currentTarget && inputRef.current?.focus()}
    >
      <div ref={stripRef} className="no-scrollbar flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto pl-1">
        {values.map((value) => (
          <span key={value} className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-gs-bg pl-3 text-sm">
            {value}
            <button
              type="button"
              aria-label={`Прибрати ${value}`}
              onClick={() => {
                onChange(values.filter((x) => x !== value))
                inputRef.current?.focus()
              }}
              className={cn('flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground', FOCUS)}
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          {...fieldProps}
          value={text}
          // кома після цифри — чекаємо, що далі: «0,5» чи «40, 41»
          onChange={(event) => (/[;\n\t]|(?<!\d),|,(?!\d|$)/.test(event.target.value) ? add(event.target.value) : setText(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && text.trim()) {
              event.preventDefault()
              add(text)
            } else if (event.key === 'Enter') event.preventDefault()
            else if (event.key === 'Backspace' && !text && values.length) {
              event.preventDefault()
              onChange(values.slice(0, -1))
            }
          }}
          onBlur={() => text.trim() && add(text)}
          autoComplete="off"
          placeholder={values.length ? 'Ще' : placeholder}
          className={cn('h-full min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-gs-placeholder', values.length ? 'px-2' : 'px-3')}
        />
      </div>
    </div>
  )
}
const EXAMPLES = ['Чорний, білий…', 'S, M, L…', 'Впишіть і Enter']
let rowSeq = 0
const row = (name) => ({ key: `o${++rowSeq}`, name, values: [] })

/**
 * «Додати варіант»: характеристики зі значеннями → усі поєднання одразу («Чорний, S · Чорний, M…»).
 * names — характеристики товару (ще немає — «Колір» і «Розмір»); existing — [{ key, label, options }]: такі самі поєднання
 * пропускаємо; firstNote(назва) — що перейде першому варіанту (звичайний товар, у якому щойно ввімкнули варіанти).
 */
export function VariantAdd({ names, existing, firstNote, onCreate }) {
  const id = useId()
  const [rows, setRows] = useState(() => (names.length ? names : ['Колір', 'Розмір']).map(row))
  const [copyFrom, setCopyFrom] = useState(existing[0]?.key ?? '')
  const set = (key, patch) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const have = new Set(existing.map((x) => optionsKey(x.options)))
  // понад дозволене — самих поєднань не рахуємо (їх можуть бути сотні тисяч), лише кажемо, що забагато
  const tooMany = combineCount(rows) > MAX_VARIANTS * 2
  const all = tooMany ? [] : combine(rows)
  const fresh = all.filter((options) => !have.has(optionsKey(options)))
  const left = MAX_VARIANTS - existing.length
  const twice = new Set(rows.map((r) => r.name.trim().toLocaleLowerCase('uk')).filter((n, i, l) => n && l.indexOf(n) !== i))
  const noName = rows.some((r) => r.values.length && !r.name.trim())
  const problem = noName ? 'Впишіть назву характеристики' : twice.size ? 'Характеристики мають бути різні' : tooMany || fresh.length > left ? `В одному товарі — до ${MAX_VARIANTS} варіантів` : ''
  return (
    <>
      {rows.map((r, i) => (
        <div key={r.key} className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <FormField id={`${id}-n-${r.key}`} label="Характеристика">
            {(f) => <Input {...f} value={r.name} maxLength={40} autoComplete="off" placeholder="Наприклад: Об’єм" onChange={(event) => set(r.key, { name: event.target.value })} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} />}
          </FormField>
          <FormField id={`${id}-v-${r.key}`} label="Значення">
            {(f) => (
              <div className="flex items-center gap-3">
                <ValuesInput fieldProps={f} values={r.values} placeholder={EXAMPLES[Math.min(i, 2)]} onChange={(values) => set(r.key, { values })} />
                {/* зайву характеристику, яку щойно додали, можна прибрати (ті, що вже є в товарі, — ні) */}
                {rows.length > 1 && !names.includes(r.name) && (
                  <Button type="button" variant="secondary" size="icon" className="shrink-0" aria-label={`Прибрати характеристику ${r.name || i + 1}`} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
                    <X aria-hidden="true" />
                  </Button>
                )}
              </div>
            )}
          </FormField>
        </div>
      ))}
      {rows.length < MAX_OPTIONS && (
        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={() => setRows((list) => [...list, row('')])}>
            <Plus aria-hidden="true" />
            Додати характеристику
          </Button>
        </div>
      )}
      {existing.length > 0 && (
        <FormField id={`${id}-copy`} label="Скопіювати дані з варіанта" description="Ціна, УКТЗЕД, ПДВ і характеристики. Штрихкод, артикул і залишок — свої">
          {(f) => (
            <Select value={copyFrom} onValueChange={setCopyFrom}>
              <SelectTrigger id={f.id} aria-describedby={f['aria-describedby']} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {existing.map((x) => (
                  <SelectItem key={x.key} value={x.key}>
                    {x.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Буде додано</span>
        <p aria-live="polite" className={cn('text-sm', problem ? 'text-destructive' : 'text-muted-foreground')}>
          {problem ||
            (fresh.length ? shortList(fresh.map((o) => labelOf(o).replaceAll(' ', ' '))) : all.length ? 'Такі варіанти вже є — впишіть інші значення' : 'Впишіть значення — варіанти складуться самі')}
        </p>
        {fresh.length > 0 && !problem && firstNote && <p className="text-sm text-muted-foreground">{firstNote(labelOf(fresh[0]))}</p>}
      </div>
      <div className="flex justify-end">
        {/* у «Загальному» головна дія — «Зберегти» внизу вікна; ця — без тла */}
        <Button type="button" variant="secondary" disabled={!fresh.length || Boolean(problem)} onClick={() => onCreate(fresh, copyFrom || null)}>
          {fresh.length ? `Створити ${plural(fresh.length, VARIANT_FORMS)}` : 'Створити варіанти'}
        </Button>
      </div>
    </>
  )
}
const shortList = (labels) => (labels.length > 30 ? `${labels.slice(0, 30).join(' · ')} і ще ${labels.length - 30}` : labels.join(' · '))

/** «Поставити всім…»: значення цього варіанта — решті (рядок є, лише коли в інших воно інше). */
export function ForAll({ text, button, onClick }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {text && <span className="min-w-0 flex-1 text-sm text-muted-foreground">{text}</span>}
      <Button type="button" variant="secondary" onClick={onClick}>
        {button}
      </Button>
    </div>
  )
}
