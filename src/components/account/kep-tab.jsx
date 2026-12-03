import { Fragment, useRef, useState } from 'react'
import { AlertCircle, Building2, FileUp, KeyRound, Loader2, RefreshCw } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { PANEL_DL } from '@/components/panel-styles'
import { PasswordInput } from '@/components/password-input'
import { useOrgs } from '@/hooks/use-kep'
import { CERT_EXTENSIONS, deleteKepKey, inspectCertFile, inspectKeyFile, KEP_EXTENSIONS, KepError, saveKepKey, syncKepOrg } from '@/lib/kep'
import { forgetPrroOfOwner } from '@/lib/prro'
import { cn } from '@/lib/utils'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })
const GROUPS = { 1: '1 група', 2: '2 група', 3: '3 група' }

/** Картка у вікні: одна тонка лінія, заокруглення 16px, тло картки (рамку не знімає правило «блоки у вікнах — без рамки»). */
const CARD = 'rounded-xl border border-[var(--gs-line)] bg-card'

/**
 * «Організації» (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ.
 * Власник 2026-12-03: «спершу завантаження ключа, потім усі організації; при прокрутці завантаження ключа не рухається —
 * завжди вгорі; організації візуально розділи, гарніше, у стилі сайту». Тож: угорі — картка «Додати організацію» (файл ключа,
 * пароль і кнопка в один ряд), прилипає до верху під час прокрутки; нижче — «Організації · N», кожна окремою карткою:
 * значок із літерами → назва й код → «Синхронізувати з ДПС» і «Видалити» → рядки «назва → значення».
 * Ключ того самого ФОП (той самий код) замінює старий — так оновлюють ключ, коли минає термін.
 */
export function KepTab({ user }) {
  const orgs = useOrgs()
  return (
    <div className="flex flex-col gap-6">
      {/* прилипає: смуга тла вікна над і під карткою ховає рядки, що прокручуються під нею */}
      <div className="sticky -top-3 z-10 -mx-3 -mt-3 bg-popover px-3 pt-3 pb-3">
        <section aria-labelledby={`kep-new-${user.id}`} className={cn(CARD, 'flex flex-col gap-4 p-4')}>
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-md bg-gs-accent text-gs-accent-fg">
              <KeyRound className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 id={`kep-new-${user.id}`} className="text-base font-semibold">
                {orgs.length ? 'Додати організацію' : 'Додайте організацію'}
              </h3>
              <p className="text-sm text-muted-foreground">
                Один ключ КЕП — одна організація (ФОП чи юрособа). Новий ключ тієї самої організації замінює старий. Файл: Key-6.dat, .pfx, .p12, .jks, .zs2 або .pk8, до 1 МБ.
              </p>
            </div>
          </div>
          <KeyForm user={user} />
        </section>
      </div>
      {orgs.length > 0 && (
        <section aria-labelledby={`kep-list-${user.id}`} className="flex flex-col gap-3">
          <h3 id={`kep-list-${user.id}`} className="flex items-center gap-2 text-base font-semibold">
            Організації
            <span className="rounded-full bg-gs-a200 px-2 text-sm font-medium tabular-nums">{orgs.length}</span>
          </h3>
          {orgs.map((org) => (
            <OrgCard key={org.taxId} org={org} />
          ))}
        </section>
      )}
    </div>
  )
}

/** Перші літери назви для значка: «ФОП Яковенко Микита» → «ЯМ». */
function initialsOf(name) {
  const words = String(name)
    .replace(/^(ФОП|ТОВ|ПП|ТзОВ|ПрАТ|АТ)\s+/i, '')
    .replace(/[«»"']/g, '')
    .split(/\s+/)
    .filter(Boolean)
  return (words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')
}

/** Організація — окрема картка: значок → назва й код → дії; під лінією — рядки «назва → значення». */
function OrgCard({ org }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const info = org.info ?? {}
  const payer = org.payer ?? {}
  const fop = /^\d{10}$/.test(org.taxId)
  const cap = (text) => String(text ?? '').trim()
  const name = payer.name || info.organization || (info.owner ? `ФОП ${cap(info.owner)}` : `Організація ${org.taxId}`)
  const expired = info.validTo && new Date(info.validTo) < new Date()
  const type = payer.payerType || (fop ? 'Фізична особа підприємець' : 'Юридична особа')
  const short = payer.shortName || (fop ? cap(info.owner) : null)
  const head = [fop ? 'РНОКПП' : 'ЄДРПОУ', org.taxId].join(' ')
  const rows = [
    ['Найменування', name],
    ['Коротка назва', short && short !== name ? short : null],
    ['Тип платника', type],
    [fop ? 'Підприємець' : 'Керівник', (payer.director || cap(info.owner)) !== name ? payer.director || cap(info.owner) || null : null],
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
    <article aria-label={name} className={cn(CARD, 'flex min-w-0 flex-col')}>
      <header className="flex flex-wrap items-center gap-3 border-b border-[var(--gs-line)] p-4">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-md bg-gs-1000 text-sm font-semibold text-gs-bg2 uppercase">
          {initialsOf(name) || <Building2 className="size-5" />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h4 className="truncate text-base font-semibold">{name}</h4>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span className="tabular-nums">{head}</span>
            {info.validTo && (
              <span className={cn('inline-flex items-center gap-1.5', expired ? 'text-destructive' : 'text-gs-green-fg')}>
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', expired ? 'bg-destructive' : 'bg-gs-green')} />
                {expired ? 'ключ прострочено' : 'ключ діє'}
              </span>
            )}
          </p>
        </div>
        <span className="flex items-center gap-2 max-sm:w-full">
          <Button type="button" variant="secondary" disabled={busy} onClick={sync} className="max-sm:flex-1">
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            Синхронізувати з ДПС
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
      </header>
      <dl className={cn(PANEL_DL, 'px-4 py-1')}>
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd className={cn(label === 'Ключ КЕП' && expired && 'text-destructive')}>{value}</dd>
          </Fragment>
        ))}
      </dl>
      {(error || payer.error) && !busy && <p className="px-4 pb-4 text-xs text-muted-foreground">Дані з кабінету ДПС не оновлено: {error || payer.error}</p>}
    </article>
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
          'bg-gs-field hover:bg-gs-field-hover flex h-10 w-full min-w-0 items-center gap-2 rounded-md px-4 text-left text-sm transition-[color,box-shadow] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50 aria-invalid:border-destructive',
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
 * Форма ключа — один ряд у картці: файл ключа → (сертифікат, якщо в ключі його немає) → пароль → «Додати організацію»
 * (на телефоні — одне під одним). Кнопка — у самій картці, щоб завжди була поруч з полями вгорі.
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
      <form
        id={formId}
        noValidate
        onSubmit={onSubmit}
        className={cn('grid gap-3 sm:items-start', needsCert ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]' : 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]')}
      >
        {errors.root && (
          <Alert variant="destructive" className="col-span-full">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root}</AlertDescription>
          </Alert>
        )}

        <FormField
          id={`${formId}-file`}
          label="Файл ключа"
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

        {/* кнопка — на рівні полів (під підписом поля) */}
        <div className="flex flex-col gap-2">
          <span aria-hidden="true" className="hidden text-sm leading-none font-medium select-none sm:block">&nbsp;</span>
          <Button type="submit" disabled={saving} className="max-sm:w-full">
            {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileUp aria-hidden="true" />}
            {saving ? 'Перевіряємо ключ…' : 'Додати'}
          </Button>
        </div>
      </form>
    </>
  )
}
