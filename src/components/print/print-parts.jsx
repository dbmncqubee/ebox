import { useEffect, useId, useState } from 'react'
import { CircleCheck, Loader2, Minus, Plus } from 'lucide-react'

import { FIELD_BUTTON } from '@/components/field-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { usePrinterSettings } from '@/hooks/use-printers'
import { canChoosePrinter, escapeHtml, listPrinters, savePrinterSettings } from '@/lib/printers'

/**
 * Частини вікна друку — спільні для чека, етикетки й документа A4 (власник 2026-12-09: «для печати доп окно … в 2 слоя:
 * левая часть — этикетки, чеки, документы; справа выбор принтера в выпадающем списке, кнопка тест печати, ниже количество
 * копий и кнопка печать внизу справа»; вибрав варіант 1, «поменяй местами шаблоны и количество копий»: принтер → шаблон → копій).
 * Вкладку «Принтери» в налаштуваннях прибрано — принтер вибирають лише тут.
 */

/** Який принтер цього комп’ютера: ключ у lib/printers і слова для «Тест друку». */
const KINDS = {
  receipt: { key: 'receiptPrinter', sent: 'Пробний чек надіслано' },
  label: { key: 'labelPrinter', sent: 'Пробну етикетку надіслано' },
  doc: { key: 'docPrinter', sent: 'Пробний аркуш надіслано' },
}

/** Принтери комп’ютера — один раз на вікно. */
function usePrinterList() {
  const [state, setState] = useState({ list: [], loaded: false, error: '' })
  useEffect(() => {
    if (!canChoosePrinter()) return
    let alive = true
    listPrinters()
      .then((list) => alive && setState({ list, loaded: true, error: '' }))
      .catch(() => alive && setState({ list: [], loaded: true, error: 'Не вдалося отримати список принтерів' }))
    return () => {
      alive = false
    }
  }, [])
  return state
}

/**
 * «Принтер»: назва над полем; список принтерів → «Тест друку» в одному ряду (варіант 1). Вибраний раз — запам’ятовується
 * на цьому комп’ютері (окремо для чеків, етикеток і документів; для чеків — ще й окремо для кожної каси, kasaId), змінили — запам’ятовується новий.
 * «Тест друку» друкує пробний зразок на вибраний принтер і вікна НЕ закриває; під полем — «Пробний … надіслано на …».
 * Лише програма для Windows (власник 2026-12-09: «в вебверсии выбор принтера и тестовая печать вообще не должно быть») —
 * на сайті й телефоні друк іде через системне вікно, де принтер і вибирають; тут — нічого.
 */
export function PrinterField({ kind, kasaId = null, onTest, disabled = false }) {
  const id = useId()
  const { key, sent } = KINDS[kind]
  const settings = usePrinterSettings(kasaId)
  const { list, loaded, error: listError } = usePrinterList()
  const [testing, setTesting] = useState(false)
  const [note, setNote] = useState(null) // { ok, text }
  if (!canChoosePrinter()) return null

  const saved = settings[key]
  // не вибрано — типовий принтер Windows (на нього й піде друк)
  const fallback = list.find((p) => p.isDefault)?.name ?? ''
  const value = saved || fallback
  // збережений принтер, якого зараз немає в системі, усе одно показуємо
  const missing = saved && loaded && !list.some((p) => p.name === saved)
  const nameOf = (name) => list.find((p) => p.name === name)?.displayName || name

  const choose = (next) => {
    setNote(null)
    try {
      savePrinterSettings({ [key]: next }, kasaId)
    } catch (err) {
      setNote({ ok: false, text: err.message })
    }
  }
  const test = async () => {
    setTesting(true)
    setNote(null)
    try {
      await onTest()
      setNote({ ok: true, text: `${sent} на ${nameOf(value) || 'типовий принтер'}` })
    } catch (err) {
      setNote({ ok: false, text: err?.message || 'Не вдалося надрукувати. Перевірте принтер.' })
    } finally {
      setTesting(false)
    }
  }

  const problem = note && !note.ok ? note.text : listError
  return (
    <div className="flex flex-col gap-3">
      <Label htmlFor={`${id}-printer`}>Принтер</Label>
      <div className="flex items-center gap-3">
        <Select value={value || undefined} onValueChange={choose} disabled={disabled || (loaded && list.length === 0 && !missing)}>
          <SelectTrigger id={`${id}-printer`} className="min-w-0 flex-1">
            <SelectValue placeholder={loaded ? 'Принтерів не знайдено' : 'Шукаємо принтери…'} />
          </SelectTrigger>
          <SelectContent position="popper">
            {list.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                {p.displayName || p.name}
                {p.isDefault ? ' · типовий' : ''}
              </SelectItem>
            ))}
            {missing && <SelectItem value={saved}>{saved} · не знайдено</SelectItem>}
          </SelectContent>
        </Select>
        <Button type="button" variant="secondary" className="shrink-0" disabled={disabled || testing || !value} onClick={test}>
          {testing && <Loader2 className="animate-spin" aria-hidden="true" />}
          Тест друку
        </Button>
      </div>
      {note?.ok && (
        <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CircleCheck className="size-4 shrink-0 text-gs-green" aria-hidden="true" />
          {note.text}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}

export const MAX_COPIES = 999

/** Скільки копій у полі: число від 1 до MAX_COPIES або null. */
export function copiesCount(text) {
  const count = Math.round(Number(text))
  return Number.isFinite(count) && count >= 1 && count <= MAX_COPIES ? count : null
}

/** «Копій»: − поле + — одне ціле 40px; Enter — друкувати. */
export function CopiesField({ id = 'print-copies', value, onChange, onEnter, inputRef, hidden = false }) {
  const count = copiesCount(value)
  const set = (next) => onChange(String(Math.min(MAX_COPIES, Math.max(1, next))))
  return (
    <div className="flex flex-col gap-3" hidden={hidden}>
      <Label htmlFor={id}>Копій</Label>
      <div className="bg-gs-field flex h-10 items-center overflow-hidden rounded-md px-1 has-[[aria-invalid=true]]:bg-destructive/10">
        <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label="Менше копій" disabled={!count || count <= 1} onClick={() => set(count - 1)}>
          <Minus aria-hidden="true" />
        </Button>
        <Input
          ref={inputRef}
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 3))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onEnter?.()
            }
          }}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={count ? undefined : true}
          className="h-full flex-1 rounded-none border-0 bg-transparent text-center tabular-nums shadow-none hover:shadow-none focus-visible:shadow-none focus-visible:ring-0 focus-visible:bg-transparent dark:bg-transparent"
        />
        <Button type="button" variant="bare" size="icon" className={FIELD_BUTTON} aria-label="Більше копій" disabled={count === MAX_COPIES} onClick={() => set((count ?? 0) + 1)}>
          <Plus aria-hidden="true" />
        </Button>
      </div>
      {!count && <p className="text-sm text-destructive">Від 1 до {MAX_COPIES}</p>}
    </div>
  )
}

/** Пробний чек — «Тест друку» у вікні чека. */
export const SAMPLE_RECEIPT = Object.freeze({
  type: 'sale',
  mode: 'test',
  number: '0',
  total: 100,
  payments: { cash: 100, card: 0, received: 100, change: 0 },
  lines: [{ name: 'Тестовий друк', sku: '', quantity: 1, unit: 'pcs', price: 100 }],
  cashierName: '',
})

/** Пробна етикетка — «Тест друку» у вікні етикетки (за вибраним шаблоном). */
export const SAMPLE_PRODUCT = Object.freeze({ name: 'Тестова етикетка', sku: '4820000000000' })

/** Пробна сторінка A4: рамка по полях і підпис — видно, що аркуш і поля правильні. */
export function sampleA4() {
  const when = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'short', timeStyle: 'short' }).format(new Date())
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Пробний друк A4</title>
<style>@page { size: A4; margin: 15mm; } * { box-sizing: border-box; margin: 0; } html, body { background: #fff; }
body { width: 180mm; height: 267mm; border: 0.4mm solid #000; padding: 10mm; font-family: Arial, Helvetica, sans-serif; color: #000; display: flex; flex-direction: column; gap: 4mm; }
h1 { font-size: 16pt; }</style></head><body>
<h1>Пробний друк A4</h1><p>EBox · ${escapeHtml(when)}</p><p>Рамка має йти по полях 15 мм з усіх боків аркуша.</p></body></html>`
}
