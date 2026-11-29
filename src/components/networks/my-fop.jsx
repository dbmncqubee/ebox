import { useState } from 'react'
import { Landmark, Loader2, Unplug } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { ListBox, ListRow } from '@/components/list-box'
import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useNetworks } from '@/hooks/use-networks'
import { fopLabel } from '@/lib/fop-core'
import { answerFop, myFops, pendingFopRequests, removeFop, storesOfFop } from '@/lib/fops'
import { getNetworkPeople } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { formatShortName } from '@/lib/user-name'

/*
 * ФОП мережі — бік самої людини-ФОП (рішення власника 2026-11-29): запит «підключити ваш ФОП» (усюди після входу) і
 * «Мій ФОП у мережах» (вкладка «Ключ КЕП»). Окремо від сторінки «ФОП мережі», щоб на старті програми не вантажити її.
 */

const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'short', timeStyle: 'short' })

/**
 * Запит «підключити ваш ФОП» у працівника (будь-яка сторінка після входу): «Дозволити» — один раз і лише своїм паролем
 * (на спільному комп’ютері профіль могли відкрити ПІН-кодом), далі власник керує її ФОП у мережі сам. Закрили вікно —
 * запит лишається (до наступного відкриття програми).
 */
export function FopRequestPrompt() {
  const networks = useNetworks()
  const pending = pendingFopRequests(networks)
  const [later, setLater] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const current = pending.find((p) => !later.has(p.fop.id))
  if (!current) return null
  const { network, fop } = current
  const { owner } = getNetworkPeople(network)

  const answer = async (allow) => {
    if (allow && !password) return setError('Введіть свій пароль від EBox')
    setBusy(true)
    setError('')
    try {
      const result = await answerFop(network.id, fop.id, allow, password)
      setPassword('')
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
            {owner ? formatShortName(owner) : 'Власник мережі'} хоче, щоб ваш {fopLabel(fop)} продавав у магазинах мережі. Ключ лишається у вашому акаунті; EBox
            підписуватиме ним лише запити до податкової (каси, касири, ваш дохід і група — щоб власник бачив ліміт) і чеки у магазинах вашого ФОП. Ваших прав у мережі
            це не змінює. Відключити можна будь-коли — у «Ключ КЕП».
          </DialogDescription>
        </DialogHeader>
        <FormField id="fop-consent-password" label="Ваш пароль від EBox">
          {(fieldProps) => <PasswordInput {...fieldProps} value={password} onChange={(e) => (setPassword(e.target.value), setError(''))} autoComplete="current-password" />}
        </FormField>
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

/**
 * «Мій ФОП у мережах» (вкладка «Ключ КЕП» самої людини): де її ФОП підключено своїм ключем, і «Відключити» — будь-коли,
 * своїм паролем (відкрита зміна на її касах — спершу Z-звіт). Її магазини там перейдуть на «Касу без ПРРО».
 */
export function MyFopsList() {
  const networks = useNetworks()
  const mine = myFops(networks)
  const [leaving, setLeaving] = useState(null) // { network, fop }
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!mine.length) return null
  const close = () => {
    setLeaving(null)
    setPassword('')
    setError('')
  }
  const confirm = async () => {
    if (!password) return setError('Введіть свій пароль від EBox')
    setBusy(true)
    setError('')
    try {
      await removeFop(leaving.network.id, leaving.fop.id, password)
      close()
    } catch (err) {
      setError(err?.message || 'Не вдалося відключити')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Мій ФОП у мережах</h3>
      <ListBox aria-label="Мій ФОП у мережах">
        {mine.map(({ network, fop }) => (
          <ListRow
            key={`${network.id}:${fop.id}`}
            icon={Landmark}
            title={network.name}
            description={`${fopLabel(fop)} · ${plural(storesOfFop(network, fop.id).length, ['магазин', 'магазини', 'магазинів'])} · дозволено ${dateFormat.format(new Date(fop.consentAt))}`}
            end={
              <Button type="button" variant="ghost" size="sm" onClick={() => setLeaving({ network, fop })}>
                <Unplug aria-hidden="true" />
                Відключити
              </Button>
            }
          />
        ))}
      </ListBox>
      <Dialog open={Boolean(leaving)} onOpenChange={(v) => !v && !busy && close()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Відключити ваш ФОП від «{leaving?.network.name}»?</DialogTitle>
            <DialogDescription>EBox більше не підписуватиме вашим ключем нічого в цій мережі. Магазини вашого ФОП там перейдуть на «Касу без ПРРО».</DialogDescription>
          </DialogHeader>
          <FormField id="fop-leave-password" label="Ваш пароль від EBox" error={error}>
            {(fieldProps) => <PasswordInput {...fieldProps} value={password} onChange={(e) => (setPassword(e.target.value), setError(''))} autoComplete="current-password" />}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>
              Скасувати
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={confirm}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Відключити
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
