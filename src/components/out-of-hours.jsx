import { useCallback, useEffect, useState } from 'react'
import { Clock, Loader2, PauseCircle, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useLock } from '@/lib/lock'
import { getMyAccessRequest, isStaff, sendAccessRequest, useOutOfHours } from '@/lib/staff'

/** Скільки показувати «Власник відхилив запит» (далі — знову «Надіслати запит»). */
const DECLINED_SHOWN_MS = 2 * 60 * 60 * 1000

/**
 * Працівник поза робочим часом чи роботу призупинено власником (сервер: OUT_OF_HOURS / STAFF_PAUSED):
 * програма відкрита, але ЛИШЕ ПЕРЕГЛЯД — усі правила, що змінюють дані, вимкнені (lib/networks: readOnly),
 * сервер теж приймає лише читання. Пристрій НЕ блокується (рішення власника 2026-11-17).
 * Унизу по центру — плашка «Неробочий час — лише перегляд · Робота — з 09:00» / «Роботу призупинено — лише перегляд»
 * і «Надіслати запит» (рішення власника 2026-11-18): власник бачить сповіщення «… просить дозволу працювати» з
 * «Дозволити» / «Відхилити». Після надсилання — «Запит надіслано — чекаємо відповіді» (крутилка); програма
 * питає сервер кожні 10 с: дозволили — плашка зникає сама (права повертаються), відхилили — «Власник відхилив запит»
 * і «Надіслати ще раз».
 */
export function OutOfHours() {
  const message = useOutOfHours()
  const { currentUser } = useAuth()
  const { locked } = useLock()
  const [request, setRequest] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const active = Boolean(message) && !locked && isStaff(currentUser)

  // стан запиту з сервера; заодно сервер у відповіді каже, чи ще «лише перегляд» (дозволили — плашка зникне сама)
  const refresh = useCallback(async () => {
    try {
      const { request: fresh } = await getMyAccessRequest()
      setRequest(fresh)
    } catch {
      // немає зв’язку — спробуємо ще
    }
  }, [])
  useEffect(() => {
    if (!active) return undefined
    refresh()
    // поки вкладку не видно — не питаємо; повернулись — одразу
    const timer = setInterval(() => !document.hidden && refresh(), 10000)
    const visible = () => !document.hidden && refresh()
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [active, refresh, currentUser?.id])

  if (!active) return null
  const hours = message.startsWith('Зараз неробочий час')
  const detail = hours ? message.replace(/^Зараз неробочий час\.\s*/, '') : 'Зверніться до власника.'
  const pending = request?.status === 'pending'
  const declined = request?.status === 'declined' && request.answeredAt && Date.now() - new Date(request.answeredAt).getTime() < DECLINED_SHOWN_MS

  const send = async () => {
    setSending(true)
    setError('')
    try {
      const { request: fresh } = await sendAccessRequest()
      setRequest(fresh)
    } catch (err) {
      // уже можна працювати (власник дозволив раніше) — плашка зникне з наступною відповіддю сервера
      if (err?.code === 'ALREADY_ALLOWED') refresh()
      else setError(err?.message || 'Не вдалося надіслати запит. Спробуйте ще раз.')
    } finally {
      setSending(false)
    }
  }

  const Icon = hours ? Clock : PauseCircle
  return (
    <div
      role="status"
      aria-live="polite"
      data-keep-frame=""
      className="surface fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-xl p-2 shadow-gs-menu"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 text-sm">
        <span className="font-medium">{hours ? 'Неробочий час' : 'Роботу призупинено'} — лише перегляд</span>
        {error ? (
          <span className="text-destructive"> · {error.replace(/\.$/, '')}</span>
        ) : pending ? (
          <span className="text-muted-foreground"> · Запит надіслано — чекаємо відповіді власника</span>
        ) : declined ? (
          <span className="text-destructive"> · Власник відхилив запит</span>
        ) : (
          detail && <span className="text-muted-foreground"> · {detail.replace(/\.$/, '')}</span>
        )}
      </p>
      {pending ? (
        <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground" aria-label="Чекаємо відповіді">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        </span>
      ) : (
        <Button type="button" disabled={sending} onClick={send}>
          {sending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
          {sending ? 'Надсилаємо…' : declined ? 'Надіслати ще раз' : 'Надіслати запит'}
        </Button>
      )}
    </div>
  )
}
