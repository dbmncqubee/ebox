import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Search } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { FONT_CATEGORIES, loadFontCatalog, loadFontPreview, loadGoogleFonts } from '@/lib/google-fonts'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/empty-state'

const PAGE = 60

/**
 * Поле «Шрифт» для етикеток і чеків: кнопка 40px (назва шрифту його ж шрифтом → ⌄) відкриває
 * вікно «Шрифт» — увесь каталог Google Fonts (лише вони, жодних системних).
 * value — { family, weights }; onChange({ family, weights, mono, cyrillic }).
 */
export function FontPicker({ id, label = 'Шрифт', value, onChange }) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (value?.family) loadGoogleFonts([value])
  }, [value])

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Label htmlFor={id}>{label}</Label>
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="bg-gs-bg shadow-gs-border flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left transition-[color,box-shadow] outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      >
        <span className="min-w-0 flex-1 truncate text-sm" style={{ fontFamily: `'${value?.family}'` }}>
          {value?.family}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      <FontDialog
        open={open}
        onOpenChange={setOpen}
        value={value}
        onPick={(font) => {
          loadGoogleFonts([font])
          onChange(font)
          setOpen(false)
        }}
      />
    </div>
  )
}

/**
 * Вікно «Шрифт» (до 512px, висота до 640px): закріплені пошук (40px) → тип (список) і «Лише з
 * кирилицею» (з sm у ряд, 16px); під ними список, що прокручується: рядок від 48px — назва
 * своїм шрифтом → позначки «моноширинний» / «без кирилиці» → ✓ у вибраного. Шрифти для прев’ю
 * підвантажуються, лише коли рядок видно (тільки літери назви).
 */
function FontDialog({ open, onOpenChange, value, onPick }) {
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [cyrillicOnly, setCyrillicOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const listRef = useRef(null)

  // кожне відкриття — порожній пошук, усі типи
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setQuery('')
      setCategory('all')
      setLimit(PAGE)
    }
  }

  useEffect(() => {
    if (!open || catalog) return
    let alive = true
    loadFontCatalog()
      .then((list) => alive && setCatalog(list))
      .catch(() => alive && setError('Не вдалося завантажити список шрифтів. Перевірте інтернет.'))
    return () => {
      alive = false
    }
  }, [open, catalog])

  const filtered = useMemo(() => {
    if (!catalog) return []
    const needle = query.trim().toLowerCase()
    const list = catalog.filter(
      (f) =>
        (category === 'all' || f.category === category) &&
        (!cyrillicOnly || f.cyrillic) &&
        (!needle || f.family.toLowerCase().includes(needle))
    )
    // вибраний шрифт — першим (якщо підходить під фільтри)
    const index = list.findIndex((f) => f.family === value?.family)
    if (index > 0) list.unshift(...list.splice(index, 1))
    return list
  }, [catalog, query, category, cyrillicOnly, value?.family])

  const shown = filtered.slice(0, limit)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg sm:h-[min(40rem,calc(100dvh-2rem))]" bodyClassName="overflow-hidden">
        <DialogHeader>
          <DialogTitle>Шрифт</DialogTitle>
        </DialogHeader>

        {/* пошук → тип і кирилиця: закріплені */}
        <div className="flex shrink-0 flex-col gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setLimit(PAGE)
                listRef.current?.scrollTo({ top: 0 })
              }}
              placeholder="Назва шрифту"
              aria-label="Пошук шрифту"
              className="pl-9"
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Select
              value={category}
              onValueChange={(next) => {
                setCategory(next)
                setLimit(PAGE)
                listRef.current?.scrollTo({ top: 0 })
              }}
            >
              <SelectTrigger aria-label="Тип шрифту" className="w-full sm:w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {FONT_CATEGORIES.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <Switch checked={cyrillicOnly} onCheckedChange={(next) => {
                setCyrillicOnly(next)
                setLimit(PAGE)
              }} />
              Лише з кирилицею
            </label>
          </div>
        </div>

        <div
          ref={listRef}
          className="-mx-2 min-h-0 flex-1 overflow-y-auto border-t px-2 pt-2 max-sm:max-h-[60dvh]"
          onScroll={(event) => {
            const el = event.currentTarget
            if (el.scrollTop + el.clientHeight > el.scrollHeight - 400 && limit < filtered.length) setLimit((n) => n + PAGE)
          }}
        >
          {error ? (
            <p role="alert" className="py-8 text-center text-sm text-destructive">
              {error}
            </p>
          ) : !catalog ? (
            <div className="flex justify-center py-8 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" aria-label="Завантажуємо шрифти" />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState title="Нічого не знайдено" plain />
          ) : (
            <ul role="listbox" aria-label="Шрифти Google" className="flex flex-col gap-3 pb-2">
              {shown.map((font) => (
                <FontRow key={font.family} font={font} root={listRef} selected={font.family === value?.family} onPick={onPick} />
              ))}
            </ul>
          )}
        </div>
        <p role="status" className="sr-only">
          {catalog ? `Шрифтів: ${filtered.length}` : ''}
        </p>
      </DialogContent>
    </Dialog>
  )
}

/** Рядок шрифту: прев’ю назви підвантажується, коли рядок з’являється в списку. */
function FontRow({ font, root, selected, onPick }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loadFontPreview(font)
          observer.disconnect()
        }
      },
      { root: root.current, rootMargin: '200px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [font, root])

  return (
    <li ref={ref} role="option" aria-selected={selected}>
      <Button
        type="button"
        variant="bare"
        onClick={() => onPick({ family: font.family, weights: font.weights, mono: font.mono, cyrillic: font.cyrillic })}
        className={cn('h-auto min-h-12 w-full justify-start gap-2 px-3 py-2 text-left font-normal', selected && 'bg-accent')}
      >
        <span className="min-w-0 flex-1 truncate text-lg" style={{ fontFamily: `'${font.family}'` }}>
          {font.family}
        </span>
        {font.mono && <span className="shrink-0 text-xs text-muted-foreground">моноширинний</span>}
        {!font.cyrillic && <span className="shrink-0 text-xs text-muted-foreground">без кирилиці</span>}
        <Check className={cn('size-4 shrink-0', !selected && 'invisible')} aria-hidden="true" />
      </Button>
    </li>
  )
}
