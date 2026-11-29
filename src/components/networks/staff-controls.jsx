import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Clock, Copy, Loader2, MoreHorizontal, Pause, Play, Share2, UserMinus, UserPlus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { answerAccessRequest, cancelInvite, createInvite, inviteUrl, setMemberStatus } from '@/lib/members'
import { allowStaffNow, memberHoursOf, soloOf } from '@/lib/networks'
import { RULE_PRESETS } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const NONE = 'none'
const PRESETS = [...RULE_PRESETS.map((p) => ({ value: p.key, label: p.label, kinds: p.kinds })), { value: NONE, label: 'Без доступу', kinds: ['stores', 'warehouses'] }]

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

/** «Запросити працівника»: точки (магазин мережі з однією точкою — сам) → набір правил → «Створити посилання». */
function InviteDialog({ network, open, onOpenChange, onCreated }) {
  const solo = soloOf(network)
  const places = [...network.stores.map((s) => ({ ...s, kind: 'stores' })), ...network.warehouses.map((w) => ({ ...w, kind: 'warehouses' }))]
  const [picked, setPicked] = useState(() => new Set())
  const [preset, setPreset] = useState('seller')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPicked(new Set(solo ? [solo.item.id] : places.length === 1 ? [places[0].id] : []))
      setPreset(places.some((p) => p.kind === 'stores') ? 'seller' : 'keeper')
      setError('')
    }
  }
  const chosen = places.filter((p) => picked.has(p.id))
  const kinds = new Set(chosen.map((p) => p.kind))
  const presets = PRESETS.filter((p) => !chosen.length || [...kinds].every((k) => p.kinds.includes(k)))
  const presetValue = presets.some((p) => p.value === preset) ? preset : NONE
  const toggle = (id) =>
    setPicked((set) => {
      const next = new Set(set)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const submit = async () => {
    if (!chosen.length) return setError('Виберіть, де людина працюватиме')
    setBusy(true)
    setError('')
    try {
      const created = await createInvite(network.id, chosen.map((p) => p.id), presetValue === NONE ? null : presetValue)
      onCreated({ ...created, where: chosen.map((p) => p.name).join(', '), preset: PRESETS.find((p) => p.value === presetValue)?.label })
    } catch (err) {
      setError(err?.message || 'Не вдалося створити посилання')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Запросити працівника</DialogTitle>
          <DialogDescription>Людина відкриє посилання, зареєструється чи увійде — і одразу працюватиме тут. Її акаунт лишається її власним.</DialogDescription>
        </DialogHeader>
        {!solo && places.length > 1 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">Де працюватиме</legend>
            {places.map((p) => (
              <label key={p.id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-gs-a100">
                <input type="checkbox" className="size-4 accent-[var(--gs-accent)]" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                <span className="text-xs text-muted-foreground">{p.kind === 'stores' ? 'магазин' : 'склад'}</span>
              </label>
            ))}
          </fieldset>
        )}
        <FormField id="invite-preset" label="Що зможе" description="Далі будь-що можна змінити у «Що бачить і може».">
          {(fieldProps) => (
            <Select value={presetValue} onValueChange={setPreset}>
              <SelectTrigger {...fieldProps} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {presets.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={submit}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Створити посилання
          </Button>
        </DialogFooter>
      </DialogContent>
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
        <div className="flex gap-3">
          <Input readOnly value={url} className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} aria-label="Посилання" />
          <Button type="button" variant="secondary" className="shrink-0" onClick={canShare ? share : copy}>
            {canShare ? <Share2 aria-hidden="true" /> : copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {canShare ? 'Надіслати' : copied ? 'Скопійовано' : 'Скопіювати'}
          </Button>
        </div>
        <DialogFooter className="sm:justify-start">
          <Button type="button" variant="ghost" disabled={cancelling} onClick={cancel}>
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
