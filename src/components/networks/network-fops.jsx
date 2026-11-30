import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, BadgeCheck, Clock, KeyRound, Loader2, Plus, RefreshCw, Store, Unplug, UserRound } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { IconBox } from '@/components/list-box'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { fopIdOf, fopLabel, fopsOf } from '@/lib/fop-core'
import { formatUah } from '@/lib/currencies'
import { addFop, fopCandidates, fopLimit, GROUP_LABELS, LIMIT_WARN, loadFopTax, removeFop, storesOfFop, syncFop } from '@/lib/fops'
import { getNetworkPeople } from '@/lib/networks'
import { plural, CASH_FORMS } from '@/lib/plural'
import { prroOf } from '@/lib/prro'
import { peoplePath, settingsPath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { getAuthSnapshot } from '@/lib/auth'
import { dateTimeShort as dateFormat } from '@/lib/format'


function registersOfFop(network, fopId) {
  return (prroOf(network)?.units ?? []).filter((u) => fopIdOf(u) === fopId).flatMap((u) => u.registrars.filter((r) => !r.closed)).length
}

/** Стан ФОП одним рядком і тон. */
function fopState(network, fop) {
  if (fop.own) {
    if (!fop.syncedAt) return { text: 'Каси ще не отримано з податкової', tone: 'muted' }
    return { text: `Ключ КЕП власника · оновлено ${dateFormat.format(new Date(fop.syncedAt))}`, tone: 'ok' }
  }
  if (!fop.consentAt) return { text: 'Чекає на згоду в акаунті цієї людини', tone: 'wait' }
  if (!fop.syncedAt) return { text: 'Кас немає: ключ КЕП видалено чи ДПС не відповіла — «Оновити з ДПС»', tone: 'warn' }
  return { text: `Каси з ДПС · оновлено ${dateFormat.format(new Date(fop.syncedAt))}`, tone: 'ok' }
}

const TONE = { ok: 'text-gs-green-fg', wait: 'text-muted-foreground', warn: 'text-gs-amber-fg', muted: 'text-muted-foreground' }

/**
 * «ФОП мережі» (власник і правило «ФОП мережі»; рішення власника 2026-11-29): хто продає в магазинах мережі. Власник — головний:
 * надсилає працівнику мережі запит підключити його ФОП (напр. сестри, щоб не перевищувати ліміти), сам вибирає її магазини й каси
 * («Каси й термінали») і права («Працівники» — підключення ФОП прав не дає). Від людини — ключ КЕП у її акаунті й одна згода
 * паролем. Звільнили чи вийшла — ФОП відключається. Товари, залишки й покупці — спільні.
 */
export function NetworkFopsTab({ network }) {
  const fops = fopsOf(network)
  const noFop = network.stores.filter((s) => !(prroOf(network)?.units ?? []).some((u) => u.storeId === s.id))

  return (
    <div className="flex flex-col gap-3">
      <ul aria-label="ФОП мережі" className="flex flex-col gap-3">
        {fops.map((fop) => (
          <FopRow key={fop.id} network={network} fop={fop} />
        ))}
      </ul>
      {noFop.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Без ФОП: {noFop.map((s) => `«${s.name}»`).join(', ')} — продають на «Касі без ПРРО» (чеки нефіскальні). ФОП магазину вибирають у «Касах і терміналах»: це
          господарська одиниця потрібного ФОП.
        </p>
      )}
    </div>
  )
}

/**
 * Кнопки сторінки «ФОП мережі» — у самому верху праворуч від назви (рішення власника 2026-11-29, як «Додати товар»):
 * «Магазини й каси» (інша дія) → «Додати ФОП» (головна, помаранчева), між ними 12px.
 */
export function NetworkFopsActions({ network }) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Button asChild variant="secondary">
        <Link to={settingsPath(network.id, 'cash')}>
          <Store aria-hidden="true" />
          Магазини й каси
        </Link>
      </Button>
      <Button type="button" onClick={() => setAdding(true)} aria-haspopup="dialog">
        <Plus aria-hidden="true" />
        Додати ФОП
      </Button>
      <AddFopDialog network={network} open={adding} onOpenChange={setAdding} />
    </>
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

  // ФОП — один блок (рішення власника 2026-11-30): тло й поле 12px з усіх боків, усе всередині — урівень по лівому краю
  return (
    <li className="flex flex-col gap-3 rounded-md bg-gs-a100 p-3">
      <div className="flex items-start gap-3">
        <IconBox icon={fop.own ? BadgeCheck : fop.consentAt ? UserRound : Clock} tone={fop.own ? 'primary' : 'default'} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{`${fopLabel(fop)}${fop.own ? (network.access?.isOwner ? ' · ваш' : ' · власника') : ''}`}</span>
          {fop.taxId && <span className="text-xs text-muted-foreground">РНОКПП {fop.taxId}</span>}
          <span className={cn('text-xs', TONE[state.tone] ?? 'text-muted-foreground')}>{state.text}</span>
        </div>
      </div>
      {(fop.own || fop.consentAt) && <FopIncome network={network} fop={fop} />}
      <div className="flex flex-wrap items-center gap-2 border-t border-gs-a400 pt-3 text-xs text-muted-foreground">
        <Store className="size-3.5" aria-hidden="true" />
        {stores.length ? stores.map((s) => <span key={s.id} className="rounded-sm bg-gs-a200 px-2 py-0.5 text-foreground">{s.name}</span>) : <span>Магазинів ще немає</span>}
        {registers > 0 && <span>· {plural(registers, CASH_FORMS)} з ДПС</span>}
      </div>
      {!fop.own && (
        <div className="flex flex-wrap gap-3">
          {fop.consentAt && (
            <Button type="button" variant="secondary" size="sm" disabled={Boolean(busy)} onClick={() => run('sync', () => syncFop(network.id, fop.id))}>
              {busy === 'sync' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              {busy === 'sync' ? 'Отримуємо…' : 'Оновити з ДПС'}
            </Button>
          )}
          <Button type="button" variant="danger" size="sm" disabled={Boolean(busy)} onClick={() => setConfirm(true)}>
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
    </li>
  )
}

const HOUR = 3600000

/**
 * З чого дохід (рішення власника 2026-11-30: показувати повну суму, як бачить ДПС): чеки (Z-звіти) + надходження на рахунок без чека
 * з виписки банку самого ФОП. Банк не підключено — кажемо, що переказів тут немає, і де підключити (свій — кнопкою, інший ФОП — сам у своєму акаунті).
 */
function IncomeParts({ network, fop, info, reply }) {
  const openSettings = useAccountSettings()
  const mine = (fop.own ? network.ownerId : fop.userId) === getAuthSnapshot()?.currentUser?.id
  const checks = reply?.checks ?? info?.checks ?? null
  const bank = reply?.bank ? (reply.bank.connected ? reply.bank.income : null) : (info?.bank ?? null)
  const gaps = reply?.bank?.gaps?.length ?? info?.bankGaps ?? 0
  if (checks == null && bank == null) return null
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <span className="tabular-nums">
        Чеки (Z-звіти ДПС) {checks != null ? formatUah(checks) : '—'} · на рахунок {bank != null ? formatUah(bank) : '—'}
      </span>
      {bank == null ? (
        <span className="flex flex-wrap items-center gap-x-2 text-gs-amber-fg">
          Рахунок у банку не підключено — переказів на рахунок без чека тут немає, дохід може бути більшим.
          {mine ? (
            <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => openSettings?.('bank')}>
              Підключити банк
            </button>
          ) : (
            <span>Людина підключає свій банк у «Налаштування акаунта → Банк».</span>
          )}
        </span>
      ) : (
        gaps > 0 && <span className="text-gs-amber-fg">Виписка не за весь рік — {mine ? 'додайте виписку в «Налаштування акаунта → Банк»' : 'людина має додати виписку у своєму акаунті'}.</span>
      )}
    </div>
  )
}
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
 * Дохід ФОП з 1 січня (Z-звіти УСІХ його ПРРО з ДПС — ключем самого ФОП) проти ліміту групи (група — завжди з кабінету ДПС;
 * вибір вручну прибрано, рішення власника 2026-11-29). З 80 % — помаранчевим із прогнозом днів; понад ліміт — червоним. Підсумок зберігає сервер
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

  const income = info?.income ?? reply?.total ?? null
  const share = info?.share
  const tone = share == null ? 'normal' : share >= 1 ? 'over' : share >= LIMIT_WARN ? 'warn' : 'normal'
  const days = tone === 'warn' ? daysToLimit(reply, info.left) : null
  const groupText = info?.group ? `${GROUP_LABELS[info.group]} · з кабінету ДПС` : 'Групу не знайдено в кабінеті ДПС'

  return (
    <div className="flex flex-col gap-2 border-t border-gs-a400 pt-3">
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
      <IncomeParts network={network} fop={fop} info={info} reply={reply} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        <span>{groupText}</span>
        <span className="flex-1" />
        {loading ? (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {progress?.shifts ? `Читаємо Z-звіти з ДПС: ${progress.read} з ${progress.shifts}` : 'Читаємо Z-звіти з ДПС…'}
          </span>
        ) : (
          <>
            {info?.at && <span>За Z-звітами ДПС · {dateFormat.format(new Date(info.at))}</span>}
            <Button type="button" variant="secondary" size="sm" onClick={() => load(true)}>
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
            ФОП працівника вашої мережі, напр. щоб не перевищувати ліміт. Ключ КЕП лишається в його акаунті: він один раз дозволить своїм паролем, далі магазини,
            каси й ліміти налаштовуєте ви. Прав у мережі підключення не дає.
          </DialogDescription>
        </DialogHeader>
        {people === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Завантажуємо людей мережі…
          </p>
        ) : people.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">У мережі немає людей, яких можна підключити. Спершу запросіть людину в «Працівники», а вона завантажить свій ключ КЕП у своєму акаунті.</p>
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
          <Button type="button" disabled={!picked || busy} onClick={submit}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Підключити
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

