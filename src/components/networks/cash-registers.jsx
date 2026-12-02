import { useEffect, useId, useState } from 'react'
import { AlertCircle, CircleOff, FlaskConical, KeyRound, Loader2, Receipt, RefreshCw, ShieldCheck, Store } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Segmented } from '@/components/segmented'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TimeField } from '@/components/time-field'
import { FormField } from '@/components/form-field'
import { TerminalLine } from '@/components/networks/terminal-settings'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useKep } from '@/hooks/use-kep'
import { fopLabel, fopsOf, orgOfItem } from '@/lib/fop-core'
import { plural, CASH_FORMS } from '@/lib/plural'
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
import { dateTimeShort as dateFormat } from '@/lib/format'
import { HeaderAction } from '@/components/networks/settings-header'

const NO_UNIT = '__none'

/** Мітка стану кас магазину: «2 каси» / «Лише тестові» / «Каси вимкнені» / «Немає каси». */
export function CashStateBadge({ network, storeId }) {
  const state = storeCashState(network, storeId)
  if (state === 'unknown') return null
  if (state === 'none') return <Badge variant="destructive">Немає каси</Badge>
  if (state === 'test') return <Badge variant="outline">Лише тестові каси</Badge>
  if (state === 'off') return <Badge variant="outline" className="border-gs-amber/50 text-gs-amber-fg">Каси вимкнені · без ДПС</Badge>
  const count = unitOfStore(network, storeId).registrars.length
  return <Badge variant="secondary">{plural(count, CASH_FORMS)}</Badge>
}


/* ---------- каса і магазин ---------- */

/** Три положення каси (рішення власника 2026-11-26) — як перемикач столів у «Касі»: що робить кожне — під ним. */
const MODE_OPTIONS = [
  { value: 'off', label: REGISTRAR_MODES.off, icon: CircleOff },
  { value: 'test', label: REGISTRAR_MODES.test, icon: FlaskConical },
  { value: 'production', label: REGISTRAR_MODES.production, icon: ShieldCheck },
]
const MODE_TEXT = {
  off: 'Продавати можна, але чеки нефіскальні: вони не йдуть у податкову й не друкуються як фіскальні.',
  test: 'Щоб навчитися: чеки йдуть у податкову з позначкою «тестовий» і не рахуються як продаж.',
  production: 'Справжні фіскальні чеки: кожен продаж і повернення йдуть у податкову.',
}
const MODE_CONFIRM = {
  off: (name) => ({ title: `Вимкнути касу «${name}»?`, description: 'Продавати можна й далі, але чеки стануть нефіскальними й не підуть у податкову.', confirmLabel: 'Вимкнути' }),
  production: (name) => ({ title: `Зробити касу «${name}» робочою?`, description: 'Чеки на цій касі стануть фіскальними й підуть у податкову.', confirmLabel: 'Зробити робочою' }),
}

/**
 * Рядок каси: іконка 40×40px → назва і фіскальний номер → режим трьома кнопками «Вимкнена · Тестова · Робоча» (Segmented,
 * як столи в «Касі»), під ними — що робить вибраний. Вимкнути й зробити робочою — з підтвердженням; тестова — одразу.
 * Під ним — термінал каси на всю ширину (TerminalLine) — лише в налаштуваннях МАГАЗИНУ (terminals), не мережі. Каса лише на сервері, прив’язки до пристрою немає
 * (рішення користувача 2026-11-14); підпис про це під касою прибрано на прохання власника.
 */
function RegistrarRow({ network, registrar, canManage, terminals = false }) {
  const id = useId()
  // вікно підтвердження: next лишається, поки вікно зникає (інакше текст зникне раніше за вікно)
  const [confirming, setConfirming] = useState({ open: false, next: null })
  const [busy, setBusy] = useState(false)
  const mode = REGISTRAR_MODES[registrar.mode] ? registrar.mode : 'test'

  const apply = async (next) => {
    setBusy(true)
    try {
      await setRegistrarsMode(network.id, [registrar.id], next)
    } finally {
      setBusy(false)
    }
  }
  const onChange = (next) => {
    if (next === mode) return
    if (MODE_CONFIRM[next]) setConfirming({ open: true, next })
    else apply(next)
  }
  const ask = confirming.next ? MODE_CONFIRM[confirming.next](registrar.name) : null

  return (
    <li className="flex flex-col gap-3 py-2">
      <div className="flex items-center gap-3">
        <IconBox>
          <Receipt className="size-4" />
        </IconBox>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span id={id} className="truncate text-sm font-medium">
            {registrar.name}
          </span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            ФН {registrar.fiscalNumber}
          </span>
        </div>
      </div>
      {/* режим: під назвою каси (той самий лівий край), три кнопки до 480px → що він робить */}
      <div className="flex flex-col gap-2 pl-8 max-sm:pl-0">
        <Segmented
          label={`Режим каси «${registrar.name}»`}
          options={MODE_OPTIONS}
          value={mode}
          onChange={onChange}
          disabled={!canManage || busy}
          className="max-w-120 max-sm:[&_svg]:hidden"
        />
        <p className={cn('text-xs', mode === 'off' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{MODE_TEXT[mode]}</p>
      </div>
      {/* банківський термінал каси (ПриватБанк): на всю ширину картки — адреса → «Змінити» / «Під’єднати» */}
      {terminals && !registrar.closed && <TerminalLine network={network} registrar={registrar} canManage={canManage} />}
      <ConfirmDialog
        open={confirming.open}
        onOpenChange={(open) => setConfirming((c) => ({ ...c, open }))}
        title={ask?.title ?? ''}
        description={ask?.description ?? ''}
        confirmLabel={ask?.confirmLabel ?? 'Так'}
        onConfirm={() => apply(confirming.next)}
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
export function StoreCashCard({ network, store, canManage, terminals = false, inStore = false }) {
  const unit = unitOfStore(network, store.id)
  const [busy, setBusy] = useState(false)
  const prro = prroOf(network)
  const choices = (prro?.units ?? []).filter((u) => !u.storeId || u.storeId === store.id)
  // кілька організацій (один ключ КЕП = одна організація): ГО — групами за організацією; ГО вибирає, від якої організації магазин
  const orgs = fopsOf(network)
  const groups = orgs.map((org) => ({ org, units: choices.filter((u) => orgOfItem(prro, u) === org.taxId) })).filter((g) => g.units.length)
  const rest = choices.filter((u) => !groups.some((g) => g.units.includes(u)))
  const unitOrg = unit ? orgs.find((o) => o.taxId === orgOfItem(prro, unit)) : null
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
    // у розділі «Каса» магазину: від тексту до лінії 24px (8px рядка каси + 16px), як між розділами сторінки (рішення власника 2026-12-02)
    <Block aria-label={`Каси магазину «${store.name}»`} className={inStore ? 'pb-4' : undefined}>
      {!inStore && (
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
      )}

      {canManage ? (
        <FormField
          id={fieldId}
          label={orgs.length > 1 ? 'Організація й господарська одиниця' : 'Цей магазин у кабінеті податкової'}
          description={
            orgs.length > 1
              ? 'Магазин продає від організації, чию господарську одиницю вибрано, — її ключем'
              : inStore && !unit
                ? 'Не прив’язано — магазин продає без фіскальних чеків'
                : undefined
          }
        >
          {(fieldProps) => (
            <Select value={unit?.id ?? NO_UNIT} onValueChange={onBind} disabled={busy}>
              <SelectTrigger {...fieldProps} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_UNIT}>Не прив’язано</SelectItem>
                {orgs.length > 1
                  ? groups.map(({ org, units }) => (
                      <SelectGroup key={org.taxId}>
                        <SelectLabel>{fopLabel(org)}</SelectLabel>
                        {units.map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            <span className="truncate">
                              {u.name} · {u.address}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))
                  : null}
                {(orgs.length > 1 ? rest : choices).map((u) => (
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
            {orgs.length > 1 && unitOrg ? `${fopLabel(unitOrg)} · ` : ''}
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

/**
 * «Оновити з ДПС»: каси й касири всіх організацій власника — кожної її ключем; ДПС не відповіла для якоїсь — кажемо, для якої.
 * → { syncing, error, sync }.
 */
function useDpsSync(network) {
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')
  const sync = async () => {
    setSyncing(true)
    setError('')
    try {
      const result = await syncPrro(network)
      const failed = (result?.orgs ?? []).filter((o) => o.error)
      if (failed.length) setError(failed.map((o) => `${o.name}: ${o.error}`).join('. '))
    } catch (err) {
      setError(err?.message || 'Не вдалося отримати дані з ДПС. Спробуйте ще раз.')
    } finally {
      setSyncing(false)
    }
  }
  return { syncing, error, sync }
}

/**
 * Розділ «Каса» сторінки магазину (рішення власника 2026-12-01: «каси й термінали — у магазин, а не окремою сторінкою»):
 * господарська одиниця з податкової → каси (режим кожної, термінал) → «Закривати зміну автоматично» (свій час у магазину) →
 * «Оновлено … · Оновити з ДПС». Організації ще немає — «Додати організацію» (ключ КЕП, лише власник).
 */
export function StoreCashSection({ network, store }) {
  const key = useKep()
  const openAccountSettings = useAccountSettings()
  const { syncing, error, sync } = useDpsSync(network)
  const prro = prroOf(network)
  const owner = Boolean(network.access?.isOwner)

  if (!key && !prro) {
    return (
      <div>
        <p className="text-sm text-muted-foreground">
          {owner ? 'Щоб продавати з фіскальними чеками, додайте організацію — її ключ КЕП. Каси візьмемо з кабінету податкової.' : 'Каси ще не підключено — це робить власник.'}
        </p>
        {owner && (
          <HeaderAction>
            <Button type="button" aria-haspopup="dialog" onClick={() => openAccountSettings?.('kep')}>
              <KeyRound aria-hidden="true" />
              Додати організацію
            </Button>
          </HeaderAction>
        )}
      </div>
    )
  }

  // лінії всередині розділу — як між розділами сторінки: 24px над лінією й 24px під нею (рішення власника 2026-12-02: «як усюди»)
  return (
    <div className="flex flex-col gap-6">
      {prro ? (
        <StoreCashCard network={network} store={store} canManage terminals inStore />
      ) : (
        <p className="text-sm text-muted-foreground">Каси ще не отримано з податкової.</p>
      )}
      <AutoCloseSection network={network} store={store} />
      <p role="status" className="text-sm text-muted-foreground">
        {prro ? `Дані з податкової — ${dateFormat.format(new Date(prro.syncedAt))}` : 'Ключ КЕП є — можна отримати каси.'}
      </p>
      {/* кнопка розділу — праворуч від його назви (рішення власника 2026-12-01) */}
      {key && (
        <HeaderAction>
          <Button type="button" variant={prro ? 'secondary' : 'default'} disabled={syncing} onClick={sync}>
            {syncing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            {syncing ? 'Отримуємо…' : prro ? 'Оновити з ДПС' : 'Отримати каси з ДПС'}
          </Button>
        </HeaderAction>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

/**
 * «Автозакриття зміни» (каси цього магазину): за замовчуванням вимкнено; увімкнули — зміна
 * закривається сама в указаний час. Рамка: край → вміст 16px; рядок перемикача →
 * поле часу 16px; поле часу 40px заввишки, 128px завширшки. Зберігається одразу.
 */
function AutoCloseSection({ network, store }) {
  const saved = autoCloseOf(network, store.id)
  const switchId = useId()
  const timeId = useId()
  const [time, setTime] = useState(saved.time)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (next) => {
    setBusy(true)
    setError('')
    try {
      await setAutoClose(network.id, store.id, next)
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
      setAutoClose(network.id, store.id, { enabled: true, time }).catch((err) =>
        setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      )
    }, 500)
    return () => clearTimeout(timer)
  }, [time, saved.enabled, saved.time, network.id, store.id])

  return (
    <Block aria-label="Автозакриття зміни" className="pt-0 pb-6">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={switchId} className="flex cursor-pointer flex-col items-start gap-1">
          Закривати зміну автоматично
          <span className="text-xs font-normal text-muted-foreground">Якщо касир забув, програма сама закриє зміну в цей час — на всіх касах магазину.</span>
        </Label>
        <Switch
          id={switchId}
          checked={saved.enabled}
          disabled={busy}
          onCheckedChange={(enabled) => save({ enabled, time })}
        />
      </div>
      {saved.enabled && (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={timeId} className="font-normal text-muted-foreground">
            Час закриття
          </Label>
          {/* час — з вікна вибору (components/time-field) */}
          <TimeField id={timeId} value={time} disabled={busy} onChange={setTime} label="Час закриття" className="w-32" />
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
