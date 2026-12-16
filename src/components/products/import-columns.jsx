import { ChevronLeft, ChevronRight, Columns3 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { columnLetter } from '@/lib/excel-template'
import { COLUMNS, FIELD_LABELS, VARIANT_HEADER, variantNameOf } from '@/lib/products-columns'
import { plural } from '@/lib/plural'
import { SUMMARY_ROW } from '@/components/summary'
import { cn } from '@/lib/utils'

const SKIP = '__skip'
const COLUMN_FORMS = ['стовпець', 'стовпці', 'стовпців']

/** Поля на вибір: усі поля товару (закупівля — лише з правом її бачити) і «Ваговий товар»; «Не завантажувати» — першим. */
const fieldOptions = (showPurchase) => [
  { value: SKIP, label: 'Не завантажувати' },
  ...COLUMNS.filter((c) => c.key !== 'id' && (showPurchase || !c.purchase)).map((c) => ({ value: c.key, label: c.header })),
  { value: 'weighed', label: FIELD_LABELS.weighed },
]

/** Стовпець «Розмір» з іншої програми можна вибрати характеристикою варіанта — «Варіант: Розмір». */
const withVariant = (options, column) => {
  const name = variantNameOf(column.key) ?? column.header.replace(/:/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
  return name ? [...options, { value: `variant:${name}`, label: `${VARIANT_HEADER}${name}` }] : options
}

/** Підсумок одним рядком: «Файл Checkbox · 7 у полях · 4 не потрібні · 1 перевірте». */
function summaryOf(columns, source) {
  const used = columns.filter((c) => c.key)
  const unsure = used.filter((c) => !c.sure)
  return [
    source && `Файл ${source}`,
    `${used.length} у полях`,
    columns.length - used.length > 0 && `${plural(columns.length - used.length, COLUMN_FORMS)} не завантажуємо`,
    unsure.length > 0 && `${unsure.length} перевірте`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Вибір поля для стовпця файлу: назва стовпця над полем, під полем — приклад значення й чому так (правило 5, «A1»). */
function ColumnField({ column, options, onChange, disabled }) {
  const id = `import-col-${column.index}`
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <label htmlFor={id} className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <span className="shrink-0 text-muted-foreground tabular-nums">{columnLetter(column.index)}</span>
        <span className="truncate">{column.header || 'Без назви'}</span>
        {column.key && !column.sure && <span className="shrink-0 text-xs font-normal text-gs-amber-fg">перевірте</span>}
      </label>
      <Select value={column.key ?? SKIP} onValueChange={(value) => onChange(column.index, value === SKIP ? null : value)} disabled={disabled}>
        <SelectTrigger id={id} className={cn('w-full', !column.key && 'text-muted-foreground')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {withVariant(options, column).map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="line-clamp-2 min-w-0 text-[13px] text-muted-foreground">
        {[column.sample && `Приклад: ${column.sample}`, column.note].filter(Boolean).join(' · ') || 'Порожній стовпець'}
      </span>
    </div>
  )
}

/**
 * Що куди лягло з файлу (власник 2026-12-09: «чтобы программа сама четко понимала что ей куда нужно поместить»): стовпці
 * файлу → поля товару, впізнані самі (lib/products-columns); не впевнені — «перевірте»; змінили поле — файл читається ще раз.
 * columns — preview.columns; onRemap({ [номер стовпця]: поле | null }).
 * Рядок-зведення «Стовпці файлу» відкриває підсторінку (власник вибрав «Б»); open / onOpen — керує вікно: поки вона
 * відкрита, таблиці рядків не видно. Поле застосовується одразу при виборі (файл перечитується), тож «Зберегти» не потрібне.
 */
export function ImportColumns({ columns, source, showPurchase, disabled, onRemap, open, onOpen }) {
  const options = fieldOptions(showPurchase)
  const change = (index, key) => {
    const next = Object.fromEntries(columns.map((c) => [c.index, c.key]))
    // поле в одного стовпця: забрали в іншого — той не завантажується
    for (const [i, k] of Object.entries(next)) if (key && k === key) next[i] = null
    next[index] = key
    onRemap(next)
  }
  const summary = summaryOf(columns, source)

  if (!open) {
    return (
      // рядок зведення — як усі (components/summary SUMMARY_ROW): 64px, значок 20px, тло лише при наведенні; виступає на поле
      // вікна (-mx-3), тож значок і текст — рівно з краєм решти вікна (12px), а лінія під ним — як у підсумку вище
      <div className="shrink-0 border-b border-gs-line">
        <button
          type="button"
          onClick={() => onOpen(true)}
          className={cn(SUMMARY_ROW, '-mx-3 w-[calc(100%+1.5rem)] text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue')}
        >
          <Columns3 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">Стовпці файлу</span>
            <span className="truncate text-xs text-muted-foreground">{summary}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    )
  }
  return (
    <section aria-label="Стовпці файлу" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <nav aria-label="Шлях" className="-ml-3 flex items-center">
        {/* шлях — як components/breadcrumbs (той веде лише за адресою, а тут підсторінка у вікні — крок назад кнопкою) */}
        <Button type="button" variant="secondary" size="sm" className="gap-1 bg-transparent px-3 font-medium text-muted-foreground hover:text-gs-1000 has-[>svg:first-child]:pl-3" onClick={() => onOpen(false)}>
          <ChevronLeft aria-hidden="true" className="sm:hidden" />
          Завантаження з Excel
        </Button>
        <ChevronRight className="size-4 text-muted-foreground max-sm:hidden" aria-hidden="true" />
        <span className="flex h-10 items-center px-3 text-sm font-medium max-sm:hidden">Стовпці файлу</span>
      </nav>
      <p className="max-w-[960px] text-sm text-muted-foreground">
        {summary}. Що не так — виберіть поле, і файл прочитається ще раз. «Не завантажувати» — стовпець пропускаємо.
      </p>
      <div className="grid grid-cols-1 max-w-[960px] gap-x-3 gap-y-6 sm:grid-cols-2">
        {columns.map((c) => (
          <ColumnField key={c.index} column={c} options={options} onChange={change} disabled={disabled} />
        ))}
      </div>
    </section>
  )
}
