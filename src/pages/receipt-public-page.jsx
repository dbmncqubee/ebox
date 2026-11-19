import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Loader2, Printer, ReceiptText } from '@/components/icons'

import { EmptyState } from '@/components/empty-state'
import { ReceiptPaper } from '@/components/store/receipt-dialog'
import { Button } from '@/components/ui/button'
import { fetchPublicReceipt } from '@/lib/ereceipt'
import { printHtml } from '@/lib/printers'
import { documentHtml, tapeWidth } from '@/lib/receipt-print'
import { normalizeReceiptLayout } from '@/lib/receipt-layout'

/**
 * ЕЛЕКТРОННИЙ ЧЕК для покупця (#/r/<publicId>, без входу; lib/ereceipt.js): чек як надрукований (той самий вигляд, що
 * на касі й у «Чеках»: реквізити, позиції, знижки, оплата, QR ДПС для фіскального) по центру сторінки → під ним
 * «Друкувати / зберегти PDF» (системне вікно друку). Немає чека — «Чек ще не надійшов…» і «Спробувати ще раз».
 */
export function ReceiptPublicPage() {
  const { publicId } = useParams()
  const [state, setState] = useState({ status: 'loading' })

  const load = () => {
    setState({ status: 'loading' })
    fetchPublicReceipt(publicId)
      .then(({ receipt, place }) => setState({ status: 'ready', receipt, place: { ...place, layout: normalizeReceiptLayout(place.layoutRaw ?? {}) } }))
      .catch((err) => setState({ status: 'error', message: err?.message || 'Не вдалося відкрити чек. Спробуйте ще раз.' }))
  }
  useEffect(load, [publicId])

  useEffect(() => {
    document.title = state.place?.storeName ? `Чек · ${state.place.storeName}` : 'Чек — EBox'
  }, [state.place])

  const doc = state.receipt ? { kind: 'receipt', receipt: state.receipt } : null
  const print = () => printHtml(documentHtml(doc, state.place), { width: tapeWidth(state.place) }).catch(() => {})

  return (
    <main className="safe-area flex min-h-dvh flex-col bg-muted">
      <div className="flex flex-1 flex-col items-center gap-4 px-4 py-8">
      {state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Відкриваємо чек…
        </p>
      )}
      {state.status === 'error' && (
        <EmptyState icon={ReceiptText} title={state.message}>
          <Button type="button" variant="secondary" onClick={load}>
            Спробувати ще раз
          </Button>
        </EmptyState>
      )}
      {state.status === 'ready' && (
        <>
          <h1 className="sr-only">Чек</h1>
          <ReceiptPaper doc={doc} place={state.place} plain />
          <Button type="button" variant="secondary" onClick={print}>
            <Printer aria-hidden="true" />
            Друкувати / зберегти PDF
          </Button>
        </>
      )}
      </div>
    </main>
  )
}

export default ReceiptPublicPage
