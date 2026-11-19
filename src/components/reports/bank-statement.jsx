import { useEffect, useState } from 'react'
import { Loader2, RefreshCw, Wallet } from '@/components/icons'

import { Block, ListBox } from '@/components/list-box'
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
 * «Рахунок у банку» на сторінці «Звіти» (рішення власника 2026-11-19: виписка — тут, у декларації — лише сума): виписка
 * ПриватБанку за вибраний період. Зверху підсумок (ListBox рядками: надійшло → з них дохід / еквайринг / свої /
 * повернення / позики; списано → податки / витрати) → таблиця операцій: дата · контрагент (призначення сірим) · сума
 * (надходження зеленим) · «чим є» (Select лише для надходжень — правило для відправника назавжди). Банк не підключено —
 * пояснення й «Підключити ПриватБанк»; виписка не покриває період — червоний рядок і «Оновити виписку».
 */
export function BankStatement({ from, to, tin }) {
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
    <Block title="Рахунок у банку" actions={<span className="text-xs text-muted-foreground">ПриватБанк · виписка</span>}>
      {state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
          Беремо виписку…
        </p>
      )}
      {state.status === 'error' && <p className="text-sm text-muted-foreground">Виписку зараз не отримати: {state.message.replace(/[.\s]+$/, '')}.</p>}
      {state.status === 'ok' && !d.connected && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p className="text-sm text-muted-foreground">
            Перекази на рахунок без чека — теж дохід, а в ДПС їх немає. Підключіть ПриватБанк — і тут буде виписка, а в декларації — сума сама.
          </p>
          <Button type="button" variant="secondary" className="shrink-0 max-sm:w-full" onClick={() => openSettings('bank')}>
            <Wallet aria-hidden="true" />
            Підключити ПриватБанк
          </Button>
        </div>
      )}
      {state.status === 'ok' && d.connected && (
        <>
          {d.gaps.length > 0 && (
            <div role="alert" className="flex flex-col gap-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className="flex min-w-0 flex-col gap-1">
                <span>Виписка за цей період неповна — суми можуть бути меншими.</span>
                {d.gaps.map((g) => (
                  <span key={g.iban} className="text-xs">
                    {shortIban(g.iban)} — {g.from ? `є з ${dayFmt.format(new Date(g.from))} по ${dayFmt.format(new Date(g.to))}` : 'виписку ще беремо'}
                    {g.error ? ` · ${g.error}` : ''}
                  </span>
                ))}
              </span>
              <Button type="button" variant="secondary" className="shrink-0 max-sm:w-full" disabled={syncing} onClick={sync}>
                <RefreshCw className={cn(syncing && 'animate-spin')} aria-hidden="true" />
                {syncing ? 'Беремо виписку…' : 'Оновити виписку'}
              </Button>
            </div>
          )}
          <Totals totals={d.totals} />
          {d.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">За цей період операцій на рахунку немає</p>
          ) : (
            <>
              <div className="overflow-hidden surface rounded-2xl">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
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
    </Block>
  )
}

// підписи рядків підсумку (з малої — частина «надійшло» / «списано»; абревіатури як є)
const SUB_LABEL = {
  acquiring: 'еквайринг — уже в чеках ПРРО',
  own: 'свої кошти',
  refund: 'повернення',
  loan: 'позики й кредити',
  other: 'інше, не дохід',
  budget: 'податки й ЄСВ',
  expense: 'витрати',
}

/** Підсумок: надійшло (і з чого), списано (і на що) — рядками, нульові не показуємо. */
function Totals({ totals }) {
  const inKinds = ['income', 'acquiring', 'own', 'refund', 'loan', 'other']
  const inSum = inKinds.reduce((a, k) => a + (totals[k] ?? 0), 0)
  const outSum = (totals.budget ?? 0) + (totals.expense ?? 0)
  const rows = [
    { label: 'Надійшло на рахунок', value: inSum, strong: true },
    { label: 'з них дохід — у декларацію', value: totals.income, sub: true, tone: 'text-emerald-600 dark:text-emerald-400' },
    ...inKinds.slice(1).map((k) => ({ label: SUB_LABEL[k], value: totals[k], sub: true })),
    { label: 'Списано з рахунку', value: -outSum, strong: true },
    ...Object.keys(BANK_OUT_KINDS).map((k) => ({ label: SUB_LABEL[k], value: -(totals[k] ?? 0), sub: true })),
  ].filter((r) => r.strong || Math.abs(r.value ?? 0) >= 0.01)
  return (
    <ListBox as="ul" aria-label="Підсумок виписки">
      {rows.map((r) => (
        <li key={r.label} className={cn('flex items-center justify-between gap-4 py-3 pr-4 text-sm', r.sub ? 'pl-8 text-muted-foreground' : 'pl-4')}>
          <span className={cn('min-w-0', r.strong && 'font-medium')}>{r.label}</span>
          <span className={cn('tabular-nums', r.strong && 'font-medium', r.tone)}>{money(r.value ?? 0)}</span>
        </li>
      ))}
    </ListBox>
  )
}

/** Рядок операції; «чим є» — для надходжень Select (правило для відправника), для списань — текст. */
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
    <TableRow className="hover:bg-transparent">
      <TableCell className="tabular-nums">{shortDate.format(new Date(item.at))}</TableCell>
      <TableCell className="whitespace-normal">
        <span className="flex max-w-96 flex-col gap-1">
          <span>{item.name || 'Без назви'}</span>
          {item.purpose && <span className="line-clamp-2 text-xs text-muted-foreground">{item.purpose}</span>}
        </span>
      </TableCell>
      <TableCell className={cn('tabular-nums', incoming && item.kind === 'income' && 'text-emerald-600 dark:text-emerald-400')}>
        {incoming ? '+' : ''}
        {money(item.amount)}
      </TableCell>
      <TableCell>
        {incoming ? (
          <Select value={BANK_KINDS[item.kind] ? item.kind : 'other'} onValueChange={change} disabled={!item.ruleKey || busy}>
            <SelectTrigger aria-label="Чим є цей платіж" className="h-9 w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(BANK_KINDS).map(([value, label]) => (
                <SelectItem key={value} value={value} className="min-h-9">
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
