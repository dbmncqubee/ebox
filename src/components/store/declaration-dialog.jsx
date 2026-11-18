import { useEffect, useMemo, useState } from 'react'
import { CircleCheck, FilePlus2, Loader2, Pencil, Plus, RefreshCw, Wallet, X } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { DeclarationTiles } from '@/components/reports/declaration-tiles'
import { PeriodStepper } from '@/components/reports/period-picker'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
import { useAuth } from '@/hooks/use-auth'
import { useKep } from '@/hooks/use-kep'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { formatUah } from '@/lib/currencies'
import {
  annualLines,
  DECLARATION_PERIODS,
  declarationLines,
  declarationRange,
  declarationXml,
  detailsProblems,
  fetchPayerCard,
  LINE_TITLES,
  prroIncome,
  dpsIncomeFor,
  fetchDpsIncome,
  incomeLimit,
  isMonthFlag,
  groupTaxBase,
  maxMonthlyTax,
  minWageOf,
  unsupportedChars,
} from '@/lib/declaration'
import { updateOwnNetwork } from '@/lib/networks'
import { addReport, filedFor, getReportsSnapshot } from '@/lib/report-history'
import { prroOf } from '@/lib/prro'
import { storeEvents } from '@/lib/shifts'
import { cn, round2 } from '@/lib/utils'
import { ListBox } from '@/components/list-box'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BANK_KINDS, fetchBankIncome, setBankRule, shortIban, syncBank } from '@/lib/bank'

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))
const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })
/** Сума з поля («1 234,50» → 1234.5); порожньо — 0. */
const parseMoney = (text) => {
  const v = Number(String(text ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(v) ? round2(v) : NaN
}

/** Останній квартал, що вже закінчився: { year, q }. */
function lastEndedQuarter(now = new Date()) {
  const q = Math.floor(now.getMonth() / 3)
  return q === 0 ? { year: now.getFullYear() - 1, q: 4 } : { year: now.getFullYear(), q }
}

/**
 * Вікно «Декларація ФОП 3 групи» (лише власник): період (сегменти «I квартал … Рік» → ‹ рік ›) →
 * «Реквізити» — САМІ: РНОКПП і ПІБ із ключа КЕП, адреса, податкова (назва й код), КВЕД, група й ПДВ — з
 * Електронного кабінету ДПС (сервер EBox читає облікову картку ключем КЕП власника щоразу, як відкрили вікно);
 * показуються коротким блоком «з кабінету ДПС», без кнопок; поля — лише коли кабінет не відповів і даних немає.
 * Рядки 13 і 24 (податок і збір попередньої декларації року) — самі: з уже сформованої декларації за попередній
 * період в «Історії звітів» (подана — першою), інакше розраховані за чеками; видно в таблиці рядків з поясненням.
 * Реквізити зберігаються в мережах ФОП (учасники їх не бачать) → «Розрахунок»: дохід через ПРРО з початку року — з УСІХ мереж
 * власника, де ФОП із цим РНОКПП (декларація одна на ФОП, скільки б не було бізнесів), з розбивкою за мережами
 * (бойові чеки мінус повернення) + інший дохід без чека, ставка 5 % / 3 %, рядки 13 і 24 з попередньої
 * декларації → рядки декларації → «Сформувати»: декларація з’являється в «Історії звітів» і праворуч (A4,
 * «Зберегти XML» — F0103309 для «Імпортувати XML» в Електронному кабінеті, «Позначити поданою»).
 * Лише після кінця періоду. EBox нічого не підписує й не надсилає: перевіряє й подає власник у кабінеті.
 * onFormed(запис історії) — сформовано.
 */
const OLD_DEFAULT_KVED = 'Роздрібна торгівля в неспеціалізованих магазинах переважно продуктами харчування, напоями та тютюновими виробами'
const savedKveds = (list) => {
  const real = (list ?? []).filter((k) => !(k.code === '47.11' && k.name === OLD_DEFAULT_KVED && list.length === 1))
  return real.length ? real : [{ code: '', name: '' }]
}

/** Реквізити з останньої поданої й прийнятої ДПС декларації цього РНОКПП (назва ДПІ й адреса — як їх записала ДПС). */
function fromLastFiled(tin) {
  const last = getReportsSnapshot()
    .filter((r) => r.dps && !/не\s*прийн|відмов/i.test(r.dps.status ?? '') && r.declaration?.details?.tin === String(tin ?? '').trim())
    .sort((a, b) => String(b.filedAt).localeCompare(String(a.filedAt)))[0]
  const d = last?.declaration?.details
  if (!d) return {}
  return {
    ...(d.address ? { address: d.address } : {}),
    ...(d.stiName ? { stiName: d.stiName } : {}),
    ...(d.stiCode ? { stiCode: d.stiCode } : {}),
  }
}

export function DeclarationDialog({ networks, reports = [], regime = null, open, onOpenChange, onFormed }) {
  const { currentUser } = useAuth()
  const openShifts = useShifts()
  const history = useShiftHistory()
  // ФОП 1–2 групи — одна річна декларація F0103407 (тип платника — з кабінету ДПС, lib/tax-regime.js); 3 група — F0103309
  const annual = regime?.key === 'fop12'
  const group = annual ? (regime.group === '1' ? '1' : '2') : '3'
  const form = annual ? 'F0103407' : 'F0103309'
  const start = annual ? { year: new Date().getFullYear() - 1, q: 4 } : lastEndedQuarter()
  const [year, setYear] = useState(start.year)
  const [q, setQ] = useState(start.q)

  // РНОКПП ФОП мережі: з реквізитів декларації або з кас ДПС
  const tinOf = (n) => n.declaration?.tin || prroOf(n)?.subject?.taxId || ''
  // реквізити, збережені для ІНШОГО РНОКПП (ключ КЕП замінили на іншу людину), не підставляємо
  const keyTin = String(useKep()?.taxId ?? '').trim()
  const savedAny = networks.find((n) => n.declaration)?.declaration ?? {}
  const saved = keyTin && savedAny.tin && savedAny.tin !== keyTin ? {} : savedAny
  const unit = networks.map((n) => prroOf(n)?.units?.[0]).find(Boolean)
  const [details, setDetails] = useState(() => ({
    tin: saved.tin ?? (keyTin || networks.map(tinOf).find(Boolean)) ?? '',
    name: saved.name ?? [currentUser?.lastName, currentUser?.firstName, currentUser?.middleName].filter(Boolean).join(' '),
    address: saved.address ?? '',
    stiName: saved.stiName ?? '',
    stiCode: saved.stiCode ?? '',
    // КВЕД — лише справжні: з кабінету ДПС або введені людиною (колишній шаблон 47.11 відкидаємо — його не з кабінету взято)
    kveds: savedKveds(saved.kveds),
    email: saved.email ?? '',
    phone: saved.phone ?? '',
    employees: saved.employees ?? '0',
  }))
  const [rate, setRate] = useState(saved.rate ?? (unit?.ipn ? 3 : 5))
  const [extra, setExtra] = useState('')
  // 1–2 група: єдиний податок на місяць (місцева ставка; підказка — найбільша за законом), місяців на групі, МЗП на 1 січня
  const [monthlyText, setMonthlyText] = useState('')
  const [monthsText, setMonthsText] = useState('')
  const [minWageText, setMinWageText] = useState('')
  const [since, setSince] = useState(null) // з якої дати платник ЄП (кабінет ДПС)
  const [editing, setEditing] = useState(false) // «Змінити» — показати поля замість обчислених значень
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cabinet, setCabinet] = useState({ state: 'idle', message: '', group: '' }) // idle | loading | ok | error
  // дохід — з офіційних Z-звітів ДПС усіх кас ФОП (не з продажів EBox): { state, progress, data, message }
  const [dps, setDps] = useState({ state: 'idle', progress: null, data: null, message: '' })

  // реквізити з кабінету ДПС: поверх наявних, лише непорожні поля; КВЕД — увесь список
  const loadFromCabinet = async () => {
    const network = networks.find((n) => tinOf(n) === details.tin.trim()) ?? networks[0]
    if (!network) return
    setCabinet({ state: 'loading', message: '', group: '' })
    try {
      const card = await fetchPayerCard(network.id)
      setDetails((d) => ({
        ...d,
        ...(card.tin ? { tin: card.tin } : {}),
        ...(card.name ? { name: card.name.replace(/^ФОП\s+/i, '') } : {}),
        ...(card.address ? { address: card.address } : {}),
        ...(card.stiName ? { stiName: card.stiName } : {}),
        ...(card.stiCode ? { stiCode: card.stiCode } : {}),
        ...(card.kveds?.length ? { kveds: card.kveds } : {}),
        ...fromLastFiled(card.tin || d.tin),
      }))
      if (card.vatPayer) setRate(3)
      if (card.singleTaxSince) setSince(card.singleTaxSince)
      setCabinet({ state: 'ok', message: '', group: card.group ?? '', noKved: !card.kveds?.length })
    } catch (err) {
      setCabinet({ state: 'error', message: err?.message || 'Не вдалося отримати дані з кабінету ДПС', group: '' })
    }
  }
  // відкрили вікно — реквізити з кабінету ДПС (там завжди актуальні дані)
  useEffect(() => {
    if (open) loadFromCabinet()
  }, [open])

  // дохід з ДПС: Z-звіти всіх ПРРО платника за рік (власна мережа — для ключа КЕП власника)
  const loadDps = async () => {
    const network = networks.find((n) => tinOf(n) === details.tin.trim()) ?? networks[0]
    if (!network) return
    setDps({ state: 'loading', progress: null, data: null, message: '' })
    try {
      const data = await fetchDpsIncome(network.id, year, (progress) => setDps((x) => ({ ...x, progress })))
      setDps({ state: 'ok', progress: null, data, message: '' })
    } catch (err) {
      setDps({ state: 'error', progress: null, data: null, message: err?.message || 'Не вдалося отримати Z-звіти з ДПС' })
    }
  }
  useEffect(() => {
    if (open) loadDps()
  }, [open, year])

  // дохід на рахунок без чека — з виписок банків (server/bank.js): API банку або завантажений файл; «дірки» — додати виписку
  const [bank, setBank] = useState({ state: 'idle', data: null, message: '' })
  const [bankOpen, setBankOpen] = useState(false) // список надходжень
  const [bankSyncing, setBankSyncing] = useState(false)
  const openAccountSettings = useAccountSettings()
  const loadBank = async () => {
    setBank((b) => ({ ...b, state: 'loading', message: '' }))
    try {
      const r = declarationRange(year, q)
      setBank({ state: 'ok', data: await fetchBankIncome(r.from, r.to, details.tin.trim()), message: '' })
    } catch (err) {
      setBank({ state: 'error', data: null, message: err?.message || 'Не вдалося взяти виписку банку' })
    }
  }
  useEffect(() => {
    if (open) loadBank()
  }, [open, year, q])

  // мережі цього ФОП: з тим самим РНОКПП (мережа без РНОКПП — лише коли мережа одна)
  const included = useMemo(() => {
    const same = networks.filter((n) => tinOf(n) && tinOf(n) === details.tin.trim())
    return same.length ? same : networks.length === 1 ? networks : []
  }, [networks, details.tin])
  const range = declarationRange(year, q)
  const byNetwork = useMemo(
    () =>
      included.map((n) => {
        const events = n.stores.flatMap((st) => storeEvents(st.id, openShifts, history))
        return { network: n, events, income: prroIncome(events, range.from, range.to) }
      }),
    [included, openShifts, history, range.from.getTime(), range.to.getTime()]
  )
  const events = byNetwork.flatMap((b) => b.events)
  // офіційний дохід — Z-звіти ДПС; продажі EBox — лише запасний варіант, якщо ДПС не відповіла
  const dpsNow = dpsIncomeFor(dps.data, range.from, range.to)
  const eboxIncome = round2(byNetwork.reduce((acc, b) => acc + b.income, 0))
  const income = dpsNow ? dpsNow.total : eboxIncome
  // дохід за способом оплати (рішення власника 2026-11-18: «не все однією купою»): чеки — готівка / картка / інші форми
  // (Z-звіти ДПС) і оплати на розрахунковий рахунок без чека (поле нижче)
  const paid = dpsNow
    ? (() => {
        const cash = round2(dpsNow.registrars.reduce((a, r) => a + (r.cash ?? 0), 0))
        const card = round2(dpsNow.registrars.reduce((a, r) => a + (r.card ?? 0), 0))
        return { cash, card, other: round2(dpsNow.total - cash - card) }
      })()
    : null
  // підключено банк — сума з виписки САМА (поле — лише за «Змінити»); не підключено — поле, як досі
  const bankConnected = bank.state === 'ok' && bank.data?.connected
  const bankGaps = bankConnected ? bank.data.gaps : []
  const extraValue = extra.trim() ? parseMoney(extra) : bankConnected ? bank.data.income : 0
  const total = round2(income + (Number.isFinite(extraValue) ? extraValue : 0))
  // попередня декларація цього року — за даними ПРРО (без іншого доходу); можна виправити вручну
  // попередня декларація цього року: подана (з кабінету ДПС — першою) або сформована в EBox, інакше — за чеками
  const previous = q > 1
    ? getReportsSnapshot()
        .filter((r) => r.kind === 'declaration' && r.declaration?.year === year && r.declaration?.q === q - 1 && r.declaration?.details?.tin === details.tin.trim())
        // подана в ДПС (з кабінету — найточніше; остання за датою, якщо була нова звітна чи уточнююча) → позначена → свіжіша
        .sort(
          (a, b) =>
            Number(Boolean(b.dps)) - Number(Boolean(a.dps)) ||
            Number(Boolean(b.filedAt)) - Number(Boolean(a.filedAt)) ||
            String(b.filedAt ?? b.createdAt).localeCompare(String(a.filedAt ?? a.createdAt))
        )[0]
    : null
  const priorTo = q > 1 ? declarationRange(year, q - 1).to : range.from
  const priorIncome = q > 1 ? (dps.data ? dpsIncomeFor(dps.data, range.from, priorTo).total : prroIncome(events, range.from, priorTo)) : 0
  const prior12 = previous ? previous.declaration.lines.R012G3 ?? 0 : round2((priorIncome * rate) / 100)
  const prior23 = previous ? previous.declaration.lines.R023G3 ?? 0 : round2(priorIncome / 100)
  const priorNote = q === 1 ? '' : previous
    ? `з декларації за ${DECLARATION_PERIODS[q - 2].label.toLocaleLowerCase('uk')} ${year}${previous.filedAt ? ' (подана)' : ''}`
    : `розраховано за ${dps.data ? 'Z-звітами ДПС' : 'чеками'} за ${DECLARATION_PERIODS[q - 2].label.toLocaleLowerCase('uk')} ${year}`
  // 1–2 група: порожнє поле — підказка (найбільша ставка, місяці з дати реєстрації платником ЄП, МЗП з закону про бюджет)
  const sinceYear = since ? Number(since.slice(0, 4)) : null
  const monthsDefault = sinceYear === year ? 13 - Number(since.slice(5, 7)) : sinceYear > year ? 0 : 12
  // ставка ЄП — САМА (рішення власника 2026-11-19: «навіщо поля, якщо дані є»): відсоток із поданої річної декларації
  // минулого року (ЄП за квартали ÷ місяці ÷ база того року) × база цього року; немає її — найбільша ставка
  const prevAnnual = annual
    ? reports.find(
        (r) => r.declaration?.form === 'F0103407' && r.declaration?.year === year - 1 && r.dps && !/не\s*прийн|відмов/i.test(r.dps.status ?? '') && (!r.declaration.details?.tin || r.declaration.details.tin === details.tin.trim())
      )
    : null
  const autoRate = (() => {
    if (!prevAnnual) return null
    const l = prevAnnual.declaration.lines ?? {}
    const g = group === '1' ? '02' : '03'
    const paidPrev = [1, 2, 3, 4].reduce((a, k) => a + (l[`R${g}G${k}`] ?? 0), 0)
    const monthsPrev = (prevAnnual.declaration.xml?.match(/<R08G\d+>1<\/R08G\d+>/g) ?? []).length || 12
    if (!paidPrev) return null
    const pct = Math.round(((paidPrev / monthsPrev) / groupTaxBase(group, year - 1)) * 10000) / 100
    return pct > 0 && pct <= 20 ? pct : null
  })()
  const monthlyAuto = autoRate ? round2((groupTaxBase(group, year) * autoRate) / 100) : maxMonthlyTax(group, year)
  const monthlySource = autoRate
    ? `${String(autoRate).replace('.', ',')} % ${group === '1' ? 'прожиткового мінімуму' : 'мінімальної зарплати'} — як у декларації за ${year - 1}`
    : `найбільша ставка (${group === '1' ? '10 % прожиткового мінімуму' : '20 % мінімальної зарплати'}); у вашої ради може бути менша`
  const monthly = monthlyText.trim() ? parseMoney(monthlyText) : monthlyAuto
  const months = monthsText.trim() ? Number(monthsText) : monthsDefault
  const minWage = minWageText.trim() ? parseMoney(minWageText) : minWageOf(year)
  const monthlyOk = Number.isFinite(monthly) && monthly >= 0
  const monthsOk = Number.isInteger(months) && months >= 0 && months <= 12
  const minWageOk = Number.isFinite(minWage) && minWage > 0
  const annualOk = monthlyOk && monthsOk && minWageOk
  const lines = annual
    ? annualLines({ group, income: total, monthly: annualOk ? monthly : 0, months: annualOk ? months : 0, minWage: annualOk ? minWage : 0 })
    : declarationLines({ income: total, rate, prior12: q > 1 ? prior12 : 0, prior23: q > 1 ? prior23 : 0 })
  const quarterKey = (k) => `R${group === '1' ? '02' : '03'}G${k}`
  const taxSum = annual ? round2([1, 2, 3, 4].reduce((a, k) => a + (lines[quarterKey(k)] ?? 0), 0)) : lines.R014G3
  const levySum = annual ? lines.R022G3 : lines.R025G3

  const problems = detailsProblems(details)
  // поля — коли чогось бракує, кабінет не відповів або натиснули «Змінити»
  const showFields = cabinet.state !== 'loading' && Object.keys(problems).length > 0
  const numbersOk = Number.isFinite(extraValue) && (!annual || annualOk)
  // ДПС віддала не всі Z-звіти — дохід неповний: декларацію не формуємо (подати з неповним доходом — порушення)
  const dpsGaps = dps.state === 'ok' ? dps.data?.errors ?? [] : []
  const ended = new Date() >= range.opensAt
  // за цей період декларацію вже подано (з EBox чи кабінету) — ще одну «звітну» не формуємо
  const alreadyFiled = filedFor(reports, { tin: details.tin, year, q })
  const set = (key) => (event) => setDetails((d) => ({ ...d, [key]: event.target.value }))
  const show = (key) => (touched ? problems[key] : undefined)

  const save = async () => {
    setTouched(true)
    setError('')
    if (Object.keys(problems).length || !numbersOk) return
    const { xml, fileName } = declarationXml({ details, year, q, lines, form })
    const bad = unsupportedChars(xml)
    if (bad.length) {
      setError(`Знаки, яких немає в кодуванні ДПС: ${bad.join(' ')} — замініть їх`)
      return
    }
    setBusy(true)
    try {
      // реквізити — в усіх мережах ФОП; запис історії — копією в кожній (видно з будь-якої мережі)
      const targets = included.length ? included : networks.slice(0, 1)
      const groupId = crypto.randomUUID?.() ?? String(Date.now())
      let first = null
      for (const n of targets) {
        await updateOwnNetwork(n.id, (x) => ({ ...x, declaration: { ...details, rate, ...(annual ? { monthly } : {}) } }))
        const record = addReport({
          networkId: n.id,
          groupId,
          kind: 'declaration',
          storeIds: null,
          scopeLabel: targets.length > 1 ? `Усі бізнеси ФОП (${targets.length})` : 'Усі магазини',
          period: { kind: 'declaration', from: range.from.toISOString(), to: range.to.toISOString(), label: `${range.period.label} ${year}`, bucket: 'month' },
          fiscal: true,
          totals: { net: lines.R008G3, tax: taxSum, levy: levySum },
          declaration: {
            form,
            group,
            year,
            q,
            rate,
            ...(annual ? { monthly, months, minWage } : {}),
            lines,
            details,
            xml,
            fileName,
            source: dpsNow ? 'dps' : 'ebox',
            // дохід за способом оплати — для перегляду на A4 і в історії
            income: { receipts: round2(income), ...(paid ?? {}), account: Number.isFinite(extraValue) ? round2(extraValue) : 0 },
            registrars: dpsNow ? dpsNow.registrars.map((r) => ({ fiscal: r.fiscal, name: r.name, income: r.income })) : [],
            networks: byNetwork.map((b) => ({ name: b.network.name, income: b.income })),
          },
        })
        first ??= record
      }
      onOpenChange(false)
      onFormed?.(first)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Декларація ФОП {group} групи</DialogTitle>
        </DialogHeader>

        {/* період: ‹ рік › і чотири плитки зі станом (подано / подати до… / ще рано) — ті самі, що в «Історії декларацій» */}
        <section aria-label="Період" className="flex flex-col gap-3">
          <PeriodStepper
            className="justify-between sm:justify-start"
            labelClassName="w-12"
            label={String(year)}
            what="рік"
            onPrev={() => setYear((y) => y - 1)}
            onNext={() => setYear((y) => y + 1)}
            nextDisabled={year >= new Date().getFullYear()}
          />
          <DeclarationTiles year={year} reports={reports} periods={regime?.periods} selectedQ={q} onPick={(info) => setQ(info.period.q)} compact />
        </section>

        <section aria-labelledby="decl-details" className="flex flex-col gap-4">
          <h3 id="decl-details" className="text-sm font-medium">
            Реквізити
          </h3>
          {cabinet.state === 'loading' && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              Беремо дані з Електронного кабінету ДПС…
            </p>
          )}
          {cabinet.state === 'error' && (
            // кабінет не відповів: збережені реквізити лишаються; немає їх — поля нижче
            <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/50 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className="min-w-0 sm:flex-1">
                {cabinet.message.replace(/[.\s]+$/, '')}.{showFields ? ' Заповніть те, чого бракує, — EBox запам’ятає.' : ' Показано збережені дані.'}
              </span>
              <Button type="button" variant="secondary" className="max-sm:w-full" onClick={loadFromCabinet}>
                <RefreshCw aria-hidden="true" />
                Спробувати ще раз
              </Button>
            </div>
          )}
          {cabinet.group && cabinet.group !== group && !(annual && /^[12]$/.test(cabinet.group)) && (
            <p role="alert" className="text-sm text-destructive">
              У кабінеті ДПС ви — платник єдиного податку {cabinet.group} групи, а ця декларація ({form}) — для {group} групи. Відкрийте «Звіти» знову — EBox візьме правильну.
            </p>
          )}
          {showFields ? (
            <>
            {cabinet.state === 'ok' && cabinet.noKved && (
              <p className="text-sm text-muted-foreground">Кабінет ДПС не віддав видів діяльності — впишіть свій КВЕД один раз, EBox запам’ятає.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="decl-tin" label="РНОКПП" error={show('tin')}>
                {(p) => <Input {...p} value={details.tin} onChange={set('tin')} inputMode="numeric" maxLength={10} className="font-mono" autoComplete="off" />}
              </FormField>
              <FormField id="decl-name" label="Прізвище, ім’я, по батькові" error={show('name')}>
                {(p) => <Input {...p} value={details.name} onChange={set('name')} autoComplete="off" />}
              </FormField>
              <FormField id="decl-address" label="Податкова адреса" error={show('address')} className="sm:col-span-2">
                {(p) => <Input {...p} value={details.address} onChange={set('address')} placeholder="Як у реєстрі: область, місто, вулиця, будинок" autoComplete="off" />}
              </FormField>
              <FormField id="decl-sti" label="Податкова (ДПС), назва" error={show('stiName')}>
                {(p) => <Input {...p} value={details.stiName} onChange={set('stiName')} placeholder="Наприклад: ГУ ДПС у м. Києві" autoComplete="off" />}
              </FormField>
              <FormField id="decl-sti-code" label="Код ДПС" error={show('stiCode')}>
                {(p) => <Input {...p} value={details.stiCode} onChange={set('stiCode')} inputMode="numeric" maxLength={4} className="font-mono" placeholder="2650" autoComplete="off" />}
              </FormField>
              <FormField id="decl-email" label="Пошта" optional error={show('email')}>
                {(p) => <Input {...p} type="email" value={details.email} onChange={set('email')} autoComplete="off" />}
              </FormField>
              <FormField id="decl-phone" label="Телефон" optional error={show('phone')}>
                {(p) => <Input {...p} value={details.phone} onChange={set('phone')} placeholder="+380…" autoComplete="off" />}
              </FormField>
              <FormField id="decl-employees" label="Найманих працівників">
                {(p) => <Input {...p} value={details.employees} onChange={set('employees')} inputMode="numeric" autoComplete="off" />}
              </FormField>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm leading-none font-medium">Види діяльності (КВЕД)</span>
              {details.kveds.map((k, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`КВЕД ${i + 1}, код`}
                    value={k.code}
                    onChange={(e) => setDetails((d) => ({ ...d, kveds: d.kveds.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)) }))}
                    className="h-10 w-24 shrink-0 font-mono"
                    placeholder="47.11"
                  />
                  <Input
                    aria-label={`КВЕД ${i + 1}, назва`}
                    value={k.name}
                    onChange={(e) => setDetails((d) => ({ ...d, kveds: d.kveds.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }))}
                    className="h-10 min-w-0 flex-1"
                    placeholder="Назва виду діяльності"
                  />
                  <Hint label="Прибрати">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={`Прибрати КВЕД ${i + 1}`}
                      disabled={details.kveds.length === 1}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => setDetails((d) => ({ ...d, kveds: d.kveds.filter((_, j) => j !== i) }))}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </Hint>
                </div>
              ))}
              {show('kveds') && <p className="text-sm text-destructive">{show('kveds')}</p>}
              <Button type="button" variant="secondary" className="self-start" onClick={() => setDetails((d) => ({ ...d, kveds: [...d.kveds, { code: '', name: '' }] }))}>
                <Plus aria-hidden="true" />
                Додати КВЕД
              </Button>
            </div>
            </>
          ) : (
            // усе відомо — коротко, без полів
            <dl className="flex flex-col divide-y overflow-hidden surface rounded-2xl text-sm">
              {[
                ['Платник', details.name],
                ['РНОКПП', details.tin],
                ['Податкова адреса', details.address],
                ['Податкова', `${details.stiName} · ${details.stiCode}`],
                ['КВЕД', details.kveds.filter((k) => k.code.trim()).map((k) => `${k.code} ${k.name}`).join('; ')],
                ...(details.employees && details.employees !== '0' ? [['Найманих працівників', details.employees]] : []),
              ].map(([label, value]) => (
                <div key={label} className="flex gap-4 px-4 py-3">
                  <dt className="w-36 shrink-0 text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 flex-1 break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {cabinet.state === 'ok' && !showFields && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />
              Дані з Електронного кабінету ДПС
            </p>
          )}
        </section>

        <section aria-labelledby="decl-calc" className="flex flex-col gap-4">
          <h3 id="decl-calc" className="text-sm font-medium">
            Розрахунок · {range.period.label.toLocaleLowerCase('uk')} {year}
          </h3>
          {/* дохід — з фіскальних Z-звітів ДПС усіх кас ФОП (EBox, термінал банку, інші ПРРО), по касах */}
          {dps.state === 'loading' && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              Беремо Z-звіти всіх ваших кас з ДПС
              {dps.progress?.shifts ? `: ${dps.progress.read} з ${dps.progress.shifts} змін` : '…'}
            </p>
          )}
          {dps.state === 'error' && (
            <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/50 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className="min-w-0 sm:flex-1">
                {dps.message.replace(/[.\s]+$/, '')}. Нижче — лише продажі через каси EBox; дохід з інших кас (термінал банку тощо) не враховано.
              </span>
              <Button type="button" variant="secondary" className="max-sm:w-full" onClick={loadDps}>
                <RefreshCw aria-hidden="true" />
                Спробувати ще раз
              </Button>
            </div>
          )}
          <ListBox as="ul" aria-label="Дохід з 1 січня">
            {dpsNow
              ? dpsNow.registrars.length > 1 &&
                dpsNow.registrars.map((r) => (
                  <li key={r.fiscal} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate">{r.name}</span>
                      <span className="truncate text-xs text-muted-foreground tabular-nums">
                        ПРРО {r.fiscal}
                        {r.object ? ` · ${r.object}` : ''}
                      </span>
                    </span>
                    <span className="tabular-nums">{money(r.income)}</span>
                  </li>
                ))
              : byNetwork.length > 1 &&
                byNetwork.map((b) => (
                  <li key={b.network.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                    <span className="min-w-0 truncate">{b.network.name}</span>
                    <span className="tabular-nums">{money(b.income)}</span>
                  </li>
                ))}
            <li className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
              <span className="flex min-w-0 flex-col gap-1">
                <span>{dpsNow ? 'Чеки з 1 січня за Z-звітами ДПС' : 'Чеки з 1 січня — продажі через каси EBox'}</span>
                {dpsNow && <span className="text-xs text-muted-foreground">усі ваші ПРРО, без тестових чеків</span>}
              </span>
              <span className="font-medium tabular-nums">{dps.state === 'loading' ? '…' : money(income)}</span>
            </li>
            {/* чеки за способом оплати і оплати на рахунок без чека — окремо, не однією сумою */}
            {paid &&
              [
                ['готівка', paid.cash],
                ['картка', paid.card],
                ['інші форми в чеках (переказ тощо)', paid.other],
              ]
                .filter(([, v]) => Math.abs(v) >= 0.01)
                .map(([label, v]) => (
                  <li key={label} className="flex items-center justify-between gap-4 py-3 pr-4 pl-8 text-sm text-muted-foreground">
                    <span className="min-w-0">{label}</span>
                    <span className="tabular-nums">{money(v)}</span>
                  </li>
                ))}
            {(bankConnected || (Number.isFinite(extraValue) && extraValue > 0)) && (
              <li className="flex flex-col gap-3 px-4 py-3 text-sm">
                <span className="flex items-center justify-between gap-4">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span>На розрахунковий рахунок без чека</span>
                    <span className="text-xs text-muted-foreground">
                      {extra.trim()
                        ? 'введено вручну'
                        : `з виписки банку · еквайринг ${money(bank.data.totals.acquiring)}, свої ${money(bank.data.totals.own)} і повернення ${money(bank.data.totals.refund)} — не дохід`}
                    </span>
                  </span>
                  <span className="font-medium tabular-nums">{bank.state === 'loading' ? '…' : money(extraValue)}</span>
                </span>
                {bankConnected && bank.data.items.length > 0 && (
                  <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => setBankOpen((v) => !v)}>
                    {bankOpen ? 'Сховати надходження' : `Надходження на рахунок: ${bank.data.items.length}`}
                  </Button>
                )}
                {bankOpen && bankConnected && <BankItems items={bank.data.items} onChange={loadBank} />}
              </li>
            )}
            {Number.isFinite(extraValue) && extraValue > 0 && (
              <li className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                <span className="font-medium">Увесь дохід</span>
                <span className="font-medium tabular-nums">{money(total)}</span>
              </li>
            )}
          </ListBox>
          {!dpsNow && included.length === 0 && dps.state !== 'loading' && (
            <p className="text-sm text-destructive">Немає ваших бізнесів із цим РНОКПП — перевірте РНОКПП</p>
          )}
          {/* виписка ПриватБанку неповна (ще береться або банк не відповів) — дохід може бути неповним: оновити */}
          {bankGaps.length > 0 && (
            <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/50 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <span className="flex min-w-0 flex-col gap-1 sm:flex-1">
                <span>
                  Виписки за весь період ({dayFmt.format(range.from)} — {dayFmt.format(new Date(range.to.getTime() - 86400000))}) ще немає — дохід на рахунок був би
                  неповним, тому декларацію не формуємо.
                </span>
                {bankGaps.map((g) => (
                  <span key={g.iban} className="text-xs">
                    {g.bank} · {shortIban(g.iban)} — {g.from ? `є з ${dayFmt.format(new Date(g.from))} по ${dayFmt.format(new Date(g.to))}` : 'виписку ще беремо'}
                    {g.error ? ` · ${g.error}` : ''}
                  </span>
                ))}
              </span>
              <Button
                type="button"
                variant="secondary"
                className="max-sm:w-full"
                disabled={bankSyncing}
                onClick={async () => {
                  setBankSyncing(true)
                  try {
                    await syncBank()
                  } finally {
                    setBankSyncing(false)
                    loadBank()
                  }
                }}
              >
                <RefreshCw className={cn(bankSyncing && 'animate-spin')} aria-hidden="true" />
                {bankSyncing ? 'Беремо виписку…' : 'Оновити виписку'}
              </Button>
            </div>
          )}
          {/* ПриватБанк не підключено — поле (у ДПС цих оплат немає) і «Підключити ПриватБанк» (налаштування → «Банк») */}
          {!bankConnected && (
            <FormField
              id="decl-extra"
              label="Оплати на рахунок без чека"
              optional
              description="Перекази на ваш розрахунковий рахунок, за які чек не пробивали. Підключіть ПриватБанк — і ця сума рахуватиметься сама з виписки."
              error={Number.isFinite(extraValue) ? undefined : 'Неправильна сума'}
            >
              {(p) => <Input {...p} value={extra} onChange={(e) => setExtra(e.target.value)} inputMode="decimal" className="h-10" placeholder="0,00" />}
            </FormField>
          )}
          {!bankConnected && bank.state !== 'loading' && (
            <Button
              type="button"
              variant="secondary"
              className="self-start"
              onClick={() => {
                onOpenChange(false)
                openAccountSettings('bank')
              }}
            >
              <Wallet aria-hidden="true" />
              Підключити ПриватБанк
            </Button>
          )}
          {/* ставка, місяці, МЗП — САМІ, рядками з поясненням звідки; поля — лише за «Змінити» (рішення власника 2026-11-19) */}
          <ListBox as="ul" aria-label="Як порахували">
            {(annual
              ? [
                  ['Єдиний податок на місяць', money(monthly), monthlyText.trim() ? 'змінено вручну' : monthlySource],
                  [`Місяців на ${group} групі у ${year}`, String(months), monthsText.trim() ? 'змінено вручну' : since ? `платник єдиного податку з ${dayFmt.format(new Date(since))} (кабінет ДПС)` : 'увесь рік'],
                  ['Мінімальна зарплата на 1 січня', money(minWage), minWageText.trim() ? 'змінено вручну' : `закон про бюджет на ${year} рік; для військового збору × 10 % × місяці`],
                ]
              : [['Ставка єдиного податку', `${rate} %`, rate === 3 ? 'платник ПДВ (кабінет ДПС)' : 'не платник ПДВ']]
            ).map(([label, value, note]) => (
              <li key={label} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                <span className="flex min-w-0 flex-col gap-1">
                  <span>{label}</span>
                  <span className="text-xs text-muted-foreground">{note}</span>
                </span>
                <span className="font-medium tabular-nums">{value}</span>
              </li>
            ))}
          </ListBox>
          {!editing ? (
            <Button type="button" variant="secondary" className="self-start" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Змінити
            </Button>
          ) : (
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {annual ? (
              <FormField
                id="decl-monthly"
                label="Єдиний податок на місяць"
                description={`Ставка вашої місцевої ради; найбільша — ${money(maxMonthlyTax(group, year))}`}
                error={monthlyOk ? undefined : 'Неправильна сума'}
              >
                {(p) => <Input {...p} value={monthlyText} onChange={(e) => setMonthlyText(e.target.value)} inputMode="decimal" className="h-10" placeholder={String(monthlyAuto).replace('.', ',')} />}
              </FormField>
            ) : (
              <Segmented
                label="Ставка"
                showLabel
                options={[
                  { value: 5, label: '5 % (без ПДВ)' },
                  { value: 3, label: '3 % (платник ПДВ)' },
                ]}
                value={rate}
                onChange={setRate}
              />
            )}
            {annual && (
              <>
                <FormField
                  id="decl-months"
                  label={`Місяців на ${group} групі у ${year}`}
                  description={since ? `Платник єдиного податку з ${dayFmt.format(new Date(since))}` : 'Увесь рік — 12'}
                  error={monthsOk ? undefined : 'Від 0 до 12'}
                >
                  {(p) => <Input {...p} value={monthsText} onChange={(e) => setMonthsText(e.target.value)} inputMode="numeric" maxLength={2} className="h-10" placeholder={String(monthsDefault)} />}
                </FormField>
                <FormField id="decl-min-wage" label="Мінімальна зарплата на 1 січня" description="Для військового збору: × 10 % × місяці" error={minWageOk ? undefined : 'Неправильна сума'}>
                  {(p) => <Input {...p} value={minWageText} onChange={(e) => setMinWageText(e.target.value)} inputMode="decimal" className="h-10" placeholder={String(minWageOf(year))} />}
                </FormField>
              </>
            )}
            {/* банк підключено — суму з виписки можна виправити тут (порожньо — як у виписці) */}
            {bankConnected && (
              <FormField id="decl-extra-manual" label="На рахунок без чека" description="Порожньо — як у виписці банку" error={Number.isFinite(extraValue) ? undefined : 'Неправильна сума'}>
                {(p) => <Input {...p} value={extra} onChange={(e) => setExtra(e.target.value)} inputMode="decimal" className="h-10" placeholder={String(bank.data.income).replace('.', ',')} />}
              </FormField>
            )}
          </div>
          )}
          <ListBox as="ul" aria-label="Рядки декларації">
            {Object.entries(lines).filter(([key]) => !isMonthFlag(key)).map(([key, value]) => (
              <li key={key} className="flex items-center gap-4 px-4 py-3 text-sm">
                <span className="w-10 shrink-0 font-mono text-muted-foreground">{LINE_TITLES[key][0]}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span>{LINE_TITLES[key][1]}</span>
                  {(key === 'R013G3' || key === 'R024G3') && priorNote && <span className="text-xs text-muted-foreground">{priorNote}</span>}
                </span>
                <span className="font-medium tabular-nums">{money(value)}</span>
              </li>
            ))}
          </ListBox>
          {/* дохід наростаючим підсумком не може бути меншим, ніж у попередній декларації — значить, в EBox не весь дохід */}
          {(lines.R0141G3 ?? 0) < 0 && (
            <p role="alert" className="text-sm text-destructive">
              Дохід з початку року менший, ніж у попередній декларації (рядок 13), тому рядок 14.1 від’ємний. Ймовірно, частини доходу немає
              в EBox (продажі до EBox або без чека) — допишіть його в поле «Оплати на розрахунковий рахунок без чека».
            </p>
          )}
          {annual && total > incomeLimit(group, year) && (
            <p role="alert" className="text-sm text-destructive">
              Дохід за рік ({money(total)}) більший за ліміт {group} групи ({money(incomeLimit(group, year))}). Перевищення оподатковується за ставкою 15 %, а з наступного кварталу треба перейти до іншої групи — порадьтеся з бухгалтером.
            </p>
          )}
          {annual && (
            <p className="text-sm text-muted-foreground">
              Єдиний податок і військовий збір 1–2 групи — фіксовані на місяць і від доходу не залежать; дохід потрібен, щоб ДПС бачила, що ви в межах ліміту групи.
            </p>
          )}
          {q === 4 && <p className="text-sm text-muted-foreground">До річної декларації потрібен Додаток 1 (ЄСВ) — його заповнюють у кабінеті ДПС.</p>}
        </section>

        {alreadyFiled && (
          <p role="alert" className="text-sm text-destructive">
            За {range.period.label.toLocaleLowerCase('uk')} {year} декларацію вже подано{alreadyFiled.filedAt ? ` ${dayFmt.format(new Date(alreadyFiled.filedAt))}` : ''}. Ще одна звітна не потрібна — ДПС її не прийме. Виправити подану можна лише уточнюючою декларацією.
          </p>
        )}
        {dpsGaps.length > 0 && (
          <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/50 px-4 py-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <span className="flex min-w-0 flex-col gap-1 sm:flex-1">
              <span>ДПС віддала не всі Z-звіти — дохід був би неповним, тому декларацію не формуємо. Спробуйте ще раз.</span>
              {dpsGaps.slice(0, 3).map((e) => (
                <span key={e} className="text-xs break-words">
                  ПРРО {e}
                </span>
              ))}
            </span>
            <Button type="button" variant="secondary" className="max-sm:w-full" onClick={loadDps}>
              <RefreshCw aria-hidden="true" />
              Спробувати ще раз
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {!ended && <span className="text-sm text-muted-foreground">Файл — з {dayFmt.format(range.opensAt)}</span>}
          <Button type="button" className="max-sm:flex-1" disabled={busy || !ended || dps.state === 'loading' || dpsGaps.length > 0 || bankGaps.length > 0 || bank.state === 'loading' || Boolean(alreadyFiled)} onClick={save}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FilePlus2 aria-hidden="true" />}
            {busy ? 'Формуємо…' : 'Сформувати'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const shortDate = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' })

/**
 * Надходження на рахунок з виписки: дата → від кого й призначення (сірим) → сума → «чим є» (Select). Змінили — правило
 * для цього відправника назавжди (bank_rules), усі його платежі перераховуються. Доходи першими, далі решта.
 */
function BankItems({ items, onChange }) {
  const [busy, setBusy] = useState(null)
  const sorted = [...items].sort((a, b) => Number(b.kind === 'income') - Number(a.kind === 'income') || String(b.at).localeCompare(String(a.at)))
  const change = async (item, kind) => {
    if (!item.ruleKey) return
    setBusy(item.key)
    try {
      await setBankRule(item.ruleKey, kind === 'income' ? 'income' : kind)
      await onChange()
    } finally {
      setBusy(null)
    }
  }
  return (
    <ul aria-label="Надходження на рахунок" className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg bg-control/40">
      {sorted.map((item) => (
        <li key={item.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate">
              {shortDate.format(new Date(item.at))} · {item.name || 'Без назви'}
            </span>
            {item.purpose && <span className="line-clamp-2 text-xs text-muted-foreground">{item.purpose}</span>}
          </span>
          <span className="tabular-nums">{money(item.amount)}</span>
          <Select value={BANK_KINDS[item.kind] ? item.kind : 'other'} onValueChange={(kind) => change(item, kind)} disabled={!item.ruleKey || busy === item.key}>
            <SelectTrigger aria-label="Чим є цей платіж" className="h-8 w-44">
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
        </li>
      ))}
    </ul>
  )
}
