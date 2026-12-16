import { useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, Printer } from 'lucide-react'

import { FullscreenView } from '@/components/fullscreen-view'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { PrinterField, SAMPLE_RECEIPT } from '@/components/print/print-parts'
import { Segmented } from '@/components/segmented'
import { usePrinterSettings } from '@/hooks/use-printers'
import { RECEIPT_WIDTHS, savePrinterSettings } from '@/lib/printers'
import { showNotice } from '@/lib/notices'
import { printTillId, tillTitle, useTillPrinter } from '@/lib/till-print'
import { documentHtml, printDocument, printReceipt, receiptNoOf, sheetHeight, tapeWidth } from '@/lib/receipt-print'
import { shiftNumberOf } from '@/lib/shifts'
import { PAPER_FRAME, PAPER_SHADOW } from '@/lib/paper-look'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/tooltip'
import { usePrintOnEnter } from '@/hooks/use-print-on-enter'

const PX_PER_MM = 96 / 25.4
// на весь екран чек збільшуємо, але не більше ніж удвічі — далі стрічка розпливається
const MAX_ZOOM = 2

/**
 * Чек / Z-звіт у панелі — точно як надруковано, 1:1 (власник 2026-12-16: «шрифт размеры отступы в предпросмотре чека должны быть точно
 * такие как в самом чеке»; до того стрічка розтягувалась на всю панель, і 58 мм виходив більшим за 80): по центру панелі, без сірої
 * підкладки; заокруглений, тонка рамка й м’яка тінь (варіант B «Рамка й тінь», власник 2026-12-11; lib/paper-look.js). Натиснули — той самий чек у ПОВНОРОЗМІРНОМУ вікні
 * (FullscreenView, як документи «Обліку»): верхня панель — назва → ×; вміст — чек по центру на сірому
 * тлі, збільшений під ширину вікна (не більше 2×), прокручується; нижня панель праворуч — actions
 * (напр. «Повернення» → «Друкувати»).
 */
export function ReceiptPreview({ doc, place, actions }) {
  // змінили ширину стрічки (58 ↔ 80 мм) — збільшення стрічки рахуємо наново (власник 2026-12-10: чек після вибору
  // розміру «ломается» — вузький ліворуч або обрізаний праворуч)
  usePrinterSettings(printTillId(place))
  const [full, setFull] = useState(false)
  const title = titleOf(doc)
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // справжній розмір; зменшуємо лише там, де екран вужчий за стрічку
  const zoom = width > 0 ? Math.max(0.5, Math.min(1, width / (tapeWidth(place) * PX_PER_MM))) : 1
  return (
    <>
      <Hint label="Відкрити на весь екран" follow>
      <button
        ref={ref}
        type="button"
        onClick={() => setFull(true)}
        aria-label={`Відкрити «${title}» на весь екран`}
        className="block w-full shrink-0 cursor-pointer rounded-none text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      >
        <span className="pointer-events-none block">
          {width > 0 && <ReceiptPaper doc={doc} place={place} zoom={zoom} />}
        </span>
      </button>
      </Hint>
      <FullscreenView open={full} onOpenChange={setFull} title={title} footer={actions} bodyClassName="overflow-hidden p-0">
        <FullReceipt doc={doc} place={place} />
      </FullscreenView>
    </>
  )
}

/** Чек у вікні: сіре тло, чек по центру (16px від країв), збільшений під ширину (до 2×), прокручується. */
function FullReceipt({ doc, place }) {
  usePrinterSettings(printTillId(place)) // ширина стрічки — збільшення наново
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const tape = tapeWidth(place) * PX_PER_MM
  const zoom = width > 0 ? Math.max(1, Math.min(MAX_ZOOM, (width - 32) / tape)) : 1
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto bg-gs-100 p-3">
      {width > 0 && (
        <div className="flex justify-center" style={{ zoom }}>
          <ReceiptPaper doc={doc} place={place} />
        </div>
      )}
    </div>
  )
}

/** Телефон і сайт: де вийде чек — «Каса 1 · XP-80C», або чому не вийде. */
export function TillPrinterText({ atTill }) {
  const { printer } = atTill
  const trouble = printer?.state === 'missing' ? `Принтер «${printer.name}» не знайдено на комп’ютері каси` : printer?.state === 'none' ? 'На комп’ютері каси немає принтера' : ''
  return (
    <p role="status" className={cn('text-sm break-words', trouble ? 'text-destructive' : 'text-muted-foreground')}>
      {atTill.checking ? 'Шукаємо принтер каси…' : trouble || `Принтер: ${tillTitle(atTill.till.name)} · ${printer.name}`}
    </p>
  )
}

/** Назва вікна для документа. */
export function titleOf(doc) {
  if (doc.kind === 'z') return `Z-звіт · зміна №${shiftNumberOf(doc.shift)}`
  if (doc.kind === 'x') return `X-звіт · зміна №${shiftNumberOf(doc.shift)}`
  if (doc.kind === 'service') return `${doc.op.type === 'in' ? 'Службове внесення' : 'Службова видача'} №${receiptNoOf(doc.op)}`
  return `${doc.receipt.type === 'return' ? 'Видатковий чек' : 'Чек'} №${receiptNoOf(doc.receipt)}`
}

/**
 * Вікно чека — відкривається саме після продажу, повернення і закриття зміни (Z-звіт) і з «Друкувати» в «Чеках».
 * Шапка: «Чек №…» / «Видатковий чек №…» / «Z-звіт · зміна №…» і ×.
 * Дві колонки (власник 2026-12-09, як «Друк етикетки»): ліворуч чек як на папері — та сама сторінка, що піде на принтер,
 * на сірому тлі (довгий — прокручується); праворуч «Принтер» (список → «Тест друку»; лише програма для Windows) →
 * «Ширина стрічки» (58 / 80 мм). Принтер і ширину пам’ятає кожна каса окремо (власник 2026-12-16). Знизу праворуч — «Друкувати» (один чек).
 * Шаблонів і копій немає (власник 2026-12-10: «полностью удаляй констурктор чеков… количесво копий для чека удали»).
 * На телефоні — одна колонка: чек прокручується, «Ширина стрічки» й «Друкувати» — знизу, завжди видно. Телефон і сайт друкують
 * на принтері вибраної каси (lib/till-print): замість ширини стрічки — де вийде чек; комп’ютера каси немає на зв’язку — вікно друку пристрою.
 * doc — { kind: 'receipt', receipt }, { kind: 'z', shift } або { kind: 'service', op, shift }; place — lib/prro receiptPlace.
 */
export function ReceiptDialog({ doc, place, open, onOpenChange }) {
  const atTill = useTillPrinter(open ? place : null)
  const kasaId = printTillId(place)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const printSettings = usePrinterSettings(kasaId)
  const printRef = usePrintOnEnter()
  // що показуємо — фіксуємо, поки вікно закривається (порівнюємо за id, а не за об’єктом)
  const [shown, setShown] = useState(doc)
  const idOf = (d) =>
    d ? (d.kind === 'z' ? `z-${d.shift.id}` : d.kind === 'x' ? `x-${d.shift.id}-${d.at}` : d.kind === 'service' ? d.op.id : d.receipt.id) : null
  if (doc && idOf(doc) !== idOf(shown)) setShown(doc)

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setError('')
    }
  }

  if (!shown) return null

  const print = async () => {
    setBusy(true)
    setError('')
    try {
      const done = await printDocument(shown, place)
      onOpenChange(false)
      if (done?.tillName) showNotice({ title: 'Надруковано', text: `${done.tillName} · ${done.printerName || 'принтер чеків'}` })
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    } finally {
      setBusy(false)
    }
  }

  const widthPicker = atTill?.checking || atTill?.printer ? (
    <TillPrinterText atTill={atTill} />
  ) : (
    <Segmented
      label="Ширина стрічки"
      showLabel
      options={RECEIPT_WIDTHS.map((w) => ({ value: w.value, label: w.label }))}
      value={printSettings.receiptWidth}
      onChange={(value) => savePrinterSettings({ receiptWidth: value }, kasaId)}
      disabled={busy}
    />
  )

  return (
      <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{titleOf(shown)}</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:items-start">
            {/* чек — як на папері, прямо на тлі вікна; довгий прокручується в межах вікна */}
            <div className="min-w-0 sm:max-h-[min(55vh,560px)] sm:overflow-y-auto sm:pb-3">
              {/* натиснули на чек — фокус лишається у вікні, а не в iframe, і Enter друкує */}
              <div className="pointer-events-none">
                <ReceiptPaper doc={shown} place={place} />
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-6">
              {error && (
                <Alert variant="destructive">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <PrinterField kind="receipt" kasaId={kasaId} disabled={busy} onTest={() => printReceipt({ ...SAMPLE_RECEIPT, createdAt: new Date().toISOString() }, place)} />

              {/* ширина стрічки — властивість принтера цього пристрою; чек під неї підлаштовується сам */}
              <div className="max-sm:hidden">{widthPicker}</div>
            </div>
          </div>

          <DialogFooter className="max-sm:flex-col max-sm:items-stretch">
            {/* телефон: ширина стрічки — завжди над «Друкувати», не прокручується разом із чеком (власник 2026-12-10) */}
            <div className="sm:hidden">{widthPicker}</div>
            <Hint label="Друкувати">
              <Button ref={printRef} type="button" className="max-sm:flex-1" disabled={busy} onClick={print}>
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
                {busy ? 'Друкуємо…' : 'Друкувати'}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  )
}

/**
 * Чек як на папері — та сама сторінка, що піде на принтер (ширина стрічки — з налаштувань принтера цього пристрою),
 * прямо на тлі вікна, без сірої підкладки (власник 2026-12-11: «удали из подобных окон панели … а напрямую сделай»): по центру,
 * заокруглений 12px, тонка суцільна рамка й м’яка тінь (варіант B «Рамка й тінь», lib/paper-look.js). Відступи — як у вікна
 * (12px від краю й до назви); місце під тінь знизу дає прокрутка (власник 2026-12-11: «чтобы был 1 концепт»).
 * Спільний для вікна чека, панелі чека в «Чеках» і сторінки електронного чека.
 * Розмір, шрифт, відступи й довжина аркуша — як на принтері (lib/receipt-print sheetHeight); zoom — лише коли екран вужчий за стрічку.
 */
export function ReceiptPaper({ doc, place, zoom = 1 }) {
  // висота чека — для тієї ширини стрічки, на якій її міряли: змінили 58 ↔ 80 мм — міряємо наново з нуля (власник
  // 2026-12-10: «чек после выбора размера потом ломается» — стара висота лишалась, і зайве тло чи обрізаний чек)
  const [measured, setMeasured] = useState({ width: 0, height: 0 })
  usePrinterSettings(printTillId(place)) // змінили ширину стрічки — чек тут же новий
  const width = tapeWidth(place)
  const height = measured.width === width ? measured.height : 0
  const html = documentHtml(doc, place)
  return (
    <div className="flex shrink-0 justify-center">
      {/* Чек — прямокутний аркуш з усіх боків (рішення власника: без «відірваного» краю — і чеки, і звіти зміни).
          Чек (iframe) не кладемо під filter / mask: у програмі на Windows з масштабом 125–150% Chromium
          тоді малює смужку чека за межею прокрутки. Тому тінь і заокруглення — на обгортці, а чек лише обрізається. */}
      <div
        className={cn('relative overflow-hidden bg-white', PAPER_FRAME)}
        style={{ width: width * PX_PER_MM * zoom, ...PAPER_SHADOW }}
      >
        <div className="relative overflow-hidden bg-white" style={{ height: height || 240, zoom }}>
          <iframe
            title={titleOf(doc)}
            srcDoc={html}
            // без скриптів; той самий origin — щоб узяти висоту чека
            sandbox="allow-same-origin"
            scrolling="no"
            tabIndex={-1}
            onLoad={(event) => {
              const frameDoc = event.currentTarget.contentDocument
              // висота вмісту, а не вікна iframe (scrollHeight документа не буває меншим за поточну висоту iframe)
              const measure = () => setMeasured({ width, height: frameDoc?.body ? Math.ceil(sheetHeight(frameDoc.body.getBoundingClientRect().bottom, place)) : 0 })
              measure()
              // шрифт Google підвантажується пізніше — висота може змінитися
              frameDoc?.fonts?.ready.then(measure)
            }}
            key={width}
            className="block border-0"
            style={{ width: width * PX_PER_MM, height: height || 240 }}
          />
        </div>
      </div>
    </div>
  )
}
