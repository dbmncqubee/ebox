import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, Trash2, Upload } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ActionRow, FieldPair, FieldRow, FormBox, ListBox, RowActions, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { PasswordConfirmDialog } from '@/components/password-confirm-dialog'
import { UserAvatar } from '@/components/user-avatar'
import { AuthError, isEmailChange, updateAvatar, updateProfile } from '@/lib/auth'
import { AVATAR_TYPES, fileToAvatarDataUrl, ImageError } from '@/lib/image'
import { profileSchema } from '@/lib/validation'

// МАКЕТ (тимчасово, не комітити): localStorage 'ebox.mock.settings' = 'A' | 'B'
const MOCK = typeof localStorage !== 'undefined' ? localStorage.getItem('ebox.mock.settings') : null

/**
 * «Профіль» — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»): розділ «Фото профілю» — картка з рядком
 * (кружок 40px → підпис → кнопки праворуч); розділ «Особисті дані» — картка з рядками «назва → поле» (прізвище, ім’я,
 * по батькові, пошта) і останнім рядком «Зберегти» праворуч (кнопка — у картці з полями, а не внизу вікна).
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

  const field = (name, id, label, props, extra = {}) => (
    <FieldRow id={`${formId}-${id}`} label={label} error={errors[name]?.message} {...extra}>
      {(fieldProps) => <Input {...fieldProps} {...register(name)} {...props} />}
    </FieldRow>
  )

  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          MOCK === 'A' ? { title: 'Профіль', untitled: true, content: <PhotoSection user={user} header /> } : MOCK === 'B' ? null : { title: 'Фото профілю', content: <PhotoSection user={user} /> },
          {
            title: 'Особисті дані',
            untitled: MOCK === 'B',
            content: (
              <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)}>
                <FormBox>
                  {MOCK === 'B' && (
                    <div className="flex flex-col gap-4 border-b border-gs-line pb-3">
                      <PhotoSection user={user} bare />
                    </div>
                  )}
                  {errors.root?.server && (
                    <Alert variant="destructive">
                      <AlertCircle aria-hidden="true" />
                      <AlertDescription>{errors.root.server.message}</AlertDescription>
                    </Alert>
                  )}
                  <FieldPair>
                    {field('lastName', 'last', 'Прізвище', { autoComplete: 'family-name', maxLength: 50 })}
                    {field('firstName', 'first', 'Ім’я', { autoComplete: 'given-name', maxLength: 50 })}
                  </FieldPair>
                  <FieldPair>
                    {field('middleName', 'middle', 'По батькові', { autoComplete: 'additional-name', maxLength: 50 }, { optional: true })}
                    {field(
                      'email',
                      'email',
                      'Електронна пошта',
                      { type: 'email', inputMode: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false },
                      { hint: 'Щоб змінити пошту, потрібно буде ввести пароль' }
                    )}
                  </FieldPair>
                  <ActionRow form={formId}>
                    <Button type="submit" disabled={isSubmitting || !isDirty}>
                      {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
                      {isSubmitting ? 'Зберігаємо…' : 'Зберегти'}
                    </Button>
                  </ActionRow>
                </FormBox>
              </form>
            ),
          },
        ]}
      />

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
 * Фото профілю — картка з рядком: кружок 40px → підпис і формати → кнопки праворуч («Завантажити / Змінити фото»,
 * «Видалити фото»). На телефоні кнопки — рядком нижче, порівну на всю ширину. Помилка — під карткою.
 * Фото обрізається по центру до квадрата і зменшується до 256×256px.
 */
function PhotoSection({ user, header = false, bare = false }) {
  const Wrap = bare ? 'div' : ListBox
  const fullName = [user.lastName, user.firstName, user.middleName].filter(Boolean).join(' ')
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
    <>
      <Wrap>
        <SettingRow
          media={<UserAvatar user={user} className={header ? 'size-14 shrink-0' : 'size-10 shrink-0'} fallbackClassName={header ? 'text-lg' : 'text-sm'} />}
          label={header ? <span className="text-lg font-semibold">{fullName || 'Без імені'}</span> : hasPhoto ? 'Ваше фото' : 'Фото не додано'}
          hint={header ? user.email : 'JPG, PNG, WebP або GIF, до 5 МБ'}
          control={
            <RowActions>
              <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => inputRef.current?.click()}>
                {busy === 'upload' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
                {busy === 'upload' ? 'Завантажуємо…' : hasPhoto ? 'Змінити фото' : 'Завантажити фото'}
              </Button>
              {hasPhoto && (
                <Button type="button" variant="danger" disabled={Boolean(busy)} onClick={onRemove}>
                  {busy === 'remove' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                  Видалити фото
                </Button>
              )}
            </RowActions>
          }
        />
      </Wrap>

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
    </>
  )
}
