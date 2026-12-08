import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertCircle, Loader2, Mail } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { formatLeft, useCountdown } from '@/components/auth/email-code-form'
import { FormField } from '@/components/form-field'
import { PasswordInput } from '@/components/password-input'
import { TextLink } from '@/components/text-link'
import { getResetInfo, requestPasswordReset, resetPassword, undoEmailChange } from '@/lib/auth'

/*
 * «Забули пароль?» (власник 2026-12-08; макети forgot, forgot-sent, reset): пошта → лист із посиланням (30 хв, одноразове) →
 * /#/reset/<токен> → новий пароль і вхід на цьому пристрої; усі ІНШІ пристрої акаунта виходять самі.
 * «Це був не я» з листа на стару пошту — /#/email-undo/<токен>: повернути пошту, далі новий пароль.
 * Токени — у #фрагменті адреси: на сервер вони йдуть лише в тілі запиту, у журнали не потрапляють.
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function ServerError({ message }) {
  if (!message) return null
  return (
    <Alert variant="destructive">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

export function ForgotPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState('')
  const [devToken, setDevToken] = useState('')
  const [left, setLeft] = useCountdown(0)

  useEffect(() => {
    document.title = 'Відновлення пароля — EBox'
  }, [])

  const send = async (event) => {
    event?.preventDefault()
    const value = email.trim()
    if (!EMAIL_RE.test(value)) return setFieldError('Перевірте пошту')
    setBusy(true)
    setError('')
    try {
      const result = await requestPasswordReset(value)
      setSentTo(value)
      setLeft(result?.resendIn ?? 60)
      setDevToken(result?.devToken ?? '')
    } catch (err) {
      if (err?.field === 'email') setFieldError(err.message)
      else setError(err?.message || 'Не вдалося надіслати. Потрібен інтернет.')
    } finally {
      setBusy(false)
    }
  }

  if (sentTo) {
    return (
      <AuthLayout>
        <AuthCard className="max-w-sm" title="Перевірте пошту" footer={<p><TextLink to="/login">Повернутися до входу</TextLink></p>}>
          <div className="flex flex-col gap-3">
            <ServerError message={error} />
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-gs-field">
                <Mail className="size-5" aria-hidden="true" />
              </span>
              <p className="text-sm text-muted-foreground">
                Якщо акаунт з поштою <span className="font-medium text-foreground [overflow-wrap:anywhere]">{sentTo}</span> є, ми надіслали на неї посилання.
                Воно діє 30 хвилин і спрацює один раз.
              </p>
            </div>
            <Button type="button" variant="secondary" className="w-full" disabled={left > 0 || busy} onClick={send}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {left > 0 ? `Надіслати ще раз через ${formatLeft(left)}` : 'Надіслати ще раз'}
            </Button>
            {/* лише розробка (server/outbox.js devEcho): пошти немає — посилання тут */}
            {devToken && (
              <p className="text-center text-xs text-muted-foreground">
                Локально, без пошти: <TextLink to={`/reset/${devToken}`}>посилання з листа</TextLink>
              </p>
            )}
          </div>
        </AuthCard>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Відновлення пароля" footer={<p>Згадали пароль? <TextLink to="/login">Увійти</TextLink></p>}>
        <form noValidate onSubmit={send} className="flex flex-col gap-3">
          <ServerError message={error} />
          <p className="text-sm text-muted-foreground">Введіть пошту акаунта — надішлемо посилання, за яким можна задати новий пароль.</p>
          <FormField id="email" label="Електронна пошта" error={fieldError}>
            {(p) => (
              <Input
                {...p}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setFieldError('')
                }}
              />
            )}
          </FormField>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {busy ? 'Надсилаємо…' : 'Надіслати посилання'}
          </Button>
        </form>
      </AuthCard>
    </AuthLayout>
  )
}

/** Посилання застаріло чи вже використане — картка з «Надіслати нове». */
function LinkGone({ text }) {
  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Посилання не діє" footer={<p><TextLink to="/login">Повернутися до входу</TextLink></p>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{text}</p>
          <Button asChild className="w-full">
            <Link to="/forgot">Надіслати нове посилання</Link>
          </Button>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}

export function ResetPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [state, setState] = useState({ loading: true, email: '', gone: false, error: '' })
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = 'Новий пароль — EBox'
    let alive = true
    getResetInfo(token)
      .then(({ email }) => alive && setState({ loading: false, email, gone: false, error: '' }))
      .catch((err) =>
        alive && setState({ loading: false, email: '', gone: err?.code === 'LINK_EXPIRED', error: err?.code === 'LINK_EXPIRED' ? '' : err?.message || 'Немає зв’язку з сервером.' })
      )
    return () => {
      alive = false
    }
  }, [token])

  const save = async (event) => {
    event.preventDefault()
    const next = {}
    // як у реєстрації (lib/validation newPasswordField)
    if (password.length < 8) next.password = 'Щонайменше 8 символів'
    else if (!/\p{L}/u.test(password)) next.password = 'Додайте хоча б одну літеру'
    else if (!/\d/.test(password)) next.password = 'Додайте хоча б одну цифру'
    if (confirm !== password) next.confirm = 'Паролі не збігаються'
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      await resetPassword(token, password)
      navigate('/', { replace: true })
    } catch (err) {
      if (err?.code === 'LINK_EXPIRED') setState((s) => ({ ...s, gone: true }))
      else if (err?.field === 'password') setErrors({ password: err.message })
      else setState((s) => ({ ...s, error: err?.message || 'Не вдалося зберегти. Потрібен інтернет.' }))
    } finally {
      setBusy(false)
    }
  }

  if (state.gone) return <LinkGone text="Посилання для нового пароля діє 30 хвилин і спрацьовує один раз. Попросіть нове — це займе хвилину." />

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Новий пароль" footer={<p><TextLink to="/login">Повернутися до входу</TextLink></p>}>
        {state.loading ? (
          <div className="flex h-10 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> Перевіряємо посилання…
          </div>
        ) : (
          <form noValidate onSubmit={save} className="flex flex-col gap-3">
            <ServerError message={state.error} />
            {state.email && (
              <p className="text-sm text-muted-foreground">
                Акаунт <span className="font-medium text-foreground [overflow-wrap:anywhere]">{state.email}</span>
              </p>
            )}
            <FormField id="newPassword" label="Новий пароль" description="Щонайменше 8 символів, літери та цифри" error={errors.password}>
              {(p) => <PasswordInput {...p} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
            </FormField>
            <FormField id="confirmPassword" label="Повторіть пароль" error={errors.confirm}>
              {(p) => <PasswordInput {...p} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
            </FormField>
            <Button type="submit" className="w-full" disabled={busy || !state.email}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {busy ? 'Зберігаємо…' : 'Зберегти й увійти'}
            </Button>
            {/* власник 2026-12-08: при зміні / відновленні пароля інші пристрої виходять самі */}
            <p className="text-center text-sm text-muted-foreground">
              На всіх інших пристроях вас буде виведено з акаунта — там потрібно буде увійти з новим паролем.
            </p>
          </form>
        )}
      </AuthCard>
    </AuthLayout>
  )
}

/** «Це був не я — повернути пошту» з листа на стару пошту: кнопка (а не сам перехід — поштові сканери відкривають посилання). */
export function EmailUndoPage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [gone, setGone] = useState(false)

  useEffect(() => {
    document.title = 'Повернути пошту — EBox'
  }, [])

  const undo = async () => {
    setBusy(true)
    setError('')
    try {
      const { resetToken } = await undoEmailChange(token)
      navigate(`/reset/${resetToken}`, { replace: true })
    } catch (err) {
      if (err?.code === 'LINK_EXPIRED') setGone(true)
      else setError(err?.message || 'Не вдалося. Потрібен інтернет.')
    } finally {
      setBusy(false)
    }
  }

  if (gone) return <LinkGone text="Кнопка «Це був не я» діє 7 днів і спрацьовує один раз. Якщо доступу до акаунта немає — відновіть пароль або напишіть у підтримку." />

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Повернути пошту" footer={<p><TextLink to="/login">Повернутися до входу</TextLink></p>}>
        <div className="flex flex-col gap-3">
          <ServerError message={error} />
          <p className="text-sm text-muted-foreground">
            Повернемо акаунту вашу пошту — ту, на яку прийшов лист. Усі пристрої вийдуть з акаунта, а ви задасте новий пароль: його, ймовірно, хтось знає.
          </p>
          <Button type="button" className="w-full" disabled={busy} onClick={undo}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Повернути пошту
          </Button>
        </div>
      </AuthCard>
    </AuthLayout>
  )
}
