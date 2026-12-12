import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Loader2, ReceiptText, ShieldCheck } from 'lucide-react'

import { EmptyState } from '@/components/empty-state'
import { ReceiptPaper } from '@/components/store/receipt-dialog'
import { Button } from '@/components/ui/button'
import { fetchPublicReceipt } from '@/lib/ereceipt'
import { checkUrl } from '@/lib/fiscal/docs'

/**
 * ЕЛЕКТРОННИЙ ЧЕК для покупця (#/r/<publicId>, без входу; lib/ereceipt.js): чек як надрукований (той самий вигляд, що
 * на касі й у «Чеках»: реквізити, позиції, знижки, оплата, QR ДПС для фіскального) по центру сторінки — лише чек, без кнопки
 * друку (власник 2026-12-05); під чеком — «Перевірити в ДПС» (той самий адрес, що в QR; власник 2026-12-12: «внизу кнопку
 * проверить в дпс на самом сайте с чеком»), лише для фіскального чека робочої каси. Немає чека — «Чек ще не надійшов…» і «Оновити сторінку».
 */
export function ReceiptPublicPage() {
  const { publicId } = useParams()
  const [state, setState] = useState({ status: 'loading' })

  const load = () => {
    setState({ status: 'loading' })
    fetchPublicReceipt(publicId)
      .then(({ receipt, place }) => setState({ status: 'ready', receipt, place: { ...place, publicView: true } })) // publicView — без QR на саму цю сторінку
      .catch((err) => setState({ status: 'error', message: err?.message || 'Не вдалося відкрити чек. Спробуйте ще раз.' }))
  }
  useEffect(load, [publicId])

  useEffect(() => {
    document.title = state.place?.storeName ? `Чек · ${state.place.storeName}` : 'Чек — EBox'
  }, [state.place])

  const doc = state.receipt ? { kind: 'receipt', receipt: state.receipt } : null
  const dps = state.receipt ? checkUrl(state.receipt, state.place?.fiscalNumber) : null

  return (
    <main className="safe-area flex min-h-dvh flex-col bg-gs-100">
      <div className="flex flex-1 flex-col items-center gap-3 px-3 py-8">
      {state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Відкриваємо чек…
        </p>
      )}
      {state.status === 'error' && (
        <EmptyState icon={ReceiptText} title={state.message}>
          <Button type="button" variant="secondary" onClick={() => window.location.reload()}>
            Оновити сторінку
          </Button>
        </EmptyState>
      )}
      {state.status === 'ready' && (
        <>
          <h1 className="sr-only">Чек</h1>
          <ReceiptPaper doc={doc} place={state.place} />
          {dps && (
            <Button asChild variant="secondary">
              <a href={dps} target="_blank" rel="noreferrer">
                <ShieldCheck aria-hidden="true" />
                Перевірити в ДПС
              </a>
            </Button>
          )}
        </>
      )}
      </div>
    </main>
  )
}

export default ReceiptPublicPage
