import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Clock, Copy, Loader2, MoreHorizontal, Pause, Play, Share2, UserCog, UserMinus, UserPlus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ROLES_TITLE, RolesDialog } from '@/components/networks/roles-dialog'
import { addByJoinCode, answerAccessRequest, cancelInvite, checkJoinCode, createInvite, inviteUrl, setMemberStatus } from '@/lib/members'
import { showNotice } from '@/lib/notices'
import { allowStaffNow, canNetwork, memberHoursOf, soloOf } from '@/lib/networks'
import { rolesOf } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const NONE = 'none'
const ROLES_ITEM = '__roles' // пункт списку «Налаштування ролей» (не роль)
// ролі мережі (базові й свої, «Керувати ролями») → «Без доступу» — правила потім
const presetsOf = (network) => [...rolesOf(network).map((p) => ({ value: p.key, label: p.label, kinds: p.kinds })), { value: NONE, label: 'Без доступу', kinds: ['stores', 'warehouses'] }]

/**
 * Кнопка сторінки «Працівники» (власник і довірені; рішення власника 2026-11-29): «Запросити» → у які точки й з якими
 * правилами («Продавець»… або «Без доступу» — правила потім) → одноразове посилання й QR-код (72 год). Людина відкриває його,
 * реєструється чи входить — і її одразу додано (server/members.js). Акаунт людини лишається її власним.
 */
export function InviteButton({ network }) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState(null) // { token, invite, where }
  return (
    <>
      <Button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <UserPlus aria-hidden="true" />
        Запросити
      </Button>
      <InviteDialog
        network={network}
        open={open}
        onOpenChange={setOpen}
        onCreated={(created) => {
          setOpen(false)
          setLink(created)
        }}
      />
      <LinkDialog network={network} link={link} onOpenChange={(value) => !value && setLink(null)} />
    </>
  )
}

/**
 * «Запросити працівника» (рішення власника 2026-11-29): спершу «Код працівника» (з профілю людини — одразу видно, хто це) → де працюватиме
 * (мережа з однією точкою — сама) → роль → «Додати»: людину додано одразу. Акаунта ще немає — ліворуч «Створити посилання»
 * (одноразове посилання й QR на 72 год, як раніше).
 */
function InviteDialog({ network, open, onOpenChange, onCreated }) {
  const solo = soloOf(network)
  const places = [...network.stores.map((s) => ({ ...s, kind: 'stores' })), ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' }))]
  const [code, setCode] = useState('')
  const [who, setWho] = useState(null) // { code, name, already } — для якого коду
  const [checking, setChecking] = useState(false)
  const [codeError, setCodeError] = useState('')
  const [picked, setPicked] = useState(() => new Set())
  const [preset, setPreset] = useState('seller')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [rolesOpen, setRolesOpen] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setCode('')
      setWho(null)
      setCodeError('')
      setPicked(new Set(solo ? [solo.item.id] : places.length === 1 ? [places[0].id] : []))
      setPreset(places.some((p) => p.kind === 'stores') ? 'seller' : 'keeper')
      setError('')
    }
  }
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
  // вписали 6 знаків — хто це (сервер; після 5 помилок — пауза)
  useEffect(() => {
    if (!open || clean.length !== 6 || who?.code === clean) {
      setChecking(false)
      return
    }
    let alive = true
    setChecking(true)
    setCodeError('')
    checkJoinCode(network.id, clean)
      .then((found) => alive && setWho({ code: clean, ...found }))
      .catch((err) => alive && setCodeError(err?.message || 'Не вдалося перевірити код'))
      .finally(() => alive && setChecking(false))
    return () => {
      alive = false
    }
  }, [open, clean, who, network.id])
  const person = who?.code === clean ? who : null

  const chosen = places.filter((p) => picked.has(p.id))
  const kinds = new Set(chosen.map((p) => p.kind))
  const all = presetsOf(network)
  const presets = all.filter((p) => !chosen.length || [...kinds].every((k) => p.kinds.includes(k)))
  const presetValue = presets.some((p) => p.value === preset) ? preset : NONE
  const presetKey = presetValue === NONE ? null : presetValue
  const toggle = (id) =>
    setPicked((set) => {
      const next = new Set(set)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const add = async () => {
    if (!person) return setCodeError(clean.length === 6 ? codeError || 'Зачекайте, перевіряємо код' : 'Впишіть код із профілю людини — 6 знаків')
    if (person.already) return setCodeError('Ця людина вже працює у вас')
    if (!chosen.length) return setError('Виберіть, де людина працюватиме')
    setBusy('add')
    setError('')
    try {
      const added = await addByJoinCode(network.id, clean, chosen.map((p) => p.id), presetKey)
      onOpenChange(false)
      showNotice({ title: `${added.name} — у «Працівниках»`, text: `${chosen.map((p) => p.name).join(', ')} · ${all.find((p) => p.value === presetValue)?.label}` })
    } catch (err) {
      setError(err?.message || 'Не вдалося додати')
    } finally {
      setBusy('')
    }
  }

  const link = async () => {
    if (!chosen.length) return setError('Виберіть, де людина працюватиме')
    setBusy('link')
    setError('')
    try {
      const created = await createInvite(network.id, chosen.map((p) => p.id), presetKey)
      onCreated({ ...created, where: chosen.map((p) => p.name).join(', '), preset: all.find((p) => p.value === presetValue)?.label })
    } catch (err) {
      setError(err?.message || 'Не вдалося створити посилання')
    } finally {
      setBusy('')
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Запросити працівника</DialogTitle>
          <DialogDescription>Код людина бере у своєму профілі. Акаунта ще немає — створіть посилання.</DialogDescription>
        </DialogHeader>
        <form
          id="invite-form"
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <FormField id="invite-code" label="Код працівника" error={codeError}>
            {(fieldProps) => (
              <div className="flex flex-col gap-2">
                <Input
                  {...fieldProps}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase().slice(0, 9))
                    setCodeError('')
                  }}
                  placeholder="Наприклад: K7M-4QX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  className="font-medium tracking-widest uppercase"
                />
                {checking && (
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    Перевіряємо код…
                  </span>
                )}
                {person && !checking && (
                  <span role="status" className={cn('flex items-center gap-2 text-sm', person.already ? 'text-muted-foreground' : 'text-foreground')}>
                    <Check className="size-4 text-gs-accent" aria-hidden="true" />
                    {person.name}
                    {person.already && ' — уже працює у вас'}
                  </span>
                )}
              </div>
            )}
          </FormField>
          {!solo && places.length > 1 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">Де працюватиме</legend>
              {places.map((p) => (
                <label key={p.id} className="flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-gs-a100">
                  <input type="checkbox" className="size-4 accent-[var(--gs-accent)]" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                  <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                  <span className="text-xs text-muted-foreground">{p.kind === 'stores' ? 'магазин' : 'склад'}</span>
                </label>
              ))}
            </fieldset>
          )}
          <FormField id="invite-preset" label="Роль" description="Далі будь-що можна змінити у «Що бачить і може». Ролі — «Керувати ролями».">
            {(fieldProps) => (
              // у кінці списку — «Налаштування ролей»: те саме вікно ролей, що на сторінці «Працівники» (вибір ролі не змінює)
              <Select value={presetValue} onValueChange={(value) => (value === ROLES_ITEM ? setRolesOpen(true) : setPreset(value))}>
                <SelectTrigger {...fieldProps} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                  {canNetwork(network, 'members') && (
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
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        <DialogFooter split>
          <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={link}>
            {busy === 'link' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Share2 aria-hidden="true" />}
            Створити посилання
          </Button>
          <Button type="submit" form="invite-form" disabled={Boolean(busy) || !person || person.already}>
            {busy === 'add' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
            Додати
          </Button>
        </DialogFooter>
      </DialogContent>
      <RolesDialog network={network} open={rolesOpen} onOpenChange={setRolesOpen} />
    </Dialog>
  )
}

/** «Посилання для працівника»: QR-код → поле з посиланням + «Скопіювати» / «Надіслати» → «Діє до …, лише один раз» → «Скасувати посилання». */
function LinkDialog({ network, link, onOpenChange }) {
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
              ? `${link.where}${link.preset ? ` · ${link.preset}` : ''}. Надішліть у Viber чи Telegram або дайте відсканувати QR-код камерою телефона. Відкрити можна один раз, до ${dateTime.format(new Date(link.invite.expiresAt))}.`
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
 * скасувати дозвіл, призупинити / відновити, звільнити (лише з цієї мережі; акаунт лишається; її ФОП мережі відключається).
 */
export function StaffActions({ network, person, request = null }) {
  const [firing, setFiring] = useState(false)
  const [error, setError] = useState('')
  const name = formatShortName(person)
  const paused = Boolean(network.staffAccess?.[person.id]?.paused)
  const allowedUntil = network.staffAccess?.[person.id]?.allowUntil
  const allowed = allowedUntil && new Date(allowedUntil) > new Date()
  const isFop = (network.fops ?? []).some((f) => f.userId === person.id)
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
          {memberHoursOf(network, person.id).days && (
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
        description={`${name} більше не бачитиме цієї мережі. Акаунт людини лишається її власним, ім’я в чеках і звітах — теж.${isFop ? ' Її ФОП мережі відключиться: її магазини перейдуть на «Касу без ПРРО».' : ''} Повернути — новим посиланням.`}
        confirmLabel="Звільнити"
        onConfirm={() => setMemberStatus(network.id, person.id, 'fired')}
      />
    </>
  )
}
