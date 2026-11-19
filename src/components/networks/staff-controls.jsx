import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Clock, Copy, Link2, Loader2, MoreHorizontal, Pause, Play, UserMinus, UserPlus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { ConfirmDialog } from '@/components/networks/cash-registers'
import { StaffHoursSection } from '@/components/networks/work-hours-section'
import { allowStaffNow, memberHoursOf } from '@/lib/networks'
import { answerAccessRequest, createStaff, joinUrl, renewStaffLink, setStaffStatus } from '@/lib/staff'
import { formatShortName } from '@/lib/user-name'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/**
 * Над списком «Команди» (лише власник): «Додати працівника» → вікно «Новий працівник» (прізвище, ім’я, по батькові,
 * пошта) → вікно «Посилання для входу» (одноразове, 3 дні: «Скопіювати» для Viber / Telegram або QR-код) →
 * далі права — кнопкою налаштування в рядку працівника. Нижче — «Робочий час працівників» (загальний графік; свій — у вікні «Учасник»).
 */
export function StaffControls({ network, onChanged }) {
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState(null) // { name, token, expiresAt }
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" className="w-full sm:w-auto sm:self-start" aria-haspopup="dialog" onClick={() => setAdding(true)}>
        <UserPlus aria-hidden="true" />
        Додати працівника
      </Button>
      <AddStaffDialog
        network={network}
        open={adding}
        onOpenChange={setAdding}
        onCreated={({ staff, link: created }) => {
          setAdding(false)
          setLink({ name: formatShortName(staff), ...created })
          onChanged?.()
        }}
      />
      <LinkDialog link={link} onOpenChange={(open) => !open && setLink(null)} />
      <StaffHoursSection network={network} />
    </div>
  )
}

/** «Новий працівник»: ПІБ → пошта (нею він входитиме) → «Додати». */
function AddStaffDialog({ network, open, onOpenChange, onCreated }) {
  const [form, setForm] = useState({ lastName: '', firstName: '', middleName: '', email: '' })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm({ lastName: '', firstName: '', middleName: '', email: '' })
      setErrors({})
    }
  }
  const set = (key) => (event) => {
    setForm((f) => ({ ...f, [key]: event.target.value }))
    setErrors((e) => ({ ...e, [key]: '', root: '' }))
  }
  const submit = async (event) => {
    event.preventDefault()
    const next = {}
    if (!form.lastName.trim()) next.lastName = 'Введіть прізвище'
    if (!form.firstName.trim()) next.firstName = 'Введіть ім’я'
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) next.email = 'Перевірте пошту'
    if (Object.keys(next).length) return setErrors(next)
    setBusy(true)
    try {
      onCreated(await createStaff(network.id, form))
    } catch (err) {
      setErrors(err?.field ? { [err.field]: err.message } : { root: err?.message || 'Не вдалося додати. Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Новий працівник</DialogTitle>
          <DialogDescription>Він отримає посилання, сам придумає пароль і бачитиме лише те, що ви дозволите.</DialogDescription>
        </DialogHeader>
        <form id="add-staff" noValidate onSubmit={submit} className="flex flex-col gap-2">
          <div className="grid gap-2 sm:grid-cols-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end">
            <FormField id="staff-last" label="Прізвище" error={errors.lastName}>
              {(p) => <Input {...p} value={form.lastName} onChange={set('lastName')} autoComplete="off" />}
            </FormField>
            <FormField id="staff-first" label="Ім’я" error={errors.firstName}>
              {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} autoComplete="off" />}
            </FormField>
          </div>
          <FormField id="staff-middle" label="По батькові" optional>
            {(p) => <Input {...p} value={form.middleName} onChange={set('middleName')} autoComplete="off" />}
          </FormField>
          <FormField id="staff-email" label="Пошта для входу" error={errors.email}>
            {(p) => <Input {...p} type="email" inputMode="email" value={form.email} onChange={set('email')} autoComplete="off" spellCheck={false} placeholder="name@example.com" />}
          </FormField>
          {errors.root && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form="add-staff" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
            {busy ? 'Додаємо…' : 'Додати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** «Посилання для входу»: QR-код → поле з посиланням + «Скопіювати» → «Діє до …, лише один раз». */
export function LinkDialog({ link, onOpenChange }) {
  const [copied, setCopied] = useState(false)
  const url = link ? joinUrl(link.token) : ''
  const svg = (() => {
    if (!url) return ''
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  })()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // буфер недоступний — посилання видно в полі, його можна виділити
    }
  }
  return (
    <Dialog open={Boolean(link)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Посилання для входу</DialogTitle>
          <DialogDescription>
            {link ? `Для: ${link.name}. Надішліть у Viber чи Telegram або дайте відсканувати QR-код. Відкрити можна один раз, до ${dateTime.format(new Date(link.expiresAt))}.` : ''}
          </DialogDescription>
        </DialogHeader>
        {/* QR — на білому тлі в будь-якій темі (так його читає камера) */}
        <div className="mx-auto size-48 rounded-2xl bg-white p-2 [&_svg]:size-full" aria-label="QR-код посилання" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="flex gap-2">
          <Input readOnly value={url} className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} aria-label="Посилання" />
          <Button type="button" variant="secondary" className="shrink-0" onClick={copy}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? 'Скопійовано' : 'Скопіювати'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Дії з працівником (кнопка «⋯» у рядку): посилання для входу (нове), дозволити працювати зараз (до кінця дня) /
 * скасувати дозвіл, призупинити / відновити, звільнити (з підтвердженням).
 */
export function StaffActions({ network, person, info, request = null, onChanged }) {
  const [link, setLink] = useState(null)
  const [firing, setFiring] = useState(false)
  const [error, setError] = useState('')
  const name = formatShortName(person)
  const paused = info?.status === 'paused'
  const allowedUntil = network.staffAccess?.[person.id]?.allowUntil
  const allowed = allowedUntil && new Date(allowedUntil) > new Date()
  const run = async (fn) => {
    setError('')
    try {
      await fn()
      onChanged?.()
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    }
  }
  const endOfDay = () => {
    const d = new Date()
    d.setHours(23, 59, 0, 0)
    return d.toISOString()
  }
  return (
    <>
      {/* відкрили меню — свіжий стан працівника (задав пароль — «Посилання для входу» вже немає) */}
      <DropdownMenu onOpenChange={(open) => open && onChanged?.()}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Дії: ${name}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-64">
          {/* запит «дозвольте працювати» — першими: «Дозволити» (неробочий час — до кінця дня; призупинено — відновити) / «Відхилити» */}
          {request && (
            <>
              <DropdownMenuItem onSelect={() => run(() => answerAccessRequest(person.id, true))}>
                <Check aria-hidden="true" />
                {request.kind === 'paused' ? 'Дозволити: відновити роботу' : 'Дозволити: працювати сьогодні'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => run(() => answerAccessRequest(person.id, false))}>
                <X aria-hidden="true" />
                Відхилити запит
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {/* посилання одноразове: працівник задав пароль — пункту більше немає */}
          {!info.joined && (
            <DropdownMenuItem
              onSelect={() =>
                run(async () => {
                  try {
                    setLink({ name, ...(await renewStaffLink(person.id)).link })
                  } catch (err) {
                    // працівник уже задав пароль (409) — посилання не потрібне, пункт зникне після оновлення
                    if (err?.status !== 409) throw err
                  }
                })
              }
            >
              <Link2 aria-hidden="true" />
              Посилання для входу
            </DropdownMenuItem>
          )}
          {memberHoursOf(network, person.id).days && (
            <DropdownMenuItem onSelect={() => run(() => allowStaffNow(network.id, person.id, allowed ? null : endOfDay()))}>
              <Clock aria-hidden="true" />
              {allowed ? 'Скасувати дозвіл поза робочим часом' : 'Дозволити працювати сьогодні'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => run(() => setStaffStatus(person.id, paused ? 'active' : 'paused'))}>
            {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {paused ? 'Відновити доступ' : 'Призупинити (відпустка, лікарняний)'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setFiring(true)}>
            <UserMinus aria-hidden="true" />
            Звільнити
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && <span className="sr-only" role="alert">{error}</span>}
      <LinkDialog link={link} onOpenChange={(open) => !open && setLink(null)} />
      <ConfirmDialog
        open={firing}
        onOpenChange={setFiring}
        title={`Звільнити ${name}?`}
        description="Працівник одразу вийде з усіх пристроїв і більше не зможе увійти. Його ім’я в чеках і звітах лишиться. Повернути можна через «Додати працівника» з тією самою поштою."
        confirmLabel="Звільнити"
        onConfirm={async () => {
          await setStaffStatus(person.id, 'fired')
          onChanged?.()
        }}
      />
    </>
  )
}
