import { useEffect, useId, useState } from 'react'
import { FlaskConical, Printer } from '@/components/icons'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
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
import { IconBox, ListBox } from '@/components/list-box'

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
 * Розділ: заголовок → поля 16px; поля з sm у два стовпці; розділ → розділ 16px.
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

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">Принтери цього комп’ютера — однакові для всіх профілів на ньому й не переносяться на інші пристрої.</p>
      <PrinterSection
        title="Етикетки"
        printers={printers}
        printer={settings.labelPrinter}
        onPrinter={(value) => save({ labelPrinter: value })}
        onTest={() =>
          run(() =>
            printLabelHtml(() => labelHtml(SAMPLE_PRODUCT, '100,00 ₴', DEFAULT_LABEL_TEMPLATE, {}, { forPrint: true }), {
              printer: settings.labelPrinter,
              ...printPageSize(DEFAULT_LABEL_TEMPLATE),
            })
          )
        }
      />
      <PrinterSection
        title="Чеки"
        printers={printers}
        printer={settings.receiptPrinter}
        onPrinter={(value) => save({ receiptPrinter: value })}
        onTest={() => run(() => printReceipt({ ...SAMPLE_RECEIPT, createdAt: new Date().toISOString() }))}
      />
      <PrinterSection
        title="Документи (A4)"
        printers={printers}
        printer={settings.docPrinter}
        onPrinter={(value) => save({ docPrinter: value })}
        onTest={() => run(() => printA4(sampleA4()))}
      />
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

/**
 * Розділ: назва → рамка з рядками (як «Система»): іконка 40px → назва → праворуч керування:
 *   «Принтер» → список (з sm шириною 256px; на телефоні — під назвою на всю ширину);
 *   «Пробний друк» → кнопка «Пробний друк» (40px).
 */
function PrinterSection({ title, printers, printer, onPrinter, onTest }) {
  const id = useId()
  // не обрано — показуємо типовий принтер системи (на нього й піде друк)
  const fallback = printers.find((p) => p.isDefault)?.name ?? ''
  const value = printer || fallback
  // збережений принтер, якого зараз немає в системі, усе одно показуємо
  const missing = printer && !printers.some((p) => p.name === printer)
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <h3 id={`${id}-title`} className="text-sm font-medium">
        {title}
      </h3>
      <ListBox>
        <div className="flex flex-wrap items-center gap-4 px-4 py-3">
          <RowIcon icon={Printer} />
          <Label htmlFor={`${id}-printer`} className="min-w-0 flex-1 text-sm font-medium">
            Принтер
          </Label>
          <Select value={value || undefined} onValueChange={onPrinter} disabled={printers.length === 0 && !missing}>
            <SelectTrigger id={`${id}-printer`} className="w-full sm:w-64">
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
        </div>
        <div className="flex flex-wrap items-center gap-4 px-4 py-3">
          <RowIcon icon={FlaskConical} />
          <span className="min-w-0 flex-1 text-sm font-medium">Пробний друк</span>
          <Button type="button" variant="secondary" className="max-sm:w-full" onClick={onTest}>
            <Printer aria-hidden="true" />
            Пробний друк
          </Button>
        </div>
      </ListBox>
    </section>
  )
}

function RowIcon({ icon: Icon }) {
  return (
    <IconBox>
      <Icon className="size-4" />
    </IconBox>
  )
}
