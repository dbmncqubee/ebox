import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, Pencil, Printer } from 'lucide-react'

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
import { CopiesField, copiesCount, PrinterField, SAMPLE_RECEIPT } from '@/components/print/print-parts'
import { canNetwork } from '@/lib/networks'
import { receiptLayoutOf } from '@/lib/receipt-layout'
import { documentHtml, printDocument, printReceipt, receiptNoOf, tapeWidth } from '@/lib/receipt-print'
import { shiftNumberOf } from '@/lib/shifts'
import { Hint } from '@/components/ui/tooltip'

// конструктор чека — лише коли натиснули «Змінити шаблон»
const ReceiptDesigner = lazy(() => import('@/components/networks/receipt-designer').then((m) => ({ default: m.ReceiptDesigner })))

const PX_PER_MM = 96 / 25.4
// на весь екран чек збільшуємо, але не більше ніж удвічі — далі стрічка розпливається
const MAX_ZOOM = 2

/**
 * Чек / Z-звіт у панелі (як надруковано): одразу на панелі, на всю її ширину (стрічка збільшена, не більше 2×), без сірої
 * підкладки; тонка рамка, кути прямі (рішення власника 2026-12-03: «чеки й документи в правій панелі — без заокруглень»). Натиснули — той самий чек у ПОВНОРОЗМІРНОМУ вікні
 * (FullscreenView, як документи «Обліку»): верхня панель — назва → ×; вміст — чек по центру на сірому
 * тлі, збільшений під ширину вікна (не більше 2×), прокручується; нижня панель праворуч — actions
 * (напр. «Повернення» → «Друкувати»).
 */
export function ReceiptPreview({ doc, place, actions }) {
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
  // стрічка — на всю ширину панелі (2px — рамка картки); вузька панель — зменшуємо
  const zoom = width > 0 ? Math.max(0.5, Math.min(MAX_ZOOM, (width - 2) / (tapeWidth(place) * PX_PER_MM))) : 1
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
          {width > 0 && <ReceiptPaper doc={doc} place={place} card zoom={zoom} />}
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
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto bg-gs-100 p-2">
      {width > 0 && (
        <div className="flex justify-center" style={{ zoom }}>
          <ReceiptPaper doc={doc} place={place} plain />
        </div>
      )}
    </div>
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
 * «Шаблон» (вигляд чека мережі й ширина стрічки → «Змінити шаблон», з правилом «Друк») → «Копій». Знизу праворуч — «Друкувати».
 * На телефоні — одна колонка: чек, під ним шаблон і копії.
 * doc — { kind: 'receipt', receipt }, { kind: 'z', shift } або { kind: 'service', op }; place — { storeName, address, registrarName };
 * network — для «Змінити шаблон» (без неї кнопки немає) і щоб чек одразу мав новий вигляд після зміни шаблону.
 */
export function ReceiptDialog({ network = null, doc, place: rawPlace, open, onOpenChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copies, setCopies] = useState('1')
  const [editing, setEditing] = useState(false)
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
      setCopies('1')
    }
  }

  if (!shown) return null
  // вигляд чека — теперішній шаблон мережі (змінили в «Змінити шаблон» — чек тут же новий)
  const place = network && rawPlace ? { ...rawPlace, layout: receiptLayoutOf(network) } : rawPlace
  const count = copiesCount(copies)
  const canEdit = Boolean(network) && canNetwork(network, 'print')

  const print = async () => {
    if (!count) return
    setBusy(true)
    setError('')
    try {
      for (let i = 0; i < count; i += 1) await printDocument(shown, place)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{titleOf(shown)}</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:items-start">
            {/* чек — як на папері; довгий прокручується в межах вікна */}
            <div className="min-w-0 sm:max-h-[min(55vh,560px)] sm:overflow-y-auto">
              <ReceiptPaper doc={shown} place={place} />
            </div>

            <div className="flex min-w-0 flex-col gap-6">
              {error && (
                <Alert variant="destructive">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <PrinterField kind="receipt" disabled={busy} onTest={() => printReceipt({ ...SAMPLE_RECEIPT, createdAt: new Date().toISOString() }, place)} />

              {/* «Шаблон»: назва → «Змінити шаблон» праворуч (рядок 40px); під ним — який вигляд і ширина стрічки */}
              <section className="flex flex-col gap-3">
                <div className="flex min-h-10 items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">Шаблон</h3>
                  {canEdit && (
                    <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setEditing(true)}>
                      <Pencil aria-hidden="true" />
                      Змінити шаблон
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">Чек мережі · стрічка {tapeWidth(place)} мм</p>
              </section>

              <CopiesField id="receipt-copies" value={copies} onChange={setCopies} onEnter={print} />
            </div>
          </div>

          <DialogFooter>
            <Hint label="Друкувати">
              <Button type="button" className="max-sm:flex-1" disabled={busy || !count} onClick={print}>
                {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
                {busy ? 'Друкуємо…' : 'Друкувати'}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {canEdit && editing && (
        <Suspense fallback={null}>
          <ReceiptDesigner network={network} open={editing} onOpenChange={setEditing} />
        </Suspense>
      )}
    </>
  )
}

/**
 * Чек як на папері — та сама сторінка, що піде на принтер (ширина стрічки — із шаблону чека мережі),
 * на сірому тлі по центру (16px з боків, 24px зверху/знизу), з тінню, прямокутний з усіх боків.
 * Спільний для вікна чека, панелі чека в «Чеках» і конструктора чека.
 * Для конструктора: selected — id блока, який підсвітити (data-block); onPick(id) — натиснули блок.
 * card — чек одразу на панелі («Чеки»): без підкладки й тіні, кути прямі, тонка рамка, як фото товару; zoom — збільшення стрічки.
 */
export function ReceiptPaper({ doc, place, selected, onPick, plain = false, card = false, zoom = 1 }) {
  const [height, setHeight] = useState(0)
  const pickRef = useRef(onPick)
  useEffect(() => {
    pickRef.current = onPick
  })
  const width = tapeWidth(place)
  let html = documentHtml(doc, place)
  if (onPick || selected) {
    const css = [
      onPick && '[data-block] { cursor: pointer; } [data-block]:hover { outline: 1px dashed #93c5fd; outline-offset: 0.6mm; }',
      selected &&
        `[data-block="${selected}"] { outline: 1.5px solid #2563eb !important; outline-offset: 0.6mm; background: rgb(37 99 235 / 0.08); }`,
    ]
      .filter(Boolean)
      .join(' ')
    html = html.replace('</head>', `<style>${css}</style></head>`)
  }
  return (
    // plain — без сірої підкладки (конструктор чека: своє тло з крапок)
    <div className={plain || card ? 'flex shrink-0 justify-center' : 'flex shrink-0 justify-center rounded-md bg-gs-100 px-3 py-3'}>
      {/* Чек — прямокутний аркуш з усіх боків (рішення власника: без «відірваного» краю — і чеки, і звіти зміни).
          Чек (iframe) не кладемо під filter / mask: у програмі на Windows з масштабом 125–150% Chromium
          тоді малює смужку чека за межею прокрутки. Тому тінь — окремий шар позаду, а чек лише обрізається. */}
      <div
        {...(card ? { 'data-keep-frame': '' } : {})}
        // кути прямі — аркуш паперу (рішення власника 2026-12-03: «чеки й документи в правій панелі — без заокруглень»)
        className={card ? 'surface relative overflow-hidden rounded-none bg-white' : 'relative'}
        // рамка картки не збільшується разом зі стрічкою — zoom лише на самому чеку
        style={card ? undefined : { width: width * PX_PER_MM }}
      >
        {!card && <div aria-hidden="true" className="absolute inset-0" style={{ boxShadow: '0 1px 1px rgb(0 0 0 / 0.12), 0 6px 16px rgb(0 0 0 / 0.14)' }} />}
        <div className="relative overflow-hidden bg-white" style={{ height: height || 240, ...(card ? { zoom } : {}) }}>
          <iframe
            title={titleOf(doc)}
            srcDoc={html}
            // без скриптів; той самий origin — щоб узяти висоту чека (а в конструкторі — натискання)
            sandbox="allow-same-origin"
            scrolling="no"
            tabIndex={-1}
            onLoad={(event) => {
              const frameDoc = event.currentTarget.contentDocument
              const measure = () => setHeight(frameDoc?.documentElement.scrollHeight ?? 0)
              measure()
              // шрифт Google підвантажується пізніше — висота може змінитися
              frameDoc?.fonts?.ready.then(measure)
              frameDoc?.addEventListener('click', (e) => {
                const name = e.target.closest?.('[data-block]')?.getAttribute('data-block')
                if (name) pickRef.current?.(name)
              })
            }}
            className="block border-0"
            style={{ width: width * PX_PER_MM, height: height || 240 }}
          />
        </div>
      </div>
    </div>
  )
}
