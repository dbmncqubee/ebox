import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, LogOut, Monitor, Smartphone } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PasswordConfirmDialog } from '@/components/password-confirm-dialog'
import { PasswordInput } from '@/components/password-input'
import { useSessions } from '@/hooks/use-sessions'
import { AuthError, changePassword, revokeOtherSessions, revokeSession } from '@/lib/auth'
import { clearPin, PIN_LENGTH, usePinIds } from '@/lib/pin'
import { SetPinDialog } from '@/components/profile-unlock'
import { changePasswordSchema } from '@/lib/validation'
import { Hint } from '@/components/ui/tooltip'
import { ActionRow, FieldPair, FieldRow, FormBox, IconBox, ListBox, RowActions, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderAction } from '@/components/networks/settings-header'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium', timeStyle: 'short' })

/**
 * «Безпека» — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»): розділи «Пароль» (картка з полями-рядками й
 * останнім рядком «Змінити пароль») → «ПІН-код» (рядок із кнопками) → «Пристрої» (список рядків; «Вийти на всіх інших» —
 * кнопка розділу, праворуч від назви). Помилки програми тут НЕ показуємо (рішення власника 2026-11-19) — звіти лише йдуть на сервер.
 */
export function SecurityTab({ user }) {
  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          { title: 'Пароль', content: <ChangePasswordSection user={user} /> },
          { title: 'ПІН-код', text: `${PIN_LENGTH} цифри — вхід на цьому пристрої замість пароля: «Хто працює?», зміна каси. Діє лише на цьому пристрої.`, content: <PinSection user={user} /> },
          { title: 'Пристрої', text: 'Пристрої, на яких зараз виконано вхід у ваш акаунт. Вихід з пристрою підтверджується паролем.', content: <DevicesSection /> },
        ]}
      />
    </div>
  )
}

/** Зміна пароля — картка з рядками: поточний → новий → повтор → останнім рядком «Змінити пароль» (ліворуч — «Пароль змінено.»). */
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
    <form noValidate onSubmit={handleSubmit(onSubmit)}>
      <FormBox>
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}
        <FieldRow id={`${formId}-current`} label="Поточний пароль" error={errors.currentPassword?.message}>
          {(fieldProps) => <PasswordInput {...fieldProps} {...register('currentPassword', { onChange: () => setDone(false) })} autoComplete="current-password" />}
        </FieldRow>
        <FieldPair>
          <FieldRow id={`${formId}-new`} label="Новий пароль" hint="Щонайменше 8 символів, літери та цифри" error={errors.newPassword?.message}>
            {(fieldProps) => <PasswordInput {...fieldProps} {...register('newPassword', { onChange: onNewPasswordChange })} autoComplete="new-password" />}
          </FieldRow>
          <FieldRow id={`${formId}-confirm`} label="Повторіть новий пароль" error={errors.confirmPassword?.message}>
            {(fieldProps) => <PasswordInput {...fieldProps} {...register('confirmPassword')} autoComplete="new-password" />}
          </FieldRow>
        </FieldPair>
        <ActionRow status={done ? 'Пароль змінено.' : ''}>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting ? 'Змінюємо…' : 'Змінити пароль'}
          </Button>
        </ActionRow>
      </FormBox>
    </form>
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
    <>
      <ListBox>
        <SettingRow
          label={has ? 'ПІН-код задано' : 'ПІН-код не задано'}
          hint={done || (has ? 'Можна змінити або прибрати' : 'Задайте, щоб входити чотирма цифрами')}
          control={
            <RowActions>
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => { setEditing(true); setDone('') }}>
                {has ? 'Змінити' : 'Задати ПІН-код'}
              </Button>
              {has && (
                <Button type="button" variant="danger" onClick={() => { clearPin(user.id); setDone('ПІН-код прибрано.') }}>
                  Прибрати
                </Button>
              )}
            </RowActions>
          }
        />
      </ListBox>
      <p role="status" className="sr-only">{done}</p>
      <SetPinDialog
        userId={user.id}
        open={editing}
        onOpenChange={setEditing}
        title={has ? 'Змінити ПІН-код' : 'Задати ПІН-код'}
        onSaved={() => setDone('ПІН-код збережено.')}
      />
    </>
  )
}

/**
 * Пристрої: список (поточний — першим); «Вийти на всіх інших» — кнопка розділу, праворуч від його назви.
 * Вихід з пристрою — лише після підтвердження паролем.
 */
function DevicesSection() {
  const sessions = useSessions()
  const others = sessions.filter((s) => !s.isCurrent)
  // { kind: 'one', session } | { kind: 'all' } | null
  const [confirming, setConfirming] = useState(null)

  return (
    <>
      {others.length > 0 && (
        <HeaderAction>
          <Button type="button" variant="danger" onClick={() => setConfirming({ kind: 'all' })}>
            <LogOut aria-hidden="true" />
            Вийти на всіх інших
          </Button>
        </HeaderAction>
      )}
      <ListBox as="ul">
        {sessions.map((session) => (
          <DeviceRow key={session.id} session={session} onSignOut={() => setConfirming({ kind: 'one', session })} />
        ))}
      </ListBox>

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
    </>
  )
}

/** Рядок пристрою: значок (комп’ютер / телефон) → назва й час → «Цей пристрій» або «Вийти» праворуч. */
function DeviceRow({ session, onSignOut }) {
  const Icon = session.deviceType === 'mobile' ? Smartphone : Monitor
  return (
    <SettingRow
      as="li"
      inline
      media={<IconBox icon={Icon} tone={session.isCurrent ? 'primary' : 'default'} />}
      label={session.deviceName}
      hint={session.isCurrent ? 'Активний зараз' : `Остання активність: ${dateFormat.format(new Date(session.lastActiveAt))}`}
      control={
        session.isCurrent ? (
          <Badge variant="secondary" className="shrink-0">
            Цей пристрій
          </Badge>
        ) : (
          <Hint label="Вийти з пристрою">
            <Button
              type="button"
              variant="secondary"
              className="size-10 shrink-0 px-0 sm:w-auto sm:px-3"
              aria-label={`Вийти з пристрою «${session.deviceName}»`}
              onClick={onSignOut}
            >
              <LogOut aria-hidden="true" />
              <span className="hidden sm:inline">Вийти</span>
            </Button>
          </Hint>
        )
      }
    />
  )
}
