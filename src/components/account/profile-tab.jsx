import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, IdCard, Loader2, Pencil, Trash2, Upload, X } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { EmailCodeForm } from '@/components/auth/email-code-form'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { ActionRow, FieldPair, FieldRow, FormBox } from '@/components/list-box'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { IconSlot, SUMMARY_ROW, useCloseSub } from '@/components/summary'
import { UserAvatar } from '@/components/user-avatar'
import { AuthError, confirmEmailChange, isEmailChange, resendEmailCode, startEmailChange, updateAvatar, updateProfile } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { AVATAR_TYPES, fileToAvatarDataUrl, ImageError } from '@/lib/image'
import { profileSchema } from '@/lib/validation'

/**
 * «Профіль» — зведення (components/summary, власник 2026-12-09): рядок «Фото профілю» (кружок 40px → підпис → кнопки) і рядок
 * «Особисті дані» (ПІБ · пошта) → підсторінка «Профіль › Особисті дані»: прізвище | ім’я, по батькові | пошта (назва над полем),
 * «Зберегти» під полями праворуч — і назад до зведення.
 * Пошта (власник 2026-12-08: «как поле … как с именем … отдельную кнопку сменить почту»; карандаш у полі — макет email-d):
 * поле закрите, олівець усередині відкриває його → «Зберегти» → вікно «Підтвердіть нову пошту» з кодом, надісланим на НОВУ
 * адресу; пошта змінюється лише після правильного коду. Ніхто ніде не виходить; на стару пошту — лист «Це був не я».
 */
export function ProfileTab({ user }) {
  const formId = `profile-${user.id}`
  const emailRef = useRef(null)
  const [emailEditing, setEmailEditing] = useState(false)
  // код на нову пошту: { ticket, email, resendIn } — вікно «Підтвердіть нову пошту»
  const [challenge, setChallenge] = useState(null)
  const [codeReady, setCodeReady] = useState(false)
  const [status, setStatus] = useState('')
  // після «Зберегти» — назад до зведення
  const closeSub = useCloseSub()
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
      reset(values)
      return closeSub()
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
    const result = await confirmEmailChange(challenge.ticket, code)
    // код з теперішньої пошти — далі код на нову (те саме вікно, наступний крок)
    if (result.challenge) return setChallenge(result.challenge)
    const updated = result.user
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
  const fullName = [user.lastName, user.firstName, user.middleName].filter(Boolean).join(' ')

  return (
    <div className={PAGE}>
      <Blocks
        blocks={[
          // фото — рядком зведення з кнопкою (завантажується одразу); особисті дані — підсторінка з полями
          { title: 'Фото профілю', key: 'photo', summary: { inline: <PhotoRow user={user} /> } },
          {
            title: 'Особисті дані',
            key: 'personal',
            summary: { media: <IconSlot icon={IdCard} />, status: [fullName || 'Ім’я не вказано', user.email].join(' · ') },
            content: (
              <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)}>
                <FormBox>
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
                          ? 'Після «Зберегти» надішлемо код на теперішню пошту, потім — на нову'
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
                            className={cn('pr-10', !emailEditing && 'text-muted-foreground')}
                          />
                          {emailEditing && (
                            <Button type="button" variant="bare" size="icon" aria-label="Не змінювати пошту" title="Не змінювати пошту" className={cn(FIELD_BUTTON, FIELD_BUTTON_END)} disabled={isSubmitting} onClick={cancelEmail}>
                              <X aria-hidden="true" />
                            </Button>
                          )}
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
            <DialogTitle>{challenge?.purpose === 'email_old' ? 'Підтвердіть, що це ви' : 'Підтвердіть нову пошту'}</DialogTitle>
          </DialogHeader>
          {challenge && (
            <EmailCodeForm
              key={challenge.ticket}
              formId={`${formId}-code`}
              submit={false}
              className="max-sm:my-auto"
              challenge={challenge}
              lead={
                challenge.purpose === 'email_old'
                  ? 'Щоб змінити пошту, введіть код. Його надіслали на теперішню пошту'
                  : `Пошта зміниться, щойно введете код; до того лишається ${user.email}. Код надіслали на`
              }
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
 * Фото профілю — рядок зведення: кружок 40px → підпис і формати → «Завантажити / Змінити» (на телефоні — лише значок) і «Видалити».
 * Помилка — замість формату. Фото обрізається по центру до квадрата і зменшується до 256×256px.
 */
function PhotoRow({ user }) {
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

  // на телефоні — лише значок (назва для диктора), щоб назва й формати не стискались у стовпчик
  const buttons = (
    <div className="flex shrink-0 items-center gap-3">
      <Button type="button" variant="secondary" className="max-sm:w-10 max-sm:px-0!" aria-label={hasPhoto ? 'Змінити фото' : 'Завантажити фото'} disabled={Boolean(busy)} onClick={() => inputRef.current?.click()}>
        {busy === 'upload' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
        <span className="max-sm:sr-only">{busy === 'upload' ? 'Завантажуємо…' : hasPhoto ? 'Змінити' : 'Завантажити'}</span>
      </Button>
      {hasPhoto && (
        <Button type="button" variant="danger" size="icon" aria-label="Видалити фото" disabled={Boolean(busy)} onClick={onRemove}>
          {busy === 'remove' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
        </Button>
      )}
    </div>
  )
  return (
    <>
      <div className={SUMMARY_ROW}>
        <UserAvatar user={user} className="size-10 shrink-0" fallbackClassName="text-sm" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">{hasPhoto ? 'Фото профілю' : 'Фото не додано'}</span>
          <span role={error ? 'alert' : undefined} className={cn('text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>{error || 'JPG, PNG, WebP або GIF, до 5 МБ'}</span>
        </span>
        {buttons}
      </div>
      <input ref={inputRef} type="file" accept={AVATAR_TYPES.join(',')} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onFile} />
    </>
  )
}
