import { useState, Fragment } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Grid3x3, KeyRound, Loader2, LogOut, Monitor, Smartphone } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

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

// МАКЕТ (тимчасово, не комітити): localStorage 'ebox.mock.settings' = 'A' | 'B'
const MOCK = typeof localStorage !== 'undefined' ? localStorage.getItem('ebox.mock.settings') : null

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
        blocks={MOCK === 'A' ? [
          { title: 'Вхід', content: <LoginRowsA user={user} /> },
          { title: 'Пристрої', text: 'Пристрої, на яких зараз виконано вхід у ваш акаунт. Вихід з пристрою підтверджується паролем.', content: <DevicesSection /> },
        ] : [
          { title: 'Пароль', text: 'Після зміни пароля всі інші пристрої вийдуть з акаунта — там потрібно буде увійти з новим паролем і кодом з пошти.', content: <ChangePasswordSection user={user} /> },
          { title: 'ПІН-код', text: `${PIN_LENGTH} цифри — вхід на цьому пристрої замість пароля: «Хто працює?», зміна каси. Діє лише на цьому пристрої.`, content: <PinSection user={user} /> },
          { title: 'Пристрої', text: 'Пристрої, на яких зараз виконано вхід у ваш акаунт. Вихід з пристрою підтверджується паролем.', content: <DevicesSection /> },
        ]}
      />
    </div>
  )
}

/**
 * Зміна пароля — картка з рядками: поточний → новий → повтор → останнім рядком «Змінити пароль» (ліворуч — «Пароль змінено.»).
 * Усі ІНШІ пристрої акаунта виходять самі (власник 2026-12-08: «Да, автоматически») — у підсумку скільки.
 */
function ChangePasswordSection({ user, inDialog = false }) {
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
      const { signedOut = 0 } = (await changePassword(values)) ?? {}
      reset()
      setDone(signedOut ? `Пароль змінено. Інші пристрої (${signedOut}) вийшли з акаунта.` : 'Пароль змінено.')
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
    <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)}>
      <FormBox plain={inDialog} className={inDialog ? 'p-0' : undefined}>
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}
        {!(MOCK === 'B' && !inDialog) && (
        <FieldRow id={`${formId}-current`} label="Поточний пароль" error={errors.currentPassword?.message}>
          {(fieldProps) => <PasswordInput {...fieldProps} {...register('currentPassword', { onChange: () => setDone(false) })} autoComplete="current-password" />}
        </FieldRow>
        )}
        <FieldPair className={MOCK === 'B' && !inDialog ? '@2xl:grid-cols-3' : inDialog ? '@xl:grid-cols-1' : undefined}>
          {MOCK === 'B' && !inDialog && (
            <FieldRow id={`${formId}-current`} label="Поточний пароль" error={errors.currentPassword?.message}>
              {(fieldProps) => <PasswordInput {...fieldProps} {...register('currentPassword', { onChange: () => setDone(false) })} autoComplete="current-password" />}
            </FieldRow>
          )}
          <FieldRow id={`${formId}-new`} label="Новий пароль" hint="Щонайменше 8 символів, літери та цифри" error={errors.newPassword?.message}>
            {(fieldProps) => <PasswordInput {...fieldProps} {...register('newPassword', { onChange: onNewPasswordChange })} autoComplete="new-password" />}
          </FieldRow>
          <FieldRow id={`${formId}-confirm`} label="Повторіть новий пароль" error={errors.confirmPassword?.message}>
            {(fieldProps) => <PasswordInput {...fieldProps} {...register('confirmPassword')} autoComplete="new-password" />}
          </FieldRow>
        </FieldPair>
        <ActionRow form={formId} status={done || ''}>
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
function PinSection({ user, asRow = false }) {
  const has = usePinIds().includes(user.id)
  const [editing, setEditing] = useState(false)
  const [done, setDone] = useState('')

  // у картці «Вхід» (варіант А) — рядок одразу в ListBox, без обгортки: інакше подвійний відступ
  const Wrap = asRow ? Fragment : ListBox
  return (
    <>
      <Wrap>
        <SettingRow
          media={asRow ? <IconBox icon={Grid3x3} /> : undefined}
          label={asRow ? 'ПІН-код' : has ? 'ПІН-код задано' : 'ПІН-код не задано'}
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
        >
          <p role="status" className="sr-only">{done}</p>
        </SettingRow>
      </Wrap>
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

/** Варіант А: «Вхід» — два рядки однією карткою: «Пароль» → «Змінити пароль» (вікно з полями), «ПІН-код» → «Задати». */
function LoginRowsA({ user }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <ListBox>
        <SettingRow
          media={<IconBox icon={KeyRound} />}
          label="Пароль"
          hint="Щонайменше 8 символів, літери та цифри"
          control={
            <RowActions>
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
                Змінити пароль
              </Button>
            </RowActions>
          }
        />
        <PinSection user={user} asRow />
      </ListBox>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Змінити пароль</DialogTitle>
          </DialogHeader>
          <ChangePasswordSection user={user} inDialog />
        </DialogContent>
      </Dialog>
    </>
  )
}
