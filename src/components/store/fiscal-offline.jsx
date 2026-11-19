import { useEffect, useState, useSyncExternalStore } from 'react'
import { CloudOff, Loader2, TriangleAlert } from '@/components/icons'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  getFiscalSnapshot,
  MONTH_LIMIT_H,
  offlineInfo,
  SESSION_LIMIT_H,
  setOfflineConfirm,
  setUncertainAsk,
  subscribeFiscal,
  syncOffline,
} from '@/lib/fiscal/engine'
import { fiscalContext } from '@/lib/fiscal/receipts'
import { cn } from '@/lib/utils'

/**
 * «ДПС не відповідає — перейти в офлайн?» (специфікація ДПС: перехід в офлайн — лише за згодою
 * касира). Одне вікно на всю програму (App.jsx); движок (lib/fiscal/engine.js) питає через нього.
 * Кнопки 40px: «Скасувати» → «Перейти в офлайн».
 */
export function FiscalOfflineHost() {
  const [ask, setAsk] = useState(null) // { reason, resolve }
  const [uncertain, setUncertain] = useState(null) // { fiscalNumber, receipt, at, canAdopt, resolve }

  useEffect(() => {
    setOfflineConfirm((info) => new Promise((resolve) => setAsk({ reason: info?.reason ?? '', resolve })))
    setUncertainAsk((info) => new Promise((resolve) => setUncertain({ ...info, resolve })))
    return () => {
      setOfflineConfirm(null)
      setUncertainAsk(null)
    }
  }, [])

  const answer = (value) => {
    ask?.resolve(value)
    setAsk(null)
  }
  const decide = (value) => {
    uncertain?.resolve(value)
    setUncertain(null)
  }

  return (
    <>
      <UncertainDialog info={uncertain} onDecide={decide} />
      <AlertDialog open={Boolean(ask)} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent className="gap-4">
        <AlertDialogHeader>
          <AlertDialogTitle>ДПС не відповідає. Перейти в офлайн?</AlertDialogTitle>
          <AlertDialogDescription>
            {ask?.reason ? `${ask.reason}. ` : ''}
            Каса працюватиме без зв’язку: чеки отримають офлайн фіскальні номери з контрольним числом, а в ДПС підуть самі, щойно
            з’явиться інтернет. Офлайн можна до {SESSION_LIMIT_H} годин поспіль і до {MONTH_LIMIT_H} годин на місяць.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" onClick={() => answer(false)}>
            Скасувати
          </AlertDialogCancel>
          <AlertDialogAction size="lg" onClick={() => answer(true)}>
            Перейти в офлайн
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

const uah = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const clock = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })

/**
 * «ДПС зареєструвала чек, на який не було відповіді»: касир відмовився від офлайну, а чек дійшов до ДПС.
 * Що це за чек (сума, позиції, час, № у ДПС) → що робити → «Скасувати» (поточну дію) /
 * «Провести чек» (лише в тій самій зміні) / «Сторнувати» (40px, через 16px).
 */
function UncertainDialog({ info, onDecide }) {
  const receipt = info?.receipt
  const what = receipt
    ? `${receipt.type === 'return' ? 'Видатковий чек' : 'Чек'} на ${uah.format(receipt.total ?? 0)} грн (позицій: ${receipt.lines?.length ?? 0}${info.at ? `, ${clock.format(new Date(info.at))}` : ''})`
    : 'Чек'
  return (
    <AlertDialog open={Boolean(info)} onOpenChange={(open) => !open && onDecide(null)}>
      <AlertDialogContent className="gap-4">
        <AlertDialogHeader>
          <AlertDialogTitle>ДПС зареєструвала чек без відповіді</AlertDialogTitle>
          <AlertDialogDescription>
            {what} не провели, бо ДПС не відповіла, але вона його зареєструвала (№ {info?.fiscalNumber}).{' '}
            {info?.canAdopt
              ? 'Покупець забрав товар — проведіть чек в EBox. Не забрав або продаж уже пробили заново — сторнуйте: ДПС скасує цей чек.'
              : 'Його зміна вже закрита в EBox — чек можна лише сторнувати: ДПС скасує його.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" onClick={() => onDecide(null)}>
            Скасувати
          </AlertDialogCancel>
          {info?.canAdopt && (
            <Button type="button" variant="secondary" onClick={() => onDecide('adopt')}>
              Провести чек
            </Button>
          )}
          <AlertDialogAction size="lg" onClick={() => onDecide('storno')}>
            Сторнувати
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Тривалість «2 год 15 хв». */
function hours(value) {
  const total = Math.max(0, Math.floor(value * 60))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? `${h} год ${m} хв` : `${m} хв`
}

/** Поточний час, оновлюється щохвилини (для «скільки триває офлайн»). */
function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/**
 * Офлайн режим каси — під рядком зміни (лише коли каса в офлайні): іконка → «Офлайн 2 год 15 хв ·
 * документів: 12» → «з 36 год · за місяць 5 год з 168» → «Надіслати в ДПС». Через 8px; кнопка 40px.
 * Ближче до ліміту (30 / 150 год) — жовтим, після — червоним. ДПС не прийняла пакет — текст помилки.
 */
export function FiscalStatus({ networkId, storeId, registrarId, mode, cashierName, className }) {
  const all = useSyncExternalStore(subscribeFiscal, getFiscalSnapshot)
  const now = useMinuteClock()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const info = offlineInfo(all[registrarId], now)
  const offline = Boolean(info)

  // каса в офлайні (і після перезапуску програми) — движок знає її реквізити й сам надішле документи
  useEffect(() => {
    if (!offline) return
    try {
      fiscalContext({ networkId, storeId, registrarId, mode, cashierName })
    } catch {
      // немає даних каси — надішлемо, коли касир зробить наступну дію
    }
  }, [offline, networkId, storeId, registrarId, mode, cashierName])

  if (!info) return null

  const send = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await syncOffline(registrarId)
      if (result === 'offline') setError('Зв’язку з ДПС ще немає — надішлемо самі, щойно він з’явиться')
    } catch (err) {
      setError(err?.message || 'Не вдалося надіслати документи в ДПС')
    } finally {
      setBusy(false)
    }
  }

  const tone = info.level === 'over' ? 'text-destructive' : info.level === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
  const Icon = info.level === 'ok' ? CloudOff : TriangleAlert
  const problem = error || (info.error ? `ДПС не прийняла документи: ${info.error}` : '')

  return (
    <div role="status" className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-h-10 items-center gap-2">
          <Icon className={cn('size-4 shrink-0', tone)} aria-hidden="true" />
          <span className="text-sm">
            <span className="font-medium">Офлайн {hours(info.sessionHours)}</span>
            {` · документів: ${info.docs}`}
            <span className={cn('block text-xs', tone)}>
              {info.level === 'over'
                ? `Перевищено ліміт офлайну (${SESSION_LIMIT_H} год поспіль або ${MONTH_LIMIT_H} год на місяць) — ДПС може заблокувати касу`
                : `Ліміт: ${SESSION_LIMIT_H} год поспіль · за місяць ${hours(info.monthHours)} з ${MONTH_LIMIT_H} год`}
            </span>
          </span>
        </div>
        <Button type="button" variant="secondary" disabled={busy} onClick={send}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Надсилаємо…' : 'Надіслати в ДПС'}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}
