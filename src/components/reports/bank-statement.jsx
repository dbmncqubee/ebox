import { useEffect, useState } from 'react'
import { Loader2, RefreshCw, Wallet } from 'lucide-react'

import { PANEL_DL, PANEL_HEADING } from '@/components/panel-styles'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { BANK_KINDS, BANK_OUT_KINDS, fetchBankStatement, setBankRule, shortIban, syncBank } from '@/lib/bank'
import { formatUah } from '@/lib/currencies'
import { cn } from '@/lib/utils'

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(v))
const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })
const shortDate = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' })
const PAGE = 50

/**
 * «Рахунок у банку» у «Звітах» (повернуто 2026-11-30, рішення власника: «у ДПС потрапляють і чеки, і перекази на рахунок —
 * показувати повну суму»). Виписка СВОГО рахунку ФОП за вибраний період: повний дохід (чеки + на рахунок без чека) →
 * з чого надходження й на що списання → операції: дата · контрагент (призначення сірим) · сума · «чим є» (для надходжень —
 * вибір, правило для відправника назавжди). Банк не підключено — пояснення й «Підключити банк»; виписка неповна — «Оновити».
 * checks — виручка чеками за той самий період (зі звіту сторінки).
 */
export function BankStatement({ from, to, tin, checks }) {
  const openSettings = useAccountSettings()
  const [state, setState] = useState({ status: 'loading', data: null, message: '' })
  const [shown, setShown] = useState(PAGE)
  const [syncing, setSyncing] = useState(false)
  const load = async () => {
    try {
      setState({ status: 'ok', data: await fetchBankStatement(from, to, tin), message: '' })
    } catch (err) {
      setState({ status: 'error', data: null, message: err?.message || 'Не вдалося взяти виписку банку' })
    }
  }
  useEffect(() => {
    setState((s) => ({ ...s, status: 'loading' }))
    setShown(PAGE)
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from.getTime(), to.getTime(), tin])

  const sync = async () => {
    setSyncing(true)
    try {
      await syncBank()
    } finally {
      setSyncing(false)
      load()
    }
  }

  const d = state.data
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className={PANEL_HEADING}>Рахунок у банку</h2>
        <p className="text-xs text-muted-foreground">Каса передає в ДПС чеки; оплати на рахунок без чека — теж дохід. Разом — повний дохід, як у декларації.</p>
      </div>
      {state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
          Беремо виписку…
        </p>
      )}
      {state.status === 'error' && <p className="text-sm text-muted-foreground">Виписку зараз не отримати: {state.message.replace(/[.\s]+$/, '')}.</p>}
      {state.status === 'ok' && !d.connected && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gs-amber-fg">Рахунок у банку не підключено — тут лише чеки, переказів на рахунок без чека немає.</p>
          <Button type="button" variant="secondary" className="shrink-0" onClick={() => openSettings?.('bank')}>
            <Wallet aria-hidden="true" />
            Підключити банк
          </Button>
        </div>
      )}
      {state.status === 'ok' && d.connected && (
        <>
          {d.gaps.length > 0 && (
            <div role="alert" className="flex flex-col gap-3 text-sm text-gs-amber-fg sm:flex-row sm:items-center sm:justify-between">
              <span className="flex min-w-0 flex-col gap-1">
                <span>Виписка за цей період неповна — суми можуть бути меншими.</span>
                {d.gaps.map((g) => (
                  <span key={g.iban} className="text-xs">
                    {shortIban(g.iban)} — {g.from ? `є з ${dayFmt.format(new Date(g.from))} по ${dayFmt.format(new Date(g.to))}` : 'виписку ще беремо'}
                    {g.error ? ` · ${g.error}` : ''}
                  </span>
                ))}
              </span>
              {d.gaps.some((g) => g.api) ? (
                <Button type="button" variant="secondary" className="shrink-0" disabled={syncing} onClick={sync}>
                  <RefreshCw className={cn(syncing && 'animate-spin')} aria-hidden="true" />
                  {syncing ? 'Беремо виписку…' : 'Оновити виписку'}
                </Button>
              ) : (
                <Button type="button" variant="secondary" className="shrink-0" onClick={() => openSettings?.('bank')}>
                  <Wallet aria-hidden="true" />
                  Додати виписку
                </Button>
              )}
            </div>
          )}
          {d.noRate > 0 && <p className="text-sm text-gs-amber-fg">Курс НБУ для {d.noRate} валютних операцій зараз не отримати — вони поки не враховані.</p>}
          <Totals totals={d.totals} checks={checks} />
          {d.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">За цей період операцій на рахунку немає</p>
          ) : (
            <>
              <div className={TABLE_FRAME}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Дата</TableHead>
                      <TableHead>Контрагент</TableHead>
                      <TableHead>Сума</TableHead>
                      <TableHead>Чим є</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...d.items]
                      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
                      .slice(0, shown)
                      .map((item) => (
                        <Row key={item.key} item={item} onChange={load} />
                      ))}
                  </TableBody>
                </Table>
              </div>
              {d.items.length > shown && (
                <Button type="button" variant="secondary" className="self-center" onClick={() => setShown((n) => n + PAGE)}>
                  Показати ще
                </Button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

// підписи рядків (з малої — частина «надійшло» / «списано»)
const SUB_LABEL = {
  acquiring: 'еквайринг — уже в чеках',
  cash: 'готівка з каси — уже в чеках',
  own: 'свої кошти',
  refund: 'повернення',
  loan: 'позики й кредити',
  other: 'інше, не дохід',
  budget: 'податки й ЄСВ',
  expense: 'витрати',
}

/** Повний дохід (чеки + на рахунок) → надійшло (з чого) → списано (на що); нульові рядки не показуємо. */
function Totals({ totals, checks }) {
  const inKinds = ['income', 'acquiring', 'cash', 'own', 'refund', 'loan', 'other']
  const inSum = inKinds.reduce((a, k) => a + (totals[k] ?? 0), 0)
  const outSum = (totals.budget ?? 0) + (totals.expense ?? 0)
  const income = totals.income ?? 0
  const rows = [
    ...(checks != null
      ? [
          { label: 'Чеки (готівка й картка)', value: checks },
          { label: 'На рахунок без чека', value: income, tone: 'text-gs-green-fg' },
          { label: 'Повний дохід', value: Math.round((checks + income) * 100) / 100, strong: true },
        ]
      : []),
    { label: 'Надійшло на рахунок', value: inSum, strong: true },
    { label: 'з них дохід', value: income, sub: true },
    ...inKinds.slice(1).map((k) => ({ label: SUB_LABEL[k], value: totals[k], sub: true })),
    { label: 'Списано з рахунку', value: -outSum, strong: true },
    ...Object.keys(BANK_OUT_KINDS).map((k) => ({ label: SUB_LABEL[k], value: -(totals[k] ?? 0), sub: true })),
  ].filter((r) => r.strong || Math.abs(r.value ?? 0) >= 0.01)
  return (
    <dl className={cn(PANEL_DL, '[&>dd]:tabular-nums')}>
      {rows.map((r) => [
        <dt key={`${r.label}-t`} className={cn(r.strong && 'font-medium text-foreground!', r.sub && 'pl-4')}>
          {r.label}
        </dt>,
        <dd key={`${r.label}-d`} className={cn(r.strong && 'font-semibold', r.tone)}>
          {money(r.value ?? 0)}
        </dd>,
      ])}
    </dl>
  )
}

/** Рядок операції; «чим є» — для надходжень вибір (правило для відправника), для списань — текст. */
function Row({ item, onChange }) {
  const [busy, setBusy] = useState(false)
  const incoming = item.amount > 0
  const change = async (kind) => {
    if (!item.ruleKey) return
    setBusy(true)
    try {
      await setBankRule(item.ruleKey, kind)
      await onChange()
    } finally {
      setBusy(false)
    }
  }
  return (
    <TableRow>
      <TableCell className="tabular-nums">{shortDate.format(new Date(item.at))}</TableCell>
      <TableCell className="whitespace-normal">
        <span className="flex max-w-96 flex-col gap-1">
          <span>{item.name || 'Без назви'}</span>
          {item.purpose && <span className="line-clamp-2 text-xs text-muted-foreground">{item.purpose}</span>}
        </span>
      </TableCell>
      <TableCell className={cn('tabular-nums', incoming && item.kind === 'income' && 'text-gs-green-fg')}>
        {incoming ? '+' : ''}
        {money(item.amount)}
        {item.currency && (
          <span className="block text-xs text-muted-foreground">
            {String(item.original).replace('.', ',')} {item.currency} × {String(item.rate).replace('.', ',')} (НБУ)
          </span>
        )}
      </TableCell>
      <TableCell>
        {incoming ? (
          <Select value={BANK_KINDS[item.kind] ? item.kind : 'other'} onValueChange={change} disabled={!item.ruleKey || busy}>
            <SelectTrigger aria-label="Чим є цей платіж" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(BANK_KINDS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-sm text-muted-foreground">{BANK_OUT_KINDS[item.kind] ?? 'Витрата'}</span>
        )}
      </TableCell>
    </TableRow>
  )
}
