import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, BadgeCheck, Clock, KeyRound, Loader2, Plus, RefreshCw, Store, Unplug, UserRound } from 'lucide-react'

import { ConfirmDialog } from '@/components/networks/cash-registers'
import { ListBox, ListRow } from '@/components/list-box'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useNetworks } from '@/hooks/use-networks'
import { fopIdOf, fopLabel, fopsOf } from '@/lib/fop-core'
import { formatUah } from '@/lib/currencies'
import { addFop, answerFop, fopCandidates, fopLimit, GROUP_LABELS, LIMIT_WARN, loadFopTax, pendingFopRequests, removeFop, setFopGroup, syncFop } from '@/lib/fops'
import { getNetworkPeople } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { prroOf } from '@/lib/prro'
import { peoplePath, settingsPath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })
const CASH_FORMS = ['каса', 'каси', 'кас']

/** Магазини, ГО яких належить цьому ФОП. */
function storesOfFop(network, fopId) {
  const units = (prroOf(network)?.units ?? []).filter((u) => fopIdOf(u) === fopId && u.storeId)
  return network.stores.filter((s) => units.some((u) => u.storeId === s.id))
}

function registersOfFop(network, fopId) {
  return (prroOf(network)?.units ?? []).filter((u) => fopIdOf(u) === fopId).flatMap((u) => u.registrars.filter((r) => !r.closed)).length
}

/** Стан ФОП одним рядком і тон. */
function fopState(network, fop) {
  if (fop.own) {
    if (!fop.syncedAt) return { text: 'Каси ще не отримано з податкової', tone: 'muted' }
    return { text: `Ваш ключ КЕП · оновлено ${dateFormat.format(new Date(fop.syncedAt))}`, tone: 'ok' }
  }
  if (!fop.consentAt) return { text: 'Чекає на згоду в акаунті цієї людини', tone: 'wait' }
  if (!fop.syncedAt) return { text: 'Кас немає: ключ КЕП видалено чи ДПС не відповіла — «Оновити з ДПС»', tone: 'warn' }
  return { text: `Каси з ДПС · оновлено ${dateFormat.format(new Date(fop.syncedAt))}`, tone: 'ok' }
}

const TONE = { ok: 'text-emerald-600 dark:text-emerald-400', wait: 'text-muted-foreground', warn: 'text-amber-600 dark:text-amber-400', muted: 'text-muted-foreground' }

/**
 * «ФОП мережі» (лише власник; рішення власника 2026-11-29): хто продає в магазинах мережі. Власник — головний: підключає ФОП
 * людини зі своєї мережі (напр. сестри, щоб не перевищувати ліміти), сам вибирає її магазини й каси («Каси й термінали») і права
 * («Працівники»). Від людини — ключ КЕП у її акаунті й одна згода. Товари, залишки й покупці — спільні.
 */
export function NetworkFopsTab({ network }) {
  const [adding, setAdding] = useState(false)
  const fops = fopsOf(network)
  const noFop = network.stores.filter((s) => !(prroOf(network)?.units ?? []).some((u) => u.storeId === s.id))

  return (
    <div className="flex flex-col gap-3">
      <ListBox aria-label="ФОП мережі">
        {fops.map((fop) => (
          <FopRow key={fop.id} network={network} fop={fop} />
        ))}
      </ListBox>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => setAdding(true)} aria-haspopup="dialog">
          <Plus aria-hidden="true" />
          Додати ФОП
        </Button>
        <Button asChild variant="ghost">
          <Link to={settingsPath(network.id, 'cash')}>Магазини й каси</Link>
        </Button>
      </div>
      {noFop.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Без ФОП: {noFop.map((s) => `«${s.name}»`).join(', ')} — продають на «Касі без ПРРО» (чеки нефіскальні). ФОП магазину вибирають у «Касах і терміналах»: це
          господарська одиниця потрібного ФОП.
        </p>
      )}
      <AddFopDialog network={network} open={adding} onOpenChange={setAdding} />
    </div>
  )
}

function FopRow({ network, fop }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const state = fopState(network, fop)
  const stores = storesOfFop(network, fop.id)
  const registers = registersOfFop(network, fop.id)

  const run = async (what, fn) => {
    setBusy(what)
    setError('')
    try {
      const result = await fn()
      if (result?.warning) setError(result.warning)
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    } finally {
      setBusy('')
    }
  }

  return (
    <ListRow
      icon={fop.own ? BadgeCheck : fop.consentAt ? UserRound : Clock}
      iconTone={fop.own ? 'primary' : 'default'}
      title={`${fopLabel(fop)}${fop.own ? ' · ваш' : ''}`}
      description={
        <span className="flex flex-col gap-1">
          {fop.taxId && <span>РНОКПП {fop.taxId}</span>}
          <span className={TONE[state.tone]}>{state.text}</span>
        </span>
      }
    >
      {(fop.own || fop.consentAt) && <FopIncome network={network} fop={fop} />}
      <div className="flex flex-wrap items-center gap-2 pl-8 text-xs text-muted-foreground max-sm:pl-0">
        <Store className="size-3.5" aria-hidden="true" />
        {stores.length ? stores.map((s) => <span key={s.id} className="rounded-full bg-gs-a100 px-2 py-0.5 text-foreground">{s.name}</span>) : <span>Магазинів ще немає</span>}
        {registers > 0 && <span>· {plural(registers, CASH_FORMS)} з ДПС</span>}
      </div>
      {!fop.own && (
        <div className="flex flex-wrap gap-2 pl-8 max-sm:pl-0">
          {fop.consentAt && (
            <Button type="button" variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => run('sync', () => syncFop(network.id, fop.id))}>
              {busy === 'sync' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              {busy === 'sync' ? 'Отримуємо…' : 'Оновити з ДПС'}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => setConfirm(true)}>
            <Unplug aria-hidden="true" />
            {fop.consentAt ? 'Відключити' : 'Скасувати запит'}
          </Button>
        </div>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Відключити ${fopLabel(fop)}?`}
        description={
          stores.length
            ? `Магазини ${stores.map((s) => `«${s.name}»`).join(', ')} продаватимуть на «Касі без ПРРО», поки ви не виберете їм інший ФОП. Чеки, що вже пробиті, лишаються за цим ФОП.`
            : 'ФОП зникне з мережі. Людина лишається працівником.'
        }
        confirmLabel="Відключити"
        onConfirm={() => removeFop(network.id, fop.id)}
      />
    </ListRow>
  )
}

const HOUR = 3600000
const AUTO = 'auto'
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Днів до ліміту за середнім доходом останніх 30 днів (Z-звіти ДПС); null — продажів не було чи ліміт уже позаду. */
function daysToLimit(reply, left) {
  if (!reply || !(left > 0)) return null
  const from = ymd(new Date(Date.now() - 30 * 86400000))
  const recent = (reply.zreps ?? []).filter((z) => z.date >= from).reduce((a, z) => a + z.realiz - z.ret, 0)
  const perDay = recent / 30
  return perDay > 0 ? Math.max(1, Math.round(left / perDay)) : null
}

/**
 * Дохід ФОП з 1 січня (Z-звіти УСІХ його ПРРО з ДПС — ключем самого ФОП) проти ліміту групи (група — з кабінету ДПС,
 * власник може вибрати вручну). З 80 % — помаранчевим із прогнозом днів; понад ліміт — червоним. Підсумок зберігає сервер
 * (network.fopTax), тож на «Головній» видно попередження без запиту до ДПС; тут — оновлюємо, якщо старше години.
 */
function FopIncome({ network, fop }) {
  const year = new Date().getFullYear()
  const info = fopLimit(network, fop.id, year)
  const [reply, setReply] = useState(null)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [cardError, setCardError] = useState('')
  const started = useRef(false)

  const load = async (refresh) => {
    setLoading(true)
    setError('')
    setProgress(null)
    try {
      const r = await loadFopTax(network.id, fop.id, { year, refresh, onProgress: setProgress })
      setReply(r)
      setCardError(r.cardError ?? '')
    } catch (err) {
      setError(err?.message || 'Не вдалося отримати дохід з ДПС')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    if (!info?.at || Date.now() - new Date(info.at).getTime() > HOUR) load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickGroup = async (value) => {
    setError('')
    try {
      await setFopGroup(network.id, fop.id, value === AUTO ? null : value)
    } catch (err) {
      setError(err?.message || 'Не вдалося змінити групу')
    }
  }

  const income = info?.income ?? reply?.total ?? null
  const share = info?.share
  const tone = share == null ? 'normal' : share >= 1 ? 'over' : share >= LIMIT_WARN ? 'warn' : 'normal'
  const days = tone === 'warn' ? daysToLimit(reply, info.left) : null
  const groupText = info?.group ? `${GROUP_LABELS[info.group]} · ${info.manual ? 'вибрано вручну' : 'з кабінету ДПС'}` : 'Групу не знайдено в кабінеті ДПС'

  return (
    <div className="ml-8 flex flex-col gap-2 rounded-md bg-gs-a100 p-3 max-sm:ml-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm">
          Дохід з 1 січня <span className="font-semibold tabular-nums">{income != null ? formatUah(income) : loading ? '…' : '—'}</span>
          {info?.limit != null && <span className="text-muted-foreground"> з {formatUah(info.limit)}</span>}
        </span>
        {share != null && (
          <span className={cn('text-sm font-semibold tabular-nums', tone === 'over' ? 'text-destructive' : tone === 'warn' ? 'text-gs-accent' : 'text-muted-foreground')}>
            {Math.round(share * 100)}%
          </span>
        )}
      </div>
      {info?.limit != null && (
        <div
          role="progressbar"
          aria-label={`Ліміт: ${GROUP_LABELS[info.group]}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, Math.round((share ?? 0) * 100))}
          className="relative h-2 overflow-hidden rounded-full bg-gs-a200"
        >
          <div
            className={cn('h-full rounded-full transition-[width]', tone === 'over' ? 'bg-destructive' : tone === 'warn' ? 'bg-gs-accent' : 'bg-foreground/60')}
            style={{ width: `${Math.min(100, (share ?? 0) * 100)}%` }}
          />
          <div aria-hidden="true" className="absolute inset-y-0 w-px bg-background" style={{ left: `${LIMIT_WARN * 100}%` }} />
        </div>
      )}
      {tone === 'warn' && (
        <p className="text-sm text-gs-accent">
          До ліміту лишилось {formatUah(info.left)}
          {days != null && ` — за нинішніх продажів це ~${plural(days, ['день', 'дні', 'днів'])}`}. Перенесіть частину магазинів на інший ФОП чи підключіть ще один.
        </p>
      )}
      {tone === 'over' && (
        <p className="text-sm text-destructive">
          Ліміт перевищено на {formatUah(-info.left)}. Перевищення оподатковується за ставкою 15 %, а з наступного кварталу треба перейти на іншу групу — порадьтеся з
          бухгалтером.
        </p>
      )}
      {info?.group === 'general' && <p className="text-xs text-muted-foreground">На загальній системі ліміту доходу немає.</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <span>{groupText}</span>
        <Select value={info?.manual ? info.group : AUTO} onValueChange={pickGroup}>
          <SelectTrigger aria-label={`Група: ${fopLabel(fop)}`} className="h-7 w-auto gap-1 px-2 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO}>Як у кабінеті ДПС</SelectItem>
            {Object.entries(GROUP_LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="flex-1" />
        {loading ? (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {progress?.shifts ? `Читаємо Z-звіти з ДПС: ${progress.read} з ${progress.shifts}` : 'Читаємо Z-звіти з ДПС…'}
          </span>
        ) : (
          <>
            {info?.at && <span>За Z-звітами ДПС · {dateFormat.format(new Date(info.at))}</span>}
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => load(true)}>
              <RefreshCw aria-hidden="true" />
              Оновити
            </Button>
          </>
        )}
      </div>
      {cardError && !loading && <p className="text-xs text-muted-foreground">Групу з кабінету ДПС не оновлено: {cardError}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * «Додати ФОП»: людина з «Працівників», у якої в акаунті є ключ КЕП. Вона отримає запит і один раз натисне «Дозволити»;
 * далі все налаштовує власник.
 */
function AddFopDialog({ network, open, onOpenChange }) {
  const [people, setPeople] = useState(null)
  const [picked, setPicked] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const groupId = useId()
  const { members } = getNetworkPeople(network)

  useEffect(() => {
    if (!open) return
    let alive = true
    setPeople(null)
    setPicked(null)
    setError('')
    fopCandidates(network.id)
      .then((list) => alive && setPeople(list))
      .catch((err) => alive && (setPeople([]), setError(err?.message || 'Не вдалося завантажити людей мережі')))
    return () => {
      alive = false
    }
  }, [open, network.id])

  const nameOf = (userId) => {
    const m = members.find((x) => x.id === userId)
    return m ? formatShortName(m) : 'Працівник'
  }

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await addFop(network.id, picked)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося підключити ФОП')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Додати ФОП</DialogTitle>
          <DialogDescription>
            ФОП людини з вашої мережі, напр. щоб не перевищувати ліміт. Вона один раз натисне «Дозволити» у своєму акаунті, далі все налаштовуєте ви: магазини,
            каси й права.
          </DialogDescription>
        </DialogHeader>
        {people === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Завантажуємо людей мережі…
          </p>
        ) : people.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">У мережі немає людей, яких можна підключити. Спершу додайте людину в «Працівники», а вона завантажить свій ключ КЕП.</p>
            <Button asChild variant="secondary">
              <Link to={peoplePath(network.id)} onClick={() => onOpenChange(false)}>
                Працівники
              </Link>
            </Button>
          </div>
        ) : (
          <div role="radiogroup" aria-labelledby={groupId} className="flex flex-col gap-1">
            <span id={groupId} className="text-sm font-medium">
              Чий ФОП
            </span>
            {people.map((p) => (
              <button
                key={p.userId}
                type="button"
                role="radio"
                aria-checked={picked === p.userId}
                disabled={!p.hasKey}
                onClick={() => setPicked(p.userId)}
                className={cn(
                  'flex min-h-14 w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors outline-none focus-visible:bg-gs-a100',
                  picked === p.userId ? 'bg-gs-a200' : 'hover:bg-gs-a100',
                  !p.hasKey && 'cursor-default opacity-60 hover:bg-transparent'
                )}
              >
                <span aria-hidden="true" className={cn('size-4 shrink-0 rounded-full', picked === p.userId ? 'border-[5px] border-primary' : 'border-[1.5px] border-muted-foreground')} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium">{nameOf(p.userId)}</span>
                  <span className="text-xs text-muted-foreground">
                    {p.hasKey ? [p.name, p.taxId && `РНОКПП ${p.taxId}`].filter(Boolean).join(' · ') : (
                      <span className="inline-flex items-center gap-1">
                        <KeyRound className="size-3" aria-hidden="true" />
                        Ще не завантажив(ла) ключ КЕП у своєму акаунті
                      </span>
                    )}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button type="button" disabled={!picked || busy} onClick={submit}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Підключити
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Запит «підключити ваш ФОП» у людини, яку додав власник (будь-яка сторінка після входу): «Дозволити» — один раз, далі
 * власник керує її ФОП у мережі сам. «Пізніше» — запит лишається (ключ КЕП-вкладка показує його теж).
 */
export function FopRequestPrompt() {
  const networks = useNetworks()
  const pending = pendingFopRequests(networks)
  const [later, setLater] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = pending.find((p) => !later.has(p.fop.id))
  if (!current) return null
  const { network, fop } = current
  const { owner } = getNetworkPeople(network)

  const answer = async (allow) => {
    setBusy(true)
    setError('')
    try {
      const result = await answerFop(network.id, fop.id, allow)
      if (result?.warning) setError(`Згоду збережено. ${result.warning}`)
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && setLater((s) => new Set(s).add(fop.id))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Підключити ваш ФОП до мережі «{network.name}»?</DialogTitle>
          <DialogDescription>
            {owner ? formatShortName(owner) : 'Власник мережі'} хоче, щоб ваш {fopLabel(fop)} продавав у магазинах мережі. Власник сам налаштовуватиме ваші магазини, каси й
            права, а EBox підписуватиме вашим ключем КЕП запити до податкової (каси, касири, ваш дохід і група — щоб власник бачив ліміт) і чеки у ваших магазинах. Відключити можна будь-коли.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => answer(false)}>
            Відмовитись
          </Button>
          <Button type="button" disabled={busy} onClick={() => answer(true)}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Дозволити
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
