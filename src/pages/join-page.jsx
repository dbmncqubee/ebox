import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, Loader2, Store } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { FormField } from '@/components/form-field'
import { IconBox } from '@/components/list-box'
import { PasswordInput } from '@/components/password-input'
import { acceptStaffInvite, AuthError } from '@/lib/auth'
import { getInviteInfo } from '@/lib/members'
import { networkPath, salePath } from '@/lib/routes'
import { createPasswordSchema } from '@/lib/validation'
import { legalUrl } from '@/lib/legal-docs'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/**
 * Посилання для нового працівника (#/join?invite=…, server/members.js; рішення власника 2026-12-01): хто кличе й куди, ПІБ і
 * пошта, які вписав власник → «Створіть пароль» → акаунт створено, людина вже в мережі з роллю й увійшла на цьому пристрої;
 * посилання більше не діє. Використане чи застаріле (24 год) — пояснення.
 */
export function JoinPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('invite') ?? ''
  const [invite, setInvite] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = 'Запрошення — EBox'
    if (!token) {
      setError('Посилання застаріло. Попросіть у власника нове.')
      return undefined
    }
    let alive = true
    getInviteInfo(token)
      .then((data) => alive && setInvite(data))
      .catch((err) => alive && setError(err?.message || 'Посилання недійсне'))
    return () => {
      alive = false
    }
  }, [token])

  const {
    register,
    handleSubmit,
    setError: setFieldError,
    trigger,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(createPasswordSchema), defaultValues: { password: '', confirmPassword: '' }, mode: 'onTouched' })

  const onSubmit = async ({ password }) => {
    try {
      const { networkId, storeId } = await acceptStaffInvite(token, password)
      navigate(storeId ? salePath(networkId, storeId) : networkPath(networkId), { replace: true })
    } catch (err) {
      if (err instanceof AuthError && err.field === 'password') setFieldError('password', { type: 'server', message: err.message }, { shouldFocus: true })
      else setFieldError('root.server', { type: 'server', message: err?.message || 'Не вдалося створити акаунт. Спробуйте ще раз.' })
    }
  }

  const onPasswordChange = () => {
    if (getFieldState('confirmPassword').isTouched) trigger('confirmPassword')
  }

  const name = invite ? [invite.lastName, invite.firstName, invite.middleName].filter(Boolean).join(' ') : ''
  // мережа з однієї точки — назва та сама, двічі не пишемо
  const stores = invite ? invite.stores.filter((s) => s !== invite.network) : []
  const where = invite ? [invite.network && `«${invite.network}»`, stores.length ? stores.join(', ') : null].filter(Boolean).join(' · ') : ''

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Запрошення на роботу">
        {!invite && !error && (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Завантажуємо" />
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {invite && (
          <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3">
            <div className="surface flex items-center gap-2 rounded-xl p-3">
              <IconBox tone="primary">
                <Store className="size-5" aria-hidden="true" />
              </IconBox>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">{invite.owner || 'Власник'} запрошує вас працювати</span>
                {where && <span className="text-xs text-muted-foreground">{where}</span>}
              </span>
            </div>
            {errors.root?.server && (
              <Alert variant="destructive">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{errors.root.server.message}</AlertDescription>
              </Alert>
            )}
            <FormField id="join-name" label="Прізвище, ім’я, по батькові">
              {(fieldProps) => <Input {...fieldProps} value={name} readOnly />}
            </FormField>
            <FormField id="join-email" label="Електронна пошта" description="Нею ви входитимете в EBox">
              {(fieldProps) => <Input {...fieldProps} value={invite.email} readOnly autoComplete="username" />}
            </FormField>
            <FormField id="password" label="Створіть пароль" description="Щонайменше 8 символів, літери та цифри" error={errors.password?.message}>
              {(fieldProps) => <PasswordInput {...fieldProps} {...register('password', { onChange: onPasswordChange })} autoComplete="new-password" />}
            </FormField>
            <FormField id="confirmPassword" label="Повторіть пароль" error={errors.confirmPassword?.message}>
              {(fieldProps) => <PasswordInput {...fieldProps} {...register('confirmPassword')} autoComplete="new-password" />}
            </FormField>
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {isSubmitting ? 'Створюємо акаунт…' : 'Створити пароль і почати'}
            </Button>
            {/* повідомлення про обробку даних під час збирання (Закон «Про захист персональних даних», ст. 12) */}
            <p className="text-xs text-muted-foreground">
              Створюючи пароль, ви погоджуєтеся з{' '}
              <a href={legalUrl('privacy')} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                Політикою конфіденційності
              </a>
              . Ваші робочі дані (права, зміни, чеки) обробляє власник магазину.
            </p>
            <p className="text-xs text-muted-foreground">Посилання діє один раз, до {dateTime.format(new Date(invite.expiresAt))}. ПІБ чи пошта неправильні — попросіть у власника нове посилання.</p>
          </form>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
