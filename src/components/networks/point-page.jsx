import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Building2, Clock, CreditCard, Ellipsis, PackageOpen, Store, Trash2, UsersRound, Warehouse, Wine } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { SummaryList, SummaryRow, SummarySwitchRow } from '@/components/summary'
import { StoreCashSection, StoreTaxSection } from '@/components/networks/cash-registers'
import { ExciseLicensesSection, LicenseForm, LicenseMenu, licenseTitle, licensesStatus } from '@/components/networks/excise-licenses'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { pointEdit } from '@/components/networks/network-actions'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { PointWorkers, useWorkers } from '@/components/networks/point-work'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderSlotProvider, SettingsHeader } from '@/components/networks/settings-header'
import { PointHoursSection } from '@/components/networks/work-hours-section'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { kasaPrro, kasyOf } from '@/lib/kasy-core'
import { archiveLocation, can, canCreateIn, canNetwork, deleteLocation, getNetworkPeople, linkedLocations, locationTotal, normalizePermissions, sellsAtZero, setSellAtZero } from '@/lib/networks'
import { prroOf } from '@/lib/prro'
import { locationPath, pointPartPath, pointSettingsPath, pointsPath } from '@/lib/routes'
import { hoursSummary, pointHoursOf } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

/*
 * Сторінка магазину чи складу — «Зведення → подробиці» (варіант B; власник 2026-12-09: «нравится вариант б но чтобы не окнами
 * открывались а именно страницей в самом верху путь по которому можно перейти назад на любой шаг»):
 *   сторінка точки — шлях → назва ✎ ⋯ → адреса → рядки «назва — стан» (натиск — своя сторінка) і перемикач «Продавати, коли залишок 0»;
 *   підсторінка (…/settings/stores/:id/cash | people | hours | supply) — шлях «Магазини й склади › Точка › Каса» → назва → розділи.
 * Рідкісне («Винести в нову мережу», «Закрити або видалити») — у «⋯» біля назви.
 */

// рядки зведення — спільні (components/summary); тут лишились для сторінки «Магазини й склади»
export { SummaryList, SummaryRow }

const MODE_WORD = { production: 'робоча', test: 'тестова', off: 'вимкнена' }
const kasyWord = (n) => (n === 1 ? 'каса' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'каси' : 'кас')

/**
 * Каса магазину коротко: { text, short, tone }. «Немає каси» (warning) / «Каса 1 · без ПРРО — чеки не фіскальні» (warning; short —
 * «Каса 1 · без ПРРО» для списку, де жовтим лише «Немає каси») / «2 каси · робоча, тестова».
 */
export function kasaStatus(network, store) {
  const kasy = kasyOf(network, store.id)
  if (!kasy.length) return { text: 'Немає каси', tone: 'warning' }
  const modes = [...new Set(kasy.map((k) => kasaPrro(network, k)?.mode ?? null))]
  const head = kasy.length === 1 ? kasy[0].name : `${kasy.length} ${kasyWord(kasy.length)}`
  if (modes.every((m) => !m)) return { text: `${head} · без ПРРО — чеки не фіскальні`, short: `${head} · без ПРРО`, tone: 'warning' }
  const words = `${head} · ${modes.map((m) => (m ? MODE_WORD[m] : 'без ПРРО')).join(', ')}`
  return { text: words, short: words }
}

function hoursStatus(network, item) {
  const h = pointHoursOf(network, item)
  if (h.kind === 'any') return 'Цілодобово'
  if (h.kind === 'own') return `Свій графік · ${hoursSummary(h.days)}`
  return `Як у мережі · ${h.days ? hoursSummary(h.days) : 'цілодобово'}`
}

function peopleOf(network, item) {
  const { owner, members } = getNetworkPeople(network)
  const here = members.filter((m) => Object.values(normalizePermissions(network.memberPermissions?.[m.id], network).locations?.[item.id] ?? {}).some(Boolean))
  return [owner, ...here].filter(Boolean)
}

/** Що людині можна на сторінці точки (ті самі права, що й раніше — розділ без права не показується). */
function rightsOf(network, kind, item) {
  const isStore = kind === 'stores'
  const other = isStore ? 'warehouses' : 'stores'
  const owner = Boolean(network.access?.isOwner)
  return {
    isStore,
    cash: isStore && canNetwork(network, 'cash'),
    sale: isStore && owner,
    // ліцензії на підакцизні — у кожного магазину свої (бачать усі з доступом до сторінки, змінює власник)
    excise: isStore,
    hours: owner,
    people: canNetwork(network, 'members'),
    supply: can(network, item.id, 'editLocation') && (network[other].length > 0 || canCreateIn(network, other)),
    move: owner && locationTotal(network) > 1,
    remove: can(network, item.id, 'deleteLocation'),
  }
}

/**
 * Підсторінки точки: key — частина адреси; title — назва (і крок шляху); blocks — розділи сторінки (ті самі компоненти, що й раніше,
 * без «?»: що це — видно з назви). Працівники є завжди в магазині (хто сьогодні працює), у складі — з правом «Працівники».
 */
function partsOf(network, kind, item) {
  const r = rightsOf(network, kind, item)
  const supplyTitle = r.isStore ? 'Склади, що постачають' : 'Магазини, які постачає'
  return [
    r.cash && {
      key: 'cash',
      title: 'Каса',
      icon: CreditCard,
      blocks: () => [
        // податкова — над касами: ГО одна, кас кілька (власник 2026-12-06)
        { title: 'Податкова', content: <StoreTaxSection network={network} store={item} /> },
        { title: 'Каси', content: <StoreCashSection network={network} store={item} /> },
      ],
    },
    r.excise && {
      key: 'excise',
      title: 'Підакцизні товари',
      icon: Wine,
      blocks: () => [{ title: 'Ліцензії', content: <ExciseLicensesSection network={network} store={item} canEdit={Boolean(network.access?.isOwner)} /> }],
      // сторінка однієї ліцензії (…/excise/:id, «new» — нова): шлях «… › Підакцизні товари › Алкоголь»
      sub: (subKey) => {
        const title = licenseTitle(item, subKey)
        if (!title || !network.access?.isOwner) return null
        return { title, actions: <LicenseMenu network={network} store={item} licenseId={subKey} />, content: <LicenseForm network={network} store={item} licenseId={subKey} /> }
      },
    },
    (r.isStore || r.people) && {
      key: 'people',
      title: 'Працівники',
      icon: UsersRound,
      blocks: () => [
        r.isStore && { title: 'Сьогодні працюють', content: <PointWorkers network={network} store={item} /> },
        r.people && { title: r.isStore ? 'Доступ до магазину' : 'Доступ до складу', content: <PlacePeopleTab network={network} item={item} /> },
      ],
    },
    r.hours && { key: 'hours', title: 'Робочий час', icon: Clock, blocks: () => [{ title: 'Робочий час', content: <PointHoursSection network={network} kind={kind} item={item} /> }] },
    r.supply && {
      key: 'supply',
      title: supplyTitle,
      icon: r.isStore ? Warehouse : Store,
      blocks: () => [{ title: supplyTitle, content: <LinkedLocationsTab network={network} kind={kind} item={item} /> }],
    },
  ].filter(Boolean)
}

/** Стан кожної підсторінки одним рядком (зведення). */
function useStatuses(network, kind, item) {
  const workers = useWorkers(network)(item.id)
  const today = [...new Set(workers.map((w) => w.name))]
  const isStore = kind === 'stores'
  const kasa = isStore ? kasaStatus(network, item) : null
  const links = linkedLocations(network, kind, item.id)
  const people = peopleOf(network, item)
  return {
    cash: { text: [kasa?.text, !prroOf(network) && 'податкову не підключено'].filter(Boolean).join(' · '), tone: kasa?.tone },
    people: {
      text: [isStore && (today.length ? `Сьогодні: ${today.join(', ')}` : 'Сьогодні ще ніхто'), canNetwork(network, 'members') && `доступ має ${people.length}`].filter(Boolean).join(' · '),
    },
    hours: { text: hoursStatus(network, item) },
    excise: { text: isStore ? licensesStatus(item) : '' },
    supply: { text: links.length ? links.map((l) => l.name).join(', ') : 'Не вибрано' },
  }
}

/** «Продавати, коли залишок 0» рядком зведення: діє одразу (власник 2026-12-05). */
function SaleRow({ network, store }) {
  return (
    <SummarySwitchRow
      icon={PackageOpen}
      title="Продавати, коли залишок 0"
      status="Залишок не піде в мінус"
      checked={sellsAtZero(network, store.id)}
      onChange={(on) => setSellAtZero(network.id, store.id, on)}
    />
  )
}

/** «⋯» біля назви: рідкісне — «Винести в нову мережу…», «Закрити або видалити…» (вікна підтвердження — як і раніше). */
function PointMenu({ network, kind, item, rights }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(null)
  const config = kind === 'stores' ? STORE : WAREHOUSE
  if (!rights.move && !rights.remove) return null
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label="Ще дії">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-72">
          {rights.move && (
            <DropdownMenuItem onSelect={() => setOpen('move')}>
              <Building2 aria-hidden="true" />
              Винести в нову мережу…
            </DropdownMenuItem>
          )}
          {rights.move && rights.remove && <DropdownMenuSeparator />}
          {rights.remove && (
            <DropdownMenuItem variant="destructive" onSelect={() => setOpen('remove')}>
              <Trash2 aria-hidden="true" />
              {kind === 'stores' ? 'Закрити або видалити магазин…' : 'Закрити або видалити склад…'}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {rights.move && (
        <CreateNetworkDialog
          network={network}
          kind={kind}
          item={item}
          open={open === 'move'}
          onOpenChange={(v) => setOpen(v ? 'move' : null)}
          onCreated={({ network: created, moved }) => moved && navigate(locationPath(created.id, kind, item.id))}
        />
      )}
      {rights.remove && (
        <ConfirmDeleteButton
          open={open === 'remove'}
          onOpenChange={(v) => setOpen(v ? 'remove' : null)}
          label={`${config.deleteLabel}…`}
          title={config.deleteTitle(item)}
          description={config.deleteHint}
          confirmText={item.name}
          errorMessage={config.deleteError}
          onDelete={() => deleteLocation(network.id, kind, item.id)}
          onArchive={() => archiveLocation(network.id, kind, item.id)}
          archiveHint={config.archiveHint}
          onDeleted={() => navigate(pointsPath(network.id), { replace: true })}
        />
      )}
    </>
  )
}

/** Сторінка точки — зведення: шлях → назва ✎ ⋯ → адреса → рядки підсторінок → «Продавати, коли залишок 0». */
function PointSummary({ network, kind, item, rootLabel }) {
  const rights = rightsOf(network, kind, item)
  const parts = partsOf(network, kind, item)
  const statuses = useStatuses(network, kind, item)
  return (
    <div className={PAGE}>
      <SettingsHeader
        title={item.name}
        text={item.address || ''}
        crumbs={[{ label: rootLabel, to: pointsPath(network.id) }, { label: item.name }]}
        edit={pointEdit(network, kind, item)}
        actions={<PointMenu network={network} kind={kind} item={item} rights={rights} />}
      />
      <SummaryList label={kind === 'stores' ? 'Про магазин' : 'Про склад'}>
        {parts.map((p) => (
          <SummaryRow key={p.key} icon={p.icon} title={p.title} status={statuses[p.key].text} tone={statuses[p.key].tone} to={pointPartPath(network.id, kind, item.id, p.key)} />
        ))}
        {rights.sale && <SaleRow network={network} store={item} />}
      </SummaryList>
    </div>
  )
}

/** Підсторінка точки: шлях «Магазини й склади › Точка › Каса» → назва → розділи (кнопки розділу — біля його назви чи вгорі). */
function PointPart({ network, kind, item, part, rootLabel }) {
  const [slot, setSlot] = useState(null)
  const blocks = part.blocks().filter(Boolean)
  return (
    <div className={PAGE}>
      <SettingsHeader
        title={part.title}
        crumbs={[{ label: rootLabel, to: pointsPath(network.id) }, { label: item.name, to: pointSettingsPath(network.id, kind, item.id) }, { label: part.title }]}
        slotRef={setSlot}
      />
      {/* один розділ — без своєї назви (вона вже вгорі), його кнопка — у шапці праворуч */}
      <HeaderSlotProvider value={slot}>
        <Blocks key={`${item.id}:${part.key}`} blocks={blocks.length === 1 ? [{ ...blocks[0], untitled: true }] : blocks} />
      </HeaderSlotProvider>
    </div>
  )
}

/**
 * Магазин чи склад: partKey немає — зведення; є — підсторінка. Підсторінки немає чи немає на неї права — на сторінку точки.
 * rootLabel — назва першого кроку шляху (пункт лівої панелі «Магазини й склади»).
 */
export function PointView({ network, kind, item, partKey, subKey, rootLabel }) {
  if (!partKey) return <PointSummary network={network} kind={kind} item={item} rootLabel={rootLabel} />
  const part = partsOf(network, kind, item).find((p) => p.key === partKey)
  if (!part) return <Navigate to={pointSettingsPath(network.id, kind, item.id)} replace />
  if (subKey) {
    const sub = part.sub?.(subKey)
    if (!sub) return <Navigate to={pointPartPath(network.id, kind, item.id, part.key)} replace />
    return (
      <div className={PAGE}>
        <SettingsHeader
          title={sub.title}
          crumbs={[
            { label: rootLabel, to: pointsPath(network.id) },
            { label: item.name, to: pointSettingsPath(network.id, kind, item.id) },
            { label: part.title, to: pointPartPath(network.id, kind, item.id, part.key) },
            { label: sub.title },
          ]}
          actions={sub.actions}
        />
        {sub.content}
      </div>
    )
  }
  return <PointPart network={network} kind={kind} item={item} part={part} rootLabel={rootLabel} />
}

/** Назва підсторінки (для заголовка вкладки браузера), або ''. */
export function pointPartTitle(network, kind, item, partKey) {
  return (partKey && partsOf(network, kind, item).find((p) => p.key === partKey)?.title) || ''
}
