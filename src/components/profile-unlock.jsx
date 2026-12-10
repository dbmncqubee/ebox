import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Clock, Loader2, PauseCircle, UserPlus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PasswordInput } from '@/components/password-input'
import { UserAvatar } from '@/components/user-avatar'
import { EmailCodeForm } from '@/components/auth/email-code-form'
import { login, resendEmailCode, verifyEmailCode } from '@/lib/auth'
import { checkPin, PIN_LENGTH, setPin, usePinIds } from '@/lib/pin'
import { checkStaffHours, useOutOfHours } from '@/lib/members'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'

const LOCK_AFTER = 5 // помилок поспіль → пауза
const LOCK_MS = 30000

/**
 * Поле ПІН-коду: чотири клітинки 48px (6 клітинок коду з листа — 40px), проміжок 12px, тло полів; набрана — крапка (код
 * з листа — цифра); поточна клітинка — рамка акценту, помилка — червона. Під клітинками — одне справжнє поле (прозоре): на ПК цифри з клавіатури, на телефоні —
 * цифрова клавіатура системи (inputMode numeric), вставка теж працює. Набрали 4 цифри — onComplete.
 */
export function PinInput({ value, onChange, onComplete, disabled = false, invalid = false, label = 'ПІН-код', focusTick = 0, length = PIN_LENGTH, reveal = false, split = 0, autoFocus = true }) {
  const ref = useRef(null)
  const [focused, setFocused] = useState(false)
  // автофокус: одразу й ще кілька разів трохи згодом — вікно (Radix) і екран блокування ставлять свій фокус уже після
  // монтування вмісту; focusTick — людину вибрали (навіть ту саму плитку вдруге) — знову в поле
  useEffect(() => {
    if (disabled || !autoFocus) return undefined
    ref.current?.focus()
    const timers = [60, 250].map((ms) => setTimeout(() => ref.current?.focus(), ms))
    return () => timers.forEach(clearTimeout)
  }, [disabled, focusTick, autoFocus])
  // фокус пішов кудись (клік повз поле, плитка) — цифри з клавіатури однаково йдуть у ПІН-код, курсор повертається в поле
  const latest = useRef({ value, onChange, onComplete })
  latest.current = { value, onChange, onComplete }
  useEffect(() => {
    if (disabled || !autoFocus) return undefined
    const onKey = (event) => {
      const field = ref.current
      if (!field || document.activeElement === field || event.ctrlKey || event.metaKey || event.altKey) return
      const target = document.activeElement
      // інше поле вводу (напр. пароль) — не чіпаємо
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const digit = /^[0-9]$/.test(event.key)
      if (!digit && event.key !== 'Backspace') return
      event.preventDefault()
      field.focus()
      const { value: current, onChange: change, onComplete: complete } = latest.current
      const next = digit ? (current + event.key).slice(0, length) : current.slice(0, -1)
      change(next)
      if (digit && next.length === length) complete(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [disabled, length, autoFocus])
  return (
    // проміжок 12px, як між полями всюди (власник 2026-12-09: «не почти вплотную»); 6 клітинок коду з листа — 40×40
    // (правило однієї висоти), щоб із проміжками вміщались на телефоні 375px
    <div className="relative flex justify-center gap-3">
      {Array.from({ length: length }, (_, i) => [
        // split — тире між групами (код підключення телефона «123-456», власник 2026-12-10)
        split > 0 && i === split && (
          <span key={`split-${i}`} aria-hidden="true" className="flex h-10 items-center text-xl font-semibold text-muted-foreground">
            –
          </span>
        ),
        <span
          key={i}
          aria-hidden="true"
          className={cn(
            'flex items-center justify-center rounded-md bg-gs-100 text-xl font-semibold tabular-nums transition-colors',
            length > 4 ? 'size-10' : 'size-12',
            invalid ? 'ring-[3px] ring-destructive' : focused && !disabled && i === Math.min(value.length, length - 1) && 'ring-[3px] ring-ring',
            disabled && 'opacity-50'
          )}
        >
          {/* код з листа (reveal) — цифри видно: його переписують; ПІН-код — крапки */}
          {i < value.length && (reveal ? value[i] : <span className="size-3 rounded-full bg-foreground" />)}
        </span>,
      ])}
      <input
        ref={ref}
        aria-label={label}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={split ? length + 4 : length}
        value={value}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const next = event.target.value.replace(/\D/g, '').slice(0, length)
          onChange(next)
          if (next.length === length) onComplete(next)
        }}
        className="absolute inset-0 h-full w-full cursor-default bg-transparent text-transparent caret-transparent opacity-0 outline-none"
      />
    </div>
  )
}

/**
 * Вибір людини й вхід — спільне для екрана «Хто працює?» і вікна «Перемкнути профіль»:
 * плитки по центру (аватар 40px → ім’я → підпис; вибрана — ОДНА зелена рамка; extraTile — напр. «Інша людина») →
 * підказка → крок:
 *   pin — 4 клітинки ПІН-коду → «Забули ПІН-код? Увійти паролем»;
 *   password — пароль акаунта (немає ПІН-коду на цьому пристрої або забули) → «Увійти» → новий ПІН;
 *   new / repeat — новий ПІН двічі → готово.
 * 5 помилок поспіль (ПІН або пароль) — пауза 30 с із відліком. onUnlock(id) — людину перевірено.
 * quickIds — кого відкривати без перевірки (поточний профіль у вікні перемикання; профілі без ПІН-коду, коли
 * блокування на пристрої вимкнене).
 */
/** Пунктирна плитка «Інша людина» (вхід поштою й паролем — профіль додається): екран «Хто працює?» і «Перемкнути профіль». */
export function AddPersonTile({ onClick, className = 'w-32' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'surface flex flex-col items-center gap-2 rounded-xl p-3 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
        className
      )}
    >
      <span className="flex size-10 items-center justify-center">
        <UserPlus className="size-5" aria-hidden="true" />
      </span>
      <span className="text-sm font-medium">Інша людина</span>
      <span className="text-xs">пошта й пароль</span>
    </button>
  )
}

export function ProfileUnlock({ accounts, initialId = null, subtitle, extraTile = null, quickIds = [], onUnlock, tileClassName = 'w-32' }) {
  const pinIds = usePinIds()
  const [picked, setPicked] = useState(initialId)
  const [focusTick, setFocusTick] = useState(0) // вибрали людину — знову фокус у поле ПІН-коду
  const stepFor = (id) => (id && pinIds.includes(id) ? 'pin' : 'password')
  const [step, setStep] = useState(() => stepFor(initialId))
  const [pin, setPinValue] = useState('')
  const [firstPin, setFirstPin] = useState('')
  const [password, setPassword] = useState('')
  // пароль правильний, але сервер не знає цей пристрій (пароль змінювали деінде) — код з листа (власник 2026-12-08)
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [fails, setFails] = useState(0)
  const [pausedUntil, setPausedUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  const paused = pausedUntil > now
  useEffect(() => {
    if (!paused) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [paused])
  const wait = Math.max(0, Math.ceil((pausedUntil - now) / 1000))

  const account = accounts.find((a) => a.id === picked)
  // людині ніде зараз не можна працювати (своїх мереж немає, у чужих — неробочий час / призупинено, server/members.js) —
  // профіль відкривається, але лише для перегляду: над ПІН-кодом — «Неробочий час — лише перегляд»
  const offHoursText = useOutOfHours(picked ?? '-')
  const offHours = account ? offHoursText : null
  const reset = () => {
    setPinValue('')
    setPassword('')
    setFirstPin('')
    setError('')
  }

  const choose = (id) => {
    if (quickIds.includes(id)) {
      onUnlock(id)
      return
    }
    setPicked(id)
    setStep(stepFor(id))
    reset()
    setFocusTick((t) => t + 1)
    // одразу питаємо сервер, чи людині зараз можна працювати (покаже «лише перегляд»; немає зв’язку — пускаємо)
    if (accounts.some((a) => a.id === id)) checkStaffHours(id)
  }

  const fail = (message) => {
    const next = fails + 1
    setFails(next)
    if (next >= LOCK_AFTER) {
      setFails(0)
      setPausedUntil(Date.now() + LOCK_MS)
      setNow(Date.now())
      setError('')
    } else setError(message)
  }

  const submitPin = async (value) => {
    setBusy(true)
    const ok = await checkPin(picked, value)
    setBusy(false)
    setPinValue('')
    if (ok) {
      setFails(0)
      // неробочий час / пауза — профіль відкривається, але лише для перегляду (lib/networks: readOnly)
      onUnlock(picked)
    } else fail('Неправильний ПІН-код')
  }

  const submitPassword = async (event) => {
    event.preventDefault()
    if (!password) return setError('Введіть пароль')
    setBusy(true)
    setError('')
    try {
      const result = await login({ email: account.email, password })
      if (result?.needCode) {
        setChallenge(result)
        setStep('code')
        return
      }
      setFails(0)
      reset()
      setStep('new')
    } catch (err) {
      fail(err?.code === 'INVALID_CREDENTIALS' ? 'Неправильний пароль' : err?.message || 'Не вдалося перевірити пароль. Потрібен інтернет.')
    } finally {
      setBusy(false)
    }
  }

  const submitNewPin = async (value) => {
    if (step === 'new') {
      setFirstPin(value)
      setPinValue('')
      setStep('repeat')
      return
    }
    if (value !== firstPin) {
      reset()
      setStep('new')
      setError('ПІН-коди не збігаються. Задайте ще раз.')
      return
    }
    setBusy(true)
    await setPin(picked, value)
    setBusy(false)
    onUnlock(picked)
  }

  const hint = paused
    ? `Забагато спроб. Зачекайте ${wait} с.`
    : {
        pin: 'Введіть свій ПІН-код',
        password: pinIds.includes(picked) ? 'Увійдіть паролем акаунта — потім задасте новий ПІН-код' : 'Перший вхід на цьому пристрої — пароль акаунта',
        new: 'Придумайте ПІН-код із 4 цифр — далі вхід лише ним',
        repeat: 'Повторіть ПІН-код',
        code: 'Підтвердіть, що це ви',
      }[step]

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div role="radiogroup" aria-label="Хто" className="flex flex-wrap justify-center gap-2">
        {accounts.map((a) => {
          const on = a.id === picked
          return (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(a.id)}
              className={cn(
                'surface flex min-w-0 flex-col items-center gap-2 rounded-xl p-3 outline-none transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                tileClassName,
                on && 'bg-accent ring-2 ring-primary focus-visible:ring-primary'
              )}
            >
              <UserAvatar user={a} className="size-10" />
              <span className="w-full truncate text-center text-sm font-medium">{formatShortName(a)}</span>
              {subtitle?.(a)}
            </button>
          )
        })}
        {extraTile}
      </div>

      {account && (
        <div className="flex w-full max-w-xs flex-col items-center gap-3">
          {/* неробочий час / пауза працівника — вхід є, але лише перегляд */}
          {offHours && (
            <p className="flex items-center gap-2 text-center text-sm font-medium">
              {offHours.startsWith('Зараз неробочий час') ? (
                <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              ) : (
                <PauseCircle className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              {offHours.startsWith('Зараз неробочий час') ? 'Неробочий час' : 'Роботу призупинено'} — лише перегляд
            </p>
          )}
          <p role="status" className={cn('flex items-center gap-2 text-center text-sm', paused ? 'text-destructive' : 'text-muted-foreground')}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {hint}
          </p>

          {step === 'code' && challenge ? (
            <EmailCodeForm
              key={challenge.ticket}
              formId="unlock-code"
              className="w-full"
              challenge={challenge}
              lead="Ви входите з цього пристрою вперше. Введіть код, який ми надіслали на"
              onVerify={async (code) => {
                await verifyEmailCode(challenge.ticket, code)
                setChallenge(null)
                setFails(0)
                reset()
                setStep('new')
              }}
              onResend={() => resendEmailCode(challenge.ticket)}
            />
          ) : step === 'password' ? (
            <form onSubmit={submitPassword} className="flex w-full flex-col gap-3">
              <input type="email" autoComplete="username" value={account.email ?? ''} readOnly hidden />
              <PasswordInput
                autoFocus
                aria-label={`Пароль: ${formatShortName(account)}`}
                autoComplete="current-password"
                placeholder="Пароль"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setError('')
                }}
                disabled={busy || paused}
                className="h-10"
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={busy || paused}>
                Увійти
              </Button>
              {pinIds.includes(picked) && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    reset()
                    setStep('pin')
                  }}
                >
                  <ArrowLeft aria-hidden="true" />
                  Назад до ПІН-коду
                </Button>
              )}
            </form>
          ) : (
            <>
              <PinInput
                key={`${picked}-${step}`}
                label={step === 'pin' ? `ПІН-код: ${formatShortName(account)}` : 'Новий ПІН-код'}
                value={pin}
                onChange={(v) => {
                  setPinValue(v)
                  setError('')
                }}
                onComplete={step === 'pin' ? submitPin : submitNewPin}
                disabled={busy || paused}
                invalid={Boolean(error)}
                focusTick={focusTick}
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {step === 'pin' && (
                <Button variant="link"
                  type="button"
                  onClick={() => {
                    reset()
                    setStep('password')
                  }}
                >
                  Забули ПІН-код? Увійти паролем
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Вікно «Задати ПІН-код» / «Змінити ПІН-код» (налаштування → «Безпека»): підказка → ті самі чотири клітинки → помилка.
 * Крок 1 — новий ПІН, крок 2 — повторити; не збіглися — знову з кроку 1. Збережено — вікно закривається, onSaved().
 */
export function SetPinDialog({ userId, open, onOpenChange, title = 'Новий ПІН-код', onSaved }) {
  const [round, setRound] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setRound((r) => r + 1)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>4 цифри — вхід на цьому пристрої замість пароля.</DialogDescription>
        </DialogHeader>
        <SetPinSteps
          key={round}
          onDone={async (value) => {
            await setPin(userId, value)
            onOpenChange(false)
            onSaved?.()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function SetPinSteps({ onDone }) {
  const [step, setStep] = useState('new')
  const [value, setValue] = useState('')
  const [first, setFirst] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const complete = async (pin) => {
    if (step === 'new') {
      setFirst(pin)
      setValue('')
      setStep('repeat')
      return
    }
    if (pin !== first) {
      setValue('')
      setFirst('')
      setStep('new')
      setError('ПІН-коди не збігаються. Задайте ще раз.')
      return
    }
    setBusy(true)
    try {
      await onDone(pin)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col items-center gap-3 py-2">
      <p role="status" className="text-sm text-muted-foreground">
        {step === 'new' ? 'Введіть новий ПІН-код' : 'Повторіть ПІН-код'}
      </p>
      <PinInput
        key={step}
        label={step === 'new' ? 'Новий ПІН-код' : 'Повторіть ПІН-код'}
        value={value}
        onChange={(v) => {
          setValue(v)
          setError('')
        }}
        onComplete={complete}
        disabled={busy}
        invalid={Boolean(error)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
