import { useCallback, useEffect, useState } from 'react'
import { matchPath, useLocation } from 'react-router-dom'
import { Clock, Loader2, PauseCircle, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { useLock } from '@/lib/lock'
import { getMyAccessRequest, sendAccessRequest, useOutOfHours } from '@/lib/members'

/** Скільки показувати «Власник відхилив запит» (далі — знову «Надіслати запит»). */
const DECLINED_SHOWN_MS = 2 * 60 * 60 * 1000

/**
 * Людина в цій (чужій) мережі поза робочим часом чи роботу тут призупинено власником (server/members.js): мережа відкрита,
 * але ЛИШЕ ПЕРЕГЛЯД — правила, що змінюють дані, вимкнені (lib/networks isReadOnly), сервер теж приймає лише читання.
 * Свій бізнес і інші мережі — як звичайно. Пристрій НЕ блокується (рішення власника 2026-11-17).
 * Унизу по центру — плашка «Неробочий час — лише перегляд · Робота — з 09:00» / «Роботу призупинено — лише перегляд»
 * (лише в програмі — не на головній сторінці-привітанні, вході, реєстрації й чеку за посиланням)
 * і «Надіслати запит» (рішення власника 2026-11-18): власник бачить сповіщення «… просить дозволу працювати» з
 * «Дозволити» / «Відхилити». Після надсилання — «Запит надіслано — чекаємо відповіді» (крутилка); програма
 * питає сервер кожні 10 с: дозволили — плашка зникає сама (права повертаються), відхилили — «Власник відхилив запит»
 * і «Надіслати ще раз».
 */
export function OutOfHours() {
  const { pathname } = useLocation()
  const networkId = matchPath('/networks/:networkId/*', pathname)?.params.networkId ?? null
  const message = useOutOfHours(undefined, networkId)
  const { currentUser } = useAuth()
  const { locked } = useLock()
  const [request, setRequest] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  // головна сторінка-привітання, вхід, реєстрація, запрошення, чек за посиланням — без плашки (власник 2026-12-03: «уведомлений
  // не должно быть на странице главной приветствия»); лише в самій програмі
  const publicPage = /^\/(welcome|login|register|join|r)(\/|$)/.test(pathname)
  const active = Boolean(message) && !locked && !publicPage

  // стан запиту з сервера; заодно сервер у відповіді каже, чи ще «лише перегляд» (дозволили — плашка зникне сама)
  const refresh = useCallback(async () => {
    try {
      const { request: fresh } = await getMyAccessRequest(networkId)
      setRequest(fresh)
    } catch {
      // немає зв’язку — спробуємо ще
    }
  }, [networkId])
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
  // закриті лише деякі точки (робочий час по точках): «Неробочий час: Склад 1 — там лише перегляд», в інших — працює
  const partial = message.startsWith('Зараз неробочий час:')
  const detail = partial ? '' : hours ? message.replace(/^Зараз неробочий час\.\s*/, '') : 'Зверніться до власника.'
  const title = partial
    ? `Неробочий час: ${message.replace(/^Зараз неробочий час:\s*/, '').replace(/\.$/, '')} — там лише перегляд`
    : `${hours ? 'Неробочий час' : 'Роботу призупинено'} — лише перегляд`
  const pending = request?.status === 'pending'
  const declined = request?.status === 'declined' && request.answeredAt && Date.now() - new Date(request.answeredAt).getTime() < DECLINED_SHOWN_MS

  const send = async () => {
    setSending(true)
    setError('')
    try {
      const { request: fresh } = await sendAccessRequest(networkId)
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
      // панель праворуч (384px) — плашка по центру між нею й лівою панеллю (--menu-w, index.css); у «Редагуванні» її немає — просити можна будь-коли
      className="surface fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 lg:[body:has([data-side-panel])_&]:left-[calc(50%+(var(--menu-w)-24rem)/2)] lg:[body:has([data-side-panel])_&]:max-w-[calc(100vw-var(--menu-w)-25.5rem)] [body:has([data-schedule-edit])_&]:hidden max-lg:bottom-[calc(var(--phone-bar)+0.75rem+env(safe-area-inset-bottom))] max-lg:[body:has([data-phone-dock])_&]:bottom-[calc(var(--phone-bar)+5rem+env(safe-area-inset-bottom))] max-sm:w-[calc(100vw-1.5rem)] max-sm:max-w-none max-sm:justify-between items-center gap-2 rounded-xl p-2 shadow-gs-menu"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 text-sm">
        <span className="font-medium">{title}</span>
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
