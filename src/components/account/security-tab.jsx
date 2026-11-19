import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Bug, CircleCheck, KeyRound, Loader2, LogOut, Monitor, Smartphone } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { FormField } from '@/components/form-field'
import { PasswordConfirmDialog } from '@/components/password-confirm-dialog'
import { PasswordInput } from '@/components/password-input'
import { useSessions } from '@/hooks/use-sessions'
import { AuthError, changePassword, revokeOtherSessions, revokeSession } from '@/lib/auth'
import { clearPin, PIN_LENGTH, usePinIds } from '@/lib/pin'
import { SetPinDialog } from '@/components/profile-unlock'
import { changePasswordSchema } from '@/lib/validation'
import { Hint } from '@/components/ui/tooltip'
import { IconBox } from '@/components/list-box'
import { apiFetch } from '@/lib/api'
import { getAccountToken } from '@/lib/auth'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * «Безпека»: зміна пароля → лінія → ПІН-код для каси → лінія → пристрої → лінія → помилки програми. Розділ → розділ 16px (gap-4).
 */
export function SecurityTab({ user }) {
  return (
    <div className="flex flex-col gap-2">
      <ChangePasswordSection user={user} />
      <Separator />
      <PinSection user={user} />
      <Separator />
      <DevicesSection />
      <Separator />
      <ErrorsSection user={user} />
    </div>
  )
}

/** Заголовок розділу: назва → опис 6px (gap-1.5). */
function SectionHeading({ id, title, description }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 id={id} className="text-sm font-medium">
        {title}
      </h3>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  )
}

/**
 * Зміна пароля: поточний → новий + повтор (з sm у ряд) → кнопка.
 * Поле ↔ поле 16px (gap-4), заголовок → форма 16px (gap-4).
 */
function ChangePasswordSection({ user }) {
  const [done, setDone] = useState(false)
  const formId = `password-${user.id}`
  const {
    register,
    handleSubmit,
    setError,
    reset,
    trigger,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
    mode: 'onTouched',
  })

  const onSubmit = async (values) => {
    try {
      await changePassword(values)
      reset()
      setDone(true)
    } catch (error) {
      if (error instanceof AuthError && error.field === 'currentPassword') {
        setError('currentPassword', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message: error?.message || 'Не вдалося змінити пароль. Спробуйте ще раз.',
        })
      }
    }
  }

  const onNewPasswordChange = () => {
    setDone(false)
    if (getFieldState('confirmPassword').isTouched) trigger('confirmPassword')
  }

  return (
    <section aria-labelledby={`${formId}-title`} className="flex flex-col gap-2">
      <SectionHeading
        id={`${formId}-title`}
        title="Зміна пароля"
        description="Щонайменше 8 символів, літери та цифри"
      />

      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-2">
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}

        <FormField
          id={`${formId}-current`}
          label="Поточний пароль"
          error={errors.currentPassword?.message}
        >
          {(fieldProps) => (
            <PasswordInput
              {...fieldProps}
              {...register('currentPassword', { onChange: () => setDone(false) })}
              autoComplete="current-password"
            />
          )}
        </FormField>

        <div className="grid gap-2 sm:grid-cols-2 sm:items-start">
          <FormField id={`${formId}-new`} label="Новий пароль" error={errors.newPassword?.message}>
            {(fieldProps) => (
              <PasswordInput
                {...fieldProps}
                {...register('newPassword', { onChange: onNewPasswordChange })}
                autoComplete="new-password"
              />
            )}
          </FormField>
          <FormField
            id={`${formId}-confirm`}
            label="Повторіть новий пароль"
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

        <Button
          type="submit"
          className="w-full sm:w-auto sm:self-start"
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound aria-hidden="true" />
          )}
          {isSubmitting ? 'Змінюємо…' : 'Змінити пароль'}
        </Button>

        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {done ? 'Пароль змінено.' : ''}
        </p>
      </form>
    </section>
  )
}

/**
 * ПІН-код (lib/pin): 4 цифри — вхід на цьому пристрої («Хто працює?», «Хто відкриває зміну?»). Лише на цьому пристрої.
 * Немає — «Задати ПІН-код»; є — «Змінити ПІН-код» і «Прибрати». Задають у вікні з чотирма клітинками
 * (SetPinDialog у components/profile-unlock.jsx): новий → повторити.
 */
function PinSection({ user }) {
  const has = usePinIds().includes(user.id)
  const [editing, setEditing] = useState(false)
  const [done, setDone] = useState('')

  return (
    <section aria-labelledby={`pin-${user.id}-title`} className="flex flex-col gap-2">
      <SectionHeading
        id={`pin-${user.id}-title`}
        title="ПІН-код"
        description={`${PIN_LENGTH} цифри — вхід на цьому пристрої замість пароля («Хто працює?», зміна каси)${has ? ' · задано' : ''}.`}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => { setEditing(true); setDone('') }}>
          <KeyRound aria-hidden="true" />
          {has ? 'Змінити ПІН-код' : 'Задати ПІН-код'}
        </Button>
        {has && (
          <Button type="button" variant="danger" onClick={() => { clearPin(user.id); setDone('ПІН-код прибрано.') }}>
            Прибрати
          </Button>
        )}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">{done}</p>
      <SetPinDialog
        userId={user.id}
        open={editing}
        onOpenChange={setEditing}
        title={has ? 'Змінити ПІН-код' : 'Задати ПІН-код'}
        onSaved={() => setDone('ПІН-код збережено.')}
      />
    </section>
  )
}

/**
 * Пристрої: список (поточний — першим) → «Вийти на всіх інших пристроях».
 * Вихід з пристрою — лише після підтвердження паролем.
 */
function DevicesSection() {
  const sessions = useSessions()
  const others = sessions.filter((s) => !s.isCurrent)
  // { kind: 'one', session } | { kind: 'all' } | null
  const [confirming, setConfirming] = useState(null)

  return (
    <section aria-labelledby="devices-title" className="flex flex-col gap-2">
      <SectionHeading
        id="devices-title"
        title="Пристрої"
        description={`Пристроїв, на яких виконано вхід у ваш акаунт: ${sessions.length}`}
      />

      <ul className="flex flex-col divide-y">
        {sessions.map((session) => (
          <DeviceRow
            key={session.id}
            session={session}
            onSignOut={() => setConfirming({ kind: 'one', session })}
          />
        ))}
      </ul>

      {others.length > 0 && (
        <Button
          type="button"
          variant="danger"
          className="w-full sm:w-auto sm:self-start"
          onClick={() => setConfirming({ kind: 'all' })}
        >
          <LogOut aria-hidden="true" />
          Вийти на всіх інших пристроях
        </Button>
      )}

      <PasswordConfirmDialog
        open={Boolean(confirming)}
        onOpenChange={(open) => !open && setConfirming(null)}
        destructive
        title={
          confirming?.kind === 'all'
            ? 'Вийти на всіх інших пристроях?'
            : `Вийти з пристрою «${confirming?.session?.deviceName ?? ''}»?`
        }
        description={
          confirming?.kind === 'all'
            ? `Інших пристроїв: ${others.length} — на них доведеться увійти знову. Цей пристрій залишиться в акаунті. Для підтвердження введіть пароль.`
            : 'На цьому пристрої доведеться увійти знову. Для підтвердження введіть пароль.'
        }
        confirmLabel="Вийти"
        busyLabel="Виходимо…"
        onConfirm={(password) =>
          confirming?.kind === 'all'
            ? revokeOtherSessions(password)
            : revokeSession(confirming.session.id, password)
        }
      />
    </section>
  )
}

/** Рядок пристрою: іконка → назва й час → дія, через 16px (gap-4), зверху/знизу 12px. */
function DeviceRow({ session, onSignOut }) {
  const Icon = session.deviceType === 'mobile' ? Smartphone : Monitor
  return (
    <li className="flex items-center gap-2 py-3">
      <IconBox>
        <Icon className="size-4" aria-hidden="true" />
      </IconBox>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-sm font-medium">{session.deviceName}</span>
        <span className="truncate text-xs text-muted-foreground">
          {session.isCurrent
            ? 'Активний зараз'
            : `Остання активність: ${dateFormat.format(new Date(session.lastActiveAt))}`}
        </span>
      </div>
      {session.isCurrent ? (
        <Badge variant="secondary" className="shrink-0">
          Цей пристрій
        </Badge>
      ) : (
        <Hint label="Вийти з пристрою">
        <Button
          type="button"
          variant="secondary"
          className="size-10 shrink-0 px-0 sm:w-auto sm:px-4"
          aria-label={`Вийти з пристрою «${session.deviceName}»`}
          onClick={onSignOut}
        >
          <LogOut aria-hidden="true" />
          <span className="hidden sm:inline">Вийти</span>
        </Button>
        </Hint>
      )}
    </li>
  )
}

const errorDate = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })
const ERROR_KIND = { error: 'Помилка', promise: 'Помилка', render: 'Помилка екрана', csp: 'Безпека сторінки' }

/**
 * «Помилки програми» — що ламалось на пристроях цього акаунта за 14 днів (звіти lib/error-report.js → сервер):
 * дата → вид і де (сторінка) → текст. Немає — зелена галочка «Помилок не було». Немає зв’язку — сірий текст.
 */
function ErrorsSection({ user }) {
  const [state, setState] = useState({ status: 'loading', errors: [] })
  useEffect(() => {
    let alive = true
    apiFetch('/api/client-errors', { token: getAccountToken(user.id) }).then(
      ({ errors }) => alive && setState({ status: 'ready', errors }),
      () => alive && setState({ status: 'error', errors: [] })
    )
    return () => {
      alive = false
    }
  }, [user.id])
  return (
    <section aria-labelledby="errors-title" className="flex flex-col gap-2">
      <SectionHeading id="errors-title" title="Помилки програми" description="Що ламалось на ваших пристроях за 14 днів — EBox надсилає це сам, щоб ми швидко виправили." />
      {state.status === 'loading' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Завантажуємо…
        </p>
      ) : state.status === 'error' ? (
        <p className="text-sm text-muted-foreground">Не вдалося отримати список — перевірте інтернет.</p>
      ) : state.errors.length === 0 ? (
        <p className="flex items-center gap-2 text-sm">
          <CircleCheck className="size-4 text-primary" aria-hidden="true" />
          Помилок не було
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {state.errors.map((e) => (
            <li key={e.id} className="flex items-start gap-2 py-3">
              <IconBox icon={Bug} tone="warning" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium break-words">{e.message}</span>
                <span className="text-xs text-muted-foreground">
                  {errorDate.format(new Date(e.at))} · {ERROR_KIND[e.kind] ?? 'Помилка'}
                  {e.url ? ` · ${e.url}` : ''}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
