import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Building2, Ellipsis, FileUp, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ActionRow, FieldPair, FieldRow, FormBox } from '@/components/list-box'
import { legalUrl } from '@/lib/legal-docs'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { useCloseSub, useOpenBlock } from '@/components/summary'
import { PasswordInput } from '@/components/password-input'
import { useOrgs } from '@/hooks/use-kep'
import { caOptions, deleteKepKey, inspectKeyFile, KEP_EXTENSIONS, KepError, saveKepKey, syncKepOrg } from '@/lib/kep'
import { forgetPrroOfOwner } from '@/lib/prro'
import { cn } from '@/lib/utils'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })
const GROUPS = { 1: '1 група', 2: '2 група', 3: '3 група' }

/**
 * «Організації» (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ.
 * Будова — варіант B «Одна колонка» (власник 2026-12-09: «организации тоже показывай как типо вкладочками а не в 1»; вибрав B):
 *   угорі «Додати організацію» — вікно з ключем: «Хто видав ключ» → «Файл ключа» → «Пароль ключа» (власник 2026-12-16: спершу список);
 *   нижче «Організації» — рядки зведення: літери → назва → «РНОКПП … · ключ діє до …» → › (ключ прострочено — жовтим);
 *   рядок відкриває підсторінку «Організації › Назва» (шлях — у шапці вікна): шапка (літери, назва, код і стан ключа,
 *   «Синхронізувати з ДПС», «⋯» → «Видалити організацію…») → розділ «Дані з ДПС» рядками «назва → значення».
 * Ключ того самого ФОП (той самий код) замінює старий — так оновлюють ключ, коли минає термін.
 */
export function KepTab({ user }) {
  const orgs = useOrgs()
  const orgBlocks = orgs.map((org) => {
    const v = orgView(org)
    return {
      key: `org-${org.taxId}`,
      title: v.name,
      summary: {
        media: <OrgInitials name={v.name} />,
        status: [v.head, v.keyText].filter(Boolean).join(' · '),
        tone: v.expired ? 'warning' : undefined,
      },
      content: <OrgPage org={org} />,
    }
  })
  const open = useOpenBlock(orgBlocks)
  const [adding, setAdding] = useState(false)
  return (
    <div className={PAGE}>
      {/* спершу список, форма ключа — у вікні (власник 2026-12-16; до того форма завжди була вгорі) */}
      {!open && (
        <div className="flex items-center justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
          <p className="min-w-0 text-sm text-muted-foreground">
            {orgs.length ? 'Один ключ КЕП — одна організація' : 'Організацій ще немає. Додайте ключ КЕП ФОП чи юрособи — каси й касири підтягнуться з ДПС.'}
          </p>
          <Button type="button" aria-haspopup="dialog" className="shrink-0" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Додати організацію
          </Button>
        </div>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Додати організацію</DialogTitle>
            <DialogDescription>Один ключ КЕП — одна організація (ФОП чи юрособа). Новий ключ тієї самої організації замінює старий.</DialogDescription>
          </DialogHeader>
          <KeyForm user={user} onDone={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
      {orgBlocks.length > 0 && <Blocks blocks={orgBlocks} />}
    </div>
  )
}

/** Дані організації для рядка зведення й підсторінки. */
function orgView(org) {
  const info = org.info ?? {}
  const payer = org.payer ?? {}
  const fop = /^\d{10}$/.test(org.taxId)
  const cap = (text) => String(text ?? '').trim()
  const name = payer.shortName || payer.name || info.organization || (info.owner ? `ФОП ${cap(info.owner)}` : `Організація ${org.taxId}`)
  const expired = Boolean(info.validTo && new Date(info.validTo) < new Date())
  const head = [fop ? 'РНОКПП' : 'ЄДРПОУ', org.taxId].join(' ')
  const validTo = info.validTo ? dateFormat.format(new Date(info.validTo)) : ''
  const keyText = validTo ? `${expired ? 'ключ прострочено' : 'ключ діє до'} ${validTo}` : ''
  const director = payer.director || cap(info.owner)
  const rows = [
    ['Повна назва', payer.name && payer.name !== name ? payer.name : null],
    ['Тип платника', payer.payerType || (fop ? 'Фізична особа підприємець' : 'Юридична особа')],
    [fop ? 'Підприємець' : 'Керівник', director && director !== name && `ФОП ${director}` !== name ? director : null],
    ['Єдиний податок', payer.group ? GROUPS[payer.group] ?? `${payer.group} група` : payer.singleTax === false ? 'Загальна система' : null],
    ['Платник ПДВ', payer.vatPayer == null ? null : payer.vatPayer ? 'Так' : 'Ні'],
    ['Ключ КЕП', [info.issuer, validTo && `${expired ? 'прострочено' : 'діє до'} ${validTo}`].filter(Boolean).join(' · ') || null],
  ].filter(([, value]) => value)
  return { name, expired, head, keyText, rows, payer }
}

/** Перші літери назви на темному квадраті 40px (як фото в профілі). */
function OrgInitials({ name }) {
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-ctl bg-gs-1000 text-sm font-semibold text-gs-bg2 uppercase">
      {initialsOf(name) || <Building2 className="size-5" />}
    </span>
  )
}

/** Підсторінка організації: шапка (літери · назва · код і стан ключа · «Синхронізувати з ДПС» · «⋯») → «Дані з ДПС». */
function OrgPage({ org }) {
  const v = orgView(org)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  const closeSub = useCloseSub()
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
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          <OrgInitials name={v.name} />
          <span className="flex min-w-0 flex-col gap-0.5">
            {/* на телефоні назва вже є над вмістом (шлях і заголовок підсторінки) */}
            <span className="text-base font-semibold [overflow-wrap:anywhere] max-sm:hidden">{v.name}</span>
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span className="tabular-nums">{v.head}</span>
              <span className={cn('inline-flex items-center gap-1.5', v.expired ? 'text-gs-amber-fg' : 'text-gs-green-fg')}>
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', v.expired ? 'bg-gs-amber' : 'bg-gs-green')} />
                {v.expired ? 'ключ прострочено' : 'ключ діє'}
              </span>
            </span>
          </span>
        </span>
        <span className="flex items-center gap-3 max-sm:w-full">
          <Button type="button" variant="secondary" disabled={busy} onClick={sync} className="max-sm:flex-1">
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            Синхронізувати з ДПС
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="secondary" size="icon" aria-label="Ще дії">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="bottom" align="end" className="w-64">
              <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
                <Trash2 aria-hidden="true" />
                Видалити організацію…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      <section aria-label="Дані з ДПС" className="flex min-w-0 flex-col gap-3">
        <h2 className="text-lg leading-6 font-semibold">Дані з ДПС</h2>
        {/* рядки «назва сірим → значення праворуч»: значення переноситься, назва — ні */}
        {/* на телефоні — значення під назвою (довга «Повна назва» не стискається в стовпчик праворуч) */}
        <dl className="flex flex-col gap-3">
          {v.rows.map(([label, value]) => (
            <div key={label} className="flex min-h-10 flex-col justify-center gap-x-6 gap-y-0.5 sm:flex-row sm:items-center">
              <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
              <dd className={cn('min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere] sm:text-right', label === 'Ключ КЕП' && v.expired && 'text-gs-amber-fg')}>{value}</dd>
            </div>
          ))}
        </dl>
        {(error || v.payer.error) && !busy && <p className="text-sm text-muted-foreground">Дані з кабінету ДПС не оновлено: {error || v.payer.error}</p>}
      </section>
      <ConfirmDeleteButton
        open={removing}
        onOpenChange={setRemoving}
        label="Видалити організацію…"
        title={`Видалити «${v.name}»?`}
        description="Разом із ключем зникнуть каси й касири цієї організації у ваших мережах — її магазини продаватимуть на «Касі без ПРРО». Повернути — завантажити ключ знову. Цю дію не можна скасувати."
        errorMessage="Не вдалося видалити організацію. Спробуйте ще раз."
        onDelete={async () => {
          await deleteKepKey(org.taxId)
          // каси взято з ДПС цим ключем — без нього вони не працюють (lib/prro forgetPrroOfOwner)
          await forgetPrroOfOwner(org.taxId)
        }}
        onDeleted={closeSub}
      />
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
          'bg-gs-field hover:bg-gs-field-hover flex h-10 w-full min-w-0 items-center gap-2 rounded-ctl px-4 text-left text-sm transition-[color,box-shadow] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue disabled:opacity-50 aria-invalid:border-destructive',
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
 * Форма ключа — поля одне під одним (назва над полем): «Хто видав ключ» → «Файл ключа» → «Пароль ключа» → під ними праворуч
 * «Додати організацію» (на телефоні — у нижній панелі вікна). Окремого поля сертифіката немає (власник 2026-12-10: «сперва
 * нужно выбрать самому хто надає послуги потом загрузить ключ и ввести пароль»): якщо в ключі сертифіката немає, сервер бере
 * його в центрі, що видав ключ (server/kep.js withCaCertificate).
 */
function KeyForm({ user, onDone }) {
  return <KepKeyForm inline id={`kep-${user.id}`} onSave={(form) => saveKepKey(form)} onDone={onDone} />
}

/**
 * Поля ключа — «Хто видав ключ» → «Файл ключа» → «Пароль ключа» → кнопка праворуч. Спільна для організації й ключа касира
 * (components/account/cashier-key-tab.jsx, pages/cashier-key-page.jsx). onSave({ file, password, ca }) — зберегти (помилки
 * KepError з field — під полем); onDone — після збереження.
 */
export function KepKeyForm({ id, onSave, onDone, submitLabel = 'Додати організацію', status, inline = false }) {
  const formId = id
  const [ca, setCa] = useState('')
  const [cas, setCas] = useState([])
  const [file, setFile] = useState(null)
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    caOptions().then((list) => alive && setCas(list))
    return () => {
      alive = false
    }
  }, [])

  const setFieldError = (field, message) => setErrors((prev) => ({ ...prev, [field]: message, root: undefined }))

  const onKeyFile = async (chosen) => {
    try {
      await inspectKeyFile(chosen)
      setFile(chosen)
      setFieldError('file', undefined)
    } catch (error) {
      setFile(null)
      setFieldError('file', error.message)
    }
  }

  const onSubmit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!ca) next.ca = 'Оберіть, хто видав ключ'
    if (!file) next.file = 'Оберіть файл ключа'
    if (!password) next.password = 'Введіть пароль ключа'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    setSaving(true)
    try {
      await onSave({ file, password, ca })
      setFile(null)
      setPassword('')
      onDone?.()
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
    <form id={formId} noValidate onSubmit={onSubmit}>
      <FormBox>
        {errors.root && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root}</AlertDescription>
          </Alert>
        )}
        <FieldPair>
          <FieldRow id={`${formId}-ca`} label="Хто видав ключ" hint="Центр, де отримували ключ: податкова, Дія, банк" error={errors.ca}>
            {({ id, ...fieldProps }) => (
              <Select
                value={ca}
                onValueChange={(value) => {
                  setCa(value)
                  if (errors.ca) setFieldError('ca', undefined)
                }}
                disabled={saving}
              >
                <SelectTrigger id={id} {...fieldProps} className="w-full">
                  <SelectValue placeholder="Оберіть центр" />
                </SelectTrigger>
                <SelectContent>
                  {cas.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      <span className="truncate">{option.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldRow>
          <FieldRow id={`${formId}-file`} label="Файл ключа" hint="Key-6.dat, .pfx, .p12, .jks, .zs2 або .pk8, до 1 МБ" error={errors.file}>
            {(fieldProps) => <FilePicker fieldProps={fieldProps} file={file} disabled={saving} accept={KEP_EXTENSIONS.join(',')} onChange={onKeyFile} />}
          </FieldRow>
          <FieldRow id={`${formId}-password`} label="Пароль ключа" error={errors.password}>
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
          </FieldRow>
        </FieldPair>
        {/* де ключ і для чого (власник 2026-12-06: ключ лише на сервері, назад не видається); безпечніше — окрема печатка для ПРРО */}
        <ActionRow
          form={formId}
          inline={inline}
          status={
            status ?? <>
              {/* лише головне (власник 2026-12-09: «текст очень длинный сократи») */}
              Ключ зберігається зашифрованим і підписує лише чеки.{' '}
              <a href={legalUrl('terms') + '#kep'} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                Умови
              </a>
            </>
          }
        >
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileUp aria-hidden="true" />}
            {saving ? 'Перевіряємо ключ…' : submitLabel}
          </Button>
        </ActionRow>
      </FormBox>
    </form>
  )
}
