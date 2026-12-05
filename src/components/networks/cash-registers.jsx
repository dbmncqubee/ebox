import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { AlertCircle, CircleOff, CreditCard, FlaskConical, KeyRound, Loader2, Plus, Receipt, RefreshCw, ShieldCheck, Trash2, Usb } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/segmented'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Hint } from '@/components/ui/tooltip'
import { TimeField } from '@/components/time-field'
import { FormField } from '@/components/form-field'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useKep, useKepDirectory } from '@/hooks/use-kep'
import { useShifts } from '@/hooks/use-shifts'
import { bindKasaTerminal, getDeviceTerminalsSnapshot, kasaTerminalHere, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { fopLabel, fopsOf, orgOfItem } from '@/lib/fop-core'
import { kasaPrro, kasaWithCashier, kasaWithPrro, kasyOf, prroAccessOf, prroAllows, prroChoices } from '@/lib/kasy-core'
import { canNetwork } from '@/lib/networks'
import {
  addKasa,
  bindUnit,
  cashierChoices,
  prroOf,
  autoCloseOf,
  patchKasa,
  REGISTRAR_MODES,
  removeKasa,
  setAutoClose,
  setRegistrarsMode,
  syncPrro,
  unitOfStore,
} from '@/lib/prro'
import { terminalsHere, terminalTitle } from '@/lib/terminal'
import { cn } from '@/lib/utils'
import { FieldPair, FormBox, IconBox, ListBox, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
import { dateTimeShort as dateFormat } from '@/lib/format'
import { HeaderAction } from '@/components/networks/settings-header'

const NO_UNIT = '__none'
const NONE = '__none'
const OTHER = '__other'

/* ---------- каса і магазин ---------- */

/** Три положення ПРРО (рішення власника 2026-11-26) — як перемикач столів у «Касі»: що робить кожне — під ним. */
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

/** Вікно «Назва каси». */
function KasaNameDialog({ kasa, open, onOpenChange, onSave }) {
  const id = useId()
  const [value, setValue] = useState(kasa.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setValue(kasa.name)
      setError('')
    }
  }
  const submit = async (event) => {
    event.preventDefault()
    const name = value.trim()
    if (!name) return setError('Вкажіть назву каси')
    setBusy(true)
    try {
      await onSave(name)
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Назва каси</DialogTitle>
        </DialogHeader>
        <form id={`${id}-form`} onSubmit={submit} className="flex flex-col gap-2">
          <FormField id={id} label="Назва" hideLabel error={error || undefined}>
            {(fieldProps) => <Input {...fieldProps} value={value} onChange={(e) => setValue(e.target.value)} maxLength={60} autoComplete="off" autoFocus />}
          </FormField>
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`} disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Зберегти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Термінал каси — рядок «Термінал». Програма для Windows: вибір із терміналів ЦЬОГО комп’ютера (той, до якого під’єднано термінал) або «Без
 * термінала»; каса вже прив’язана до термінала іншого комп’ютера — він першим рядком (вибрати тутешній — переприв’язати).
 * Телефон і сайт — лише видно, який і на якому комп’ютері (рішення власника 2026-12-02).
 */
function KasaTerminalRow({ id, network, store, kasa, canManage, onError }) {
  const openSettings = useAccountSettings()
  const { list } = useSyncExternalStore(subscribeDeviceTerminals, getDeviceTerminalsSnapshot, getDeviceTerminalsSnapshot)
  const [busy, setBusy] = useState(false)
  const bound = kasa.terminal
  // «ПриватБанк · назва» (рішення власника 2026-12-02); на своєму комп’ютері — свіжа назва зі списку терміналів
  const boundName = bound ? terminalTitle((terminalsHere() && kasaTerminalHere(kasa)) || bound) : null

  if (!terminalsHere() || !canManage) {
    return (
      <SettingRow
        label="Термінал"
        hint={
          bound
            ? `Комп’ютер «${bound.deviceName || 'каси'}». Змінити — у програмі EBox на цьому комп’ютері`
            : 'Прив’язують у програмі EBox для Windows — на комп’ютері, до якого під’єднано термінал'
        }
        control={
          <span id={id} className={cn('flex h-10 w-full min-w-0 items-center gap-2 rounded-md bg-gs-a100 px-4 text-sm', !bound && 'text-muted-foreground')}>
            {bound?.connection === 'usb' ? <Usb className="size-4 shrink-0" aria-hidden="true" /> : <CreditCard className="size-4 shrink-0" aria-hidden="true" />}
            <span className="truncate">{boundName ?? 'Без термінала'}</span>
          </span>
        }
      />
    )
  }

  const here = kasaTerminalHere(kasa)
  const value = here ? here.id : bound ? OTHER : NONE
  const onChange = async (next) => {
    if (next === value || next === OTHER) return
    setBusy(true)
    onError('')
    try {
      await bindKasaTerminal(network.id, store.id, kasa.id, next === NONE ? null : next)
    } catch (err) {
      onError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow
      label="Термінал"
      htmlFor={id}
      hint={
        list.length === 0 ? (
          <>
            До цього комп’ютера ще не під’єднано терміналів.{' '}
            <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => openSettings('terminals')}>
              Додати термінал
            </button>
          </>
        ) : (
          'Оплата карткою на цій касі'
        )
      }
      control={
        <Select value={value} onValueChange={onChange} disabled={busy}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Без термінала</SelectItem>
            {bound && !here && (
              <SelectItem value={OTHER} disabled>
                <span className="truncate">
                  {boundName} · комп’ютер «{bound.deviceName || 'інший'}»
                </span>
              </SelectItem>
            )}
            {list.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                <span className="truncate">{terminalTitle(t)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}

/**
 * Каса магазину (рішення власника 2026-12-02; lib/kasy-core.js) — рамка-список рядків (будова «Рядки», 2026-12-03): шапка (значок → назва
 * й ПРРО → «Перейменувати» і 🗑, крім останньої каси) → «Режим» (Вимкнена · Тестова · Робоча) → «Касир ДПС» (від чийого імені продають
 * усі наші касири на цій касі; касир уже на іншій касі — сірий «уже на «…»») → «ПРРО» (один ПРРО — одна каса) → «Термінал».
 * Без касира чи ПРРО — пояснення рядка жовтим: чеки не фіскальні. Поки на касі відкрита зміна, касира й ПРРО не міняють і касу не видаляють.
 */
function KasaCard({ network, store, kasa, count, shift, cashiers, canManage }) {
  const ids = useId()
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirming, setConfirming] = useState({ open: false, next: null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const prro = kasaPrro(network, kasa)
  // лише ПРРО, на яких зареєстровано ключ касира каси (вибраний, але без доступу — лишається, з поясненням)
  const prros = prroChoices(network, store.id).filter((r) => prroAllows(r, kasa.cashierId) || r.id === kasa.prroId)
  const prroDenied = Boolean(prro) && !prroAllows(prro, kasa.cashierId)
  const mode = prro && REGISTRAR_MODES[prro.mode] ? prro.mode : 'test'
  const locked = Boolean(shift)

  const save = async (patch) => {
    setBusy(true)
    setError('')
    try {
      await patchKasa(network.id, store.id, kasa.id, patch)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  const applyMode = async (next) => {
    setBusy(true)
    try {
      await setRegistrarsMode(network.id, [prro.id], next)
    } finally {
      setBusy(false)
    }
  }
  const onMode = (next) => {
    if (next === mode) return
    if (MODE_CONFIRM[next]) setConfirming({ open: true, next })
    else applyMode(next)
  }
  const ask = confirming.next ? MODE_CONFIRM[confirming.next](kasa.name) : null
  const subtitle = [prro ? `ФН ${prro.fiscalNumber}` : 'Без ПРРО', locked ? 'зміна відкрита' : null].filter(Boolean).join(' · ')
  // жовте пояснення — лише на першому, чого бракує: без касира чеки не фіскальні, хоч би який ПРРО
  const noCashier = !kasa.cashierId
  const noPrro = !noCashier && !kasa.prroId
  // що сказала ДПС: на скількох ПРРО цієї ГО зареєстровано ключ касира (видно, чому в списку саме ці ФН)
  const access = prroAccessOf(network, store.id, kasa.cashierId)
  const accessText = noCashier
    ? null
    : access.error
      ? `Не вдалося перевірити в ДПС, на яких ПРРО зареєстровано ключ касира: ${access.error.replace(/^ДПС:\s*/, '')}`
      : !access.checked
        ? 'Натисніть «Оновити з ДПС» — лишаться тільки ПРРО, на яких зареєстровано ключ касира'
        : `За даними ДПС ключ касира зареєстровано на ${access.allowed} з ${access.total} ПРРО цієї господарської одиниці`
  const prroHint = [
    noPrro
      ? 'Без ПРРО чеки не фіскальні: продавати можна, у податкову не йдуть'
      : prroDenied
        ? 'Касира ДПС не зареєстровано на цьому ПРРО — податкова не прийме чеки. Виберіть інший ПРРО'
        : noCashier
          ? 'Реєстратор з кабінету податкової: один — на одну касу'
          : null,
    accessText,
  ]
    .filter(Boolean)
    .join('. ')

  return (
    <ListBox role="group" aria-labelledby={`${ids}-name`}>
      <div className="flex min-h-15 items-center gap-3 p-3">
        <IconBox>
          <Receipt className="size-4" />
        </IconBox>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id={`${ids}-name`} className="truncate text-sm font-semibold">
            {kasa.name}
          </span>
          <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
        </div>
        {canManage && (
          <>
            <Button type="button" size="sm" variant="secondary" className="shrink-0" aria-haspopup="dialog" onClick={() => setRenaming(true)}>
              Перейменувати
            </Button>
            {count > 1 && (
              <Hint label={locked ? 'Спершу закрийте зміну на цій касі' : `Видалити касу «${kasa.name}»`}>
                <span tabIndex={locked ? 0 : undefined} className="shrink-0 rounded-md">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Видалити касу «${kasa.name}»`} disabled={locked} onClick={() => setRemoving(true)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              </Hint>
            )}
          </>
        )}
      </div>

      {/* поля каси — картка-форма під шапкою (варіант «Б», 2026-12-03): «Режим» і «Термінал», «Касир ДПС» і «ПРРО» — по два в ряд */}
      <FormBox plain>
        <FieldPair>
          {prro && (
            <SettingRow
              label="Режим"
              hint={MODE_TEXT[mode]}
              tone={mode === 'off' ? 'warning' : undefined}
              control={
                <Segmented
                  label={`Режим каси «${kasa.name}»`}
                  options={MODE_OPTIONS}
                  value={mode}
                  onChange={onMode}
                  // режим зміни фіксується, коли її відкривають (у ДПС зміна не міняє режиму): поки відкрита — не перемикаємо
                  // (власник 2026-12-05: перемкнули на «Робочу» з відкритою тестовою зміною — чеки лишались тестовими)
                  disabled={!canManage || busy || locked}
                  className="max-sm:[&_svg]:hidden"
                />
              }
            />
          )}
          <KasaTerminalRow id={`${ids}-terminal`} network={network} store={store} kasa={kasa} canManage={canManage} onError={setError} />
        </FieldPair>
        <FieldPair>
          <SettingRow
            label="Касир ДПС"
            htmlFor={`${ids}-cashier`}
            hint={noCashier ? 'Без касира ДПС чеки не фіскальні: продавати можна, у податкову не йдуть' : 'Від його імені йдуть чеки'}
            tone={noCashier ? 'warning' : undefined}
            control={
              <Select value={kasa.cashierId ?? NONE} onValueChange={(v) => save({ cashierId: v === NONE ? null : v })} disabled={!canManage || busy || locked || !cashiers.length}>
                <SelectTrigger id={`${ids}-cashier`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Не вибрано · чеки не фіскальні</SelectItem>
                  {cashiers.map((c) => {
                    const other = kasaWithCashier(network, store.id, c.value, kasa.id)
                    return (
                      <SelectItem key={c.value} value={c.value} disabled={Boolean(other)}>
                        <span className="truncate">
                          {c.label}
                          {other ? ` · уже на «${other.name}»` : c.detail ? ` · ${c.detail}` : ''}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            }
          />
          <SettingRow
            label="ПРРО"
            htmlFor={`${ids}-prro`}
            hint={prroHint}
            tone={noPrro || prroDenied || access.error ? 'warning' : undefined}
            control={
              <Select value={kasa.prroId ?? NONE} onValueChange={(v) => save({ prroId: v === NONE ? null : v })} disabled={!canManage || busy || locked || !prros.length}>
                <SelectTrigger id={`${ids}-prro`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Без ПРРО · чеки не фіскальні</SelectItem>
                  {prros.map((r) => {
                    const other = kasaWithPrro(network, r.id, kasa.id)
                    const denied = !prroAllows(r, kasa.cashierId)
                    return (
                      <SelectItem key={r.id} value={r.id} disabled={Boolean(other) || denied}>
                        <span className="truncate">
                          ФН {r.fiscalNumber} «{r.name}»{other ? ` · уже на «${other.name}»` : denied ? ' · касира не зареєстровано' : ''}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            }
          />
        </FieldPair>

        {locked && canManage && <NoteRow>Зміна відкрита — режим, касира й ПРРО можна змінити після її закриття.</NoteRow>}
        {error && (
          <NoteRow className="text-destructive">
            <span role="alert">{error}</span>
          </NoteRow>
        )}
      </FormBox>

      <KasaNameDialog kasa={kasa} open={renaming} onOpenChange={setRenaming} onSave={(name) => patchKasa(network.id, store.id, kasa.id, { name })} />
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Видалити касу «${kasa.name}»?`}
        description="Чеки й звіти цієї каси лишаться в історії."
        confirmLabel="Видалити"
        onConfirm={() => removeKasa(network.id, store.id, kasa.id)}
      />
      <ConfirmDialog
        open={confirming.open}
        onOpenChange={(open) => setConfirming((c) => ({ ...c, open }))}
        title={ask?.title ?? ''}
        description={ask?.description ?? ''}
        confirmLabel={ask?.confirmLabel ?? 'Так'}
        onConfirm={() => applyMode(confirming.next)}
      />
    </ListBox>
  )
}

/** Каси магазину — рамка за рамкою (12px між ними). */
function KasyList({ network, store, canManage }) {
  const shifts = useShifts()
  const directory = useKepDirectory()
  const kasy = kasyOf(network, store.id)
  // касири ДПС організації магазину (як колишній «Продає від імені»): сама організація (її ключ) і її касири
  const cashiers = cashierChoices(network, directory, null, store.id)
  return (
    <div className="flex flex-col gap-3">
      {kasy.map((kasa) => (
        <KasaCard key={kasa.id} network={network} store={store} kasa={kasa} count={kasy.length} shift={shifts[kasa.id] ?? null} cashiers={cashiers} canManage={canManage} />
      ))}
    </div>
  )
}

/**
 * Господарська одиниця магазину з кабінету податкової — рядок «Цей магазин у податковій» (з неї — ПРРО кас і касири ДПС, організація).
 * canManage — може прив’язати ГО; synced — коли востаннє отримали дані з податкової (пояснення рядка).
 */
export function StoreCashCard({ network, store, canManage, synced = '' }) {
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
  const label = orgs.length > 1 ? 'Організація й господарська одиниця' : 'Цей магазин у податковій'

  const onBind = async (value) => {
    setBusy(true)
    try {
      if (value === NO_UNIT) await bindUnit(network.id, unit.id, null)
      else await bindUnit(network.id, value, store.id)
    } finally {
      setBusy(false)
    }
  }

  if (!canManage) {
    return (
      <SettingRow
        wide
        label={label}
        hint={synced}
        control={
          <span className={cn('flex h-10 w-full min-w-0 items-center rounded-md bg-gs-a100 px-3 text-sm', !unit && 'text-muted-foreground')}>
            <span className="truncate">{unit ? `${orgs.length > 1 && unitOrg ? `${fopLabel(unitOrg)} · ` : ''}${unit.name} · ${unit.address}` : 'Не прив’язано'}</span>
          </span>
        }
      />
    )
  }
  return (
    <SettingRow
      wide
      label={label}
      htmlFor={fieldId}
      hint={!unit ? 'Не прив’язано — у кас немає ПРРО й касирів ДПС, чеки не фіскальні' : orgs.length > 1 ? `Від цієї організації — її ключем. ${synced}` : synced}
      tone={!unit ? 'warning' : undefined}
      control={
        <Select value={unit?.id ?? NO_UNIT} onValueChange={onBind} disabled={busy}>
          <SelectTrigger id={fieldId} className="w-full">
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
      }
    />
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
 * Розділ «Каса» сторінки магазину (рішення власника 2026-12-01 і 2026-12-02; будова «Рядки» — 2026-12-03), рамками через 12px:
 * податкова (рядок «Цей магазин у податковій», під назвою — «Дані з податкової — …»; без ключа — примітка) → каси магазину (у кожної —
 * своя рамка: режим, касир ДПС, ПРРО, термінал; новий магазин одразу має «Каса 1», ще — «Додати касу») → «Закривати зміну автоматично».
 * Кнопки розділу — праворуч від його назви: «Оновити з ДПС» (чи «Додати організацію», поки ключа КЕП немає) і «Додати касу».
 */
export function StoreCashSection({ network, store }) {
  const key = useKep()
  const openAccountSettings = useAccountSettings()
  const { syncing, error, sync } = useDpsSync(network)
  const prro = prroOf(network)
  const owner = Boolean(network.access?.isOwner)
  const canManage = canNetwork(network, 'cash')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')

  const onAdd = async () => {
    setAdding(true)
    setAddError('')
    try {
      await addKasa(network.id, store.id)
    } catch (err) {
      setAddError(err?.message || 'Не вдалося додати касу. Спробуйте ще раз.')
    } finally {
      setAdding(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <FormBox>
        {prro ? (
          <StoreCashCard network={network} store={store} canManage={canManage} synced={`Дані з податкової — ${dateFormat.format(new Date(prro.syncedAt))}`} />
        ) : (
          <NoteRow icon={KeyRound}>
            {key
              ? 'Ключ КЕП є — отримайте каси з податкової, щоб чеки були фіскальними.'
              : owner
                ? 'Щоб чеки були фіскальними, додайте організацію — її ключ КЕП. ПРРО й касирів візьмемо з кабінету податкової.'
                : 'Фіскальні чеки ще не підключено — це робить власник. Продавати можна й так.'}
          </NoteRow>
        )}
        {error && (
          <NoteRow icon={AlertCircle} className="text-destructive">
            <span role="alert">{error}</span>
          </NoteRow>
        )}
      </FormBox>
      <KasyList network={network} store={store} canManage={canManage} />
      {addError && (
        <p role="alert" className="text-sm text-destructive">
          {addError}
        </p>
      )}
      <AutoCloseSection network={network} store={store} />
      {/* кнопки розділу — праворуч від його назви (рішення власника 2026-12-01) */}
      <HeaderAction>
        {key ? (
          <Button type="button" variant="secondary" disabled={syncing} onClick={sync}>
            {syncing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            {syncing ? 'Отримуємо…' : prro ? 'Оновити з ДПС' : 'Отримати каси з ДПС'}
          </Button>
        ) : (
          owner &&
          !prro && (
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => openAccountSettings?.('kep')}>
              <KeyRound aria-hidden="true" />
              Додати організацію
            </Button>
          )
        )}
        {canManage && (
          <Button type="button" disabled={adding} onClick={onAdd}>
            {adding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
            Додати касу
          </Button>
        )}
      </HeaderAction>
    </div>
  )
}

/**
 * «Закривати зміну автоматично» (каси цього магазину) — рамка з рядком-перемикачем; увімкнули — під ним рядок «Час закриття»
 * (поле 128px праворуч). За замовчуванням вимкнено. Зберігається одразу.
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
    <FormBox aria-label="Автозакриття зміни">
      <SwitchRow
        id={switchId}
        label="Закривати зміну автоматично"
        description="Якщо касир забув, програма сама закриє зміну в цей час — на всіх касах магазину"
        checked={saved.enabled}
        disabled={busy}
        onChange={(enabled) => save({ enabled, time })}
      />
      {saved.enabled && (
        <SettingRow
          label="Час закриття"
          htmlFor={timeId}
          inline
          control={<TimeField id={timeId} value={time} disabled={busy} onChange={setTime} label="Час закриття" className="w-32" />}
        />
      )}
      {error && (
        <NoteRow className="text-destructive">
          <span role="alert">{error}</span>
        </NoteRow>
      )}
    </FormBox>
  )
}
