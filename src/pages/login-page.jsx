import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2 } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { CodeStep } from '@/components/auth/code-step'
import { useAddProfileMode, useAuthQuery } from '@/hooks/use-add-profile-mode'
import { FormField } from '@/components/form-field'
import { PasswordInput } from '@/components/password-input'
import { TextLink } from '@/components/text-link'
import { AuthError, login } from '@/lib/auth'
import { loginSchema } from '@/lib/validation'

export function LoginPage() {
  const navigate = useNavigate()
  // «Додати профіль»: пользователь уже вошёл и добавляет ещё один аккаунт
  const addMode = useAddProfileMode()
  const query = useAuthQuery()
  // новий пристрій чи непідтверджена пошта — крок «код з листа» (власник 2026-12-08)
  const [challenge, setChallenge] = useState(null)

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
    mode: 'onTouched',
  })

  useEffect(() => {
    if (!challenge) document.title = addMode ? 'Додати профіль — EBox' : 'Вхід — EBox'
  }, [challenge, addMode])

  const onSubmit = async (values) => {
    try {
      const result = await login(values)
      if (result?.needCode) return setChallenge(result)
      navigate('/', { replace: true })
    } catch (error) {
      setError('root.server', {
        type: 'server',
        message:
          error instanceof AuthError ? error.message : 'Не вдалося увійти. Спробуйте ще раз.',
      })
    }
  }

  if (challenge) return <CodeStep challenge={challenge} onBack={() => setChallenge(null)} />

  return (
    <AuthLayout>
      <AuthCard
        className="max-w-sm"
        title={addMode ? 'Додати профіль' : 'Вхід'}
        footer={
          <p>
            Немає акаунта?{' '}
            <TextLink to={`/register${query}`}>Зареєструватися</TextLink>
          </p>
        }
      >
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3">
          {errors.root?.server && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{errors.root.server.message}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-3">
            <FormField id="email" label="Електронна пошта" error={errors.email?.message}>
              {(fieldProps) => (
                <Input
                  {...fieldProps}
                  {...register('email')}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="name@example.com"
                />
              )}
            </FormField>

            <FormField
              id="password"
              label="Пароль"
              error={errors.password?.message}
              labelAside={
                <TextLink to="/forgot" className="text-sm leading-none">
                  Забули пароль?
                </TextLink>
              }
            >
              {(fieldProps) => (
                <PasswordInput
                  {...fieldProps}
                  {...register('password')}
                  autoComplete="current-password"
                />
              )}
            </FormField>
          </div>

          <div className="flex flex-col gap-3">
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {isSubmitting ? 'Входимо…' : 'Увійти'}
            </Button>
            {addMode && (
              <Button asChild variant="secondary" className="w-full">
                <Link to="/">Скасувати</Link>
              </Button>
            )}
          </div>
        </form>
      </AuthCard>
    </AuthLayout>
  )
}
