import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Check, Copy, Loader2, Trash2, Upload } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'
import { FormField } from '@/components/form-field'
import { Block, ListBox } from '@/components/list-box'
import { PasswordConfirmDialog } from '@/components/password-confirm-dialog'
import { UserAvatar } from '@/components/user-avatar'
import { AuthError, isEmailChange, updateAvatar, updateProfile } from '@/lib/auth'
import { AVATAR_TYPES, fileToAvatarDataUrl, ImageError } from '@/lib/image'
import { formatJoinCode, getJoinCode } from '@/lib/members'
import { profileSchema } from '@/lib/validation'
import { cn } from '@/lib/utils'

/**
 * «Профіль» у стилі решти налаштувань (рішення власника 2026-11-19): «Фото профілю» — рядок у ListBox
 * (кружок 40px → підпис → кнопки) → «Особисті дані» — блок із полями (прізвище, ім’я, по батькові, пошта).
 * Назва розділу → панель, поле ↔ поле, розділ ↔ розділ — 8px.
 * Зміна пошти підтверджується паролем.
 */
export function ProfileTab({ user, onClose }) {
  const formId = `profile-${user.id}`
  // Значения формы, которые ждут подтверждения паролем (меняется пошта)
  const [pending, setPending] = useState(null)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      lastName: user.lastName ?? '',
      firstName: user.firstName ?? '',
      middleName: user.middleName ?? '',
      email: user.email ?? '',
    },
    mode: 'onTouched',
  })

  /** Сохранить; ошибку пароля пробрасываем в окно подтверждения, остальные — в форму. */
  const save = async (values, password) => {
    try {
      await updateProfile({ ...values, password })
      onClose()
    } catch (error) {
      if (error instanceof AuthError && error.field === 'password') throw error
      if (error instanceof AuthError && error.field === 'email') {
        setError('email', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message:
            error instanceof AuthError ? error.message : 'Не вдалося зберегти зміни. Спробуйте ще раз.',
        })
      }
    }
  }

  const onSubmit = async (values) => {
    if (isEmailChange(values.email)) {
      setPending(values) // сначала пароль
      return
    }
    await save(values)
  }

  return (
    <div className="flex flex-col gap-3">
      <PhotoSection user={user} />

      <section aria-labelledby={`${formId}-title`} className="flex flex-col gap-3">
      <h3 id={`${formId}-title`} className="text-sm font-medium">
        Особисті дані
      </h3>
      <Block as="div">
      <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3">
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-3 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
          <FormField id={`${formId}-last`} label="Прізвище" error={errors.lastName?.message}>
            {(fieldProps) => (
              <Input
                {...fieldProps}
                {...register('lastName')}
                autoComplete="family-name"
                maxLength={50}
              />
            )}
          </FormField>
          <FormField id={`${formId}-first`} label="Ім’я" error={errors.firstName?.message}>
            {(fieldProps) => (
              <Input
                {...fieldProps}
                {...register('firstName')}
                autoComplete="given-name"
                maxLength={50}
              />
            )}
          </FormField>
        </div>

        <FormField
          id={`${formId}-middle`}
          label="По батькові"
          optional
          error={errors.middleName?.message}
        >
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('middleName')}
              autoComplete="additional-name"
              maxLength={50}
            />
          )}
        </FormField>

        <FormField
          id={`${formId}-email`}
          label="Електронна пошта"
          description="Щоб змінити пошту, потрібно буде ввести пароль"
          error={errors.email?.message}
        >
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('email')}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
        </FormField>

        <JoinCodeField id={`${formId}-code`} />
      </form>
      </Block>
      </section>

      <DialogFooter>
        <Button type="submit" form={formId} disabled={isSubmitting || !isDirty}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>

      <PasswordConfirmDialog
        open={Boolean(pending)}
        onOpenChange={(open) => !open && setPending(null)}
        title="Підтвердіть зміну пошти"
        description={pending ? `Нова пошта: ${pending.email.trim().toLowerCase()}. Введіть пароль, щоб зберегти зміни.` : ''}
        confirmLabel="Зберегти"
        busyLabel="Зберігаємо…"
        onConfirm={(password) => save(pending, password)}
      />
    </div>
  )
}

/**
 * Фото профілю — назва розділу → рядок у ListBox: кружок 40px (як значки в рядках) → підпис і формати → кнопки
 * праворуч («Завантажити / Змінити фото», «Видалити фото»), усе через 8px. На телефоні кнопки — рядком нижче,
 * на всю ширину. Помилка — під панеллю.
 * Фото обрізається по центру до квадрата і зменшується до 256×256px.
 */
function PhotoSection({ user }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(null) // 'upload' | 'remove' | null
  const [error, setError] = useState('')
  const hasPhoto = Boolean(user.avatarUrl)

  const onFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = '' // можно выбрать тот же файл ещё раз
    if (!file) return
    setError('')
    setBusy('upload')
    try {
      await updateAvatar(await fileToAvatarDataUrl(file))
    } catch (err) {
      setError(err instanceof ImageError ? err.message : 'Не вдалося завантажити фото. Спробуйте ще раз.')
    } finally {
      setBusy(null)
    }
  }

  const onRemove = async () => {
    setError('')
    setBusy('remove')
    try {
      await updateAvatar('')
    } catch {
      setError('Не вдалося видалити фото. Спробуйте ще раз.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      aria-labelledby={`photo-${user.id}`}
      className="flex flex-col gap-3"
    >
      <h3 id={`photo-${user.id}`} className="text-sm font-medium">
        Фото профілю
      </h3>
      <ListBox>
      <div className="flex flex-wrap items-center gap-2 px-3 py-3">
        <UserAvatar user={user} className="size-10 shrink-0" fallbackClassName="text-sm" />

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">{hasPhoto ? 'Ваше фото' : 'Фото не додано'}</span>
          <span className="text-xs text-muted-foreground">JPG, PNG, WebP або GIF, до 5 МБ</span>
        </div>

        <div className="flex shrink-0 gap-3 max-sm:basis-full max-sm:[&>button]:flex-1">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={() => inputRef.current?.click()}
          >
            {busy === 'upload' ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload aria-hidden="true" />
            )}
            {busy === 'upload' ? 'Завантажуємо…' : hasPhoto ? 'Змінити фото' : 'Завантажити фото'}
          </Button>
          {hasPhoto && (
            <Button
              type="button"
              variant="danger"
              disabled={Boolean(busy)}
              onClick={onRemove}
            >
              {busy === 'remove' ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 aria-hidden="true" />
              )}
              Видалити фото
            </Button>
          )}
        </div>
      </div>
      </ListBox>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={AVATAR_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFile}
      />
    </section>
  )
}

/**
 * «Код для роботи» під поштою (рішення власника 2026-11-29): поле лише для читання й «Копіювати» в ньому. Людина дає код власнику
 * бізнесу — той вписує його в «Працівники» → «Запросити», і людину додано. Код один на годину (одноразовий); ліворуч у полі — кільце,
 * скільки ще діє, наведення — точний час (рішення власника 2026-11-29); застарів чи його використали — новий.
 */
function JoinCodeField({ id }) {
  const [code, setCode] = useState(null) // { code, expiresAt }
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [round, setRound] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    let timer = null
    getJoinCode()
      .then((next) => {
        if (!alive) return
        setCode(next)
        setNow(Date.now())
        setError('')
        // застарів — новий (з запасом 2 с)
        timer = setTimeout(() => setRound((n) => n + 1), Math.max(5000, new Date(next.expiresAt).getTime() - Date.now() - 2000))
      })
      .catch((err) => alive && setError(err?.message || 'Не вдалося отримати код. Перевірте інтернет.'))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [round])

  // кільце часу — щосекунди
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const text = code ? formatJoinCode(code.code) : ''
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Не вдалося скопіювати — виділіть код і скопіюйте вручну')
    }
  }

  return (
    <FormField id={id} label="Код для роботи" error={error}>
      {(fieldProps) => (
        <AddonField>
          {/* ліворуч — кільце: скільки ще діє код (як значок пошуку — 16px, від краю 12px); наведення — точний час */}
          {code && <CodeTimer expiresAt={code.expiresAt} now={now} />}
          <AddonInput {...fieldProps} readOnly value={code ? text : error ? '—' : 'Отримуємо…'} className={cn('font-medium tracking-widest tabular-nums', code && 'pl-2')} onFocus={(e) => e.target.select()} />
          <AddonButton aria-label={copied ? 'Скопійовано' : 'Копіювати код'} disabled={!code} onClick={copy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span className="max-sm:hidden">{copied ? 'Скопійовано' : 'Копіювати'}</span>
          </AddonButton>
        </AddonField>
      )}
    </FormField>
  )
}

const CODE_LIFE_MS = 60 * 60000 // код діє годину (server/members.js CODE_MINUTES)
const RING_R = 7
const RING_C = 2 * Math.PI * RING_R

/**
 * Кільце «скільки ще діє код» у полі ліворуч (рішення власника 2026-11-29): повне — щойно видано, тоншає щосекунди до нуля
 * (помаранчеве на сірій доріжці). Наведення (чи фокус клавіатурою) — точний час «Діє ще 58:41».
 */
function CodeTimer({ expiresAt, now }) {
  const left = Math.max(0, Date.parse(expiresAt) - now)
  const share = Math.min(1, left / CODE_LIFE_MS)
  const label = `Діє ще ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`
  return (
    <Hint label={label}>
      <span role="timer" tabIndex={0} aria-label={`Код ${label.toLocaleLowerCase('uk')}`} className="ml-3 flex shrink-0 items-center self-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue">
        <svg viewBox="0 0 20 20" className="size-4 -rotate-90" aria-hidden="true">
          <circle cx="10" cy="10" r={RING_R} fill="none" strokeWidth="3" className="stroke-gs-a200" />
          <circle
            cx="10"
            cy="10"
            r={RING_R}
            fill="none"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - share)}
            className="stroke-gs-accent transition-[stroke-dashoffset] duration-1000 ease-linear"
          />
        </svg>
      </span>
    </Hint>
  )
}
