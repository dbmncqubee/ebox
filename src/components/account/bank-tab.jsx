import { useEffect, useState } from 'react'
import { AlertCircle, Landmark, Loader2, RefreshCw } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Hint } from '@/components/ui/tooltip'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { ListBox, ListRow } from '@/components/list-box'
import { PasswordInput } from '@/components/password-input'
import { Segmented } from '@/components/segmented'
import { connectBank, deleteBankLink, fetchBankLinks, shortIban, syncBank } from '@/lib/bank'
import { cn } from '@/lib/utils'

const dateFmt = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })
const fmt = (d) => (d ? dateFmt.format(new Date(d)) : '')

/**
 * «Банк» (налаштування акаунта, лише власник): виписки для декларації — дохід на рахунок без чека САМ.
 * Зверху — підключені банки (ListBox: банк → рахунки й «виписка з … по …», помилка червоним; «Оновити» й «Видалити»
 * значками) → «Підключити банк»: вибір банку (Segmented) → як отримати токен (сірим) → токен → кнопка в нижній панелі
 * Поки лише ПриватБанк (рішення власника 2026-11-19); файл виписки — лише на сервері (/api/bank/import). Між частинами 24px.
 */
export function BankTab() {
  const [state, setState] = useState({ status: 'loading', data: null, error: '' })
  const load = async () => {
    try {
      setState({ status: 'ok', data: await fetchBankLinks(), error: '' })
    } catch (error) {
      setState({ status: 'error', data: null, error: error?.message || 'Не вдалося отримати дані' })
    }
  }
  useEffect(() => {
    load()
  }, [])

  if (state.status === 'loading') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Завантажуємо…
      </p>
    )
  }
  if (state.status === 'error') {
    return (
      <Alert variant="destructive">
        <AlertCircle aria-hidden="true" />
        <AlertDescription>{state.error}</AlertDescription>
      </Alert>
    )
  }
  const { links, banks } = state.data
  // поки — лише ПриватБанк (рішення власника 2026-11-19: «усе під Приват, решту потім»); файл виписки — лише на сервері
  const apiLinks = links.filter((l) => l.api)
  const privatConnected = apiLinks.some((l) => l.bank === 'privat')
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Перекази на ваш розрахунковий рахунок без чека — це теж дохід, але в ДПС їх немає: їх бачить лише банк. Підключіть ПриватБанк — і EBox
        сам щодня братиме виписку й рахуватиме цей дохід у декларації (еквайринг, свої перекази й повернення не рахує).
      </p>
      {apiLinks.length > 0 && <Links links={apiLinks} onChange={load} />}
      {!privatConnected && <ConnectForm banks={banks.filter((b) => b.id === 'privat')} onDone={load} />}
    </div>
  )
}

function Links({ links, onChange }) {
  const [syncing, setSyncing] = useState(null)
  const sync = async (id) => {
    setSyncing(id)
    try {
      await syncBank(id)
    } finally {
      setSyncing(null)
      onChange()
    }
  }
  return (
    <section aria-label="Підключені банки" className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">Підключено</h3>
      <ListBox as="ul">
        {links.map((l) => (
          <ListRow
            key={l.id}
            as="li"
            icon={Landmark}
            iconTone={l.error ? 'danger' : 'default'}
            title={l.name}
            description={
              <span className="flex flex-col gap-1">
                {l.accounts.map((a) => (
                  <span key={a.iban} className="tabular-nums">
                    {shortIban(a.iban)}
                    {a.from && a.to ? ` · виписка з ${fmt(a.from)} по ${fmt(a.to)}` : ' · виписку ще беремо…'}
                  </span>
                ))}
                {l.error && <span className="text-destructive">{l.error}</span>}
              </span>
            }
            end={
              <span className="flex shrink-0 gap-3">
                {l.api && (
                  <Hint label="Оновити виписку зараз">
                    <Button type="button" variant="secondary" size="icon" aria-label="Оновити виписку" disabled={syncing === l.id} onClick={() => sync(l.id)}>
                      <RefreshCw className={cn(syncing === l.id && 'animate-spin')} aria-hidden="true" />
                    </Button>
                  </Hint>
                )}
                <ConfirmDeleteButton
                  iconOnly
                  label={l.api ? 'Відключити банк' : 'Видалити виписку'}
                  title={l.api ? `Відключити «${l.name}»?` : 'Видалити завантажену виписку?'}
                  description={l.api ? 'Токен буде стерто з сервера EBox, операції з цього банку — теж. Підключити можна знову.' : 'Операції з цього файлу зникнуть з розрахунку доходу.'}
                  errorMessage="Не вдалося. Спробуйте ще раз."
                  onDelete={async () => {
                    await deleteBankLink(l.id)
                    onChange()
                  }}
                />
              </span>
            }
          />
        ))}
      </ListBox>
    </section>
  )
}

function ConnectForm({ banks, onDone }) {
  const [bank, setBank] = useState(banks[0]?.id ?? '')
  const [tokenText, setTokenText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!banks.length) return null
  const help = banks.find((b) => b.id === bank)?.help ?? ''
  const submit = async (event) => {
    event.preventDefault()
    if (!tokenText.trim()) return setError('Вставте токен')
    setBusy(true)
    setError('')
    try {
      await connectBank(bank, tokenText.trim())
      setTokenText('')
      onDone()
    } catch (err) {
      setError(err?.message || 'Банк не прийняв токен')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <form id="bank-connect" noValidate onSubmit={submit} className="flex flex-col gap-3">
        <h3 className="text-base font-semibold">Підключити {banks.length === 1 ? banks[0].name : 'банк'}</h3>
        {banks.length > 1 && <Segmented label="Банк" options={banks.map((b) => ({ value: b.id, label: b.name }))} value={bank} onChange={setBank} />}
        {help && (
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm text-muted-foreground">
            {help.split('\n').map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        <FormField id="bank-token" label="Токен" description="Лише перегляд виписки — платежів EBox робити не може. Зберігається на сервері EBox зашифрованим." error={error}>
          {(p) => <PasswordInput {...p} value={tokenText} onChange={(e) => setTokenText(e.target.value)} autoComplete="off" disabled={busy} />}
        </FormField>
      </form>
      <DialogFooter>
        <Button type="submit" form="bank-connect" className="max-sm:flex-1" disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Перевіряємо…' : 'Підключити'}
        </Button>
      </DialogFooter>
    </>
  )
}
