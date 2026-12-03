import { Fragment, useRef, useState } from 'react'
import { AlertCircle, FileUp, Loader2, RefreshCw } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { Block } from '@/components/list-box'
import { PANEL_DL } from '@/components/panel-styles'
import { PasswordInput } from '@/components/password-input'
import { useOrgs } from '@/hooks/use-kep'
import { CERT_EXTENSIONS, deleteKepKey, inspectCertFile, inspectKeyFile, KEP_EXTENSIONS, KepError, saveKepKey, syncKepOrg } from '@/lib/kep'
import { forgetPrroOfOwner } from '@/lib/prro'
import { cn } from '@/lib/utils'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })
const GROUPS = { 1: '1 група', 2: '2 група', 3: '3 група' }

/**
 * «Організації» (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ. Кожна — блок із назвою,
 * «Синхронізувати дані з ДПС» і «Видалити» вгорі праворуч → рядки «назва → значення» (з кабінету ДПС, поки його не
 * прочитали — з ключа). Нижче — «Нова організація»: файл ключа → (сертифікат) → пароль, кнопка — у нижній панелі вікна.
 * Ключ того самого ФОП (той самий код) замінює старий — так оновлюють ключ, коли минає термін.
 */
export function KepTab({ user }) {
  const orgs = useOrgs()
  return (
    <div className="flex flex-col gap-6">
      {orgs.map((org) => (
        <OrgCard key={org.taxId} org={org} />
      ))}
      <section aria-labelledby={`kep-new-${user.id}`} className="flex flex-col gap-3">
        <h3 id={`kep-new-${user.id}`} className="text-sm font-medium">
          {orgs.length ? 'Нова організація' : 'Додайте організацію'}
        </h3>
        <p className="text-sm text-muted-foreground">Один ключ КЕП — одна організація (ФОП чи юрособа). Новий ключ тієї самої організації замінює старий.</p>
        <KeyForm user={user} />
      </section>
    </div>
  )
}

/** Організація: назва → дані з кабінету ДПС і ключа, «Синхронізувати дані з ДПС» і «Видалити» праворуч від назви. */
function OrgCard({ org }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const info = org.info ?? {}
  const payer = org.payer ?? {}
  const fop = /^\d{10}$/.test(org.taxId)
  const cap = (text) => String(text ?? '').trim()
  const name = payer.name || info.organization || (info.owner ? `ФОП ${cap(info.owner)}` : `Організація ${org.taxId}`)
  const expired = info.validTo && new Date(info.validTo) < new Date()
  const rows = [
    ['Найменування', name],
    ['Коротка назва', payer.shortName || (fop ? cap(info.owner) : null)],
    [fop ? 'РНОКПП' : 'ЄДРПОУ', org.taxId],
    ['Тип платника', payer.payerType || (fop ? 'Фізична особа підприємець' : 'Юридична особа')],
    [fop ? 'Підприємець' : 'Керівник', payer.director || cap(info.owner) || null],
    ['Єдиний податок', payer.group ? GROUPS[payer.group] ?? `${payer.group} група` : payer.singleTax === false ? 'Загальна система' : null],
    ['Платник ПДВ', payer.vatPayer == null ? null : payer.vatPayer ? 'Так' : 'Ні'],
    [
      'Ключ КЕП',
      [info.issuer, info.validTo && `${expired ? 'термін минув' : 'діє до'} ${dateFormat.format(new Date(info.validTo))}`].filter(Boolean).join(' · ') || null,
    ],
  ].filter(([, value]) => value)

  const sync = async () => {
    setBusy(true)
    setError('')
    try {
      const fresh = await syncKepOrg(org.taxId)
      if (fresh?.payer?.error) setError(fresh.payer.error)
    } catch (err) {
      setError(err?.message || 'Не вдалося отримати дані з ДПС')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Block
      title={name}
      actions={
        <span className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={sync}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            Синхронізувати дані з ДПС
          </Button>
          <ConfirmDeleteButton
            iconOnly
            label={`Видалити ${name}`}
            title={`Видалити «${name}»?`}
            description="Разом із ключем зникнуть каси й касири цієї організації у ваших мережах — її магазини продаватимуть на «Касі без ПРРО». Повернути — завантажити ключ знову. Цю дію не можна скасувати."
            errorMessage="Не вдалося видалити організацію. Спробуйте ще раз."
            onDelete={async () => {
              await deleteKepKey(org.taxId)
              // каси взято з ДПС цим ключем — без нього вони не працюють (lib/prro forgetPrroOfOwner)
              await forgetPrroOfOwner(org.taxId)
            }}
          />
        </span>
      }
    >
      <dl className={PANEL_DL}>
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd className={cn(label === 'Ключ КЕП' && expired && 'text-destructive')}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      {(error || payer.error) && !busy && <p className="text-xs text-muted-foreground">Дані з кабінету ДПС не оновлено: {error || payer.error}</p>}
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
          'bg-gs-field hover:bg-gs-field-hover flex h-10 w-full min-w-0 items-center gap-2 rounded-full px-4 text-left text-sm transition-[color,box-shadow] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50 aria-invalid:border-destructive',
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
function KeyForm({ user }) {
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
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
        {errors.root && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root}</AlertDescription>
          </Alert>
        )}

        <FormField
          id={`${formId}-file`}
          label="Файл ключа"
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
          {saving ? 'Перевіряємо ключ…' : 'Додати організацію'}
        </Button>
      </DialogFooter>
    </>
  )
}
