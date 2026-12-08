import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { PinInput } from '@/components/profile-unlock'
import { cn } from '@/lib/utils'

const CODE_LENGTH = 6

/** Зворотний відлік у секундах (до «Надіслати ще раз»); restart(n) — почати знову. */
export function useCountdown(initial = 0) {
  const [left, setLeft] = useState(initial)
  useEffect(() => {
    if (left <= 0) return undefined
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left])
  return [left, setLeft]
}

export const formatLeft = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/**
 * Код з листа (власник 2026-12-08: «6 цифр и поля были разбиты по 1 типо как в коде когда несколько аккаунтов»): ті самі
 * клітинки, що й ПІН-код (PinInput, length 6, цифри видно), набрали 6 — перевіряємо самі. Під клітинками — помилка й
 * «Лист не прийшов? … надішліть ще раз» з відліком 60 с.
 *
 * challenge — { ticket, email, resendIn, devCode? } від сервера; onVerify(code) — перевірити (кидає помилку з message);
 * onResend() → { resendIn, devCode? }. onReady(true|false) — чи введено всі 6 цифр (для кнопки «Підтвердити» поза формою). lead — текст перед адресою. formId + submit={false} — кнопку «Підтвердити» малює
 * той, хто показує (підвал вікна).
 */
export function EmailCodeForm({ challenge, lead, onVerify, onResend, onReady, formId = 'email-code', submit = true, className }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState('')
  const [devCode, setDevCode] = useState(challenge?.devCode ?? '')
  const [left, setLeft] = useCountdown(challenge?.resendIn ?? 60)
  const running = useRef(false)
  const ready = code.length === CODE_LENGTH && !busy
  useEffect(() => {
    onReady?.(ready)
  }, [ready, onReady])

  const verify = async (value = code) => {
    if (running.current || value.length !== CODE_LENGTH) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await onVerify(value)
    } catch (err) {
      setError(err?.message || 'Не вдалося перевірити код. Потрібен інтернет.')
      setCode('')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const resend = async () => {
    setError('')
    setSent('')
    try {
      const result = await onResend()
      setLeft(result?.resendIn ?? 60)
      setCode('')
      setDevCode(result?.devCode ?? '')
      setSent('Надіслали новий код — попередній більше не діє.')
    } catch (err) {
      const seconds = Number(String(err?.message ?? '').match(/(\d+) с/)?.[1])
      if (err?.code === 'TOO_SOON' && seconds) setLeft(seconds)
      else setError(err?.message || 'Не вдалося надіслати. Потрібен інтернет.')
    }
  }

  return (
    <form
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        verify()
      }}
      className={cn('flex flex-col gap-3', className)}
    >
      <p className="text-sm text-muted-foreground">
        {lead} <span className="font-medium text-foreground [overflow-wrap:anywhere]">{challenge?.email}</span>
      </p>
      <PinInput
        value={code}
        onChange={(next) => {
          setCode(next)
          if (error) setError('')
        }}
        onComplete={(value) => verify(value)}
        disabled={busy}
        invalid={Boolean(error)}
        label="Код з листа"
        length={CODE_LENGTH}
        reveal
      />
      {error && (
        <p role="alert" className="text-center text-sm text-destructive">
          {error}
        </p>
      )}
      {submit && (
        <Button type="submit" className="w-full" disabled={busy || code.length !== CODE_LENGTH}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Перевіряємо…' : 'Підтвердити'}
        </Button>
      )}
      <p className="text-center text-sm text-muted-foreground" aria-live="polite">
        {sent && left > 0 ? `${sent} Ще раз — через ${formatLeft(left)}` : 'Лист не прийшов? Перевірте «Спам» або '}
        {sent && left > 0 ? null : left > 0 ? (
          <span>надішліть ще раз через {formatLeft(left)}</span>
        ) : (
          <button type="button" onClick={resend} className="font-medium text-foreground underline-offset-4 hover:underline">
            надішліть ще раз
          </button>
        )}
      </p>
      {/* лише розробка (server/outbox.js devEcho): пошти немає — код показуємо тут */}
      {devCode && <p className="text-center text-xs text-muted-foreground">Локально, без пошти: код {devCode}</p>}
    </form>
  )
}

/** Заголовок і текст для кроку коду за метою (реєстрація / новий пристрій). */
export const CODE_TEXT = {
  activate: { title: 'Підтвердіть пошту', lead: 'Щоб активувати акаунт, введіть код, який ми надіслали на' },
  login: { title: 'Вхід з нового пристрою', lead: 'Ви входите з цього пристрою вперше. Введіть код, який ми надіслали на' },
}
