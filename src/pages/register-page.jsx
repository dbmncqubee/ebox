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
import { AuthError, register as registerUser } from '@/lib/auth'
import { legalUrl } from '@/lib/legal-docs'
import { registerSchema } from '@/lib/validation'

const DEFAULT_VALUES = {
  lastName: '',
  firstName: '',
  middleName: '',
  email: '',
  password: '',
  confirmPassword: '',
}

export function RegisterPage() {
  const navigate = useNavigate()
  // «Додати профіль»: пользователь уже вошёл и создаёт ещё один аккаунт
  const addMode = useAddProfileMode()
  const query = useAuthQuery()
  // акаунт активує код з листа (власник 2026-12-08); «Змінити» — назад до форми (введене лишається)
  const [challenge, setChallenge] = useState(null)

  useEffect(() => {
    if (!challenge) document.title = 'Реєстрація — EBox'
  }, [challenge])

  const {
    register,
    handleSubmit,
    setError,
    trigger,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: DEFAULT_VALUES,
    mode: 'onTouched',
  })

  const onSubmit = async (values) => {
    try {
      // акаунт активує код з листа — далі крок коду (CodeStep), вхід — після нього
      const result = await registerUser(values)
      if (result?.needCode) return setChallenge(result)
      navigate('/', { replace: true })
    } catch (error) {
      if (error instanceof AuthError && error.field) {
        setError(error.field, { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message:
            error instanceof AuthError
              ? error.message
              : 'Не вдалося створити акаунт. Спробуйте ще раз.',
        })
      }
    }
  }

  // Если повтор пароля уже заполняли — перепроверяем его при изменении пароля.
  const onPasswordChange = () => {
    if (getFieldState('confirmPassword').isTouched) trigger('confirmPassword')
  }

  if (challenge) return <CodeStep challenge={challenge} onBack={() => setChallenge(null)} />

  return (
    <AuthLayout width="max-w-xl">
      <AuthCard
        className="max-w-xl"
        title="Реєстрація"
        footer={
          <div className="flex flex-col gap-2">
            <p>
              Уже маєте акаунт?{' '}
              <TextLink to={`/login${query}`}>Увійти</TextLink>
            </p>
          </div>
        }
      >
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3">
          {errors.root?.server && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{errors.root.server.message}</AlertDescription>
            </Alert>
          )}

          {/* Группа «Личные данные»: поле ↔ поле 16px */}
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-y-3 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
              <FormField id="lastName" label="Прізвище" error={errors.lastName?.message}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    {...register('lastName')}
                    autoComplete="family-name"
                    autoCapitalize="words"
                    maxLength={50}
                  />
                )}
              </FormField>

              <FormField id="firstName" label="Ім’я" error={errors.firstName?.message}>
                {(fieldProps) => (
                  <Input
                    {...fieldProps}
                    {...register('firstName')}
                    autoComplete="given-name"
                    autoCapitalize="words"
                    maxLength={50}
                  />
                )}
              </FormField>
            </div>

            <FormField
              id="middleName"
              label="По батькові"
              optional
              error={errors.middleName?.message}
            >
              {(fieldProps) => (
                <Input
                  {...fieldProps}
                  {...register('middleName')}
                  autoComplete="additional-name"
                  autoCapitalize="words"
                  maxLength={50}
                />
              )}
            </FormField>
          </div>

          {/* Группа «Данные для входа»: группа ↔ группа 24px (gap-6 у формы), поля в группе — 16px */}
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-y-3 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
              <FormField
                id="password"
                label="Пароль"
                description="Щонайменше 8 символів, літери та цифри"
                error={errors.password?.message}
              >
                {(fieldProps) => (
                  <PasswordInput
                    {...fieldProps}
                    {...register('password', { onChange: onPasswordChange })}
                    autoComplete="new-password"
                  />
                )}
              </FormField>

              <FormField
                id="confirmPassword"
                label="Повторіть пароль"
                error={errors.confirmPassword?.message}
              >
                {(fieldProps) => (
                  <PasswordInput
                    {...fieldProps}
                    {...register('confirmPassword')}
                    autoComplete="new-password"
                  />
                )}
              </FormField>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
              {isSubmitting ? 'Створюємо акаунт…' : 'Зареєструватися'}
            </Button>
            {/* акцепт оферти — реєстрацією (договір, розд. «Укладення договору»); версію записує сервер (server/auth.js) */}
            <p className="text-center text-small text-muted-foreground">
              Натискаючи «Зареєструватися», ви приймаєте{' '}
              <a href={legalUrl('terms')} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                Договір-оферту
              </a>{' '}
              і погоджуєтеся з{' '}
              <a href={legalUrl('privacy')} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                Політикою конфіденційності
              </a>
              .
            </p>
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
