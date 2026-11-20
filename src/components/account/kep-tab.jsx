import { useEffect, useRef, useState } from 'react'
import { AlertCircle, FileUp, Landmark, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Hint } from '@/components/ui/tooltip'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { PasswordInput } from '@/components/password-input'
import { useKep } from '@/hooks/use-kep'
import {
  addEncryptionCert,
  CERT_EXTENSIONS,
  checkKeyForFiling,
  deleteKepKey,
  inspectCertFile,
  inspectKeyFile,
  KEP_EXTENSIONS,
  KepError,
  saveKepKey,
} from '@/lib/kep'
import { cn } from '@/lib/utils'
import { Block } from '@/components/list-box'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })

/**
 * «Ключ КЕП»: в акаунта один ключ. Його завантажують один раз разом із паролем.
 * Картка ключа (власник, центр, термін дії, «Видалити» іконкою) → форма заміни, через 24px.
 * Форма завжди на місці: без ключа — «Завантажити ключ», з ключем — «Замінити ключ»
 * (кнопка — у нижній панелі вікна).
 */
export function KepTab({ user }) {
  const key = useKep()
  return (
    <div className="flex flex-col gap-2">
      {key && <KeyCard keyInfo={key} />}
      {key?.onServer && <FilingCard key={key.uploadedAt} keyInfo={key} />}
      <KeyForm user={user} replacing={Boolean(key)} />
    </div>
  )
}

/**
 * Картка ключа: іконка 40×40px → власник, центр і термін дії → «Видалити» (іконка 40×40px).
 * Край → вміст 16px (p-4), між частинами 16px (gap-4), рядок ↔ рядок 6px (gap-1.5).
 */
function KeyCard({ keyInfo }) {
  const expired = keyInfo.validTo && new Date(keyInfo.validTo) < new Date()
  const Icon = expired ? ShieldAlert : ShieldCheck
  const details = [
    keyInfo.organization,
    keyInfo.taxId && `РНОКПП ${keyInfo.taxId}`,
    keyInfo.fileName,
  ].filter(Boolean)

  return (
    <section aria-label="Ваш ключ КЕП" className="flex items-center gap-2 surface rounded-2xl p-2">
      <span
        aria-hidden="true"
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-md bg-control',
          expired ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        <Icon className="size-4" />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* ім’я власника не обрізаємо — на вузькому екрані переноситься */}
        <span className="text-sm font-medium break-words">
          {keyInfo.owner ?? 'Власника не визначено'}
        </span>
        <span className="text-xs text-muted-foreground">
          {[
            keyInfo.issuer,
            keyInfo.validTo &&
              (expired ? (
                <span key="valid" className="text-destructive">
                  термін дії минув {dateFormat.format(new Date(keyInfo.validTo))}
                </span>
              ) : (
                `діє до ${dateFormat.format(new Date(keyInfo.validTo))}`
              )),
          ]
            .filter(Boolean)
            .flatMap((part, index) => (index === 0 ? [part] : [' · ', part]))}
        </span>
        {details.length > 0 && (
          <span className="text-xs break-all text-muted-foreground">{details.join(' · ')}</span>
        )}
      </div>

      <ConfirmDeleteButton
        iconOnly
        label="Видалити ключ"
        title="Видалити ключ КЕП?"
        description="Щоб підписувати документи, ключ доведеться завантажити знову. Цю дію не можна скасувати."
        errorMessage="Не вдалося видалити ключ. Спробуйте ще раз."
        onDelete={deleteKepKey}
      />
    </section>
  )
}

/**
 * «Звітність до ДПС»: чи годиться ключ для подання декларацій прямо з EBox. Перевіряє сервер (є сертифікат
 * шифрування, шифрування «туди й назад» працює) — нічого нікуди не надсилає. Немає сертифіката шифрування —
 * поле, щоб додати його окремим файлом (центр КЕП видає два сертифікати: підпису і шифрування).
 * Будова — як у картки ключа: іконка 40×40px → текст → дія; поле додавання — під ними, через 16px.
 */
function FilingCard({ keyInfo }) {
  const [state, setState] = useState({ status: 'checking', result: null, error: '' }) // checking | done | error
  const [certFile, setCertFile] = useState(null)
  const [certError, setCertError] = useState('')
  const [adding, setAdding] = useState(false)

  const check = async () => {
    setState({ status: 'checking', result: null, error: '' })
    try {
      setState({ status: 'done', result: await checkKeyForFiling(), error: '' })
    } catch (error) {
      setState({ status: 'error', result: null, error: error.message })
    }
  }
  useEffect(() => {
    check()
  }, [keyInfo.encCertFileName])

  const add = async () => {
    if (!certFile) return setCertError('Оберіть файл сертифіката шифрування')
    setAdding(true)
    try {
      await addEncryptionCert(certFile)
      setCertFile(null)
      setCertError('')
    } catch (error) {
      setCertError(error.message)
    } finally {
      setAdding(false)
    }
  }

  const { status, result } = state
  const ok = status === 'done' && result?.ok
  const needsCert = status === 'done' && !result?.ok && !result?.encCert
  const text =
    status === 'checking'
      ? 'Перевіряємо ключ…'
      : status === 'error'
        ? state.error
        : ok
          ? `Ключ підходить: декларації можна подавати прямо з EBox${result.encCert?.validTo ? ` · сертифікат шифрування діє до ${dateFormat.format(new Date(result.encCert.validTo))}` : ''}`
          : result?.reason

  return (
    <Block aria-label="Звітність до ДПС">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center rounded-md bg-control', ok ? 'text-muted-foreground' : status === 'checking' ? 'text-muted-foreground' : 'text-destructive')}>
          {status === 'checking' ? <Loader2 className="size-4 animate-spin" /> : <Landmark className="size-4" />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-sm font-medium">Подання звітності до ДПС</span>
          <span role="status" className={cn('text-xs break-words', ok || status === 'checking' ? 'text-muted-foreground' : 'text-destructive')}>
            {text}
          </span>
        </div>
        <Hint label="Перевірити ще раз">
          <Button type="button" variant="secondary" size="icon" aria-label="Перевірити ще раз" disabled={status === 'checking'} onClick={check}>
            <RefreshCw aria-hidden="true" />
          </Button>
        </Hint>
      </div>
      {needsCert && (
        <div className="flex flex-col gap-2">
          <FormField id="kep-enc-cert" label="Сертифікат шифрування" description="Файл від вашого центру КЕП (часто в назві «шифрування» або «KEP»): .cer, .crt, .der, .pem або .p7b" error={certError}>
            {(fieldProps) => (
              <FilePicker
                fieldProps={fieldProps}
                file={certFile}
                disabled={adding}
                accept={CERT_EXTENSIONS.join(',')}
                onChange={(file) => {
                  setCertFile(file)
                  setCertError('')
                }}
              />
            )}
          </FormField>
          <Button type="button" className="self-end max-sm:self-stretch" disabled={adding} onClick={add}>
            {adding && <Loader2 className="animate-spin" aria-hidden="true" />}
            {adding ? 'Додаємо…' : 'Додати сертифікат'}
          </Button>
        </div>
      )}
    </Block>
  )
}

/**
 * Поле вибору файлу: кнопка на всю ширину, 40px, з назвою вибраного файлу
 * (виглядає як поле введення).
 */
function FilePicker({ fieldProps, file, disabled, accept, onChange }) {
  const inputRef = useRef(null)
  return (
    <>
      <button
        type="button"
        {...fieldProps}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className={cn(
          'border border-foreground/15 bg-control/60 flex h-10 w-full min-w-0 items-center gap-2 rounded-lg px-3 text-left text-sm transition-[color,box-shadow] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-destructive',
          !file && 'text-muted-foreground'
        )}
      >
        <FileUp className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{file ? file.name : 'Оберіть файл'}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const chosen = event.target.files?.[0]
          event.target.value = '' // можна вибрати той самий файл ще раз
          if (chosen) onChange(chosen)
        }}
      />
    </>
  )
}

/**
 * Форма ключа: файл ключа → (сертифікат, якщо в ключі його немає) → пароль, через 16px.
 * Кнопка — у нижній панелі вікна, праворуч.
 */
function KeyForm({ user, replacing }) {
  const formId = `kep-${user.id}`
  const [file, setFile] = useState(null)
  // у файлі ключа немає сертифіката (Key-6.dat тощо) — показуємо поле сертифіката
  const [needsCert, setNeedsCert] = useState(false)
  const [certFile, setCertFile] = useState(null)
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)

  const setFieldError = (field, message) => setErrors((prev) => ({ ...prev, [field]: message, root: undefined }))

  const onKeyFile = async (chosen) => {
    try {
      const info = await inspectKeyFile(chosen)
      setFile(chosen)
      setNeedsCert(!info)
      if (info) setCertFile(null)
      setFieldError('file', undefined)
    } catch (error) {
      setFile(null)
      setNeedsCert(false)
      setFieldError('file', error.message)
    }
  }

  const onCertFile = async (chosen) => {
    try {
      await inspectCertFile(chosen)
      setCertFile(chosen)
      setFieldError('certFile', undefined)
    } catch (error) {
      setCertFile(null)
      setFieldError('certFile', error.message)
    }
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!file) next.file = 'Оберіть файл ключа'
    if (!password) next.password = 'Введіть пароль ключа'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    setSaving(true)
    try {
      await saveKepKey({ file, password, certFile: needsCert ? certFile : null })
      setFile(null)
      setCertFile(null)
      setNeedsCert(false)
      setPassword('')
    } catch (error) {
      if (error instanceof KepError && error.field) {
        setErrors({ [error.field]: error.message })
      } else {
        setErrors({ root: error?.message || 'Не вдалося завантажити ключ. Спробуйте ще раз.' })
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-2">
        {errors.root && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root}</AlertDescription>
          </Alert>
        )}

        <FormField
          id={`${formId}-file`}
          label={replacing ? 'Новий файл ключа' : 'Файл ключа'}
          description="Key-6.dat, .pfx, .p12, .jks, .zs2 або .pk8, до 1 МБ"
          error={errors.file}
        >
          {(fieldProps) => (
            <FilePicker
              fieldProps={fieldProps}
              file={file}
              disabled={saving}
              accept={KEP_EXTENSIONS.join(',')}
              onChange={onKeyFile}
            />
          )}
        </FormField>

        {needsCert && (
          <FormField
            id={`${formId}-cert`}
            label="Сертифікат"
            optional
            description=".cer, .crt, .der, .pem або .p7b"
            error={errors.certFile}
          >
            {(fieldProps) => (
              <FilePicker
                fieldProps={fieldProps}
                file={certFile}
                disabled={saving}
                accept={CERT_EXTENSIONS.join(',')}
                onChange={onCertFile}
              />
            )}
          </FormField>
        )}

        <FormField id={`${formId}-password`} label="Пароль ключа" error={errors.password}>
          {(fieldProps) => (
            <PasswordInput
              {...fieldProps}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                if (errors.password) setFieldError('password', undefined)
              }}
              autoComplete="off"
              maxLength={128}
              disabled={saving}
            />
          )}
        </FormField>
      </form>

      <DialogFooter>
        <Button type="submit" form={formId} className="max-sm:flex-1" disabled={saving}>
          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
          {saving ? 'Перевіряємо ключ…' : replacing ? 'Замінити ключ' : 'Завантажити ключ'}
        </Button>
      </DialogFooter>
    </>
  )
}
