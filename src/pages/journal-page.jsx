import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BadgePercent,
  CircleX,
  ClipboardCheck,
  Gift,
  History,
  Loader2,
  Lock,
  LockOpen,
  PackageMinus,
  PackagePlus,
  Pencil,
  Plus,
  Settings,
  ShieldCheck,
  Tag,
  Trash2,
  Truck,
  Undo2,
  UserMinus,
  UserPlus,
  Wallet,
  WifiOff,
} from 'lucide-react'

import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { PhoneRows } from '@/components/phone-rows'
import { useSidebar } from '@/components/ui/sidebar'
import { PageHeader, TOOLBAR, TOOLBAR_SEARCH } from '@/components/page'
import { Pill, PillRow } from '@/components/pill'
import { dateFormat, timeFormat } from '@/components/store/receipt-details'
import { StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint } from '@/components/ui/tooltip'
import { useNetworks } from '@/hooks/use-networks'
import { canSeeJournal, fetchJournal, journalAction, JOURNAL_KINDS, markJournalSeen } from '@/lib/journal'
import { onRemoteChange } from '@/lib/sync'
import { IconBox } from '@/components/list-box'
import { settingsPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'

const ALL = 'all'

/**
 * «Журнал» (пункт лівої панелі): хто, коли й що зробив у мережах, журнал яких людина бачить
 * (власник; учасник — з правилом мережі «Бачити журнал дій»). Записи складає сервер (server/journal.js),
 * тому журнал — лише з інтернетом.
 *
 * Рядок інструментів: пошук (у завантаженому) → «Усі місця» (мережа / магазин / склад) → «Усі люди»;
 * під ним «пігулки» виду: Усе · Важливе · Каса · Ціни · Товари · Облік · Покупці · Налаштування.
 * Таблиця: значок дії першим стовпцем (квадрат 40: створення, видалення, ціна, повернення…; важливе — жовтий) ·
 * Коли (дата, під нею час) · Хто · Що · Де; вузько — «хто · де» сірим під текстом. Нові зверху, по 100 → «Показати ще».
 * Відкрили журнал — лічильник нових важливих на пункті «Журнал» скидається.
 */
export function JournalPage() {
  const { isMobile } = useSidebar()
  const networks = useNetworks()
  const allowed = useMemo(() => networks.filter(canSeeJournal), [networks])
  // у налаштуваннях мережі — одразу її записи
  const { networkId } = useParams()
  const network = networks.find((n) => n.id === networkId) ?? null
  const [place, setPlace] = useState(network && allowed.length > 1 ? `net:${network.id}` : ALL)
  const [person, setPerson] = useState(ALL)
  const [kind, setKind] = useState('')
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState([])
  const [people, setPeople] = useState(new Map())
  const [more, setMore] = useState(false)
  const [status, setStatus] = useState('loading') // loading · ready · error · more
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = 'Журнал — EBox'
  }, [])

  const filter = useMemo(() => {
    const [type, networkId, storeId] = place.split(':')
    return {
      networkId: type === 'net' || type === 'loc' ? networkId : undefined,
      storeId: type === 'loc' ? storeId : undefined,
      kind,
      userId: person === ALL ? undefined : person,
    }
  }, [place, person, kind])

  const load = useCallback(
    async (before) => {
      setStatus(before ? 'more' : 'loading')
      setError('')
      try {
        const page = await fetchJournal({ ...filter, before })
        setEntries((list) => (before ? [...list, ...page.entries] : page.entries))
        setMore(page.more)
        setPeople((map) => {
          const next = new Map(map)
          for (const e of page.entries) if (e.userId && !next.has(e.userId)) next.set(e.userId, e.userName)
          return next
        })
        if (!before && page.entries[0]) markJournalSeen(page.entries[0].id)
        setStatus('ready')
      } catch (err) {
        setError(err?.message || 'Не вдалося завантажити журнал. Спробуйте ще раз.')
        setStatus(before ? 'ready' : 'error')
      }
    },
    [filter]
  )

  useEffect(() => {
    if (allowed.length) load()
  }, [load, allowed.length])

  // «живий» канал: сервер каже «є зміни» — нові записи згори, тихо (без «Завантаження»; прокрутка й підвантажені сторінки лишаються)
  useEffect(() => {
    if (!allowed.length) return undefined
    let alive = true
    const off = onRemoteChange(async () => {
      try {
        const page = await fetchJournal(filter)
        if (!alive) return
        setEntries((list) => {
          const known = new Set(list.map((e) => e.id))
          const fresh = page.entries.filter((e) => !known.has(e.id))
          if (!fresh.length) return list
          // нових більше, ніж сторінка (між ними й показаними — пропуск) — перша сторінка заново
          if (list.length && fresh.length === page.entries.length) {
            setMore(page.more)
            return page.entries
          }
          return [...fresh, ...list]
        })
        setPeople((map) => {
          const missing = page.entries.filter((e) => e.userId && !map.has(e.userId))
          if (!missing.length) return map
          const next = new Map(map)
          for (const e of missing) next.set(e.userId, e.userName)
          return next
        })
        if (page.entries[0]) markJournalSeen(page.entries[0].id)
      } catch {
        // немає зв’язку — лишається, що було (наступне «є зміни» чи відкриття сторінки спробує ще)
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [filter, allowed.length])

  const placeName = useMemo(() => {
    const map = new Map()
    for (const n of allowed) {
      for (const s of n.stores) map.set(s.id, s.name)
      for (const w of n.warehouses) map.set(w.id, w.name)
    }
    return (e) => (e.storeId && map.get(e.storeId)) || allowed.find((n) => n.id === e.networkId)?.name || '—'
  }, [allowed])

  const trimmed = query.trim()
  const shown = useMemo(
    () => (trimmed ? entries.filter((e) => smartMatch(trimmed, [e.text, e.userName, placeName(e)])) : entries),
    [entries, trimmed, placeName]
  )

  if (!allowed.length) return <Navigate to="/" replace />
  if (network && !canSeeJournal(network)) return <Navigate to={settingsPath(network.id)} replace />

  const places = allowed.flatMap((n) => [...n.stores.map((s) => ({ n, item: s })), ...n.warehouses.map((w) => ({ n, item: w }))])
  const placeLabel = () => {
    if (place === ALL) return allowed.length > 1 ? 'Усі бізнеси' : 'Усі місця'
    const [type, networkId, id] = place.split(':')
    if (type === 'net') return `Мережа «${allowed.find((n) => n.id === networkId)?.name ?? ''}»`
    return places.find((p) => p.item.id === id)?.item.name ?? 'Місце'
  }

  return (
    <StoreLayout>
      {/* верх — як на всіх сторінках-списках (власник 2026-12-18, варіант Б): назви немає, пошук і фільтри вгорі */}
      <PageHeader title={network ? 'Журнал дій' : 'Журнал'} />
      <div className={TOOLBAR}>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Що, хто або де"
          label="Пошук у журналі"
          className={TOOLBAR_SEARCH}
        />
        {places.length > 1 && (
          <Select value={place} onValueChange={setPlace}>
            <SelectTrigger bare aria-label="Місце" className="w-60 max-sm:w-full">
              <SelectValue>{placeLabel()}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-80">
              <SelectItem value={ALL}>
                {allowed.length > 1 ? 'Усі бізнеси' : 'Усі місця'}
              </SelectItem>
              {allowed.map((n) => {
                const own = places.filter((p) => p.n.id === n.id)
                return (
                  <SelectGroup key={n.id}>
                    <SelectSeparator />
                    {allowed.length > 1 && (
                      <SelectItem value={`net:${n.id}`} className="min-h-10 font-medium">
                        {`Мережа «${n.name}»`}
                      </SelectItem>
                    )}
                    {own.map(({ item }) => (
                      <SelectItem key={item.id} value={`loc:${n.id}:${item.id}`}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )
              })}
            </SelectContent>
          </Select>
        )}
        {people.size > 1 && (
          <Select value={person} onValueChange={setPerson}>
            <SelectTrigger bare aria-label="Хто" className="w-52 max-sm:w-full">
              <SelectValue>{person === ALL ? 'Усі люди' : people.get(person)}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-80">
              <SelectItem value={ALL}>
                Усі люди
              </SelectItem>
              {[...people].map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <PillRow label="Вид">
        {JOURNAL_KINDS.map((k) => (
          <Pill key={k.value} selected={kind === k.value} onClick={() => setKind(k.value)}>
            {k.label}
          </Pill>
        ))}
      </PillRow>

      {status === 'error' ? (
        <EmptyState icon={WifiOff} title={error}>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Оновити сторінку
          </Button>
        </EmptyState>
      ) : isMobile ? (
        // телефон — рядками-картками, як усі списки (власник 2026-12-18, варіант А): значок дії · що · коли, хто, де
        status === 'loading' ? (
          <EmptyState icon={Loader2} title="Завантажуємо журнал…" />
        ) : shown.length === 0 ? (
          <EmptyState icon={History} title={trimmed ? 'Нічого не знайдено' : 'Записів поки немає'} />
        ) : (
          <PhoneRows
            items={shown}
            label="Журнал"
            keyOf={(e) => e.id}
            row={(e) => ({
              lead: <ActionIcon entry={e} />,
              title: e.text,
              sub: [`${dateFormat.format(new Date(e.at))}, ${timeFormat.format(new Date(e.at))}`, e.userName, placeName(e)].filter(Boolean).join(' · '),
            })}
          />
        )
      ) : (
        <div className={`${TABLE_FRAME} rows-clip`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">
                  <span className="sr-only">Дія</span>
                </TableHead>
                <TableHead>Коли</TableHead>
                <TableHead className="@max-[34rem]:hidden">Хто</TableHead>
                <TableHead className="w-full">Що</TableHead>
                <TableHead className="@max-[40rem]:hidden">Де</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {status === 'loading' ? (
                <EmptyTableRow colSpan={5} icon={Loader2} title="Завантажуємо журнал…" />
              ) : shown.length === 0 ? (
                <EmptyTableRow colSpan={5} icon={History} title={trimmed ? 'Нічого не знайдено' : 'Записів поки немає'} />
              ) : (
                shown.map((e) => (
                  <TableRow key={e.id}>
                    {/* значок дії — ПЕРШИЙ стовпець, у самому лівому краї (створення, видалення, ціна, зміна…); важливе — жовтий */}
                    <TableCell className="w-14">
                      <span className="flex">
                        <ActionIcon entry={e} />
                      </span>
                    </TableCell>
                    {/* дата, під нею час — сірим */}
                    <TableCell className="align-top tabular-nums">
                      <span className="flex flex-col gap-1">
                        <span>{dateFormat.format(new Date(e.at))}</span>
                        <span className="text-xs text-muted-foreground">{timeFormat.format(new Date(e.at))}</span>
                      </span>
                    </TableCell>
                    <TableCell className="align-top @max-[34rem]:hidden">{e.userName || '—'}</TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="flex">
                        <span className="flex min-w-0 flex-col gap-1">
                          <span>{e.text}</span>
                          {/* вузько (телефон): хто · де — під текстом, бо стовпців «Хто» і «Де» немає */}
                          <span className="text-xs text-muted-foreground @min-[40rem]:hidden">
                            <span className="@min-[34rem]:hidden">{e.userName || '—'} · </span>
                            {placeName(e)}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="align-top @max-[40rem]:hidden">{placeName(e)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {status !== 'error' && (more || error) && (
        <div className="flex flex-wrap items-center gap-3">
          {more && (
            <Button variant="secondary" disabled={status === 'more'} onClick={() => load(entries[entries.length - 1]?.id)}>
              {status === 'more' && <Loader2 className="animate-spin" aria-hidden="true" />}
              Показати ще
            </Button>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </StoreLayout>
  )
}

const ICONS = { ArrowDownToLine, ArrowUpFromLine, BadgePercent, CircleX, ClipboardCheck, Gift, History, Lock, LockOpen, PackageMinus, PackagePlus, Pencil, Plus, Settings, ShieldCheck, Tag, Trash2, Truck, Undo2, UserMinus, UserPlus, Wallet }

/** Значок дії запису (lib/journal journalAction): квадрат 40 зі значком; важливе — жовтий, з підказкою «Важливе». */
function ActionIcon({ entry }) {
  const { icon, tone } = journalAction(entry)
  const box = <IconBox icon={ICONS[icon] ?? History} tone={tone} />
  return entry.important ? <Hint label="Важливе">{box}</Hint> : box
}
