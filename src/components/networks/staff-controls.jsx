import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Clock, Copy, Link2, Loader2, MailCheck, MoreHorizontal, Pause, Play, RotateCw, Send, Share2, UserCog, UserMinus, UserPlus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PlacePicker, PlaceSummary, placesOf } from '@/components/networks/place-picker'
import { ROLES_TITLE, RolesDialog } from '@/components/networks/roles-dialog'
import { answerAccessRequest, cancelInvite, createInvite, inviteUrl, resendInvite, setMemberStatus } from '@/lib/members'
import { allowStaffNow, memberHasHours } from '@/lib/networks'
import { rolesOf } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { useShifts } from '@/hooks/use-shifts'
import { cn } from '@/lib/utils'
import { staffInviteSchema } from '@/lib/validation'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const NONE = 'none'
const ROLES_ITEM = '__roles' // пункт списку «Налаштування ролей» (не роль)
// ролі мережі (базові й свої, «Керувати ролями») → «Без доступу» — правила потім
const presetsOf = (network) => [...rolesOf(network).map((p) => ({ value: p.key, label: p.label })), { value: NONE, label: 'Без доступу' }]

/**
 * Кнопка сторінки «Працівники» (власник і довірені; рішення власника 2026-12-01): «Новий працівник» → ПІБ, пошта, точки й роль →
 * EBox надсилає людині лист із посиланням на 7 днів (власник 2026-12-08) → «Запрошення надіслано» з «Готово» (варіант B).
 * Людина відкриває лист і створює пароль — і вона вже в мережі (server/members.js). Акаунт працівника — лише для цієї мережі.
 * Пошта не працює (немає ключів) — запасний шлях: вікно з посиланням і QR, як раніше.
 */
export function InviteButton({ network, onChanged }) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState(null) // { token, invite, where, mail } — пошта не працює: посилання й QR
  const [sent, setSent] = useState(null) // { invite } — «Запрошення надіслано»
  return (
    <>
      <Button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <UserPlus aria-hidden="true" />
        Новий працівник
      </Button>
      <InviteDialog
        network={network}
        open={open}
        onOpenChange={setOpen}
        onCreated={(created) => {
          setOpen(false)
          if (created.mail === 'off') setLink(created)
          else setSent(created)
          onChanged?.()
        }}
      />
      <SentDialog sent={sent} onOpenChange={(value) => !value && setSent(null)} />
      <LinkDialog network={network} link={link} onOpenChange={(value) => !value && setLink(null)} onCancelled={onChanged} />
    </>
  )
}

const PERSON = { lastName: '', firstName: '', middleName: '', email: '' }
// пара полів у ряд з sm (як «Реєстрація»): підписи вирівняні по низу
const PAIR = 'grid gap-6 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-2 sm:[&>*]:row-span-2 sm:[&>*]:grid sm:[&>*]:grid-rows-subgrid sm:[&>*>label]:self-end'

/**
 * «Новий працівник» (рішення власника 2026-12-01): прізвище, ім’я, по батькові й пошта → де працюватиме → роль → «Надіслати
 * запрошення»: лист з одноразовим посиланням на 7 днів (2026-12-08). Людина відкриває його, створює пароль — і вона вже в мережі.
 * Пошта вже є в EBox — відмова (акаунт працівника — новий, лише для цієї мережі).
 * Місце роботи (рішення власника 2026-12-03) видно завжди — і коли точка одна: магазин разом зі своїми складами
 * (components/networks/place-picker), роль — будь-яка (у магазині й на складі діє та її частина, що їх стосується — lib/rules
 * workplaceRules), під роллю — «Що зможе» простими словами.
 */
function InviteDialog({ network, open, onOpenChange, onCreated }) {
  const places = placesOf(network)
  const [person, setPerson] = useState(PERSON)
  const [fieldErrors, setFieldErrors] = useState({})
  const [picked, setPicked] = useState(() => new Set())
  const [preset, setPreset] = useState('seller')
  const [roleTouched, setRoleTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rolesOpen, setRolesOpen] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPerson(PERSON)
      setFieldErrors({})
      setPicked(new Set(places.length === 1 ? [places[0].id] : []))
      setPreset(places.some((p) => p.kind === 'stores') ? 'seller' : 'keeper')
      setRoleTouched(false)
      setError('')
    }
  }
  const field = (key) => ({
    value: person[key],
    onChange: (e) => {
      setPerson((p) => ({ ...p, [key]: e.target.value }))
      setFieldErrors((errs) => ({ ...errs, [key]: undefined }))
    },
  })

  const chosen = places.filter((p) => picked.has(p.id))
  // роль — будь-яка для будь-якого місця (раніше магазин разом зі складом мовчки давав «Без доступу»)
  const presets = presetsOf(network)
  const presetValue = presets.some((p) => p.value === preset) ? preset : NONE
  const presetKey = presetValue === NONE ? null : presetValue
  const role = rolesOf(network).find((p) => p.key === presetKey) ?? null
  // вибрали лише склади, а роль ще «Продавець» (її ніхто не міняв) — «Комірник», і навпаки
  const pick = (next) => {
    setPicked(next)
    setError('')
    if (roleTouched) return
    const kinds = new Set(places.filter((p) => next.has(p.id)).map((p) => p.kind))
    if (kinds.size === 1) setPreset(kinds.has('stores') ? 'seller' : 'keeper')
  }

  const link = async () => {
    const parsed = staffInviteSchema.safeParse(person)
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message]).reverse()))
      return
    }
    if (!chosen.length) return setError('Виберіть, де людина працюватиме')
    setBusy(true)
    setError('')
    try {
      const created = await createInvite(network.id, parsed.data, chosen.map((p) => p.id), presetKey)
      onCreated({ ...created, where: chosen.map((p) => p.name).join(', '), preset: presets.find((p) => p.value === presetValue)?.label })
    } catch (err) {
      if (err?.field && err.field in PERSON) setFieldErrors((errs) => ({ ...errs, [err.field]: err.message }))
      else setError(err?.message || 'Не вдалося надіслати запрошення')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Новий працівник</DialogTitle>
          <DialogDescription>Надішлемо працівнику лист із посиланням на 7 днів. Працівник відкриє його, створить пароль — і одразу почне працювати.</DialogDescription>
        </DialogHeader>
        <form
          id="invite-form"
          noValidate
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            link()
          }}
        >
          <div className={PAIR}>
            <FormField id="invite-last" label="Прізвище" error={fieldErrors.lastName}>
              {(fieldProps) => <Input {...fieldProps} {...field('lastName')} autoComplete="off" autoCapitalize="words" maxLength={50} autoFocus />}
            </FormField>
            <FormField id="invite-first" label="Ім’я" error={fieldErrors.firstName}>
              {(fieldProps) => <Input {...fieldProps} {...field('firstName')} autoComplete="off" autoCapitalize="words" maxLength={50} />}
            </FormField>
          </div>
          <FormField id="invite-middle" label="По батькові" optional error={fieldErrors.middleName}>
            {(fieldProps) => <Input {...fieldProps} {...field('middleName')} autoComplete="off" autoCapitalize="words" maxLength={50} />}
          </FormField>
          <FormField id="invite-email" label="Електронна пошта" description="Нею працівник входитиме в EBox" error={fieldErrors.email}>
            {(fieldProps) => (
              <Input {...fieldProps} {...field('email')} type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="name@example.com" />
            )}
          </FormField>
          <PlacePicker network={network} picked={picked} onChange={pick} />
          <FormField id="invite-preset" label="Роль" description={`Далі будь-що можна змінити у «Що бачить і може». Ролі — «${ROLES_TITLE}».`}>
            {(fieldProps) => (
              // у кінці списку — «Налаштування ролей»: те саме вікно ролей, що на сторінці «Працівники» (вибір ролі не змінює)
              <Select
                value={presetValue}
                onValueChange={(value) => {
                  if (value === ROLES_ITEM) return setRolesOpen(true)
                  setPreset(value)
                  setRoleTouched(true)
                }}
              >
                <SelectTrigger {...fieldProps} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                  {network?.access?.isOwner && (
                    <>
                      <SelectSeparator />
                      <SelectItem value={ROLES_ITEM}>
                        <UserCog aria-hidden="true" />
                        {ROLES_TITLE}
                      </SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
            )}
          </FormField>
          <PlaceSummary network={network} picked={picked} role={role} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form="invite-form" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
            Надіслати запрошення
          </Button>
        </DialogFooter>
      </DialogContent>
      {network?.access?.isOwner && <RolesDialog network={network} open={rolesOpen} onOpenChange={setRolesOpen} />}
    </Dialog>
  )
}

const personName = (invite) => [invite?.lastName, invite?.firstName, invite?.middleName].filter(Boolean).join(' ')

/** «Запрошення надіслано» (власник 2026-12-08: варіант B, лише «Готово»; макет inv-sent-b). */
function SentDialog({ sent, onOpenChange }) {
  const invite = sent?.invite
  return (
    <Dialog open={Boolean(sent)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Запрошення надіслано</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3 text-center max-sm:my-auto">
          <span className="flex size-12 items-center justify-center rounded-full bg-gs-100">
            <MailCheck className="size-6" aria-hidden="true" />
          </span>
          <p className="text-sm text-muted-foreground">
            Запрошення для «{personName(invite)}» пішло на <span className="font-medium text-foreground [overflow-wrap:anywhere]">{invite?.email}</span>. Працівник
            відкриє лист, створить пароль — і з’явиться у «Працівниках». Посилання в листі діє 7 днів.
          </p>
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Готово
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Кнопки панелі запрошеного («Працівники», макет inv-panel): «Надіслати лист ще раз» (нове посилання на 7 днів, старе більше не
 * діє; не частіше раз на хвилину) → «Скасувати запрошення». Пошту не налаштовано (розробка) — ще «Показати посилання» (QR).
 */
export function InviteActions({ network, invite, onChanged, onCancelled }) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [link, setLink] = useState(null)
  // посилання показуємо лише коли пошту не налаштовано (аудит безпеки 2026-12-09, власник: «только приглашение на почту оставить»);
  // лист не пішов — «Надіслати лист ще раз»
  const failed = invite.mail === 'off'
  const run = async (kind, fn) => {
    setBusy(kind)
    setError('')
    setNote('')
    try {
      await fn()
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    } finally {
      setBusy('')
    }
  }
  const resend = () =>
    run('resend', async () => {
      const result = await resendInvite(network.id, invite.id)
      if (result.mail === 'off') setLink({ ...result, where: '', mail: 'off' })
      else setNote('Надіслали новий лист. Попереднє посилання більше не діє.')
      onChanged?.()
    })
  const show = () =>
    run('show', async () => {
      const result = await resendInvite(network.id, invite.id, true)
      setLink({ ...result, where: '', mail: 'off' })
      onChanged?.()
    })
  const cancel = () =>
    run('cancel', async () => {
      await cancelInvite(network.id, invite.id)
      onCancelled?.()
    })
  return (
    <div className="flex w-full flex-col gap-3">
      {(note || error) && (
        <p role={error ? 'alert' : 'status'} className={cn('text-sm', error ? 'text-destructive' : 'text-muted-foreground')}>
          {error || note}
        </p>
      )}
      <Button type="button" variant="secondary" className="w-full" disabled={Boolean(busy)} onClick={resend}>
        {busy === 'resend' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
        Надіслати лист ще раз
      </Button>
      {failed && (
        <Button type="button" variant="secondary" className="w-full" disabled={Boolean(busy)} onClick={show}>
          {busy === 'show' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          Показати посилання
        </Button>
      )}
      <Button type="button" variant="danger" className="w-full" disabled={Boolean(busy)} onClick={cancel}>
        {busy === 'cancel' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />}
        Скасувати запрошення
      </Button>
      <LinkDialog network={network} link={link} onOpenChange={(value) => !value && setLink(null)} onCancelled={onCancelled} />
    </div>
  )
}

/**
 * «Посилання для працівника» — запасний шлях, коли лист не пішов (пошта не працює): QR-код → поле з посиланням + «Скопіювати» /
 * «Надіслати» → «Діє до …, лише один раз» → «Скасувати посилання».
 */
function LinkDialog({ network, link, onOpenChange, onCancelled }) {
  const [copied, setCopied] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const url = link ? inviteUrl(link.token) : ''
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
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const share = () => navigator.share({ title: 'Запрошення в EBox', url }).catch(() => {})
  const cancel = async () => {
    setCancelling(true)
    try {
      await cancelInvite(network.id, link.invite.id)
      onCancelled?.()
      onOpenChange(false)
    } finally {
      setCancelling(false)
    }
  }
  return (
    <Dialog open={Boolean(link)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Посилання для працівника</DialogTitle>
          <DialogDescription>
            {link
              ? `${link.mail === 'off' ? 'Лист зараз не надіслати — передайте посилання самі. ' : ''}${[personName(link.invite), link.where, link.preset].filter(Boolean).join(' · ')}. Надішліть у Viber чи Telegram або дайте відсканувати QR-код камерою телефона. Працівник створить пароль; посилання діє один раз, до ${dateTime.format(new Date(link.invite.expiresAt))}.`
              : ''}
          </DialogDescription>
        </DialogHeader>
        {/* QR — на білому тлі в будь-якій темі (так його читає камера) */}
        <div className="mx-auto size-48 rounded-xl bg-white p-2 [&_svg]:size-full" aria-label="QR-код посилання" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
        {/* посилання — поле лише для читання, «Копіювати» / «Надіслати» — у полі (як «Код для роботи» в профілі) */}
        <AddonField>
          <AddonInput readOnly value={url} className="font-mono" onFocus={(e) => e.target.select()} aria-label="Посилання" />
          <AddonButton onClick={canShare ? share : copy} aria-label={canShare ? 'Надіслати посилання' : copied ? 'Скопійовано' : 'Копіювати посилання'}>
            {canShare ? <Share2 aria-hidden="true" /> : copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span className="max-sm:hidden">{canShare ? 'Надіслати' : copied ? 'Скопійовано' : 'Копіювати'}</span>
          </AddonButton>
        </AddonField>
        <DialogFooter className="sm:justify-start">
          <Button type="button" variant="danger" disabled={cancelling} onClick={cancel}>
            <X aria-hidden="true" />
            Скасувати посилання
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Дії з людиною в мережі (кнопка «⋯» у панелі): відповісти на запит «дозвольте працювати», дозволити працювати сьогодні /
 * скасувати дозвіл, призупинити / відновити, звільнити (акаунт працівника цієї мережі видаляється; старий — лише прибирається з мережі).
 */
export function StaffActions({ network, person, request = null }) {
  const [firing, setFiring] = useState(false)
  // відкриті фіскальні зміни, які підписує ключ цієї людини (signerId 'userId|код') — сервер закриє їх перед звільненням
  const shifts = useShifts()
  const signedShifts = Object.values(shifts ?? {}).filter((s) => s?.networkId === network.id && s.fiscal && !s.closedAt && String(s.signerId ?? '').startsWith(`${person.id}|`))
  const [error, setError] = useState('')
  const name = formatShortName(person)
  const paused = Boolean(network.staffAccess?.[person.id]?.paused)
  const allowedUntil = network.staffAccess?.[person.id]?.allowUntil
  const allowed = allowedUntil && new Date(allowedUntil) > new Date()
  const run = async (fn) => {
    setError('')
    try {
      await fn()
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Дії: ${name}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-64">
          {/* запит «дозвольте працювати» — першими: «Дозволити» (неробочий час — до кінця дня; призупинено — відновити) / «Відхилити» */}
          {request && (
            <>
              <DropdownMenuItem onSelect={() => run(() => answerAccessRequest(network.id, person.id, true))}>
                <Check aria-hidden="true" />
                {request.kind === 'paused' ? 'Дозволити: відновити роботу' : 'Дозволити: працювати сьогодні'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => run(() => answerAccessRequest(network.id, person.id, false))}>
                <X aria-hidden="true" />
                Відхилити запит
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {network.access?.isOwner && memberHasHours(network, person.id) && (
            <DropdownMenuItem onSelect={() => run(() => allowStaffNow(network.id, person.id, allowed ? null : endOfDay()))}>
              <Clock aria-hidden="true" />
              {allowed ? 'Скасувати дозвіл поза робочим часом' : 'Дозволити працювати сьогодні'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => run(() => setMemberStatus(network.id, person.id, paused ? 'active' : 'paused'))}>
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
      {error && (
        <span className="sr-only" role="alert">
          {error}
        </span>
      )}
      <ConfirmDialog
        open={firing}
        onOpenChange={setFiring}
        title={`Звільнити ${name}?`}
        description={
          (person.staffOf === network.id
            ? `Акаунт ${name} буде видалено: увійти в EBox більше не вийде. Ім’я в чеках і журналі лишається. Повернути — новим посиланням.`
            : `${name} більше не бачитиме цієї мережі. Ім’я в чеках і журналі лишається. Повернути — новим посиланням.`) +
          (signedShifts.length === 1
            ? ` Відкриту зміну на касі «${signedShifts[0].kasaName ?? 'Каса'}» EBox спершу закриє з Z-звітом.`
            : signedShifts.length > 1
              ? ` Відкриті зміни на касах ${signedShifts.map((s) => `«${s.kasaName ?? 'Каса'}»`).join(', ')} EBox спершу закриє з Z-звітами.`
              : '')
        }
        confirmLabel="Звільнити"
        onConfirm={() => setMemberStatus(network.id, person.id, 'fired')}
      />
    </>
  )
}
