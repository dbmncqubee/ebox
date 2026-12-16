import { useRef, useState } from 'react'
import { AlertCircle, Loader2, Printer } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Hint } from '@/components/ui/tooltip'
import { CopiesField, copiesCount, PrinterField, sampleA4 } from '@/components/print/print-parts'
import { DocSheet, useWidth } from '@/components/store/doc-preview'
import { usePrintOnEnter } from '@/hooks/use-print-on-enter'
import { printA4 } from '@/lib/printers'

/**
 * «Друк документа» — накладні, акти, замовлення A4 з «Обліку» (власник 2026-12-09: вікно друку, як для чеків і етикеток).
 * Дві колонки: ліворуч аркуш як надруковано (довгий — прокручується); праворуч «Принтер» (список → «Тест друку» — пробний
 * аркуш, вікна не закриває; лише програма для Windows) → «Копій». Шаблону в документів немає. Знизу праворуч — «Друкувати».
 * На телефоні — одна колонка.
 */
export function DocPrintDialog({ html, title, open, onOpenChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copies, setCopies] = useState('1')
  const printRef = usePrintOnEnter()

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setError('')
      setCopies('1')
    }
  }

  const count = copiesCount(copies)
  const print = async () => {
    if (!count || !html) return
    setBusy(true)
    setError('')
    try {
      for (let i = 0; i < count; i += 1) await printA4(html)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="break-words">
            Друк документа
            {title && <span className="block text-sm font-normal text-muted-foreground">{title}</span>}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:items-start">
          {/* аркуш — як надруковано; довгий документ прокручується в межах вікна */}
          <Sheet html={html} title={title} />

          <div className="flex min-w-0 flex-col gap-6">
            {error && (
              <Alert variant="destructive">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <PrinterField kind="doc" disabled={busy} onTest={() => printA4(sampleA4())} />
            <CopiesField id="doc-copies" value={copies} onChange={setCopies} />
          </div>
        </div>

        <DialogFooter>
          <Hint label="Друкувати">
            <Button ref={printRef} type="button" className="max-sm:flex-1" disabled={busy || !count} onClick={print}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
              {busy ? 'Друкуємо…' : 'Друкувати'}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Аркуш на всю ширину колонки (міряємо, коли вікно вже на екрані). */
function Sheet({ html, title }) {
  const ref = useRef(null)
  const width = useWidth(ref)
  return (
    // аркуш прямо на тлі вікна, без сірої підкладки (власник 2026-12-11); краї аркуша — урівень з полями вікна (1px — під рамку), знизу 12px — щоб тінь не обрізало прокруткою
    <div ref={ref} className="min-w-0 p-px sm:max-h-[min(55vh,560px)] sm:overflow-y-auto sm:pb-3">
      {html && width > 2 && <DocSheet html={html} title={title} width={width - 2} />}
    </div>
  )
}
