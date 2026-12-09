import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { AlertCircle, CircleOff, CreditCard, FlaskConical, KeyRound, Loader2, Plus, RefreshCw, ShieldCheck, Trash2, Usb } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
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
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useKep, useKepDirectory } from '@/hooks/use-kep'
import { useShifts } from '@/hooks/use-shifts'
import { bindKasaTerminal, getDeviceTerminalsSnapshot, kasaTerminalHere, subscribeDeviceTerminals } from '@/lib/device-terminals'
import { fopLabel, fopsOf, orgOfItem } from '@/lib/fop-core'
import { kasaPrro, kasaWithCashier, kasaWithPrro, kasyOf, prroAllows, prroChoices } from '@/lib/kasy-core'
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
import { FieldPair, FormBox, ListBox, NoteRow, SettingRow, SwitchRow } from '@/components/list-box'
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
 * Каса магазину (рішення власника 2026-12-02; lib/kasy-core.js) — рамка-список рядків. Порядок (власник 2026-12-06: «сперва выбор
 * кассы потом кассира», без шапки, що повторювала ПРРО): «Каса» (ПРРО з кабінету податкової — назва й ФН; назва каси — його назва
 * з ДПС; один ПРРО — одна каса; поруч 🗑, крім останньої каси) → «Касир ДПС» (від чийого імені йдуть чеки; у списку — касири,
 * чий ключ зареєстровано на цьому ПРРО, решта сірі; касир уже на іншій касі — сірий «уже на «…»») → «Режим» (Вимкнена · Тестова ·
 * Робоча) → «Термінал». Без ПРРО чи касира — пояснення рядка жовтим: чеки не фіскальні. Поки на касі відкрита зміна, ПРРО й касира
 * не міняють і касу не видаляють.
 */
function KasaCard({ network, store, kasa, index, count, shift, cashiers, canManage }) {
  const ids = useId()
  const [removing, setRemoving] = useState(false)
  const [confirming, setConfirming] = useState({ open: false, next: null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const prro = kasaPrro(network, kasa)
  const prros = prroChoices(network, store.id)
  const mode = prro && REGISTRAR_MODES[prro.mode] ? prro.mode : 'test'
  const locked = Boolean(shift)
  const title = count > 1 ? `Каса ${index + 1}` : 'Каса'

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
  // ПРРО змінили — касир, якого на новому ПРРО не зареєстровано, знімається (інакше податкова не прийме чеки)
  const onPrro = (v) => {
    const next = v === NONE ? null : prros.find((r) => r.id === v)
    save({ prroId: next?.id ?? null, ...(next && kasa.cashierId && !prroAllows(next, kasa.cashierId) ? { cashierId: null } : {}) })
  }

  // жовте пояснення — лише на першому, чого бракує: спершу ПРРО, тоді касир
  const noPrro = !prro
  const noCashier = !noPrro && !kasa.cashierId
  const cashierDenied = Boolean(prro && kasa.cashierId) && !prroAllows(prro, kasa.cashierId)
  // що сказала ДПС про ключі касирів на цьому ПРРО (видно, чому деякі касири сірі)
  const checked = prro ? cashiers.filter((c) => typeof prro.access?.[c.value] === 'boolean') : []
  const failed = prro ? Object.values(prro.accessErrors ?? {})[0] : null
  const kasaHint = noPrro
    ? prros.length
      ? 'Без ПРРО чеки не фіскальні: продавати можна, у податкову не йдуть'
      : 'ПРРО беремо з кабінету податкової — прив’яжіть магазин до господарської одиниці вище'
    : `ПРРО з кабінету податкової${locked ? ' · на касі відкрита зміна' : ''}`
  const cashierHint = noPrro
    ? 'Спершу виберіть касу — у списку будуть касири, зареєстровані на ній'
    : cashierDenied
      ? 'Касира не зареєстровано на цьому ПРРО — податкова не прийме чеки. Виберіть іншого'
      : noCashier
        ? 'Без касира ДПС чеки не фіскальні: продавати можна, у податкову не йдуть'
        : failed && !checked.length
          ? `Не вдалося перевірити в ДПС, чиї ключі зареєстровано на цьому ПРРО: ${String(failed).replace(/^ДПС:\s*/, '')}`
          : !checked.length
            ? 'Від його імені йдуть чеки. Натисніть «Оновити з ДПС» — лишаться касири, зареєстровані на цьому ПРРО'
            : 'Від його імені йдуть чеки'

  return (
    <ListBox role="group" aria-label={prro ? `${title} «${kasa.name}»` : title}>
      <FormBox plain>
        <FieldPair>
          <SettingRow
            label={title}
            htmlFor={`${ids}-prro`}
            hint={kasaHint}
            tone={noPrro ? 'warning' : undefined}
            control={
              <div className="flex w-full min-w-0 items-center gap-2">
                <Select value={kasa.prroId ?? NONE} onValueChange={onPrro} disabled={!canManage || busy || locked || !prros.length}>
                  <SelectTrigger id={`${ids}-prro`} className="w-full min-w-0 flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Без ПРРО · чеки не фіскальні</SelectItem>
                    {prros.map((r) => {
                      const other = kasaWithPrro(network, r.id, kasa.id)
                      return (
                        <SelectItem key={r.id} value={r.id} disabled={Boolean(other)}>
                          <span className="truncate">
                            {String(r.name ?? '').trim() || 'ПРРО'} · ФН {r.fiscalNumber}
                            {other ? ` · уже на «${other.name}»` : ''}
                          </span>
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
                {canManage && count > 1 && (
                  <Hint label={locked ? 'Спершу закрийте зміну на цій касі' : `Видалити касу «${kasa.name}»`}>
                    <span tabIndex={locked ? 0 : undefined} className="shrink-0 rounded-md">
                      <Button type="button" size="icon" variant="ghost" aria-label={`Видалити касу «${kasa.name}»`} disabled={locked} onClick={() => setRemoving(true)}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </span>
                  </Hint>
                )}
              </div>
            }
          />
          <SettingRow
            label="Касир ДПС"
            htmlFor={`${ids}-cashier`}
            hint={cashierHint}
            tone={noCashier || cashierDenied || (failed && !checked.length) ? 'warning' : undefined}
            control={
              <Select
                value={kasa.cashierId ?? NONE}
                onValueChange={(v) => save({ cashierId: v === NONE ? null : v })}
                disabled={!canManage || busy || locked || noPrro || !cashiers.length}
              >
                <SelectTrigger id={`${ids}-cashier`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Не вибрано · чеки не фіскальні</SelectItem>
                  {cashiers.map((c) => {
                    const other = kasaWithCashier(network, store.id, c.value, kasa.id)
                    const denied = Boolean(prro) && !prroAllows(prro, c.value)
                    return (
                      <SelectItem key={c.value} value={c.value} disabled={Boolean(other) || (denied && c.value !== kasa.cashierId)}>
                        <span className="truncate">
                          {c.label}
                          {other ? ` · уже на «${other.name}»` : denied ? ' · не зареєстровано на цьому ПРРО' : c.detail ? ` · ${c.detail}` : ''}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            }
          />
        </FieldPair>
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

        {locked && canManage && <NoteRow>Зміна відкрита — касу, касира й режим можна змінити після її закриття.</NoteRow>}
        {error && (
          <NoteRow className="text-destructive">
            <span role="alert">{error}</span>
          </NoteRow>
        )}
      </FormBox>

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

/** Каси магазину — одна за одною (24px між ними). */
function KasyList({ network, store, canManage }) {
  const shifts = useShifts()
  const directory = useKepDirectory()
  const kasy = kasyOf(network, store.id)
  // касири ДПС організації магазину (як колишній «Продає від імені»): сама організація (її ключ) і її касири
  const cashiers = cashierChoices(network, directory, null, store.id)
  return (
    <div className="flex flex-col gap-6">
      {kasy.map((kasa, index) => (
        <KasaCard key={kasa.id} network={network} store={store} kasa={kasa} index={index} count={kasy.length} shift={shifts[kasa.id] ?? null} cashiers={cashiers} canManage={canManage} />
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
/**
 * «Податкова» магазину — НАД «Касою» (власник 2026-12-06: «выбор магазина выше кассы должен быть ибо магазин та 1 а касс несколько»):
 * організація й господарська одиниця (з неї — ПРРО кас і касири ДПС); біля назви — «Оновити з ДПС» / «Додати організацію».
 */
export function StoreTaxSection({ network, store }) {
  const key = useKep()
  const openAccountSettings = useAccountSettings()
  const { syncing, error, sync } = useDpsSync(network)
  const prro = prroOf(network)
  const owner = Boolean(network.access?.isOwner)
  const canManage = canNetwork(network, 'cash')
  return (
    <>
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
      </HeaderAction>
    </>
  )
}

/** «Каса» магазину: каси (ПРРО → касир → режим → термінал), «Додати касу» біля назви, автозакриття зміни. */
export function StoreCashSection({ network, store }) {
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
    <div className="flex flex-col gap-6">
      <KasyList network={network} store={store} canManage={canManage} />
      {addError && (
        <p role="alert" className="text-sm text-destructive">
          {addError}
        </p>
      )}
      <AutoCloseSection network={network} store={store} />
      {canManage && (
        <HeaderAction>
          <Button type="button" disabled={adding} onClick={onAdd}>
            {adding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
            Додати касу
          </Button>
        </HeaderAction>
      )}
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
      >
        {saved.enabled && (
          <SettingRow
            label="Час закриття"
            htmlFor={timeId}
            inline
            control={<TimeField id={timeId} value={time} disabled={busy} onChange={setTime} label="Час закриття" className="w-32" />}
          />
        )}
      </SwitchRow>
      {error && (
        <NoteRow className="text-destructive">
          <span role="alert">{error}</span>
        </NoteRow>
      )}
    </FormBox>
  )
}
