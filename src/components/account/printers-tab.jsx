import { useEffect, useId, useState } from 'react'
import { Printer } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePrinterSettings } from '@/hooks/use-printers'
import { DEFAULT_LABEL_TEMPLATE, labelHtml, printPageSize } from '@/lib/label-templates'
import {
  canChoosePrinter,
  escapeHtml,
  listPrinters,
  printA4,
  printLabelHtml,
  savePrinterSettings,
} from '@/lib/printers'
import { printReceipt } from '@/lib/receipt-print'
import { FieldPair, FormBox, RowActions, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'

const SAMPLE_PRODUCT = { name: 'Тестова етикетка', sku: '4820000000000' }
const SAMPLE_RECEIPT = {
  type: 'sale',
  mode: 'test',
  number: '0',
  total: 100,
  payments: { cash: 100, card: 0, received: 100, change: 0 },
  lines: [{ name: 'Тестовий друк', sku: '', quantity: 1, unit: 'pcs', price: 100 }],
  cashierName: '',
}

/**
 * Вкладка «Принтери» (лише програма для комп’ютера): для етикеток, чеків і документів A4 — системний
 * принтер (друк напряму, без вікна); «Пробний друк».
 * Розмір і вигляд етикетки й чека (ширина стрічки теж) — у шаблонах мережі (налаштування мережі → «Друк»).
 * Будова — як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»): розділ («Етикетки», «Чеки», «Документи (A4)») →
 * картка-форма: «Принтер» (список) і «Пробний друк» (кнопка «Надрукувати») — в один ряд, назва над значенням.
 * Збереження одразу після вибору. Принтери цього пристрою.
 */
export function PrintersTab() {
  const settings = usePrinterSettings()
  const [printers, setPrinters] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!canChoosePrinter()) return
    let alive = true
    listPrinters()
      .then((list) => alive && setPrinters(list))
      .catch(() => alive && setError('Не вдалося отримати список принтерів'))
    return () => {
      alive = false
    }
  }, [])

  const save = (patch) => {
    setError('')
    try {
      savePrinterSettings(patch)
    } catch (err) {
      setError(err.message)
    }
  }
  const run = async (job) => {
    setError('')
    try {
      await job()
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    }
  }

  const sections = [
    {
      title: 'Етикетки',
      sample: 'Надрукувати пробну етикетку',
      printer: settings.labelPrinter,
      onPrinter: (value) => save({ labelPrinter: value }),
      onTest: () =>
        run(() =>
          printLabelHtml(() => labelHtml(SAMPLE_PRODUCT, '100,00 ₴', DEFAULT_LABEL_TEMPLATE, {}, { forPrint: true }), {
            printer: settings.labelPrinter,
            ...printPageSize(DEFAULT_LABEL_TEMPLATE),
          })
        ),
    },
    {
      title: 'Чеки',
      sample: 'Надрукувати пробний чек',
      printer: settings.receiptPrinter,
      onPrinter: (value) => save({ receiptPrinter: value }),
      onTest: () => run(() => printReceipt({ ...SAMPLE_RECEIPT, createdAt: new Date().toISOString() })),
    },
    {
      title: 'Документи (A4)',
      sample: 'Надрукувати пробний аркуш A4',
      printer: settings.docPrinter,
      onPrinter: (value) => save({ docPrinter: value }),
      onTest: () => run(() => printA4(sampleA4())),
    },
  ]

  return (
    <div className={PAGE}>
      <p className="text-sm text-muted-foreground">Принтери цього комп’ютера — однакові для всіх профілів на ньому й не переносяться на інші пристрої.</p>
      <Blocks blocks={sections.map((section) => ({ title: section.title, content: <PrinterSection printers={printers} {...section} /> }))} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** Пробна сторінка A4: рамка по полях і підпис — видно, що аркуш і поля правильні. */
function sampleA4() {
  const when = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'short', timeStyle: 'short' }).format(new Date())
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Пробний друк A4</title>
<style>@page { size: A4; margin: 15mm; } * { box-sizing: border-box; margin: 0; } html, body { background: #fff; }
body { width: 180mm; height: 267mm; border: 0.4mm solid #000; padding: 10mm; font-family: Arial, Helvetica, sans-serif; color: #000; display: flex; flex-direction: column; gap: 4mm; }
h1 { font-size: 16pt; }</style></head><body>
<h1>Пробний друк A4</h1><p>EBox · ${escapeHtml(when)}</p><p>Рамка має йти по полях 15 мм з усіх боків аркуша.</p></body></html>`
}

/** Розділ: «Принтер» — назва над списком на всю ширину; під ним рядок «Пробний друк» → «Надрукувати» у правому краю. */
function PrinterSection({ title, sample, printers, printer, onPrinter, onTest }) {
  const id = useId()
  // не обрано — показуємо типовий принтер системи (на нього й піде друк)
  const fallback = printers.find((p) => p.isDefault)?.name ?? ''
  const value = printer || fallback
  // збережений принтер, якого зараз немає в системі, усе одно показуємо
  const missing = printer && !printers.some((p) => p.name === printer)
  return (
    <FormBox>
      <FieldPair>
        <SettingRow
          label="Принтер"
          htmlFor={`${id}-printer`}
          control={
            <Select value={value || undefined} onValueChange={onPrinter} disabled={printers.length === 0 && !missing}>
              <SelectTrigger id={`${id}-printer`} aria-label={`Принтер: ${title}`} className="w-full">
                <SelectValue placeholder="Принтерів не знайдено" />
              </SelectTrigger>
              <SelectContent position="popper">
                {printers.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {p.displayName || p.name}
                    {p.isDefault ? ' · типовий' : ''}
                  </SelectItem>
                ))}
                {missing && <SelectItem value={printer}>{printer}</SelectItem>}
              </SelectContent>
            </Select>
          }
        />
        <SettingRow
          label="Пробний друк"
          hint={sample}
          control={
            // кнопка — у правому краю рядка, як «Перевірити звук» (вузько — під назвою на всю ширину)
            <RowActions>
              <Button type="button" variant="secondary" disabled={!value} onClick={onTest}>
                <Printer aria-hidden="true" />
                Надрукувати
              </Button>
            </RowActions>
          }
        />
      </FieldPair>
    </FormBox>
  )
}
