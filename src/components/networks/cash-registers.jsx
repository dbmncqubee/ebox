import { useEffect, useId, useState } from 'react'
import { AlertCircle, KeyRound, Loader2, Receipt, RefreshCw, Store } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { TerminalLine } from '@/components/networks/terminal-settings'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useKep } from '@/hooks/use-kep'
import { soloOf } from '@/lib/networks'
import { plural } from '@/lib/plural'
import {
  bindUnit,
  prroOf,
  autoCloseOf,
  REGISTRAR_MODES,
  setAutoClose,
  setRegistrarsMode,
  storeCashState,
  syncPrro,
  unitOfStore,
} from '@/lib/prro'
import { cn } from '@/lib/utils'
import { Block, IconBox } from '@/components/list-box'
import { EmptyState } from '@/components/empty-state'

const CASH_FORMS = ['каса', 'каси', 'кас']
const NO_UNIT = '__none'
const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })

/** Мітка стану кас магазину: «2 каси» / «Лише тестові» / «Немає каси». */
export function CashStateBadge({ network, storeId }) {
  const state = storeCashState(network, storeId)
  if (state === 'unknown') return null
  if (state === 'none') return <Badge variant="destructive">Немає каси</Badge>
  if (state === 'test') return <Badge variant="outline">Лише тестові каси</Badge>
  const count = unitOfStore(network, storeId).registrars.length
  return <Badge variant="secondary">{plural(count, CASH_FORMS)}</Badge>
}

/* ---------- підтвердження ---------- */

/** Маленьке вікно підтвердження (AlertDialog) з «Скасувати» і головною дією. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, onConfirm }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // кожне відкриття — без помилки минулої спроби
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setError('')
  }

  const confirm = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося виконати дію. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <AlertDialogContent className="gap-2">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" disabled={busy}>
            Скасувати
          </AlertDialogCancel>
          <AlertDialogAction size="lg" disabled={busy} onClick={confirm}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/* ---------- каса і магазин ---------- */

/**
 * Рядок каси: іконка 40×40px → назва і фіскальний номер → режим (підпис + перемикач),
 * через 16px (gap-4), зверху/знизу 12px. Перехід у бойовий — з підтвердженням.
 * Під ним — термінал каси на всю ширину (TerminalLine) — лише в налаштуваннях МАГАЗИНУ (terminals), не мережі. Каса лише на сервері, прив’язки до пристрою немає
 * (рішення користувача 2026-11-14); підпис про це під касою прибрано на прохання власника.
 */
function RegistrarRow({ network, registrar, canManage, terminals = false }) {
  const id = useId()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const production = registrar.mode === 'production'

  const onToggle = async (checked) => {
    if (checked) {
      setConfirming(true)
      return
    }
    setBusy(true)
    try {
      await setRegistrarsMode(network.id, [registrar.id], 'test')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex items-center gap-2">
        <IconBox>
          <Receipt className="size-4" />
        </IconBox>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="truncate text-sm font-medium">{registrar.name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            ФН {registrar.fiscalNumber}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Label
            htmlFor={id}
            className={cn('text-sm font-normal', production ? 'text-foreground' : 'text-muted-foreground')}
          >
            {REGISTRAR_MODES[registrar.mode]}
          </Label>
          <Switch
            id={id}
            checked={production}
            disabled={!canManage || busy}
            onCheckedChange={onToggle}
            aria-label={`Бойовий режим: ${registrar.name}`}
          />
        </div>
      </div>
      {/* банківський термінал каси (ПриватБанк): на всю ширину картки — адреса → «Змінити» / «Під’єднати» */}
      {terminals && !registrar.closed && <TerminalLine network={network} registrar={registrar} canManage={canManage} />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Перевести «${registrar.name}» у бойовий режим?`}
        description="Чеки на цій касі стануть фіскальними й підуть до ДПС."
        confirmLabel="Перевести"
        onConfirm={() => setRegistrarsMode(network.id, [registrar.id], 'production')}
      />
    </li>
  )
}

/**
 * Картка каси магазину: магазин і стан → господарська одиниця ДПС → каси.
 * Край → вміст 16px (p-4), блоки через 16px (gap-4).
 * canManage — власник: може прив’язати ГО і перемикати режими.
 * terminals — показувати термінали кас: так лише в налаштуваннях магазину (термінал під’єднують до каси магазину,
 * у налаштуваннях мережі його немає — рішення власника).
 */
export function StoreCashCard({ network, store, canManage, terminals = false }) {
  const unit = unitOfStore(network, store.id)
  const [busy, setBusy] = useState(false)
  const choices = (prroOf(network)?.units ?? []).filter((u) => !u.storeId || u.storeId === store.id)
  const fieldId = useId()

  const onBind = async (value) => {
    setBusy(true)
    try {
      if (value === NO_UNIT) await bindUnit(network.id, unit.id, null)
      else await bindUnit(network.id, value, store.id)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Block aria-label={`Каси магазину «${store.name}»`}>
      <div className="flex items-center gap-2">
        <IconBox>
          <Store className="size-4" />
        </IconBox>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="truncate text-sm font-medium">{store.name}</span>
          {store.address && (
            <span className="truncate text-xs text-muted-foreground">{store.address}</span>
          )}
        </div>
        <span className="shrink-0">
          <CashStateBadge network={network} storeId={store.id} />
        </span>
      </div>

      {canManage ? (
        <FormField id={fieldId} label="Цей магазин у кабінеті податкової">
          {(fieldProps) => (
            <Select value={unit?.id ?? NO_UNIT} onValueChange={onBind} disabled={busy}>
              <SelectTrigger {...fieldProps} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_UNIT}>Не прив’язано</SelectItem>
                {choices.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    <span className="truncate">
                      {u.name} · {u.address}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
      ) : (
        unit && (
          <p className="text-sm text-muted-foreground">
            {unit.name} · {unit.address}
          </p>
        )
      )}

      {unit && unit.registrars.length > 0 && (
        <ul className="flex flex-col divide-y">
          {unit.registrars.map((registrar) => (
            <RegistrarRow key={registrar.id} network={network} registrar={registrar} canManage={canManage} terminals={terminals} />
          ))}
        </ul>
      )}
    </Block>
  )
}

/** Господарська одиниця, ще не прив’язана до магазину: назва, адреса, каси → вибір магазину. */
function UnboundUnitRow({ network, unit }) {
  const [busy, setBusy] = useState(false)
  const free = network.stores.filter((s) => !unitOfStore(network, s.id))
  return (
    <li className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="truncate text-sm font-medium">{unit.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {unit.address} · {plural(unit.registrars.length, CASH_FORMS)}
        </span>
      </div>
      <Select
        value=""
        disabled={busy || free.length === 0}
        onValueChange={async (storeId) => {
          setBusy(true)
          try {
            await bindUnit(network.id, unit.id, storeId)
          } finally {
            setBusy(false)
          }
        }}
      >
        <SelectTrigger
          aria-label={`Прив’язати «${unit.name}» до магазину`}
          className="w-full shrink-0 sm:w-60"
        >
          <SelectValue placeholder="Прив’язати до магазину" />
        </SelectTrigger>
        <SelectContent>
          {free.map((store) => (
            <SelectItem key={store.id} value={store.id}>
              {store.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </li>
  )
}

/* ---------- вкладка «Каси» ---------- */

/**
 * «Каси» (власник): отримати каси з ДПС → «Автозакриття зміни» → «Робочий час» магазинів → картки магазинів (ГО + каси, режим кожної) →
 * неприв’язані господарські одиниці. Блоки через 24px (gap-4), картки — через 16px.
 */
export function NetworkCashTab({ network }) {
  const key = useKep()
  const openAccountSettings = useAccountSettings()
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')
  const prro = prroOf(network)
  const unbound = (prro?.units ?? []).filter((u) => !u.storeId)

  const onSync = async () => {
    setSyncing(true)
    setError('')
    try {
      await syncPrro(network)
    } catch (err) {
      setError(err?.message || 'Не вдалося отримати дані з ДПС. Спробуйте ще раз.')
    } finally {
      setSyncing(false)
    }
  }

  if (!key) {
    return (
      <EmptyState icon={KeyRound} title="Потрібен ключ КЕП">
        <Button type="button" aria-haspopup="dialog" onClick={openAccountSettings}>
          Завантажити ключ
        </Button>
      </EmptyState>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Дії → стан: 16px */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={prro ? 'secondary' : 'default'}
            disabled={syncing}
            onClick={onSync}
          >
            {syncing ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
            {syncing ? 'Отримуємо…' : prro ? 'Оновити з ДПС' : 'Отримати каси з ДПС'}
          </Button>
        </div>
        {prro && (
          <p role="status" className="text-sm text-muted-foreground">
            Оновлено {dateFormat.format(new Date(prro.syncedAt))}
          </p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>

      {prro && (
        <>
          <section className="flex flex-col gap-2">
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-medium">Магазини</h3>
              <p className="text-sm text-muted-foreground">Тестова каса — щоб навчитися: її чеки не йдуть у податкову. Увімкніть перемикач — каса стане бойовою.</p>
            </div>
            {network.stores.length === 0 ? (
              <p className="text-sm text-muted-foreground">Магазинів поки немає</p>
            ) : (
              network.stores.map((store) => (
                // окремий магазин (без мережі): ця вкладка і є налаштуваннями магазину — термінали тут; у мережі — лише в налаштуваннях магазину
                <StoreCashCard key={store.id} network={network} store={store} canManage terminals={Boolean(soloOf(network))} />
              ))
            )}
          </section>

          {unbound.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Не прив’язані до магазину</h3>
              <ul className="flex flex-col divide-y">
                {unbound.map((unit) => (
                  <UnboundUnitRow key={unit.id} network={network} unit={unit} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <AutoCloseSection network={network} />
    </div>
  )
}

/**
 * «Автозакриття зміни» (усі каси мережі): за замовчуванням вимкнено; увімкнули — зміна
 * закривається сама в указаний час. Рамка: край → вміст 16px; рядок перемикача →
 * поле часу 16px; поле часу 40px заввишки, 128px завширшки. Зберігається одразу.
 */
function AutoCloseSection({ network }) {
  const saved = autoCloseOf(network)
  const switchId = useId()
  const timeId = useId()
  const [time, setTime] = useState(saved.time)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (next) => {
    setBusy(true)
    setError('')
    try {
      await setAutoClose(network.id, next)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  // Час зберігається сам через пів секунди після введення (без кнопки «Зберегти»)
  useEffect(() => {
    if (!saved.enabled || !/^\d{2}:\d{2}$/.test(time) || time === saved.time) return
    const timer = setTimeout(() => {
      setAutoClose(network.id, { enabled: true, time }).catch((err) =>
        setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      )
    }, 500)
    return () => clearTimeout(timer)
  }, [time, saved.enabled, saved.time, network.id])

  return (
    <Block aria-label="Автозакриття зміни">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={switchId} className="flex cursor-pointer flex-col items-start gap-1">
          Закривати зміну автоматично
          <span className="text-xs font-normal text-muted-foreground">Якщо касир забув, програма сама закриє зміну в цей час — на всіх касах.</span>
        </Label>
        <Switch
          id={switchId}
          checked={saved.enabled}
          disabled={busy}
          onCheckedChange={(enabled) => save({ enabled, time })}
        />
      </div>
      {saved.enabled && (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={timeId} className="font-normal text-muted-foreground">
            Час закриття
          </Label>
          <Input
            id={timeId}
            type="time"
            value={time}
            disabled={busy}
            onChange={(event) => setTime(event.target.value)}
            className="h-10 w-32 tabular-nums"
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </Block>
  )
}
