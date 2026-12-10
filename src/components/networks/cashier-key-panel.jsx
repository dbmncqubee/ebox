import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight, KeyRound, Loader2, MonitorSmartphone, Send, X } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { IconBox, SwitchRow } from '@/components/list-box'
import { PANEL_HEADING } from '@/components/panel-styles'
import { Button } from '@/components/ui/button'
import { cancelCashierKey, cashierKeyHere, deleteCashierKey, loadCashierKeys, maskedTaxId, requestCashierKey } from '@/lib/cashier-keys'
import { updateOwnNetwork } from '@/lib/networks'
import { prroOf } from '@/lib/prro'
import { cn } from '@/lib/utils'

const dayFormat = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })

/**
 * Ключ касира працівника — у панелі «Працівники» (лише власник; власник 2026-12-10: «владелец нажимает кнопку запросить ключ
 * кассира»). Ключ завантажує сам касир (за посиланням з листа чи у своїх «Налаштуваннях»), власник лише просить і бачить стан.
 * Рядок «Ключ касира · стан ›» у панелі відкриває другу сторінку панелі (CashierKeyPage, «‹» назад).
 */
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

/** Що з ключем людини: { key, request, text }. */
export function cashierKeyState(data, userId) {
  const key = data?.people?.find((p) => p.userId === userId) ?? null
  const request = data?.requests?.[userId] ?? null
  const expired = Boolean(key?.validTo && new Date(key.validTo) < new Date())
  const text = !data ? '…' : key ? (expired ? 'ключ прострочено' : 'є') : request ? 'чекаємо ключ' : 'немає'
  return { key, request, expired, text }
}

/** Рядок у панелі людини: «Ключ касира · стан ›». */
export function CashierKeyRow({ state, onOpen }) {
  return (
    // без своєї лінії (варіант C): лінія над ним — від списку «Хто · Стан · …», тло наведення заокруглене, 12px усередині
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-md p-3 text-left text-sm transition-colors hover:bg-gs-100">
      <KeyRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">Ключ касира</span>
      <span className={cn('text-muted-foreground', state.expired && 'text-gs-amber-fg')}>{state.text}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}

/**
 * Друга сторінка панелі: стан (запит / очікування / ключ, каси з ДПС, «Продає від свого ключа») → { content, footer };
 * кнопки — унизу панелі, як «Місце роботи й роль» на першій сторінці.
 */
export function useCashierKeyPage({ network, person, data, onChanged }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  if (!person) return { content: null, footer: null }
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
  const here = act('here', async () => navigate(await cashierKeyHere(network.id, person.id)))
  const cancel = act('cancel', () => cancelCashierKey(network.id, person.id))

  // каси, де ДПС підтвердила цього касира (server/fops.js probeMemberKey): за РНОКПП ключа
  const prro = prroOf(network)
  const cashier = key ? (prro?.cashiers ?? []).find((c) => c.taxId && String(c.taxId) === String(key.taxId)) : null
  const kasy = cashier
    ? (prro?.units ?? []).flatMap((u) => (u.registrars ?? []).filter((r) => !r.closed && r.access?.[String(cashier.id)] === true)).map((r) => String(r.name ?? '').trim() || `ФН ${r.fiscalNumber}`)
    : []
  const own = (network.ownKeySigners ?? []).includes(person.id)
  const setOwn = act('own', () =>
    updateOwnNetwork(network.id, (n) => {
      const list = (n.ownKeySigners ?? []).filter((id) => id !== person.id)
      return { ...n, ownKeySigners: own ? list : [...list, person.id] }
    })
  )

  const spin = (what, Icon) => (busy === what ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />)

  if (!data) {
    return {
      content: (
        <div className="flex justify-center py-8">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Завантажуємо" />
        </div>
      ),
      footer: null,
    }
  }

  const content = (
    <div className="flex flex-col gap-6">
      {key ? (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Ключ</h3>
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
          <p className="text-sm text-muted-foreground">
            {kasy.length ? `Податкова підтвердила касира на касах: ${kasy.join(', ')}.` : 'Податкова ще не підтвердила касира на жодній касі. Зареєструйте його в Електронному кабінеті й натисніть «Оновити з ДПС» у «Касах».'}
          </p>
        </section>
      ) : request ? (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Чекаємо ключ</h3>
          <p className="text-sm text-muted-foreground">
            Лист і сповіщення в EBox надіслано, посилання діє до {dayFormat.format(new Date(request.expiresAt))}. Якщо касир поруч — «Відкрити тут»: він сам вибере файл і введе пароль на цьому пристрої.
          </p>
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <h3 className={PANEL_HEADING}>Ключа немає</h3>
          <p className="text-sm text-muted-foreground">
            Попросіть касира додати свій ключ КЕП: прийде лист і сповіщення в EBox. Ключ і пароль бачить лише касир — тоді чеки будуть від його імені.
          </p>
        </section>
      )}

      {key && (
        <SwitchRow id={`own-key-${person.id}`} label="Продає від свого ключа" description="Вимкнено — чеки від касира каси" checked={own} onChange={setOwn} disabled={Boolean(busy)} />
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )

  const footer = (
      <div className="flex w-full flex-col gap-3">
        {!key && !request && (
          <Button type="button" className="w-full" disabled={Boolean(busy)} onClick={ask}>
            {spin('ask', Send)}
            Запросити ключ касира
          </Button>
        )}
        {request && !key && (
          <>
            <Button type="button" className="w-full" disabled={Boolean(busy)} onClick={here}>
              {spin('here', MonitorSmartphone)}
              Відкрити тут
            </Button>
            <Button type="button" variant="secondary" className="w-full" disabled={Boolean(busy)} onClick={ask}>
              {spin('ask', Send)}
              Надіслати ще раз
            </Button>
            <Button type="button" variant="ghost" className="w-full" disabled={Boolean(busy)} onClick={cancel}>
              {spin('cancel', X)}
              Скасувати запит
            </Button>
          </>
        )}
        {key && (
          <>
            <Button type="button" variant="secondary" className="w-full" disabled={Boolean(busy) || Boolean(request)} onClick={ask}>
              {spin('ask', Send)}
              {request ? 'Новий ключ запитано' : 'Запросити новий ключ'}
            </Button>
            <ConfirmDeleteButton
              label="Видалити ключ"
              title="Видалити ключ касира?"
              description="Чеки знову будуть від касира каси. Новий ключ касир додасть сам за вашим запитом."
              className="w-full"
              onDelete={() => deleteCashierKey(network.id, person.id, key.taxId)}
              onDeleted={onChanged}
            />
          </>
        )}
      </div>
  )
  return { content, footer }
}
