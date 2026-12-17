import { useEffect, useState, Fragment } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Grid3x3, KeyRound, Loader2, LogOut, Monitor, Smartphone } from 'lucide-react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmailCodeForm } from '@/components/auth/email-code-form'
import { PasswordInput } from '@/components/password-input'
import { useSessions } from '@/hooks/use-sessions'
import { changePassword, deviceDaysLeft, resendEmailCode, revokeOtherSessions, revokeSession, startPasswordChange } from '@/lib/auth'
import { clearPin, PIN_LENGTH, usePinIds } from '@/lib/pin'
import { SetPinDialog } from '@/components/profile-unlock'
import { changePasswordSchema } from '@/lib/validation'
import { Hint } from '@/components/ui/tooltip'
import { FieldPair, FieldRow, IconBox, ListBox, RowActions, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderAction } from '@/components/networks/settings-header'

// МАКЕТ (тимчасово, не комітити): localStorage 'ebox.mock.settings' = 'A' | 'B'
const MOCK = typeof localStorage !== 'undefined' ? localStorage.getItem('ebox.mock.settings') : null

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium', timeStyle: 'short' })

/** Змінити пароль і вийти з інших пристроїв — лише з пристрою, відомого 7 днів (власник 2026-12-09; server/auth.js DEVICE_TRUST_DAYS). */
const TRUST_DAYS = 7
const waitText = (daysLeft) =>
  `Доступно на пристрої, де ви входите щонайменше ${TRUST_DAYS} днів. Тут — через ${daysLeft} дн.`

/**
 * «Безпека» — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»): розділи «Пароль» (рядок «Змінити пароль» →
 * код з пошти → новий пароль двічі) → «ПІН-код» (рядок із кнопками) → «Пристрої» (список рядків; «Вийти на всіх інших» —
 * кнопка розділу, праворуч від назви). Пароль і вихід з інших пристроїв — лише з пристрою, відомого 7 днів.
 * Помилки програми тут НЕ показуємо (рішення власника 2026-11-19) — звіти лише йдуть на сервер.
 */
export function SecurityTab({ user }) {
  // null — ще не знаємо (чи немає зв’язку): кнопки не блокуємо, сервер усе одно перевірить
  const [daysLeft, setDaysLeft] = useState(null)
  useEffect(() => {
    let alive = true
    deviceDaysLeft().then((days) => alive && setDaysLeft(days))
    return () => {
      alive = false
    }
  }, [user.id])
  const waiting = daysLeft > 0
  const devicesText = waiting
    ? `Пристрої, на яких зараз виконано вхід у ваш акаунт. Вийти з інших пристроїв можна з пристрою, де ви входите щонайменше ${TRUST_DAYS} днів — тут через ${daysLeft} дн.`
    : 'Пристрої, на яких зараз виконано вхід у ваш акаунт.'
  return (
    <div className={PAGE}>
      <Blocks
        blocks={MOCK === 'A' ? [
          { title: 'Вхід', content: <LoginRowsA user={user} daysLeft={daysLeft} /> },
          { title: 'Пристрої', text: devicesText, content: <DevicesSection daysLeft={daysLeft} /> },
        ] : [
          { title: 'Пароль', text: 'Код для зміни прийде на пошту акаунта. Після зміни всі інші пристрої вийдуть з акаунта — там потрібно буде увійти з новим паролем і кодом з пошти.', content: <ListBox className="p-0"><PasswordRow user={user} daysLeft={daysLeft} /></ListBox> },
          { title: 'ПІН-код', text: `${PIN_LENGTH} цифри — вхід на цьому пристрої замість пароля: «Хто працює?», зміна каси. Діє лише на цьому пристрої.`, content: <PinSection user={user} /> },
          { title: 'Пристрої', text: devicesText, content: <DevicesSection daysLeft={daysLeft} /> },
        ]}
      />
    </div>
  )
}

/**
 * Рядок «Пароль» → «Змінити пароль» (власник 2026-12-09: «нажымаес сменить пароль код на почту мы вводим и вписываем новый
 * пароль 2 раза и все»): код на пошту акаунта → вікно: 6 клітинок коду → «Новий пароль» і «Повторіть» → «Змінити пароль».
 * Неправильний код — назад до клітинок з помилкою. Усі ІНШІ пристрої виходять самі (власник 2026-12-08) — у підсумку скільки.
 */
function PasswordRow({ user, daysLeft, media }) {
  const [challenge, setChallenge] = useState(null)
  const [starting, setStarting] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const waiting = daysLeft > 0

  const start = async () => {
    setStarting(true)
    setError('')
    setDone('')
    try {
      setChallenge(await startPasswordChange())
    } catch (err) {
      setError(err?.message || 'Не вдалося надіслати код. Потрібен інтернет.')
    } finally {
      setStarting(false)
    }
  }

  return (
    <>
      <SettingRow
        media={media}
        label="Пароль"
        tone={error ? 'warning' : undefined}
        hint={error || done || (waiting ? waitText(daysLeft) : `Код прийде на ${user.email}`)}
        control={
          <RowActions>
            <Button type="button" variant="secondary" aria-haspopup="dialog" disabled={waiting || starting} onClick={start}>
              {starting && <Loader2 className="animate-spin" aria-hidden="true" />}
              Змінити пароль
            </Button>
          </RowActions>
        }
      >
        <p role="status" className="sr-only">{done}</p>
      </SettingRow>
      <Dialog open={Boolean(challenge)} onOpenChange={(open) => !open && setChallenge(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Змінити пароль</DialogTitle>
          </DialogHeader>
          {challenge && (
            <PasswordSteps
              key={challenge.ticket}
              challenge={challenge}
              onDone={(signedOut) => {
                setChallenge(null)
                setDone(signedOut ? `Пароль змінено. Інші пристрої (${signedOut}) вийшли з акаунта.` : 'Пароль змінено.')
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

const CODE_ERRORS = new Set(['WRONG_CODE', 'CODE_BURNED', 'CODE_EXPIRED', 'CODE_GONE'])

/** Кроки у вікні: код з листа → новий пароль двічі. */
function PasswordSteps({ challenge, onDone }) {
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState('')
  const [codeReady, setCodeReady] = useState(false)
  const formId = `password-${challenge.ticket.slice(0, 8)}`
  const {
    register,
    handleSubmit,
    setError,
    trigger,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { newPassword: '', confirmPassword: '' },
    mode: 'onTouched',
  })

  const onSubmit = async (values) => {
    try {
      const { signedOut = 0 } = (await changePassword({ ticket: challenge.ticket, code, newPassword: values.newPassword })) ?? {}
      onDone(signedOut)
    } catch (err) {
      if (CODE_ERRORS.has(err?.code) || err?.field === 'code') {
        setCode('')
        setCodeError(err.message)
      } else if (err?.field === 'newPassword') {
        setError('newPassword', { type: 'server', message: err.message }, { shouldFocus: true })
      } else {
        setError('root.server', { type: 'server', message: err?.message || 'Не вдалося змінити пароль. Спробуйте ще раз.' })
      }
    }
  }

  if (!code) {
    return (
      <>
        {codeError && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{codeError}</AlertDescription>
          </Alert>
        )}
        <EmailCodeForm
          formId={`${formId}-code`}
          submit={false}
          className="max-sm:my-auto"
          challenge={challenge}
          lead="Щоб змінити пароль, введіть код, який ми надіслали на"
          onVerify={async (value) => {
            setCodeError('')
            setCode(value)
          }}
          onResend={() => resendEmailCode(challenge.ticket)}
          onReady={setCodeReady}
        />
        <DialogFooter>
          <Button type="submit" form={`${formId}-code`} disabled={!codeReady}>
            Далі
          </Button>
        </DialogFooter>
      </>
    )
  }

  return (
    <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      {errors.root?.server && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{errors.root.server.message}</AlertDescription>
        </Alert>
      )}
      <FieldPair className="@xl:grid-cols-1">
        <FieldRow id={`${formId}-new`} label="Новий пароль" hint="Щонайменше 8 символів, літери та цифри" error={errors.newPassword?.message}>
          {(fieldProps) => (
            <PasswordInput
              {...fieldProps}
              autoFocus
              {...register('newPassword', { onChange: () => getFieldState('confirmPassword').isTouched && trigger('confirmPassword') })}
              autoComplete="new-password"
            />
          )}
        </FieldRow>
        <FieldRow id={`${formId}-confirm`} label="Повторіть новий пароль" error={errors.confirmPassword?.message}>
          {(fieldProps) => <PasswordInput {...fieldProps} {...register('confirmPassword')} autoComplete="new-password" />}
        </FieldRow>
      </FieldPair>
      <DialogFooter>
        {/* підвал вікна стоїть поза формою — кнопка прив’язана до неї через form */}
        <Button type="submit" form={formId} disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Змінюємо…' : 'Змінити пароль'}
        </Button>
      </DialogFooter>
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
  const wrapProps = asRow ? {} : { className: 'p-0' }
  return (
    <>
      <Wrap {...wrapProps}>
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
 * Вийти — лише з пристрою, відомого 7 днів (власник 2026-12-09), без пароля: коротке підтвердження.
 */
function DevicesSection({ daysLeft }) {
  const waiting = daysLeft > 0
  const sessions = useSessions()
  const others = sessions.filter((s) => !s.isCurrent)
  // { kind: 'one', session } | { kind: 'all' } | null
  const [confirming, setConfirming] = useState(null)

  return (
    <>
      {others.length > 0 && (
        <HeaderAction>
          <Button type="button" variant="danger" disabled={waiting} onClick={() => setConfirming({ kind: 'all' })}>
            <LogOut aria-hidden="true" />
            Вийти на всіх інших
          </Button>
        </HeaderAction>
      )}
      <ListBox as="ul" className="p-0">
        {sessions.map((session) => (
          <DeviceRow key={session.id} session={session} disabled={waiting} onSignOut={() => setConfirming({ kind: 'one', session })} />
        ))}
      </ListBox>

      <ConfirmDialog
        open={Boolean(confirming)}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={
          confirming?.kind === 'all'
            ? 'Вийти на всіх інших пристроях?'
            : `Вийти з пристрою «${confirming?.session?.deviceName ?? ''}»?`
        }
        description={
          confirming?.kind === 'all'
            ? `Інших пристроїв: ${others.length} — на них доведеться увійти знову. Цей пристрій залишиться в акаунті.`
            : 'На тому пристрої доведеться увійти знову.'
        }
        confirmLabel="Вийти"
        onConfirm={() => (confirming?.kind === 'all' ? revokeOtherSessions() : revokeSession(confirming.session.id))}
      />
    </>
  )
}

/** Рядок пристрою: значок (комп’ютер / телефон) → назва й час → «Цей пристрій» або «Вийти» праворуч. */
function DeviceRow({ session, disabled, onSignOut }) {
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
              disabled={disabled}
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

/** Варіант А: «Вхід» — два рядки однією карткою: «Пароль» → «Змінити пароль» (код з пошти й новий пароль), «ПІН-код» → «Задати». */
function LoginRowsA({ user, daysLeft }) {
  return (
    <ListBox className="p-0">
      <PasswordRow user={user} daysLeft={daysLeft} media={<IconBox icon={KeyRound} />} />
      <PinSection user={user} asRow />
    </ListBox>
  )
}
