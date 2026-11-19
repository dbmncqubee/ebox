import { useCallback, useRef, useState } from 'react'
import { CircleAlert, CreditCard, Loader2, TriangleAlert, Undo2 } from '@/components/icons'

import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatUah } from '@/lib/currencies'
import { runTerminal, TerminalError, terminalStatusOf } from '@/lib/terminal'
import { cn } from '@/lib/utils'

/**
 * Оплата або повернення на банківському терміналі каси (ПриватБанк).
 *   const terminalPay = useTerminalPay()
 *   const card = await terminalPay.run(terminal, 'purchase' | 'refund', { amount, rrn })
 *   → дані для чека | PAID_MANUALLY (касир провів суму на терміналі сам — чек без даних картки) | null (скасував).
 *   {terminalPay.dialog} — вікно стану (рендерити поруч).
 * Немає зв’язку з терміналом (не відповідає / вимкнено / обрив) — вікно «Термінал не в мережі»: «Повторити з’єднання»,
 * «Ввести суму на терміналі вручну» або «Скасувати оплату»
 * (рішення власника); якщо вже відомо, що термінал не на зв’язку (значок у шапці кошика червоний), — це вікно одразу,
 * без спроби з’єднатися. Обрив, коли сума вже на терміналі, — ще й попередження перевірити чек термінала.
 * Відмова банку — «Скасувати» або «Спробувати ще раз».
 */
/** Касир провів суму на терміналі вручну (термінал не на зв’язку з програмою): чек — без даних картки. */
export const PAID_MANUALLY = 'manual'

/** Відомо, що термінал не на зв’язку (остання перевірка — «не відповідає»). */
function knownDown(terminal) {
  const status = terminalStatusOf(terminal)
  return status?.state === 'down' || (status?.state === 'checking' && status.previous === 'down')
}

export function useTerminalPay() {
  const [state, setState] = useState(null) // { kind, amount, stage, error }
  const pending = useRef(null) // { terminal, kind, amount, rrn, resolve, op, interrupted }

  const start = useCallback(({ retry = true } = {}) => {
    const job = pending.current
    if (!job) return
    job.interrupted = false
    // перша спроба, а термінал уже відомо не на зв’язку — одразу вибір (не чекаємо з’єднання даремно)
    if (!retry && knownDown(job.terminal)) {
      setState({ kind: job.kind, amount: job.amount, stage: 'failed', error: new TerminalError('Термінал не на зв’язку з програмою.') })
      return
    }
    setState({ kind: job.kind, amount: job.amount, stage: 'connecting', error: null })
    const op = runTerminal(job.terminal, job.kind, {
      amount: job.amount,
      rrn: job.rrn,
      onStage: (stage) => setState((current) => (current && pending.current === job ? { ...current, stage } : current)),
    })
    job.op = op
    op.done.then(
      (card) => {
        if (pending.current !== job) return
        pending.current = null
        setState(null)
        job.resolve(card)
      },
      (error) => {
        if (pending.current !== job) return
        // касир сам скасував, і термінал підтвердив відмову — просто закриваємо
        if (job.interrupted && error?.code === 'declined') {
          pending.current = null
          setState(null)
          job.resolve(null)
          return
        }
        setState((current) => current && { ...current, stage: 'failed', error })
      }
    )
  }, [])

  const run = useCallback(
    (terminal, kind, { amount, rrn } = {}) =>
      new Promise((resolve) => {
        pending.current = { terminal, kind, amount, rrn, resolve }
        start({ retry: false })
      }),
    [start]
  )

  const cancel = useCallback(() => {
    const job = pending.current
    pending.current = null
    setState(null)
    job?.resolve(null)
  }, [])

  // касир проведе суму на терміналі сам — далі чек без даних картки
  const manual = useCallback(() => {
    const job = pending.current
    pending.current = null
    setState(null)
    job?.resolve(PAID_MANUALLY)
  }, [])

  const interrupt = useCallback(() => {
    const job = pending.current
    if (!job?.op) return
    job.interrupted = true
    job.op.interrupt()
  }, [])

  return { run, dialog: <TerminalPayDialog state={state} onInterrupt={interrupt} onRetry={() => start()} onManual={manual} onCancel={cancel} /> }
}

/**
 * Вікно стану операції на терміналі (не закривається Esc / кліком поза ним — лише кнопками):
 *   з’єднання → «Прикладіть картку до термінала» і сума → (скасування) → відповідь;
 *   не в мережі — кнопки одна під одною: «Повторити з’єднання» (головна), «Ввести суму на терміналі вручну», «Скасувати оплату»;
 *   відмова банку — «Скасувати» / «Спробувати ще раз».
 */
function TerminalPayDialog({ state, onInterrupt, onRetry, onManual, onCancel }) {
  // вміст лишається під час закриття (вікно зникає плавно)
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const view = state ?? shown
  if (!view) return null

  const refund = view.kind === 'refund'
  const failed = view.stage === 'failed'
  const unavailable = failed && view.error?.code !== 'declined'
  const working = !failed

  let icon = refund ? Undo2 : CreditCard
  let tone = 'text-primary'
  let title = refund ? 'Повернення на картку' : 'Прикладіть картку до термінала'
  let text = refund ? 'Якщо термінал попросить — покупець прикладає ту саму картку.' : 'Сума вже на терміналі. Чекаємо відповіді банку…'
  if (view.stage === 'connecting') text = 'З’єднуємося з терміналом…'
  if (view.stage === 'cancelling') text = 'Скасовуємо на терміналі… Якщо він і далі чекає картку — натисніть на ньому червону кнопку.'
  if (unavailable) {
    icon = TriangleAlert
    tone = 'text-amber-600 dark:text-amber-400'
    title = 'Термінал не в мережі'
    text = refund
      ? 'Не вдалося з’єднатися з терміналом. Спробуйте з’єднатися ще раз, поверніть суму на терміналі вручну (видатковий чек буде без даних картки) або скасуйте.'
      : 'Не вдалося з’єднатися з терміналом. Спробуйте з’єднатися ще раз, введіть суму на терміналі вручну (чек буде без даних картки) або скасуйте оплату.'
  } else if (failed) {
    icon = CircleAlert
    tone = 'text-destructive'
    title = refund ? 'Повернення не проведено' : 'Оплату не проведено'
    text = view.error?.message || 'Термінал відхилив операцію.'
  }
  const Icon = icon

  return (
    <AlertDialog open={Boolean(state)}>
      <AlertDialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        className="flex flex-col items-center gap-4 rounded-window p-4 text-center sm:max-w-sm"
      >
        <span className={cn('flex size-16 items-center justify-center rounded-window bg-surface', tone)}>
          <Icon className="size-7" aria-hidden="true" />
        </span>
        <div className="flex flex-col items-center gap-1">
          <AlertDialogTitle className="text-lg leading-snug">{title}</AlertDialogTitle>
          <span className="text-3xl leading-tight font-bold tracking-tight tabular-nums">{formatUah(view.amount)}</span>
        </div>
        <AlertDialogDescription asChild>
          <div role="status" className="flex items-start justify-center gap-2 text-sm text-muted-foreground">
            {working && <Loader2 className={cn('mt-0.5 size-4 shrink-0 animate-spin', view.stage === 'waiting' && 'text-primary')} aria-hidden="true" />}
            <span>{text}</span>
          </div>
        </AlertDialogDescription>
        {unavailable && view.error?.midway && (
          <p className="w-full rounded-lg border border-amber-500/50 p-3 text-left text-sm">
            Зв’язок обірвався, коли сума вже була на терміналі. Перевірте, чи термінал надрукував чек про{' '}
            {refund ? 'повернення' : 'оплату'}: якщо так — «{refund ? 'Повернути на терміналі вручну' : 'Ввести суму на терміналі вручну'}» (вдруге не проводьте), якщо ні — «Повторити з’єднання».
          </p>
        )}
        <AlertDialogFooter className={cn('w-[calc(100%+1rem)]', unavailable ? 'flex-col gap-2 sm:flex-col' : 'sm:flex-row [&>*]:sm:flex-1')}>
          {unavailable ? (
            <>
              <Button type="button" className="w-full" onClick={onRetry}>
                Повторити з’єднання
              </Button>
              <Button type="button" variant="secondary" className="w-full" onClick={onManual}>
                {refund ? 'Повернути на терміналі вручну' : 'Ввести суму на терміналі вручну'}
              </Button>
              <Button type="button" variant="secondary" className="w-full" onClick={onCancel}>
                {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
              </Button>
            </>
          ) : working ? (
            <Button type="button" variant="secondary" className="w-full" disabled={view.stage === 'cancelling'} onClick={onInterrupt}>
              {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
            </Button>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={onCancel}>
                Скасувати
              </Button>
              <Button type="button" onClick={onRetry}>
                Спробувати ще раз
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
