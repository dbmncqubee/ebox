import { useEffect, useRef, useState } from 'react'
import { AlertCircle, FileUp, Landmark, Loader2, RefreshCw } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { ListBox, ListRow } from '@/components/list-box'
import { PasswordInput } from '@/components/password-input'
import { connectBank, deleteBankLink, fetchBankLinks, importBankFile, shortIban, syncBank } from '@/lib/bank'
import { cn } from '@/lib/utils'

const dateFmt = new Intl.DateTimeFormat('uk', { dateStyle: 'medium' })
const fmt = (d) => (d ? dateFmt.format(new Date(d)) : '')

/**
 * «Банк» (налаштування акаунта; повернуто 2026-11-30 — повний дохід ФОП = чеки + рахунок): у кожного свій — людина-ФОП
 * підключає СВІЙ рахунок, мережа бачить лише суму в «ФОП мережі».
 * Зверху — пояснення → підключені банки й завантажені виписки (рахунок · «виписка з … по …», помилка червоним; «Оновити» й
 * «Видалити» значками) → «ПриватБанк» (токен «Автоклієнт», сам щодня) → «Інший банк — файл виписки» (Монобанк, Ощадбанк…:
 * 1С, Excel, CSV; немає IBAN у файлі — поле IBAN). Між частинами 12px.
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
  const { links, banks, storage } = state.data
  const privat = banks.find((b) => b.id === 'privat')
  const privatConnected = links.some((l) => l.api && l.bank === 'privat')
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        Каса передає в ДПС лише чеки. Оплати на ваш рахунок ФОП без чека — теж дохід, їх видно лише у виписці банку. Підключіть банк чи завантажте
        виписку — і EBox додасть їх до доходу з 1 січня (ліміт ФОП) і до «Звітів». Еквайринг, внесення готівки з каси, свої перекази й повернення не
        рахуємо — вони вже в чеках або не дохід.
      </p>
      {links.length > 0 && <Links links={links} onChange={load} />}
      {privat && !privatConnected && storage && <ConnectForm bank={privat} onDone={load} />}
      <ImportForm onDone={load} />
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
    <section aria-label="Підключені банки й виписки" className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">Рахунки</h3>
      <ListBox as="ul">
        {links.map((l) => (
          <ListRow
            key={l.id}
            as="li"
            icon={l.api ? Landmark : FileUp}
            iconTone={l.error ? 'danger' : 'default'}
            title={l.api ? l.name : 'Виписка з файлу'}
            description={
              <span className="flex flex-col gap-1">
                {l.accounts.map((a) => (
                  <span key={a.iban} className="tabular-nums">
                    {shortIban(a.iban)}
                    {a.from && a.to ? ` · з ${fmt(a.from)} по ${fmt(a.to)}` : ' · виписку ще беремо…'}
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
                  description={l.api ? 'Токен буде стерто з сервера EBox, операції з цього банку — теж. Підключити можна знову.' : 'Операції з цього файлу зникнуть з доходу.'}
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

/** ПриватБанк — токеном «Автоклієнт»: сервер сам щодня бере виписку. */
function ConnectForm({ bank, onDone }) {
  const [tokenText, setTokenText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    if (!tokenText.trim()) return setError('Вставте токен')
    setBusy(true)
    setError('')
    try {
      await connectBank(bank.id, tokenText.trim())
      setTokenText('')
      onDone()
    } catch (err) {
      setError(err?.message || 'Банк не прийняв токен')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{bank.name} — сам щодня</h3>
      {bank.help && (
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-muted-foreground">
          {bank.help.split('\n').map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <FormField id="bank-token" label="Токен" description="Лише перегляд виписки — платежів EBox робити не може. Зберігається на сервері EBox зашифрованим." error={error}>
        {(p) => <PasswordInput {...p} value={tokenText} onChange={(e) => setTokenText(e.target.value)} autoComplete="off" disabled={busy} />}
      </FormField>
      <Button type="submit" className="self-start" disabled={busy}>
        {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
        {busy ? 'Перевіряємо…' : `Підключити ${bank.name}`}
      </Button>
    </form>
  )
}

/** Будь-який банк — файл виписки (1С «обмін з клієнт-банком», Excel, CSV). Немає IBAN у файлі — просимо поле. */
function ImportForm({ onDone }) {
  const input = useRef(null)
  const [file, setFile] = useState(null)
  const [iban, setIban] = useState('')
  const [needIban, setNeedIban] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const send = async (picked, account) => {
    setBusy(true)
    setError('')
    setDone('')
    try {
      const r = await importBankFile(picked, account)
      setDone(`Додано операцій: ${r.added} з ${r.total}${r.period ? ` · з ${fmt(r.period.from)} по ${fmt(r.period.to)}` : ''}`)
      setFile(null)
      setNeedIban(false)
      setIban('')
      onDone()
    } catch (err) {
      if (err?.code === 'BANK_NEED_ACCOUNT') {
        setFile(picked)
        setNeedIban(true)
      }
      setError(err?.message || 'Не вдалося прочитати виписку')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <section aria-label="Інший банк — файл виписки" className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">Інший банк — файл виписки</h3>
      <p className="text-sm text-muted-foreground">
        Монобанк, Ощадбанк, ПУМБ та інші: збережіть в інтернет-банку виписку рахунку ФОП за потрібний період (Excel, CSV або 1С) і завантажте сюди. Ті
        самі операції вдруге не додаються — можна завантажувати виписку щомісяця чи одразу за рік.
      </p>
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xls,.csv,.txt"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0]
          if (picked) send(picked)
        }}
      />
      {needIban && file && (
        <FormField id="bank-iban" label={`IBAN рахунку для «${file.name}»`} description="У файлі немає номера рахунку — вкажіть, за який рахунок ця виписка.">
          {(p) => <Input {...p} value={iban} onChange={(e) => setIban(e.target.value.toUpperCase().replace(/\s/g, ''))} placeholder="UA00 0000 0000 0000 0000 0000 0000 0" autoComplete="off" />}
        </FormField>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {needIban && file ? (
          <Button type="button" disabled={busy || !/^UA\d{27}$/.test(iban)} onClick={() => send(file, iban)}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Завантажити з цим IBAN
          </Button>
        ) : (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileUp aria-hidden="true" />}
            {busy ? 'Читаємо виписку…' : 'Завантажити виписку'}
          </Button>
        )}
        {done && <span className="text-sm text-gs-green-fg">{done}</span>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
