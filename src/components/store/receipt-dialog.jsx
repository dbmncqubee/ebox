import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import { documentHtml, printDocument, receiptNoOf, tapeWidth } from '@/lib/receipt-print'
import { shiftNumberOf } from '@/lib/shifts'
import { Hint } from '@/components/ui/tooltip'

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
 * Вікно чека — відкривається саме після продажу, повернення і закриття зміни (Z-звіт).
 * Шапка: «Чек №…» / «Видатковий чек №…» / «Z-звіт · зміна №…» і ×.
 * Вміст (16px): одразу чек — без плашки підсумку «✓ Оплачено / Повернено» (користувач прибрав
 * її 2026-11-13; сума, решта й кількість чеків є в самому чеку). Чек як на папері: та сама сторінка,
 * що піде на принтер, на сірому тлі по центру, з тінню, прямокутний з усіх боків;
 * ширина — як стрічка цього пристрою (58 / 80 мм). Знизу праворуч — «Друкувати».
 * doc — { kind: 'receipt', receipt }, { kind: 'z', shift } або { kind: 'service', op }; place — { storeName, address, registrarName }.
 */
export function ReceiptDialog({ doc, place, open, onOpenChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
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
      await printDocument(shown, place)
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titleOf(shown)}</DialogTitle>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <ReceiptPaper doc={shown} place={place} />

        <DialogFooter>
          <Hint label="Друкувати">
          <Button type="button" className="max-sm:flex-1" disabled={busy} onClick={print}>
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
