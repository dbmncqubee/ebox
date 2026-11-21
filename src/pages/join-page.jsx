import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, Loader2, Store } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { FormField } from '@/components/form-field'
import { PasswordInput } from '@/components/password-input'
import { AuthError, acceptStaffInvite } from '@/lib/auth'
import { getStaffInvite } from '@/lib/staff'
import { formatShortName } from '@/lib/user-name'
import { IconBox } from '@/components/list-box'

/**
 * Сторінка працівника за одноразовим посиланням від власника (#/join?token=…): хто додав і куди →
 * «Придумайте пароль» + повтор → «Увійти». Після входу — головна (лише те, що дозволив власник).
 * Посилання використане або застаріло — пояснення й порада попросити нове.
 */
export function JoinPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [invite, setInvite] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = 'Вхід працівника — EBox'
    let alive = true
    getStaffInvite(token)
      .then((data) => alive && setInvite(data))
      .catch((err) => alive && setLoadError(err?.message || 'Посилання недійсне'))
    return () => {
      alive = false
    }
  }, [token])

  const submit = async (event) => {
    event.preventDefault()
    if (password.length < 8) return setError('Пароль — щонайменше 8 символів')
    if (password !== repeat) return setError('Паролі не збігаються')
    setBusy(true)
    setError('')
    try {
      await acceptStaffInvite(token, password)
      navigate('/', { replace: true })
    } catch (err) {
      setError(err instanceof AuthError ? err.message : 'Не вдалося увійти. Спробуйте ще раз.')
      setBusy(false)
    }
  }

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Вхід працівника">
        {!invite && !loadError && (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Завантажуємо" />
          </div>
        )}
        {loadError && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        )}
        {invite && (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <div className="surface flex items-center gap-2 rounded-[24px] px-5 py-4">
              <IconBox tone="primary">
                <Store className="size-5" aria-hidden="true" />
              </IconBox>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">{formatShortName(invite.name)}, вас додав {invite.employer}</span>
                {invite.networks.length > 0 && <span className="truncate text-xs text-muted-foreground">{invite.networks.map((n) => `«${n}»`).join(', ')}</span>}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Пошта для входу: <span className="font-medium text-foreground">{invite.email}</span>
            </p>
            <FormField id="join-password" label="Придумайте пароль">
              {(fieldProps) => <PasswordInput {...fieldProps} value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} autoComplete="new-password" />}
            </FormField>
            <FormField id="join-repeat" label="Повторіть пароль" error={error}>
              {(fieldProps) => <PasswordInput {...fieldProps} value={repeat} onChange={(e) => { setRepeat(e.target.value); setError('') }} autoComplete="new-password" />}
            </FormField>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {busy ? 'Входимо…' : 'Увійти'}
            </Button>
          </form>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
