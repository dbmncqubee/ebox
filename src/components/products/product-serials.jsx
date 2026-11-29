import { useMemo, useRef, useState } from 'react'
import { Plus, ScanBarcode, X } from 'lucide-react'

import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'
import { Pill, PillRow } from '@/components/pill'
import { BarcodeScannerDialog } from '@/components/store/barcode-scanner-dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Hint } from '@/components/ui/tooltip'
import { instanceConflicts, instanceIndex, instancesOf, MAX_SERIAL_FIELDS, serialFields, shortDate } from '@/lib/serial-core'
import { cn, newId } from '@/lib/utils'
import { keyOf } from '@/components/products/product-variants'
import { optionLabel, optionsOf } from '@/lib/variants'

/*
 * «Унікальні номери» у вікні товару (рішення власника 2026-11-28, макет V3aS9ubiFDgZvvLNHAUFb9; дані — lib/serial-core.js):
 * назви номерів («Номер рами», «Номер двигуна») — пігулками-полями; екземпляри — рядками, у кожному свій номер на кожну назву
 * (моноширинним), камера (лише сенсорні пристрої) і × (лише для ще не збереженого / непроданого). Кількість = екземпляри у залишку.
 * З варіантами — у кожного варіанту свої екземпляри, назви номерів спільні.
 */

/** Готові назви номерів — одним натисканням. */
const FIELD_PRESETS = ['Номер рами', 'Номер двигуна', 'Серійний номер', 'IMEI', 'VIN']

/** Порожній стан: вимкнено. rows — { [ключ варіанту | '']: [рядок] }, removed — збережені екземпляри, прибрані у вікні. */
export const emptySerial = () => ({ on: false, fields: [], rows: {}, removed: [], error: '' })

/** Рядок екземпляра у вікні: saved — уже є в товарі (продано — не змінюється). */
export const newInstanceRow = (count, locationId) => ({ id: newId(), values: Array.from({ length: count }, () => ''), status: 'stock', locationId, saved: false })

/** Стан з товару (і всієї групи варіантів): ключ — значення характеристик варіанту (як у таблиці варіантів), звичайний товар — ''. */
export function serialOf(product, products) {
  const fields = serialFields(product)
  if (!fields.length) return emptySerial()
  const group = product.variant?.groupId ? products.filter((p) => p.networkId === product.networkId && p.variant?.groupId === product.variant.groupId) : [product]
  const rows = {}
  for (const p of group) {
    const key = p.variant ? keyOf(optionsOf(p)) : ''
    rows[key] = instancesOf(p).map((x) => ({ ...x, values: fields.map((_, i) => x.values?.[i] ?? ''), saved: true, productId: p.id, variantLabel: p.variant ? optionLabel(p) : '' }))
  }
  return { ...emptySerial(), on: true, fields: [...fields], rows }
}

const filled = (row) => row.values.some((v) => String(v ?? '').trim())
const complete = (row) => row.values.every((v) => String(v ?? '').trim())
/** Рядки, що підуть у збереження: збережені + нові з хоч одним номером. */
export const keptRows = (rows) => (rows ?? []).filter((r) => r.saved || filled(r))
/** Скільки у залишку в точці (кількість товару = екземпляри). */
export const stockCount = (rows, locationId) => keptRows(rows).filter((r) => r.status === 'stock' && (!r.saved || r.locationId === locationId)).length

/** Назви номерів без зайвих пробілів (позиції ті самі, що в values екземплярів). */
export const cleanFields = (fields) => fields.map((f) => String(f ?? '').trim().replace(/\s+/g, ' '))

/**
 * Що не так перед збереженням (або ''): назви — хоч одна, без повторів; у кожного екземпляра — усі номери;
 * conflicts — повтори в мережі (useInstanceConflicts).
 */
export function serialProblem(state, conflicts) {
  if (!state.on) return ''
  const names = cleanFields(state.fields)
  if (!names.length || names.some((n) => !n)) return 'Впишіть назву кожного номера — наприклад «Номер рами»'
  if (new Set(names.map((n) => n.toLocaleLowerCase('uk'))).size !== names.length) return 'Назви номерів повторюються'
  for (const rows of Object.values(state.rows)) {
    // новий екземпляр — усі номери; у збереженого (додали ще одну назву номера) порожній номер можна лишити
    if (keptRows(rows).some((r) => !r.saved && !complete(r))) return `Впишіть усі номери екземпляра: ${names.join(', ')}`
  }
  if (conflicts.size) return [...conflicts.values()][0][0]
  return ''
}

/** Екземпляри для збереження товару (ключ варіанту): { serial, instances, instancesRemoved } або { serial: null }. */
export function serialPayload(state, key, locationId) {
  if (!state.on) return { serial: null }
  const fields = cleanFields(state.fields)
  const instances = keptRows(state.rows[key]).map((r) => ({
    ...(r.saved ? r : {}),
    id: r.id,
    values: r.values.map((v) => String(v ?? '').trim()),
    status: r.saved ? r.status : 'stock',
    locationId: r.saved ? r.locationId : locationId,
    createdAt: r.createdAt ?? new Date().toISOString(),
  }))
  // службові поля вікна — геть
  const clean = instances.map(({ saved: _s, productId: _p, variantLabel: _v, ...x }) => x)
  return { serial: { fields }, instances: clean, instancesRemoved: state.removed }
}

/**
 * Повтори номерів: Map(id екземпляра → [повідомлення]) — серед усієї мережі (без товарів цієї групи — їх рахуємо з вікна)
 * і всередині вікна. groupIds — товари, які зараз редагуються.
 */
export function useInstanceConflicts(state, products, networkId, groupIds, placeName) {
  return useMemo(() => {
    const out = new Map()
    if (!state.on) return out
    const fields = cleanFields(state.fields)
    const except = new Set(groupIds)
    const index = instanceIndex(products.filter((p) => !except.has(p.id)), networkId)
    const entries = Object.values(state.rows).flatMap((rows) => keptRows(rows).map((item) => ({ item, fields })))
    for (const c of instanceConflicts(entries, index, placeName)) out.set(c.id, [...(out.get(c.id) ?? []), c.message])
    return out
  }, [state, products, networkId, groupIds, placeName])
}

/**
 * Назви номерів — скільки завгодно й які завгодно (власник вписує свою назву; «Швидко додати» — лише підказки):
 * поле на кожну, × — прибрати (не можна, якщо в збережених екземплярах є номер цієї назви).
 */
export function SerialFields({ idPrefix, state, onChange, lockedIndexes = new Set() }) {
  const fields = state.fields
  const setFields = (next, map) => onChange({ ...state, fields: next, rows: map ? Object.fromEntries(Object.entries(state.rows).map(([k, rows]) => [k, rows.map((r) => ({ ...r, values: map(r.values) }))])) : state.rows, error: '' })
  // «+ Номер» — нове поле одразу з курсором: вписати свою назву
  const [focusIndex, setFocusIndex] = useState(-1)
  const add = (name = '') => {
    if (!name) setFocusIndex(fields.length)
    setFields([...fields, name], (values) => [...values, ''])
  }
  const remove = (index) => setFields(fields.filter((_, i) => i !== index), (values) => values.filter((_, i) => i !== index))
  const used = new Set(cleanFields(fields).map((f) => f.toLocaleLowerCase('uk')))
  const presets = FIELD_PRESETS.filter((p) => !used.has(p.toLocaleLowerCase('uk')))
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Які номери в кожного екземпляра</span>
      {/* назви — одна під одною, «+ Номер» під ними (як «+ Характеристика» у варіантів, рішення власника 2026-11-29) */}
      <div className="flex flex-col gap-2">
        {fields.map((name, index) => (
          <AddonField key={index} className="w-full sm:w-64">
            <AddonInput
              id={`${idPrefix}-field-${index}`}
              value={name}
              onChange={(e) => setFields(fields.map((f, i) => (i === index ? e.target.value : f)))}
              maxLength={60}
              autoComplete="off"
              placeholder="Назва, напр. Номер рами"
              aria-label={`Назва номера ${index + 1}`}
              autoFocus={index === focusIndex}
            />
            {fields.length > 1 && !lockedIndexes.has(index) && (
              <Hint label="Прибрати номер">
                <AddonButton aria-label={`Прибрати «${name || 'номер'}»`} className="px-2" onClick={() => remove(index)}>
                  <X aria-hidden="true" />
                </AddonButton>
              </Hint>
            )}
          </AddonField>
        ))}
      </div>
      {fields.length < MAX_SERIAL_FIELDS && presets.length > 0 && (
        <PillRow label="Швидко додати номер" wrap>
          {presets.map((p) => (
            <Pill
              key={p}
              className="h-7 px-2 text-xs"
              onClick={() => {
                // перша порожня назва — заповнити, інакше нова
                const empty = fields.findIndex((f) => !String(f).trim())
                if (empty >= 0) setFields(fields.map((f, i) => (i === empty ? p : f)))
                else add(p)
              }}
            >
              + {p}
            </Pill>
          ))}
        </PillRow>
      )}
      {fields.length < MAX_SERIAL_FIELDS && (
        <div>
          <Button type="button" variant="secondary" onClick={() => add()}>
            <Plus aria-hidden="true" />
            Номер
          </Button>
        </div>
      )}
    </div>
  )
}

/** Номери одного екземпляра: поле на кожну назву (моноширинне), камера в полі — лише на сенсорних пристроях. */
function InstanceInputs({ fields, row, label, editable, invalid, onValue, onScan }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap gap-2">
      {fields.map((name, i) =>
        editable ? (
          <AddonField key={i} className="w-full sm:w-52">
            <AddonInput
              value={row.values[i] ?? ''}
              onChange={(e) => onValue(i, e.target.value)}
              maxLength={60}
              spellCheck={false}
              autoComplete="off"
              placeholder={name || 'Номер'}
              aria-label={`${name || 'Номер'}${label ? ` · ${label}` : ''}`}
              aria-invalid={invalid ? true : undefined}
              className="font-mono text-xs"
            />
            <AddonButton aria-label={`Сканувати «${name || 'номер'}» камерою`} className="px-2 pointer-fine:hidden" onClick={() => onScan(i)}>
              <ScanBarcode aria-hidden="true" />
            </AddonButton>
          </AddonField>
        ) : (
          <span key={i} className="flex min-h-9 items-center font-mono text-xs break-all">
            {row.values[i] || '—'}
          </span>
        )
      )}
    </div>
  )
}

/** Сканер камерою для поля номера: { key, id, index } — що заповнюємо. */
function useScan(state, onChange) {
  const [target, setTarget] = useState(null)
  const dialog = (
    <BarcodeScannerDialog
      open={Boolean(target)}
      onOpenChange={(open) => !open && setTarget(null)}
      onDetected={(code) => {
        const { key, id, index } = target
        onChange({ ...state, rows: { ...state.rows, [key]: (state.rows[key] ?? []).map((r) => (r.id === id ? { ...r, values: r.values.map((v, i) => (i === index ? code : v)) } : r)) }, error: '' })
        setTarget(null)
      }}
    />
  )
  return { dialog, scan: setTarget }
}

/**
 * Екземпляри нового товару (вкладка «Основне»): рядок — номери + камера + ×; «+ ще екземпляр». sections — [{ key, label }]
 * (з варіантами — кожен варіант своїм блоком; звичайний товар — один без назви).
 */
export function InstanceList({ state, onChange, sections, conflicts, storeId }) {
  const fields = cleanFields(state.fields)
  const { dialog, scan } = useScan(state, onChange)
  const setRows = (key, rows) => onChange({ ...state, rows: { ...state.rows, [key]: rows }, error: '' })
  // порожній блок — один порожній рядок одразу; його id — сталий між показами (поле не втрачає фокус на першій літері)
  const blank = useRef(new Map())
  const blankRow = (key) => {
    if (!blank.current.has(key)) blank.current.set(key, newInstanceRow(fields.length, storeId))
    const row = blank.current.get(key)
    return row.values.length === fields.length ? row : { ...row, values: fields.map(() => '') }
  }
  return (
    <div className="flex flex-col gap-4">
      {dialog}
      {sections.map(({ key, label }) => {
        const rows = state.rows[key]?.length ? state.rows[key] : [blankRow(key)]
        const count = keptRows(rows).length
        return (
          <section key={key || 'main'} aria-label={label ? `Екземпляри «${label}»` : 'Екземпляри'} className="flex flex-col gap-2">
            <h3 className="text-sm font-medium tabular-nums">
              {label ? `${label} · ` : 'Екземпляри · '}
              {count} шт.
            </h3>
            <ul className="flex flex-col gap-2">
              {rows.map((row, n) => {
                const problems = conflicts.get(row.id)
                return (
                  <li key={row.id} className="flex flex-col gap-1">
                    <div className="flex items-start gap-2">
                      <span className="flex min-h-9 w-6 shrink-0 items-center text-xs text-muted-foreground tabular-nums">{n + 1}</span>
                      <InstanceInputs
                        fields={fields}
                        row={row}
                        label={label}
                        editable
                        invalid={Boolean(problems)}
                        onValue={(i, value) => setRows(key, rows.map((r) => (r.id === row.id ? { ...r, values: r.values.map((v, j) => (j === i ? value : v)) } : r)))}
                        onScan={(index) => {
                          if (!state.rows[key]?.length) setRows(key, rows)
                          scan({ key, id: row.id, index })
                        }}
                      />
                      <Hint label="Прибрати">
                        <Button type="button" variant="secondary" size="icon" aria-label={`Прибрати екземпляр ${n + 1}`} onClick={() => setRows(key, rows.filter((r) => r.id !== row.id))}>
                          <X aria-hidden="true" />
                        </Button>
                      </Hint>
                    </div>
                    {problems?.map((m) => (
                      <p key={m} role="alert" className="pl-8 text-xs font-medium text-destructive">
                        {m}
                      </p>
                    ))}
                  </li>
                )
              })}
            </ul>
            <div>
              <Button type="button" variant="secondary" onClick={() => setRows(key, [...rows, newInstanceRow(fields.length, storeId)])}>
                <Plus aria-hidden="true" />
                ще екземпляр
              </Button>
            </div>
          </section>
        )
      })}
    </div>
  )
}

const FILTERS = [
  { value: 'all', label: 'Усі' },
  { value: 'stock', label: 'У залишку' },
  { value: 'sold', label: 'Продані' },
]

/**
 * Вкладка «Екземпляри · N» (наявний товар): таблиця всіх екземплярів — варіант, номери, стан («У залишку · Магазин» /
 * «Продано 12.11.26 · Чек № 42 · покупець»), фільтр «Усі / У залишку / Продані», «+ Екземпляр» (у цій точці).
 * Номери змінюються в ще не збережених і непроданих тут; продане не прибирається й не перейменовується.
 * canStock — правила «Інвентаризація» й «Проводити документи» (екземпляр — це залишок): без них лише змінити номер.
 */
export function InstancesTab({ state, onChange, sections, conflicts, storeId, placeName, canStock }) {
  const fields = cleanFields(state.fields)
  const [filter, setFilter] = useState('all')
  const [target, setTarget] = useState(sections[0]?.key ?? '')
  const { dialog, scan } = useScan(state, onChange)
  const all = sections.flatMap(({ key, label }) => (state.rows[key] ?? []).map((row) => ({ key, label, row })))
  const shown = all.filter(({ row }) => filter === 'all' || (filter === 'sold' ? row.status === 'sold' : row.status !== 'sold'))
  const counts = { all: all.length, stock: all.filter((x) => x.row.status !== 'sold').length, sold: all.filter((x) => x.row.status === 'sold').length }
  const setRow = (key, id, patch) => onChange({ ...state, rows: { ...state.rows, [key]: state.rows[key].map((r) => (r.id === id ? { ...r, ...patch } : r)) }, error: '' })
  const remove = (key, row) =>
    onChange({ ...state, rows: { ...state.rows, [key]: state.rows[key].filter((r) => r.id !== row.id) }, removed: row.saved ? [...state.removed, row.id] : state.removed, error: '' })
  const add = () => {
    const key = sections.some((s) => s.key === target) ? target : (sections[0]?.key ?? '')
    onChange({ ...state, rows: { ...state.rows, [key]: [...(state.rows[key] ?? []), newInstanceRow(fields.length, storeId)] }, error: '' })
    setFilter((f) => (f === 'sold' ? 'all' : f))
  }
  const withVariant = sections.length > 1 || Boolean(sections[0]?.label)
  return (
    <div className="flex flex-col gap-3">
      {dialog}
      <div className="flex flex-wrap items-center gap-3">
        <PillRow label="Які екземпляри показати" className="mr-auto">
          {FILTERS.map((f) => (
            <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label} · {counts[f.value]}
            </Pill>
          ))}
        </PillRow>
        {canStock && (
          <div className="flex items-center gap-2">
            {sections.length > 1 && (
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger className="w-40" aria-label="Варіант нового екземпляра">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {sections.map((s) => (
                    <SelectItem key={s.key} value={s.key}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button type="button" variant="secondary" onClick={add}>
              <Plus aria-hidden="true" />
              Екземпляр
            </Button>
          </div>
        )}
      </div>
      {!canStock && <p className="text-xs text-muted-foreground">Додати чи прибрати екземпляр — з правилами «Інвентаризація» й «Проводити документи». Номер непроданого можна змінити.</p>}
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-left text-xs text-gs-900">
              {withVariant && <th className="h-8 border-b border-gs-a400 px-1 font-medium">Варіант</th>}
              <th className="h-8 border-b border-gs-a400 px-1 font-medium">{fields.join(' · ') || 'Номери'}</th>
              <th className="h-8 border-b border-gs-a400 px-1 font-medium">Стан</th>
              <th className="h-8 border-b border-gs-a400 px-1">
                <span className="sr-only">Прибрати</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={withVariant ? 4 : 3} className="px-1 py-6 text-center text-sm text-muted-foreground">
                  {all.length ? 'Таких екземплярів немає' : 'Екземплярів ще немає — додайте «+ Екземпляр» або приходом'}
                </td>
              </tr>
            )}
            {shown.map(({ key, label, row }) => {
              const sold = row.status === 'sold'
              const here = !row.saved || row.locationId === storeId
              const editable = !sold && here
              const problems = conflicts.get(row.id)
              return (
                <tr key={row.id} className="align-top">
                  {withVariant && <td className="px-1 py-1 font-medium whitespace-nowrap">{label || '—'}</td>}
                  <td className="px-1 py-1">
                    <InstanceInputs
                      fields={fields}
                      row={row}
                      label={label}
                      editable={editable}
                      invalid={Boolean(problems)}
                      onValue={(i, value) => setRow(key, row.id, { values: row.values.map((v, j) => (j === i ? value : v)) })}
                      onScan={(index) => scan({ key, id: row.id, index })}
                    />
                    {problems?.map((m) => (
                      <p key={m} role="alert" className="mt-1 text-xs font-medium text-destructive">
                        {m}
                      </p>
                    ))}
                  </td>
                  <td className={cn('px-1 py-1 text-xs', sold ? 'text-muted-foreground' : 'text-gs-1000')}>
                    <span className="flex min-h-9 items-center">
                      {sold
                        ? ['Продано', row.soldAt ? shortDate(row.soldAt) : ''].filter(Boolean).join(' ') +
                          (row.receiptNumber != null ? ` · Чек № ${row.receiptNumber}` : '') +
                          (row.customerName ? ` · ${row.customerName}` : '')
                        : row.saved
                          ? `У залишку · ${placeName(row.locationId) || 'інша точка'}`
                          : `Новий · ${placeName(storeId)}`}
                    </span>
                  </td>
                  <td className="px-1 py-1">
                    {editable && (canStock || !row.saved) && (
                      <Hint label={row.saved ? 'Прибрати екземпляр (після «Зберегти»)' : 'Прибрати'}>
                        <Button type="button" variant="secondary" size="icon" aria-label={`Прибрати екземпляр ${row.values.filter(Boolean).join(' ')}`} onClick={() => remove(key, row)}>
                          <X aria-hidden="true" />
                        </Button>
                      </Hint>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Компактний рядок номерів екземпляра для списків (панель товару, каса): «LFB0123 · EN77801». */
export const instanceShort = (item) => (item?.values ?? []).filter(Boolean).join(' · ')

/** Поле номерів для документа приходу: ті самі рядки (номери + камера + ×) без стану вікна товару. */
export function DocInstanceRows({ fields, rows, onChange, label, problems = new Map() }) {
  const [target, setTarget] = useState(null)
  return (
    <div className="flex flex-col gap-2">
      <BarcodeScannerDialog
        open={Boolean(target)}
        onOpenChange={(open) => !open && setTarget(null)}
        onDetected={(code) => {
          onChange(rows.map((r) => (r.id === target.id ? { ...r, values: r.values.map((v, i) => (i === target.index ? code : v)) } : r)))
          setTarget(null)
        }}
      />
      <ul className="flex flex-col gap-2">
        {rows.map((row, n) => (
          <li key={row.id} className="flex flex-col gap-1">
            <div className="flex items-start gap-2">
              <span className="flex min-h-9 w-5 shrink-0 items-center text-xs text-muted-foreground tabular-nums">{n + 1}</span>
              <InstanceInputs
                fields={fields}
                row={row}
                label={label}
                editable
                invalid={problems.has(row.id)}
                onValue={(i, value) => onChange(rows.map((r) => (r.id === row.id ? { ...r, values: r.values.map((v, j) => (j === i ? value : v)) } : r)))}
                onScan={(index) => setTarget({ id: row.id, index })}
              />
              <Button type="button" variant="secondary" size="icon-sm" className="mt-1" aria-label={`Прибрати екземпляр ${n + 1}`} onClick={() => onChange(rows.filter((r) => r.id !== row.id))}>
                <X aria-hidden="true" />
              </Button>
            </div>
            {problems.get(row.id) && (
              <p role="alert" className="pl-7 text-xs font-medium text-destructive">
                {problems.get(row.id)}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, { id: newId(), values: fields.map(() => '') }])}>
          <Plus aria-hidden="true" />
          ще екземпляр
        </Button>
      </div>
    </div>
  )
}

