import { useCallback, useRef, useState } from 'react'
import { CircleAlert, CreditCard, Loader2, ScanSearch, TriangleAlert, Undo2 } from 'lucide-react'

import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatUah } from '@/lib/currencies'
import { runTerminal, TerminalError, terminalStatusOf } from '@/lib/terminal'
import { clearPendingPayment, findRemoteTerminals, isRemote, rememberTerminal, runRemote } from '@/lib/terminal-remote'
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
 *
 * Телефон і браузер (terminal.connection 'remote', рішення власника 2026-11-24): спершу шукаємо термінали кас у цій самій
 * локальній мережі (через комп’ютери з програмою, lib/terminal-remote). Один — сума одразу на нього; кілька — вікно «На який
 * термінал?»; жодного (чи немає зв’язку) — без вікон, як каса без термінала: PAID_MANUALLY. Вікно «Термінал не знайдено» —
 * лише коли касир уже починав на терміналі (повтор) або з ask: true (повернути вже списане).
 */
/** Касир провів суму на терміналі вручну (термінал не на зв’язку з програмою): чек — без даних картки. */
export const PAID_MANUALLY = 'manual'
/** Перевірка незавершеної оплати (run із resumeId): вона напевно не пройшла — можна платити знову. */
export const NOT_PAID = 'not-paid'
const SEARCH_SHOW_MS = 400

/** Відомо, що термінал не на зв’язку (остання перевірка — «не відповідає»). */
function knownDown(terminal) {
  if (isRemote(terminal)) return false
  const status = terminalStatusOf(terminal)
  return status?.state === 'down' || (status?.state === 'checking' && status.previous === 'down')
}

export function useTerminalPay() {
  const [state, setState] = useState(null) // { kind, amount, stage, error }
  const pending = useRef(null) // { terminal, kind, amount, rrn, resolve, op, interrupted }

  // операція пішла: стан вікна за її кроками, підсумок
  const track = useCallback((job, op) => {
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
        // обірвалось посеред оплати — «Повторити» спершу дізнається, чи вона пройшла
        job.resumeId = error?.midway && isRemote(job.terminal) ? op.id : null
        // лише перевіряли минулу оплату, і вона напевно не пройшла — без вікна
        if (job.resumeOnly && !error?.midway) {
          pending.current = null
          setState(null)
          job.resolve(NOT_PAID)
          return
        }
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

  const onStage = (job) => (stage) => setState((current) => (current && pending.current === job ? { ...current, stage } : current))

  // телефон: сума — на вибраний термінал
  const payRemote = useCallback(
    (job, target) => {
      job.interrupted = false
      setState({ kind: job.kind, amount: job.amount, stage: 'connecting', error: null })
      track(job, runRemote(job.terminal, target, job.kind, { amount: job.amount, rrn: job.rrn, onStage: onStage(job), resumeId: target ? undefined : job.resumeId }))
    },
    [track]
  )

  // телефон: знайти термінали цієї мережі → один — одразу, кілька — вибір, жодного — картка без термінала
  const searchRemote = useCallback(
    async (job) => {
      const view = { kind: job.kind, amount: job.amount, error: null }
      // термінала немає — картка без нього, без вікон; повтор чи ask — касир вирішує сам
      const quiet = !job.ask && !job.searched
      job.searched = true
      // немає кого питати — відповідь одразу: вікно пошуку не блимає
      const opening = setTimeout(() => pending.current === job && setState({ ...view, stage: 'searching' }), quiet ? SEARCH_SHOW_MS : 0)
      let found = null
      let error = null
      try {
        found = await findRemoteTerminals(job.terminal)
      } catch (err) {
        error = err
      }
      clearTimeout(opening)
      if (pending.current !== job) return
      if (quiet && !found?.terminals.length) {
        pending.current = null
        setState(null)
        job.resolve(PAID_MANUALLY)
        return
      }
      if (error) {
        setState({ ...view, stage: 'failed', error })
        return
      }
      job.findId = found.findId
      if (found.terminals.length === 0) {
        setState({ ...view, stage: 'notfound' })
        return
      }
      if (found.terminals.length === 1 && found.terminals[0].state === 'ok') return payRemote(job, { findId: found.findId, key: found.terminals[0].key })
      setState({ ...view, stage: 'choose', terminals: found.terminals })
    },
    [payRemote]
  )

  const choose = useCallback(
    (terminal) => {
      const job = pending.current
      if (!job) return
      rememberTerminal(job.terminal.storeId, terminal.key)
      payRemote(job, { findId: job.findId, key: terminal.key })
    },
    [payRemote]
  )

  const start = useCallback(({ retry = true } = {}) => {
    const job = pending.current
    if (!job) return
    job.interrupted = false
    if (isRemote(job.terminal)) {
      // попередня операція могла пройти — спершу її підсумок (другої оплати не робимо)
      if (job.resumeId) payRemote(job, null)
      else searchRemote(job)
      return
    }
    // перша спроба, а термінал уже відомо не на зв’язку — одразу вибір (не чекаємо з’єднання даремно)
    if (!retry && knownDown(job.terminal)) {
      setState({ kind: job.kind, amount: job.amount, stage: 'failed', error: new TerminalError('Термінал не на зв’язку з програмою.') })
      return
    }
    setState({ kind: job.kind, amount: job.amount, stage: 'connecting', error: null })
    track(job, runTerminal(job.terminal, job.kind, { amount: job.amount, rrn: job.rrn, onStage: onStage(job) }))
  }, [track, payRemote, searchRemote])

  const run = useCallback(
    (terminal, kind, { amount, rrn, resumeId, ask = false } = {}) =>
      new Promise((resolve) => {
        pending.current = { terminal, kind, amount, rrn, resolve, ask, resumeId, resumeOnly: Boolean(resumeId) }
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

  // обірвалось посеред оплати, і касир перевірив: на терміналі її не було — забуваємо й починаємо спочатку
  const notPaid = useCallback(() => {
    const job = pending.current
    if (!job) return
    clearPendingPayment()
    job.resumeId = null
    if (job.resumeOnly) {
      pending.current = null
      setState(null)
      job.resolve(NOT_PAID)
    } else searchRemote(job)
  }, [searchRemote])

  const interrupt = useCallback(() => {
    const job = pending.current
    if (!job?.op) return
    job.interrupted = true
    job.op.interrupt()
  }, [])

  return { run, dialog: <TerminalPayDialog state={state} onInterrupt={interrupt} onRetry={() => start()} onManual={manual} onCancel={cancel} onChoose={choose} onNotPaid={notPaid} remote={isRemote(pending.current?.terminal)} /> }
}

/**
 * Вікно стану операції на терміналі (не закривається Esc / кліком поза ним — лише кнопками):
 *   з’єднання → «Прикладіть картку до термінала» і сума → (скасування) → відповідь;
 *   не в мережі — кнопки одна під одною: «Повторити з’єднання» (головна), «Ввести суму на терміналі вручну», «Скасувати оплату»;
 *   відмова банку — «Скасувати» / «Спробувати ще раз».
 */
function TerminalPayDialog({ state, onInterrupt, onRetry, onManual, onCancel, onChoose, onNotPaid, remote = false }) {
  // вміст лишається під час закриття (вікно зникає плавно)
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const view = state ?? shown
  if (!view) return null

  const refund = view.kind === 'refund'
  const failed = view.stage === 'failed'
  const unavailable = failed && view.error?.code !== 'declined'
  const searching = view.stage === 'searching'
  const choosing = view.stage === 'choose'
  const notFound = view.stage === 'notfound'
  const working = !failed && !choosing && !notFound

  let icon = refund ? Undo2 : CreditCard
  let tone = 'text-primary'
  let title = refund ? 'Повернення на картку' : 'Прикладіть картку до термінала'
  let text = refund ? 'Якщо термінал попросить — покупець прикладає ту саму картку.' : 'Сума вже на терміналі. Чекаємо відповіді банку…'
  if (searching) {
    icon = ScanSearch
    title = 'Шукаємо термінал'
    text = 'Питаємо комп’ютери з програмою EBox, які термінали на зв’язку…'
  }
  if (choosing) {
    title = 'На який термінал?'
    text = 'Виберіть термінал — сума з’явиться на ньому.'
  }
  if (notFound) {
    icon = TriangleAlert
    tone = 'text-amber-600 dark:text-amber-400'
    title = 'Термінал не знайдено'
    text = 'У цій локальній мережі немає термінала на зв’язку. Перевірте, що термінал увімкнено, а на комп’ютері каси відкрита програма EBox.'
  }
  if (view.stage === 'connecting') text = 'З’єднуємося з терміналом…'
  if (view.stage === 'cancelling') text = 'Скасовуємо на терміналі… Якщо він і далі чекає картку — натисніть на ньому червону кнопку.'
  if (unavailable) {
    icon = TriangleAlert
    tone = 'text-amber-600 dark:text-amber-400'
    title = 'Термінал не в мережі'
    text = refund
      ? 'Не вдалося з’єднатися з терміналом. Спробуйте з’єднатися ще раз, поверніть суму на терміналі вручну (видатковий чек буде без даних картки) або скасуйте.'
      : 'Не вдалося з’єднатися з терміналом. Спробуйте з’єднатися ще раз, введіть суму на терміналі вручну (чек буде без даних картки) або скасуйте оплату.'
    if (remote) {
      title = !view.error?.midway ? 'Термінал не відповів' : refund ? 'Невідомо, чи пройшло повернення' : 'Невідомо, чи пройшла оплата'
      text = view.error?.message || text
    }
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
        className="flex flex-col items-center gap-3 rounded-window p-2 text-center sm:max-w-sm"
      >
        <span className={cn('flex size-16 items-center justify-center rounded-window bg-surface', tone)}>
          <Icon className="size-7" aria-hidden="true" />
        </span>
        <div className="flex flex-col items-center gap-3">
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
          <p className="w-full rounded-md bg-amber-500/10 p-2 text-left text-sm">
            Зв’язок обірвався, коли сума вже була на терміналі. Перевірте, чи термінал надрукував чек про{' '}
            {refund ? 'повернення' : 'оплату'}: якщо так — «{refund ? 'Повернути на терміналі вручну' : 'Ввести суму на терміналі вручну'}» (вдруге не проводьте), якщо ні — {remote ? `«${refund ? 'Повернення' : 'Оплати'} не було»` : '«Повторити з’єднання»'}.
          </p>
        )}
        {choosing && (
          <ul className="flex max-h-72 w-full flex-col gap-2 overflow-y-auto p-1" aria-label="Термінали">
            {view.terminals.map((t) => (
              <li key={t.key}>
                <button
                  type="button"
                  disabled={t.state === 'busy'}
                  onClick={() => onChoose(t)}
                  className="flex min-h-14 w-full items-center gap-3 rounded-md bg-gs-bg px-3 py-2 text-left shadow-gs-border outline-none transition-colors enabled:hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50"
                >
                  <CreditCard className="size-5 shrink-0" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">{[t.name, t.storeName].filter(Boolean).join(' · ')}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[t.state === 'busy' ? 'зайнятий' : 'на зв’язку', t.host, t.last ? 'минулого разу' : ''].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter className={cn('m-0 w-full border-0 bg-transparent p-1', unavailable || choosing || notFound ? 'flex-col gap-2 sm:flex-col' : 'sm:flex-row [&>*]:sm:flex-1')}>
          {choosing || notFound ? (
            <>
              <Button type="button" variant={notFound ? 'default' : 'secondary'} className="w-full" onClick={onRetry}>
                Шукати ще раз
              </Button>
              <Button type="button" variant="secondary" className="w-full" onClick={onManual}>
                {refund ? 'Повернути на терміналі вручну' : 'Ввести суму на терміналі вручну'}
              </Button>
              <Button type="button" variant="secondary" className="w-full" onClick={onCancel}>
                {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
              </Button>
            </>
          ) : searching ? (
            <Button type="button" variant="secondary" className="w-full" onClick={onCancel}>
              {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
            </Button>
          ) : unavailable ? (
            <>
              <Button type="button" className="w-full" onClick={onRetry}>
                {remote && view.error?.midway ? 'Перевірити ще раз' : 'Повторити з’єднання'}
              </Button>
              {remote && view.error?.midway && (
                <Button type="button" variant="secondary" className="w-full" onClick={onNotPaid}>
                  {refund ? 'Повернення не було — почати спочатку' : 'Оплати не було — почати спочатку'}
                </Button>
              )}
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
