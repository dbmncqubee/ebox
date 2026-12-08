import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2, Pencil, Trash2, Upload } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { EmailCodeForm } from '@/components/auth/email-code-form'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { ActionRow, FieldPair, FieldRow, FormBox, ListBox, RowActions, SettingRow } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { UserAvatar } from '@/components/user-avatar'
import { AuthError, confirmEmailChange, isEmailChange, resendEmailCode, startEmailChange, updateAvatar, updateProfile } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { AVATAR_TYPES, fileToAvatarDataUrl, ImageError } from '@/lib/image'
import { profileSchema } from '@/lib/validation'

// МАКЕТ (тимчасово, не комітити): localStorage 'ebox.mock.settings' = 'A' | 'B'
const MOCK = typeof localStorage !== 'undefined' ? localStorage.getItem('ebox.mock.settings') : null

/**
 * «Профіль» — будова, як у всіх налаштувань (DESIGN.md «Одна будова налаштувань»): розділ «Фото профілю» — картка з рядком
 * (кружок 40px → підпис → кнопки праворуч); розділ «Особисті дані» — картка з рядками «назва → поле» (прізвище, ім’я,
 * по батькові, пошта) і останнім рядком «Зберегти» праворуч (кнопка — у картці з полями, а не внизу вікна).
 * Пошта (власник 2026-12-08: «как поле … как с именем … отдельную кнопку сменить почту»; карандаш у полі — макет email-d):
 * поле закрите, олівець усередині відкриває його → «Зберегти» → вікно «Підтвердіть нову пошту» з кодом, надісланим на НОВУ
 * адресу; пошта змінюється лише після правильного коду. Ніхто ніде не виходить; на стару пошту — лист «Це був не я».
 */
export function ProfileTab({ user, onClose }) {
  const formId = `profile-${user.id}`
  const emailRef = useRef(null)
  const [emailEditing, setEmailEditing] = useState(false)
  // код на нову пошту: { ticket, email, resendIn } — вікно «Підтвердіть нову пошту»
  const [challenge, setChallenge] = useState(null)
  const [codeReady, setCodeReady] = useState(false)
  const [status, setStatus] = useState('')
  const {
    register,
    handleSubmit,
    setError,
    reset,
    getValues,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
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

  const serverError = (error) =>
    setError('root.server', {
      type: 'server',
      message: error instanceof AuthError ? error.message : 'Не вдалося зберегти зміни. Спробуйте ще раз.',
    })

  /** Ім’я — одразу; нова пошта — код на неї (вікно), сама пошта зміниться після коду. */
  const onSubmit = async (values) => {
    setStatus('')
    const namesChanged = ['lastName', 'firstName', 'middleName'].some((key) => dirtyFields[key])
    try {
      if (namesChanged) await updateProfile(values)
    } catch (error) {
      return serverError(error)
    }
    if (!emailEditing || !isEmailChange(values.email)) {
      setEmailEditing(false)
      return onClose()
    }
    try {
      const result = await startEmailChange(values.email)
      // ім’я вже збережене — у формі лишається «змінено» лише пошта
      reset({ ...values, email: user.email }, { keepValues: true })
      setChallenge(result)
    } catch (error) {
      if (error instanceof AuthError && error.field === 'email') setError('email', { type: 'server', message: error.message }, { shouldFocus: true })
      else serverError(error)
    }
  }

  const cancelEmail = () => {
    reset({ ...getValues(), email: user.email })
    setEmailEditing(false)
  }

  const onConfirmed = async (code) => {
    const updated = await confirmEmailChange(challenge.ticket, code)
    setChallenge(null)
    setEmailEditing(false)
    reset({ ...getValues(), email: updated.email })
    setStatus(`Пошту змінено на ${updated.email}.`)
  }

  const field = (name, id, label, props, extra = {}) => (
    <FieldRow id={`${formId}-${id}`} label={label} error={errors[name]?.message} {...extra}>
      {(fieldProps) => <Input {...fieldProps} {...register(name)} {...props} />}
    </FieldRow>
  )
  const emailField = register('email')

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
                    <FieldRow
                      id={`${formId}-email`}
                      label="Електронна пошта"
                      error={errors.email?.message}
                      hint={
                        emailEditing
                          ? 'Після «Зберегти» надішлемо код на нову пошту — вона зміниться, коли введете його'
                          : 'Сюди приходять коди входу й посилання для відновлення пароля'
                      }
                    >
                      {(fieldProps) => (
                        <div className="relative min-w-0">
                          <Input
                            {...fieldProps}
                            {...emailField}
                            ref={(node) => {
                              emailField.ref(node)
                              emailRef.current = node
                            }}
                            readOnly={!emailEditing}
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            className={cn(!emailEditing && 'pr-10 text-muted-foreground')}
                          />
                          {!emailEditing && (
                            <Button
                              type="button"
                              variant="bare"
                              size="icon"
                              aria-label="Змінити пошту"
                              title="Змінити пошту"
                              className={cn(FIELD_BUTTON, FIELD_BUTTON_END)}
                              onClick={() => {
                                setStatus('')
                                setEmailEditing(true)
                                // фокус і виділення — одразу (інакше набране піде в пошук налаштувань): нову пошту пишуть поверх старої
                                emailRef.current?.focus()
                                emailRef.current?.select()
                              }}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      )}
                    </FieldRow>
                  </FieldPair>
                  <ActionRow form={formId} status={status}>
                    {emailEditing && (
                      <Button type="button" variant="secondary" onClick={cancelEmail}>
                        Скасувати
                      </Button>
                    )}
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

      {/* код з нової пошти; на телефоні вікно на весь екран — вміст по центру (власник 2026-12-08) */}
      <Dialog open={Boolean(challenge)} onOpenChange={(open) => !open && setChallenge(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Підтвердіть нову пошту</DialogTitle>
          </DialogHeader>
          {challenge && (
            <EmailCodeForm
              key={challenge.ticket}
              formId={`${formId}-code`}
              submit={false}
              className="max-sm:my-auto"
              challenge={challenge}
              lead={`Пошта зміниться, щойно введете код; до того лишається ${user.email}. Код надіслали на`}
              onVerify={onConfirmed}
              onResend={() => resendEmailCode(challenge.ticket)}
              onReady={setCodeReady}
            />
          )}
          <DialogFooter>
            <Button type="submit" form={`${formId}-code`} disabled={!codeReady}>
              Підтвердити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
