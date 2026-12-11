import { useCallback, useEffect, useId, useState } from 'react'
import { KeyRound, Loader2, Send, X } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ChoiceCards } from '@/components/choice-cards'
import { IconBox } from '@/components/list-box'
import { PAGE } from '@/components/networks/settings-blocks'
import { Button } from '@/components/ui/button'
import { cancelCashierKey, deleteCashierKey, loadCashierKeys, maskedTaxId, requestCashierKey } from '@/lib/cashier-keys'
import { updateOwnNetwork } from '@/lib/networks'
import { prroOf } from '@/lib/prro'
import { cn } from '@/lib/utils'

const dayFormat = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })
const HEADING = 'text-lg leading-6 font-semibold'

/** Ключі касирів мережі й запити, що чекають (лише власнику). */
export function useCashierKeys(networkId, enabled) {
  const [data, setData] = useState(null)
  const reload = useCallback(() => {
    if (!enabled) return Promise.resolve()
    return loadCashierKeys(networkId)
      .then(setData)
      .catch(() => setData((d) => d ?? { people: [], requests: {} }))
  }, [networkId, enabled])
  useEffect(() => {
    reload()
  }, [reload])
  return [data, reload]
}

/** Що з ключем людини: { key, request, expired }. */
export function cashierKeyState(data, userId) {
  const key = data?.people?.find((p) => p.userId === userId) ?? null
  const request = data?.requests?.[userId] ?? null
  const expired = Boolean(key?.validTo && new Date(key.validTo) < new Date())
  return { key, request, expired }
}

/**
 * Вкладка «Ключ касира» у вікні «Доступ» працівника (власник 2026-12-10: «кнопку запрос ключ кассира для сотрудника тоже перенеси
 * в настройки сотрудника в отдельную вкладку и сделай настройку типо продает от своего имени или от того кассира который выбран
 * на кассе»). Ключ завантажує сам касир (за посиланням з листа чи у своєму акаунті) — власник лише просить і вибирає, від чийого
 * імені чеки. Вибір діє одразу (як і запит ключа), без «Зберегти».
 * Спершу ключ, потім вибір (власник 2026-12-11: «сперва ключ кассира видно всегда потом выбор если ключа нету то вариант
 * продавать от своего имени не доступен»). Без чинного ключа «Від свого імені» вимкнено й показано «Від касира каси»; поки ДПС
 * не підтвердила касира на касі — чеки однаково від касира каси (server/cash.js ownCashier).
 */
export function CashierKeyTab({ network, person, name, data, onChanged }) {
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const id = useId()
  const { key, request, expired } = cashierKeyState(data, person.id)

  const act = (what, fn) => async () => {
    setBusy(what)
    setError('')
    try {
      await fn()
      await onChanged()
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    } finally {
      setBusy(null)
    }
  }
  const ask = act('ask', () => requestCashierKey(network.id, person.id))
  const cancel = act('cancel', () => cancelCashierKey(network.id, person.id))
  const usable = Boolean(key) && !expired
  // без чинного ключа «від свого імені» не діє — і не показуємо його вибраним
  const own = usable && (network.ownKeySigners ?? []).includes(person.id)
  // поки щось зберігається — натискання ігноруємо (без disabled: фокус не злітає з картки)
  const setOwn = (next) =>
    !busy &&
    next !== own &&
    act('own', () =>
      updateOwnNetwork(network.id, (n) => {
        const list = (n.ownKeySigners ?? []).filter((id) => id !== person.id)
        return { ...n, ownKeySigners: next ? [...list, person.id] : list }
      })
    )()

  // каси, де ДПС підтвердила цього касира (server/fops.js): за РНОКПП ключа
  const prro = prroOf(network)
  const cashier = key ? (prro?.cashiers ?? []).find((c) => c.taxId && String(c.taxId) === String(key.taxId)) : null
  const kasy = cashier
    ? (prro?.units ?? []).flatMap((u) => (u.registrars ?? []).filter((r) => !r.closed && r.access?.[String(cashier.id)] === true)).map((r) => String(r.name ?? '').trim() || `ФН ${r.fiscalNumber}`)
    : []

  const spin = (what, Icon) => (busy === what ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />)

  // ключ: стан + кнопки праворуч під ним
  const keyState = key ? (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <IconBox icon={KeyRound} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{key.owner || person.lastName || 'Ключ касира'}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            РНОКПП {maskedTaxId(key.taxId)}
            {key.validTo && <span className={expired ? 'text-gs-amber-fg' : undefined}>{` · ${expired ? 'прострочено' : 'діє до'} ${dayFormat.format(new Date(key.validTo))}`}</span>}
          </span>
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {kasy.length ? `Податкова підтвердила касира на касах: ${kasy.join(', ')}.` : 'Податкова ще не підтвердила касира на жодній касі: зареєструйте касира в Електронному кабінеті (5-ПРРО).'}
      </p>
    </div>
  ) : request ? (
    <p className="text-sm text-muted-foreground">Чекаємо ключ: лист і сповіщення надіслано, посилання діє до {dayFormat.format(new Date(request.expiresAt))}. Ключ додають за посиланням чи в акаунті працівника.</p>
  ) : (
    <p className="text-sm text-muted-foreground">Ключа немає. Працівнику прийде лист і сповіщення з посиланням — ключ і пароль бачить лише власник ключа.</p>
  )

  const keyButtons = (
    <div className="flex flex-wrap justify-end gap-3 max-sm:[&>*]:flex-1">
      {!key && !request && (
        <Button type="button" disabled={Boolean(busy)} onClick={ask}>
          {spin('ask', Send)}
          Запросити ключ касира
        </Button>
      )}
      {request && !key && (
        <>
          <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={cancel}>
            {spin('cancel', X)}
            Скасувати запит
          </Button>
          <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={ask}>
            {spin('ask', Send)}
            Надіслати ще раз
          </Button>
        </>
      )}
      {key && (
        <>
          <ConfirmDeleteButton
            label="Видалити ключ"
            title="Видалити ключ касира?"
            description="Чеки знову будуть від касира каси. Новий ключ додадуть за вашим запитом."
            onDelete={() => deleteCashierKey(network.id, person.id, key.taxId)}
            onDeleted={onChanged}
          />
          <Button type="button" variant="secondary" disabled={Boolean(busy) || Boolean(request)} onClick={ask}>
            {spin('ask', Send)}
            {request ? 'Новий ключ запитано' : 'Запросити новий ключ'}
          </Button>
        </>
      )}
    </div>
  )

  const errorText = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  )

  const options = [
    { value: false, label: 'Від касира каси', description: 'У чеку — касир, вибраний у налаштуваннях каси. Ключ не потрібен' },
    {
      value: true,
      label: 'Від свого імені',
      description: usable ? `У чеку — ${key.owner || name}` : expired ? 'Ключ прострочено — запросіть новий' : 'Доступно, коли працівник додасть ключ КЕП',
      disabled: !usable,
    },
  ]
  return (
    // розділ і лінія — по 12px з обох боків, як у вкладках точок
    <div className={cn(PAGE, 'gap-3')}>
      <section className="flex flex-col gap-3">
        <h4 className={HEADING}>Ключ КЕП</h4>
        {keyState}
        {keyButtons}
      </section>
      <section className="flex flex-col gap-3 border-t border-gs-line pt-3">
        <h4 id={`${id}-own`} className={HEADING}>
          Від чийого імені продає
        </h4>
        {/* пояснення — під картками, як у полів (п. 5) */}
        <div className="flex flex-col gap-2">
          <ChoiceCards labelledBy={`${id}-own`} describedBy={`${id}-now`} options={options} value={own} onChange={setOwn} />
          <p id={`${id}-now`} className="text-xs text-muted-foreground">Вибір і запит ключа діють одразу, без «Зберегти»</p>
        </div>
      </section>
      {errorText}
    </div>
  )
}
