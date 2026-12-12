import { Fragment, useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { CircleAlert, CreditCard, Loader2, ScanSearch, TriangleAlert, Undo2, XIcon } from 'lucide-react'

import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatUah } from '@/lib/currencies'
import { runTerminal, TerminalError, terminalStatusOf } from '@/lib/terminal'
import { allowLocalRefund, clearPendingPayment, findRemoteTerminals, finishLocalRefund, isRemote, recordLocalPurchase, remoteTroubleText, rememberTerminal, runRemote } from '@/lib/terminal-remote'
import { cn, newId } from '@/lib/utils'

/**
 * Оплата або повернення на банківському терміналі каси (ПриватБанк).
 *   const terminalPay = useTerminalPay()
 *   const card = await terminalPay.run(terminal, 'purchase' | 'refund', { amount, rrn })
 *   → дані для чека | PAID_MANUALLY (касир провів суму на терміналі сам — чек без даних картки) | null (скасував).
 *   {terminalPay.dialog} — вікно стану (рендерити поруч).
 * Немає зв’язку з терміналом (не відповідає / вимкнено / обрив) — вікно «Термінал не відповідає» (рішення власника
 * 2026-12-02): «Перевірити з’єднання ще раз» або «Ручне введення», ✕ у куті — скасувати; якщо вже відомо, що термінал не
 * на зв’язку (значок у шапці кошика червоний), — це вікно одразу, без спроби з’єднатися. Обрив, коли сума вже на
 * терміналі, — ще й попередження перевірити чек термінала. Відмова банку — «Скасувати» або «Спробувати ще раз».
 *
 * Телефон і браузер (terminal.connection 'remote', рішення власника 2026-11-24 і 2026-12-02): спершу шукаємо термінали кас
 * магазину в цій самій локальній мережі (через комп’ютери з програмою, lib/terminal-remote). Один — сума одразу на нього;
 * кілька — вікно «На який термінал?» (+ «Оплата на терміналі вручну»); жодного чи немає зв’язку — «Термінал не знайдено»:
 * «Перевірити з’єднання ще раз» або «Оплата на терміналі вручну». Мовчки без термінала більше не проводимо.
 */
/** Касир провів суму на терміналі вручну (термінал не на зв’язку з програмою): чек — без даних картки. */
export const PAID_MANUALLY = 'manual'
/** Перевірка незавершеної оплати (run із resumeId): вона напевно не пройшла — можна платити знову. */
export const NOT_PAID = 'not-paid'
const SEARCH_SHOW_MS = 400
/** Вміст як є (опис стану в панелі — без обгортки вікна). */
const PassThrough = ({ children }) => children

/** Відомо, що термінал не на зв’язку (остання перевірка — «не відповідає»). */
function knownDown(terminal) {
  if (isRemote(terminal)) return false
  const status = terminalStatusOf(terminal)
  return status?.state === 'down' || (status?.state === 'checking' && status.previous === 'down')
}

/**
 * Стан операції на терміналі: { state, pending, subs }. keep — спільний для сторінки (живе поза компонентом): панель «Оплата»
 * може перемалюватись заново (блимнув зв’язок із сервером, змінили розмір вікна) — операція на терміналі триває, і нова панель
 * одразу показує те саме очікування, поки термінал не відповість (власник 2026-12-10: «не закрывала его пока не получит ответ
 * от терминала оплата прошла скасована или тд»).
 */
const makeStore = () => ({ state: null, pending: { current: null }, subs: new Set() })
const keptStores = new Map()
function useOpStore(keep) {
  const own = useRef(null)
  if (!keep && !own.current) own.current = makeStore()
  if (keep && !keptStores.has(keep)) keptStores.set(keep, makeStore())
  const store = keep ? keptStores.get(keep) : own.current
  const subscribe = useCallback((fn) => {
    store.subs.add(fn)
    return () => store.subs.delete(fn)
  }, [store])
  const state = useSyncExternalStore(subscribe, () => store.state)
  const setState = useCallback(
    (next) => {
      store.state = typeof next === 'function' ? next(store.state) : next
      store.subs.forEach((fn) => fn())
    },
    [store]
  )
  return [state, setState, store.pending]
}

/**
 * inline — без вікна (каса, власник 2026-12-05: «не окно для терминала… прямо в правой панели было ожидание терминала»):
 * стан термінала — у panel, яку сторінка ставить у панель «Оплата»; active — операція йде (кнопку «Оплатити» ховаємо).
 * keep — назва спільного стану (каса: 'sale'): перемальована панель не губить операцію на терміналі (див. useOpStore).
 */
export function useTerminalPay({ inline = false, keep = null } = {}) {
  const [state, setState, pending] = useOpStore(keep) // state: { kind, amount, stage, error }; pending.current: { terminal, kind, amount, rrn, resolve, op, interrupted }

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
      track(job, runRemote(job.terminal, target, job.kind, { amount: job.amount, rrn: job.rrn, ref: job.ref, onStage: onStage(job), resumeId: target ? undefined : job.resumeId }))
    },
    [track]
  )

  // телефон: знайти термінали кас магазину → один — одразу, кілька — вибір, жодного (чи немає зв’язку) — «Термінал не знайдено»
  const searchRemote = useCallback(
    async (job) => {
      const view = { kind: job.kind, amount: job.amount, error: null }
      // відповідь за мить — вікно пошуку не блимає
      const opening = setTimeout(() => pending.current === job && setState({ ...view, stage: 'searching' }), SEARCH_SHOW_MS)
      let found = null
      try {
        found = await findRemoteTerminals(job.terminal)
      } catch {
        found = null
      }
      clearTimeout(opening)
      if (pending.current !== job) return
      // лише термінали кас цього магазину: чек іде на касу магазину
      const terminals = (found?.terminals ?? []).filter((t) => t.here)
      if (!terminals.length) {
        // точна причина: немає комп’ютера, інша мережа, програма не відповіла; відповіла — термінал не відповідає
        setState({ ...view, stage: 'notfound', trouble: remoteTroubleText(found) ?? 'Комп’ютер каси відповів, але термінал не на зв’язку з ним. Перевірте термінал.' })
        return
      }
      job.findId = found.findId
      // один термінал у магазині — сума одразу на нього
      if (terminals.length === 1 && terminals[0].state === 'ok') return payRemote(job, { findId: found.findId, key: terminals[0].key })
      setState({ ...view, stage: 'choose', terminals })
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
    if (job.kind === 'refund') {
      // повернення на термінал цього комп’ютера: спершу дозвіл сервера (RRN і межа суми — за чеком, власник 2026-12-12)
      job.localId ??= newId()
      const id = job.localId
      allowLocalRefund(id, job.amount, job.ref).then(
        (allowed) => {
          if (pending.current !== job) return
          const op = runTerminal(job.terminal, 'refund', { amount: job.amount, rrn: allowed.rrn, onStage: onStage(job) })
          const done = op.done.then(
            (card) => {
              finishLocalRefund(id, card)
              return card
            },
            (error) => {
              // точно не пройшло — суму звільняємо; обрив посеред операції — лишається зайнятою (не повернути двічі)
              if (!error?.midway) {
                finishLocalRefund(id, null)
                job.localId = null
              }
              throw error
            }
          )
          track(job, { ...op, done })
        },
        (error) => {
          if (pending.current !== job) return
          setState((current) => current && { ...current, stage: 'failed', error: new TerminalError(error?.message || 'Немає зв’язку з EBox — повернення на картку не дозволено.') })
        }
      )
      return
    }
    const op = runTerminal(job.terminal, job.kind, { amount: job.amount, rrn: job.rrn, onStage: onStage(job) })
    // оплата пройшла — запис на сервері: повернути її без чека можна лише за ним (server/terminals.js localPaid)
    const done = op.done.then((card) => {
      if (job.kind === 'purchase') recordLocalPurchase(job.amount, job.ref, card)
      return card
    })
    track(job, { ...op, done })
  }, [track, payRemote, searchRemote])

  const run = useCallback(
    // ref — до чого повернення на картку (сервер перевіряє, server/terminals.js refundBasis): { receiptId } чи { purchaseRrn }
    (terminal, kind, { amount, rrn, resumeId, ref } = {}) =>
      new Promise((resolve) => {
        pending.current = { terminal, kind, amount, rrn, ref, resolve, resumeId, resumeOnly: Boolean(resumeId) }
        start({ retry: false })
      }),
    [start]
  )

  const cancel = useCallback(() => {
    const job = pending.current
    // дозвіл на повернення взяли, а термінал так і не почав — суму звільняємо
    if (job?.localId && !job.op) finishLocalRefund(job.localId, null)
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

  const props = { state, onInterrupt: interrupt, onRetry: () => start(), onManual: manual, onCancel: cancel, onChoose: choose, onNotPaid: notPaid, remote: isRemote(pending.current?.terminal) }
  return {
    run,
    active: Boolean(state),
    dialog: inline ? null : <TerminalPayDialog {...props} />,
    panel: inline && state ? <TerminalPayView view={state} inline {...props} /> : null,
  }
}

/** Вікно стану операції на терміналі (не закривається Esc / кліком поза ним — лише кнопками). */
function TerminalPayDialog({ state, ...props }) {
  // вміст лишається під час закриття (вікно зникає плавно)
  const [shown, setShown] = useState(state)
  if (state && state !== shown) setShown(state)
  const view = state ?? shown
  if (!view) return null
  return (
    <AlertDialog open={Boolean(state)}>
      <AlertDialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        className="relative flex flex-col items-center gap-3 rounded-window p-2 text-center sm:max-w-sm"
      >
        <TerminalPayView view={view} {...props} />
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * Стан операції на терміналі — у вікні (TerminalPayDialog) чи прямо в панелі «Оплата» каси (inline):
 *   з’єднання → «Прикладіть картку до термінала» і сума → (скасування) → відповідь;
 *   не відповідає / не знайдено / вибір термінала — ✕ у куті (скасувати) і кнопки одна під одною: «Перевірити з’єднання
 *   ще раз» (головна) і «Ручне введення» («Оплата на терміналі вручну» на телефоні);
 *   відмова банку — «Скасувати» / «Спробувати ще раз».
 */
function TerminalPayView({ view, inline = false, onInterrupt, onRetry, onManual, onCancel, onChoose, onNotPaid, remote = false }) {
  // у панелі — звичайні елементи (заголовок, опис і кнопки вікна працюють лише всередині вікна)
  const Title = inline ? 'h2' : AlertDialogTitle
  const Footer = inline ? 'div' : AlertDialogFooter
  const Describe = inline ? PassThrough : AlertDialogDescription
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
    tone = 'text-gs-amber-fg'
    title = 'Термінал не знайдено'
    text = `${view.trouble ?? 'Телефон не бачить терміналів магазину.'} Або ${refund ? 'поверніть суму' : 'наберіть суму'} на терміналі самі.`
  }
  if (view.stage === 'connecting') text = 'З’єднуємося з терміналом…'
  // за звичною адресою термінала немає — програма шукає його в мережі (інший Wi-Fi магазину), впізнає за номером від банку
  if (view.stage === 'relocating') {
    icon = ScanSearch
    title = 'Шукаємо термінал'
    text = 'За звичною адресою його немає — шукаємо в мережі магазину…'
  }
  if (view.stage === 'cancelling') text = 'Скасовуємо на терміналі… Якщо він і далі чекає картку — натисніть на ньому червону кнопку.'
  if (unavailable) {
    icon = TriangleAlert
    tone = 'text-gs-amber-fg'
    title = 'Термінал не відповідає'
    text = refund
      ? 'Перевірте, що термінал увімкнено й під’єднано. Або поверніть суму на терміналі самі — видатковий чек буде без даних картки.'
      : 'Перевірте, що термінал увімкнено й під’єднано. Або наберіть суму на терміналі самі — чек буде без даних картки.'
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
  // ✕ у куті — скасувати (вікна з вибором: не відповідає, не знайдено, вибір термінала)
  const closable = unavailable || choosing || notFound
  const manualLabel = remote ? (refund ? 'Повернення на терміналі вручну' : 'Оплата на терміналі вручну') : 'Ручне введення'

  // у панелі (власник 2026-12-05: «в стиле всего сайта… по центру панели, а не вверху, с кнопкой отменить»; «не должно остаться
  // элементов… соблюдай отступы и размеры кнопок»): панель «Оплата» — лише термінал; стан — посередині вільного місця, кнопки —
  // унизу на всю ширину, як «Оплатити» (40px, текст 16px, між ними 12px), одна під одною, «Скасувати…» — завжди остання
  const cancelLabel = refund ? 'Скасувати повернення' : 'Скасувати оплату'
  const Box = inline ? 'section' : Fragment
  const boxProps = inline ? { 'aria-label': refund ? 'Повернення на терміналі' : 'Оплата на терміналі', className: 'flex flex-1 flex-col gap-3' } : {}
  const Body = inline ? 'div' : Fragment
  const bodyProps = inline ? { className: 'flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center' } : {}
  const wide = inline ? 'w-full text-base' : 'w-full'

  return (
      <Box {...boxProps}>
        {closable && !inline && (
          <Button type="button" variant="secondary" size="icon-sm" aria-label={refund ? 'Скасувати повернення' : 'Скасувати оплату'} className="absolute top-3 right-3 z-20" onClick={onCancel}>
            <XIcon aria-hidden="true" />
          </Button>
        )}
        <Body {...bodyProps}>
        <span className={cn('flex size-16 items-center justify-center rounded-window bg-surface', tone)}>
          <Icon className="size-7" aria-hidden="true" />
        </span>
        <div className="flex flex-col items-center gap-3">
          <Title className="text-lg leading-snug font-semibold">{title}</Title>
          <span className="text-3xl leading-tight font-bold tracking-tight tabular-nums">{formatUah(view.amount)}</span>
        </div>
        <Describe asChild>
          <div role="status" className="flex items-start justify-center gap-2 text-sm text-muted-foreground">
            {working && <Loader2 className={cn('mt-0.5 size-4 shrink-0 animate-spin', view.stage === 'waiting' && 'text-primary')} aria-hidden="true" />}
            <span>{text}</span>
          </div>
        </Describe>
        {unavailable && view.error?.midway && (
          <p className="w-full rounded-md bg-gs-amber/10 p-2 text-left text-sm">
            Зв’язок обірвався, коли сума вже була на терміналі. Перевірте, чи термінал надрукував чек про{' '}
            {refund ? 'повернення' : 'оплату'}: якщо так — «{manualLabel}» (вдруге не проводьте), якщо ні — {remote ? `«${refund ? 'Повернення' : 'Оплати'} не було»` : '«Повторити з’єднання»'}.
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
                  className="flex min-h-14 w-full items-center gap-3 rounded-md px-3 py-2 text-left outline-none transition-colors enabled:hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50"
                >
                  <CreditCard className="size-5 shrink-0" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">{[`Каса «${t.name}»`, t.host].filter(Boolean).join(' · ')}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[t.state === 'busy' ? 'зайнятий оплатою' : 'на зв’язку', t.last ? 'минулого разу' : ''].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        </Body>
        <Footer className={cn(inline ? 'flex w-full flex-col gap-3 pt-1' : 'm-0 w-full border-0 bg-transparent p-1', inline ? null : unavailable || choosing || notFound ? 'flex-col gap-2 sm:flex-col' : 'sm:flex-row [&>*]:sm:flex-1')}>
          {choosing ? (
            <Button type="button" variant="secondary" className={wide} onClick={onManual}>
              {manualLabel}
            </Button>
          ) : notFound ? (
            <>
              <Button type="button" className={wide} onClick={onRetry}>
                Перевірити з’єднання ще раз
              </Button>
              <Button type="button" variant="secondary" className={wide} onClick={onManual}>
                {manualLabel}
              </Button>
            </>
          ) : searching ? (
            <Button type="button" variant="secondary" className={wide} onClick={onCancel}>
              {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
            </Button>
          ) : unavailable ? (
            <>
              <Button type="button" className={wide} onClick={onRetry}>
                {remote && view.error?.midway ? 'Перевірити ще раз' : 'Перевірити з’єднання ще раз'}
              </Button>
              {remote && view.error?.midway && (
                <Button type="button" variant="secondary" className={wide} onClick={onNotPaid}>
                  {refund ? 'Повернення не було — почати спочатку' : 'Оплати не було — почати спочатку'}
                </Button>
              )}
              <Button type="button" variant="secondary" className={wide} onClick={onManual}>
                {manualLabel}
              </Button>
            </>
          ) : working ? (
            <Button type="button" variant="secondary" className={wide} disabled={view.stage === 'cancelling'} onClick={onInterrupt}>
              {refund ? 'Скасувати повернення' : 'Скасувати оплату'}
            </Button>
          ) : inline ? (
            <>
              <Button type="button" className={wide} onClick={onRetry}>
                Спробувати ще раз
              </Button>
              <Button type="button" variant="secondary" className={wide} onClick={onCancel}>
                {cancelLabel}
              </Button>
            </>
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
          {/* у панелі немає ✕ у куті — «Скасувати…» кнопкою внизу */}
          {inline && closable && (
            <Button type="button" variant="secondary" className={wide} onClick={onCancel}>
              {cancelLabel}
            </Button>
          )}
        </Footer>
      </Box>
  )
}
