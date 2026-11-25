import { useEffect, useState, useSyncExternalStore } from 'react'
import { matchPath, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Archive, Bell, Building2, Check, ChevronsUpDown, Ellipsis, House, Lock, Package, Plus, Search, Settings, Store, Warehouse } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { SyncButton } from '@/components/app/sync-button'
import { WorkplaceCard, WorkplaceList, workplaceStatus } from '@/components/app/workplace'
import { CountBadge } from '@/components/count-badge'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { NotFound } from '@/components/not-found'
import { openNotifications } from '@/components/notifications-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from '@/components/ui/sidebar'
import { Hint } from '@/components/ui/tooltip'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useDialogPressed } from '@/hooks/use-dialog-pressed'
import { useNetwork, useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { lockDevice, useLock } from '@/lib/lock'
import { canSeePoints, landingOf, menuOf } from '@/lib/menu'
import { can, placeName, soloOf } from '@/lib/networks'
import { countInNetwork } from '@/lib/notifications'
import { canOpenPlaceSettings, openSettingsOf, usePlaceSettings, usePointSettings } from '@/lib/place-settings-context'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { archivePath, locationProductsPath, networkPath, networkProductsPath, networksPath, pointsPath } from '@/lib/routes'
import { isStaff } from '@/lib/staff'
import { usesWorkplace, useWorkplace, workplaceLabel, workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/*
 * Меню EBox (DESIGN.md, «Оболонка»), рішення власника 2026-11-25 — ОДНЕ меню бізнесу (lib/menu): розділи належать мережі, а не
 * точці; точки — на сторінці «Точки», а «Каса» — у робочому місці людини.
 *   ПК (від 1280px)      — LivePanel 304px: пошук і хмара → бізнес (список) і шестерня → «Моє робоче місце» → розділи групами
 *                          («», «Гроші», «Керування») → сповіщення, налаштування, профіль;
 *   планшет (1024–1279)  — CompactPanel 88px: кнопка бізнесу (відкриває ту саму панель) → розділи значками з підписами;
 *   телефон (до 1024)    — шапка «де працюю» → шторка (робоче місце, бізнеси) і нижні вкладки + «Ще».
 * Один бізнес працівника — без перемикача бізнесів.
 */

const isCurrent = (pathname, item) => (item.match ? item.match(pathname) : item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

/* ---------- який бізнес відкрито ---------- */

const LAST_KEY = (userId) => `ebox.lastNetwork.${userId}`

/** Відкритий бізнес: з адреси; на сторінках без бізнесу (журнал, архів) — останній відкритий; «Усі бізнеси» — немає. */
function useBusiness() {
  const networks = useNetworks()
  const { pathname } = useLocation()
  const { currentUser } = useAuth()
  const fromPath = matchPath('/networks/:networkId/*', pathname)?.params.networkId
  const key = LAST_KEY(currentUser?.id)
  let last = null
  try {
    last = localStorage.getItem(key)
  } catch {
    // без сховища — перший бізнес
  }
  const known = fromPath && networks.some((n) => n.id === fromPath) ? fromPath : null
  useEffect(() => {
    if (!known) return
    try {
      localStorage.setItem(key, known)
    } catch {
      // не запам’ятали — нічого страшного
    }
  }, [known, key])
  const home = pathname === networksPath() && networks.length > 1
  const network = home ? null : (networks.find((n) => n.id === (known ?? last)) ?? networks[0] ?? null)
  const workplace = useWorkplace(network)
  return { networks, pathname, network, workplace, groups: menuOf(network, workplace.storeId) }
}

/** Лічильники пунктів: «Облік» — що чекає дії в мережі, «Журнал» — нові важливі записи. */
function useBadges(networks, network) {
  const notes = useNotifications()
  const unread = useJournalUnread(networks.some(canSeeJournal))
  return (item) => (item.badge === 'journal' ? unread : item.badge === 'network' && network ? countInNetwork(notes, network.id) : 0)
}

function BusinessIcon({ network, className }) {
  const solo = network ? soloOf(network) : null
  const Icon = !network ? House : !solo ? Building2 : solo.kind === 'warehouses' ? Warehouse : Store
  return <Icon aria-hidden="true" className={className} />
}

/** «Налаштування мережі / магазину / складу» — за видом бізнесу. */
const settingsLabelOf = (network) => {
  const solo = network ? soloOf(network) : null
  return !solo ? 'Налаштування мережі' : solo.kind === 'warehouses' ? 'Налаштування складу' : 'Налаштування магазину'
}

/** Відкрити налаштування бізнесу або null (немає прав). */
function useBusinessSettings(network, onNavigate) {
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()
  const solo = network ? soloOf(network) : null
  if (!network || !canOpenPlaceSettings(network, solo?.kind, solo?.item.id)) return null
  return () => {
    onNavigate?.()
    openSettingsOf(openPlace, openPoint, network, solo?.kind, solo?.item.id)
  }
}

/** Сторінка бізнесу (/networks/:id) і стара сторінка точки: куди вона тепер веде. */
export function BusinessRedirect({ point = null }) {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  if (!network) return <NotFound title="Мережу не знайдено" />
  // точка мережі — «Точки» з нею; окремий магазин чи склад — перший розділ
  if (point && !soloOf(network) && network[point].some((x) => x.id === itemId) && canSeePoints(network)) return <Navigate to={pointsPath(network.id, `${point}:${itemId}`)} replace />
  const to = landingOf(network, workplaceOf(network).storeId)
  return to ? <Navigate to={to} replace /> : <NoAccess />
}

/** Розділів немає: власник ще не дав правил. */
export function NoAccess() {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-2 py-16 text-center">
      <h1 className="text-xl leading-tight font-semibold tracking-tight">Доступу ще немає</h1>
      <p className="text-sm text-muted-foreground">Власник ще не дав вам правил у цьому бізнесі. Щойно дасть — розділи з’являться тут.</p>
    </div>
  )
}

/* ---------- пошук ---------- */

/**
 * Пошук угорі панелі: розділи всіх бізнесів, точки й товари. Порожнє поле — звичайна панель; набрали — результати групами,
 * Enter — перший результат, Esc — очистити.
 */
function useMenuSearch(query) {
  const networks = useNetworks()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const staff = isStaff(useAuth().currentUser)
  const words = query.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const hit = (...xs) => {
    const text = xs.map((x) => String(x ?? '').toLocaleLowerCase('uk')).join(' ')
    return words.every((w) => text.includes(w))
  }
  const many = networks.length > 1
  const sections = networks.flatMap((network, i) =>
    menuOf(network, workplaceOf(network).storeId)
      .flatMap((g) => g.items)
      .filter((item) => item.key !== 'journal' || i === 0)
      .map((item) => ({ key: `${network.id}:${item.key}`, to: item.to, label: item.label, icon: item.icon, sub: many && item.key !== 'journal' ? placeName(network) : '', match: () => false }))
  )
  if (!staff) sections.push({ key: 'archive', to: archivePath(), label: 'Архів', icon: Archive, sub: '' })
  const points = networks.flatMap((network) =>
    soloOf(network) || !canSeePoints(network)
      ? []
      : ['stores', 'warehouses'].flatMap((kind) =>
          network[kind].map((item) => ({ key: item.id, to: pointsPath(network.id, `${kind}:${item.id}`), label: item.name, sub: network.name, icon: kind === 'stores' ? Store : Warehouse, match: () => false }))
        )
  )
  // товари — лише мереж і точок, де людина їх бачить
  const seen = new Map(
    networks.map((n) => [n.id, { network: n, places: ['stores', 'warehouses'].flatMap((kind) => n[kind].filter((x) => can(n, x.id, 'productsView')).map((item) => ({ kind, item }))) }])
  )
  const productHits = products
    .filter((p) => seen.get(p.networkId)?.places.length && hit(p.name, p.sku, p.code))
    .slice(0, 8)
    .map((p) => {
      const { network, places } = seen.get(p.networkId)
      const place = places.find((x) => Number(p.stock?.[x.item.id]) > 0) ?? places[0]
      const to = soloOf(network) ? locationProductsPath(network.id, place.kind, place.item.id) : networkProductsPath(network.id, `${place.kind}:${place.item.id}`)
      return { key: p.id, to, label: p.name, sub: [p.sku, many ? network.name : ''].filter(Boolean).join(' · '), icon: Package, match: () => false }
    })
  return [
    { title: 'Розділи', items: sections.filter((s) => hit(s.label, s.sub)).slice(0, 12) },
    { title: 'Точки', items: points.filter((p) => hit(p.label, p.sub)) },
    { title: 'Товари', items: productHits },
  ].filter((g) => g.items.length)
}

/* ---------- частини ---------- */

// Geist: назва групи — 12px medium, gray-900
const GROUP_TITLE = 'flex h-8 shrink-0 items-center px-3 text-xs font-medium text-gs-900'

function MenuLink({ item, pathname, count = 0, onNavigate }) {
  const active = isCurrent(pathname, item)
  return (
    <NavLink to={item.to} end={item.end} aria-current={active ? 'page' : undefined} onClick={onNavigate} className={cn(NAV_ITEM, active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
      <item.icon aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.sub && <span className="max-w-32 truncate text-xs font-normal text-muted-foreground">{item.sub}</span>}
      <CountBadge count={count} />
    </NavLink>
  )
}

function MenuGroups({ groups, pathname, badge, onNavigate }) {
  return groups.map((group) => (
    <div key={group.title} className="flex flex-col gap-1">
      {group.title && <div className={GROUP_TITLE}>{group.title}</div>}
      {group.items.map((item) => (
        <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
      ))}
    </div>
  ))
}

/** Пункти «Створити магазин / склад / мережу» (не працівнику) і вікно нової мережі. */
function useCreateItems(onNavigate) {
  const openCreate = useCreatePlace()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const run = (fn) => () => {
    onNavigate?.()
    fn()
  }
  const items = [
    { key: 'store', label: 'Створити магазин', icon: Store, onSelect: run(() => openCreate('stores')) },
    { key: 'warehouse', label: 'Створити склад', icon: Warehouse, onSelect: run(() => openCreate('warehouses')) },
    { key: 'network', label: 'Створити мережу', icon: Building2, onSelect: () => setCreating(true) },
  ]
  const dialog = (
    <CreateNetworkDialog
      open={creating}
      onOpenChange={setCreating}
      onCreated={({ network }) => {
        onNavigate?.()
        navigate(networkPath(network.id))
      }}
    />
  )
  return { items, dialog }
}

/** Бізнес: назва й список усіх бізнесів → «Усі бізнеси», «Архів» → «Створити…»; поруч — шестерня налаштувань. */
function BusinessRow({ networks, network, onNavigate }) {
  const navigate = useNavigate()
  const notes = useNotifications()
  const staff = isStaff(useAuth().currentUser)
  const settings = useBusinessSettings(network, onNavigate)
  const { items: createItems, dialog } = useCreateItems(onNavigate)
  const go = (to) => {
    onNavigate?.()
    navigate(to)
  }
  if (staff && networks.length < 2) return null
  const label = network ? placeName(network) : 'Усі бізнеси'
  return (
    <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`${label}. Змінити бізнес`} className={cn(NAV_ITEM, 'min-w-0 flex-1 font-medium text-gs-1000 hover:bg-gs-a100 aria-expanded:bg-gs-a100')}>
            <BusinessIcon network={network} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" className="max-h-[70vh] w-64 overflow-y-auto">
          {networks.map((n) => (
            <DropdownMenuItem key={n.id} onSelect={() => go(networkPath(n.id))}>
              <BusinessIcon network={n} />
              <span className="min-w-0 flex-1 truncate">{placeName(n)}</span>
              <CountBadge count={n.id === network?.id ? 0 : countInNetwork(notes, n.id)} />
              {n.id === network?.id && <Check aria-label="Відкрито" />}
            </DropdownMenuItem>
          ))}
          {networks.length > 0 && <DropdownMenuSeparator />}
          {networks.length > 1 && (
            <DropdownMenuItem onSelect={() => go(networksPath())}>
              <House aria-hidden="true" />
              Усі бізнеси
            </DropdownMenuItem>
          )}
          {!staff && (
            <>
              <DropdownMenuItem onSelect={() => go(archivePath())}>
                <Archive aria-hidden="true" />
                Архів
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {createItems.map(({ key, label: text, icon: Icon, onSelect }) => (
                <DropdownMenuItem key={key} onSelect={onSelect}>
                  <Icon aria-hidden="true" />
                  {text}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {settings && <SettingsGear label={settingsLabelOf(network)} name={label} onClick={settings} />}
      {dialog}
    </div>
  )
}

function SettingsGear({ label, name, onClick }) {
  const [pressed, press] = useDialogPressed()
  return (
    <Hint label={label} side="right">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${label} «${name}»`}
        onClick={() => {
          press()
          onClick()
        }}
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-md text-gs-900 outline-none transition-colors hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4',
          pressed && 'text-gs-1000'
        )}
      >
        <Settings aria-hidden="true" />
      </button>
    </Hint>
  )
}

/** Низ панелі: «Сповіщення» (лічильник), «Заблокувати» (спільний пристрій), «Налаштування» → профіль. */
function PanelFooter({ onNavigate }) {
  const openAccountSettings = useAccountSettings()
  const notifications = useNotifications().length
  const { enabled: canLock } = useLock()
  const row = cn(NAV_ITEM, NAV_ITEM_IDLE)
  const run = (fn) => () => {
    onNavigate?.()
    fn()
  }
  return (
    <div className="flex shrink-0 flex-col gap-1 p-3">
      <button type="button" aria-haspopup="dialog" className={row} onClick={run(openNotifications)}>
        <Bell aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Сповіщення</span>
        <CountBadge count={notifications} />
      </button>
      {canLock && (
        <button type="button" className={row} onClick={run(lockDevice)}>
          <Lock aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Заблокувати</span>
        </button>
      )}
      <button type="button" aria-haspopup="dialog" className={row} onClick={run(openAccountSettings)}>
        <Settings aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Налаштування</span>
      </button>
      <div className="flex pt-2">
        <ProfileMenu onNavigate={onNavigate} />
      </div>
    </div>
  )
}

function SearchResults({ results, pathname, onNavigate }) {
  if (!results.length) return <p className="px-3 py-3 text-center text-sm text-muted-foreground">Нічого не знайдено</p>
  return results.map((group) => (
    <div key={group.title} className="flex flex-col gap-1">
      <div className={GROUP_TITLE}>{group.title}</div>
      {group.items.map((item) => (
        <MenuLink key={item.key} item={item} pathname={pathname} onNavigate={onNavigate} />
      ))}
    </div>
  ))
}

function SearchInput({ query, setQuery, results, go, className, placeholder = 'Пошук' }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery('')
          if (e.key === 'Enter' && results?.[0]?.items[0]) go(results[0].items[0].to)
        }}
        placeholder={placeholder}
        aria-label="Пошук розділів, точок і товарів"
        className="pl-9"
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  )
}

/* ---------- ПК ---------- */

/** Ліва панель ПК (і висувна панель планшета): пошук → бізнес → робоче місце → розділи → низ. */
export function LivePanel({ onNavigate, className }) {
  const { networks, pathname, network, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const results = useMenuSearch(query)
  const done = () => {
    setQuery('')
    onNavigate?.()
  }
  return (
    <nav aria-label="Меню" className={cn('surface-host glass-panel flex w-76 shrink-0 flex-col border-e border-gs-a400', className)}>
      <div className="flex shrink-0 items-center gap-3 p-3">
        <SearchInput
          query={query}
          setQuery={setQuery}
          results={results}
          go={(to) => {
            done()
            navigate(to)
          }}
          className="flex-1"
        />
        <SyncButton onNavigate={onNavigate} />
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-0.5 pb-3 [&>*]:shrink-0">
        {results ? (
          <SearchResults results={results} pathname={pathname} onNavigate={done} />
        ) : (
          <>
            <BusinessRow networks={networks} network={network} onNavigate={onNavigate} />
            {/* key: інша мережа — картка з нуля */}
            {network && usesWorkplace(network) && <WorkplaceCard key={network.id} network={network} onNavigate={onNavigate} />}
            {network ? (
              <MenuGroups groups={groups} pathname={pathname} badge={badge} onNavigate={onNavigate} />
            ) : (
              <HomeMenu networks={networks} pathname={pathname} onNavigate={onNavigate} />
            )}
          </>
        )}
      </div>
      <span aria-hidden="true" className="mx-5 h-0 shrink-0 border-t border-border" />
      <PanelFooter onNavigate={onNavigate} />
    </nav>
  )
}

/** «Усі бізнеси»: список бізнесів у панелі. */
function HomeMenu({ networks, pathname, onNavigate }) {
  const notes = useNotifications()
  return (
    <div className="flex flex-col gap-1">
      {networks.map((n) => {
        const solo = soloOf(n)
        const icon = !solo ? Building2 : solo.kind === 'warehouses' ? Warehouse : Store
        return <MenuLink key={n.id} item={{ to: networkPath(n.id), label: placeName(n), icon }} pathname={pathname} count={countInNetwork(notes, n.id)} onNavigate={onNavigate} />
      })}
    </div>
  )
}

/* ---------- вузька панель (планшет, малий ноутбук) ---------- */

/** Вузька панель (88px): кнопка бізнесу — поверх екрана виїжджає повна панель → розділи значками з підписами → низ. */
export function CompactPanel() {
  const { networks, pathname, network, workplace, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const [open, setOpen] = useState(false)
  const openAccountSettings = useAccountSettings()
  const notifications = useNotifications().length
  const items = groups.flatMap((g) => g.items)
  // у мережі підпис кнопки — робоче місце (де людина продає), інакше — назва бізнесу
  const atWork = network && usesWorkplace(network) && workplace.store
  const title = atWork ? workplace.store.name : network ? placeName(network) : 'Усі бізнеси'
  const iconButton = 'relative flex size-9 shrink-0 items-center justify-center rounded-card outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  return (
    <nav aria-label="Меню" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-3 border-e border-gs-a400 px-2 py-3">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" onOpenAutoFocus={(event) => event.preventDefault()} className="w-76 max-w-[calc(100vw-3rem)] gap-0 bg-surface p-0 [&>button]:hidden">
          <SheetHeader className="sr-only">
            <SheetTitle>Меню</SheetTitle>
            <SheetDescription>Бізнес, робоче місце й розділи</SheetDescription>
          </SheetHeader>
          <div className="safe-top safe-bottom safe-left flex min-h-0 flex-1">
            <LivePanel onNavigate={() => setOpen(false)} className="w-auto min-w-0 flex-1" />
          </div>
        </SheetContent>
      </Sheet>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        aria-label={`${title}. Бізнес і робоче місце`}
        className="group flex w-18 shrink-0 flex-col items-center gap-1 rounded-xl pt-1 pb-1.5 outline-none hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a100"
      >
        <span className="relative flex size-9 items-center justify-center rounded-md bg-gs-bg text-sm font-semibold shadow-gs-border group-hover:bg-gs-100 group-aria-expanded:bg-gs-100 [&_svg]:size-4">
          {atWork ? <Store aria-hidden="true" /> : <BusinessIcon network={network} />}
          <span aria-hidden="true" className="absolute -right-1.5 -bottom-1 flex size-5 items-center justify-center rounded-full bg-surface text-muted-foreground">
            <ChevronsUpDown className="size-3" />
          </span>
        </span>
        <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{title}</span>
      </button>
      <span aria-hidden="true" className="h-0.5 w-10 shrink-0 rounded-full bg-border" />
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
        {items.map((item) => {
          const active = isCurrent(pathname, item)
          const count = badge(item)
          return (
            <NavLink
              key={item.key}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex h-14 w-18 shrink-0 flex-col items-center justify-center gap-1 rounded-card outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue',
                active ? 'bg-gs-a200 text-gs-1000' : 'text-gs-900 hover:text-gs-1000'
              )}
            >
              <item.icon className="size-5" aria-hidden="true" />
              <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.label}</span>
              {count > 0 && <CountBadge count={count} className="absolute top-1 right-2 h-4.5 min-w-4.5 px-1 text-2xs" />}
            </NavLink>
          )
        })}
      </div>
      <Hint label={notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'} side="right">
        <button type="button" aria-haspopup="dialog" aria-label={notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'} className={iconButton} onClick={openNotifications}>
          <Bell className="size-5" aria-hidden="true" />
          <CountBadge count={notifications} dot className="top-2.5 right-2.5 ring-surface" />
        </button>
      </Hint>
      <SyncButton compact />
      <Hint label="Налаштування" side="right">
        <button type="button" aria-haspopup="dialog" aria-label="Налаштування" className={iconButton} onClick={openAccountSettings}>
          <Settings className="size-5" aria-hidden="true" />
        </button>
      </Hint>
      <ProfileMenu compact />
    </nav>
  )
}

/* ---------- телефон і вертикальний планшет (до 1024px) ---------- */

/** Шапка телефона: робоче місце («Центр · Каса 1») або бізнес (тап — шторка) → синхронізація → сповіщення. */
export function MobileTopBar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const { network, workplace } = useBusiness()
  const notes = useNotifications()
  if (!isMobile) return null
  const atWork = network && usesWorkplace(network) && workplace.store
  const title = atWork ? workplaceLabel(workplace) : network ? placeName(network) : 'Усі бізнеси'
  const sub = atWork ? (workplace.shiftOpen ? '' : workplaceStatus(workplace)) : network && !soloOf(network) ? 'Мережа' : ''
  return (
    <header className="sticky top-0 z-30 flex shrink-0 items-center gap-3 bg-background px-3 py-3">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={openMobile}
        aria-label={`${title}. Робоче місце й бізнес`}
        onClick={() => setOpenMobile(true)}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md bg-gs-bg pr-3 pl-1 text-left text-gs-1000 shadow-gs-border outline-none transition-colors hover:bg-gs-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-100"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-gs-a200">{atWork ? <Store aria-hidden="true" className="size-4" /> : <BusinessIcon network={network} className="size-4" />}</span>
        <span className="min-w-0 shrink truncate text-sm font-medium">{title}</span>
        {atWork && workplace.shiftOpen && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />}
        {sub && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{sub}</span>}
        {atWork && workplace.locked ? <Lock aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" /> : <ChevronsUpDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" />}
      </button>
      <SyncButton />
      <Button type="button" variant="secondary" size="icon-lg" aria-haspopup="dialog" aria-label={notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'} onClick={openNotifications} className="relative">
        <Bell aria-hidden="true" />
        <CountBadge count={notes.length} dot className="top-2 right-2.5 ring-secondary" />
      </Button>
    </header>
  )
}

const PHONE_ROW =
  'flex h-10 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left text-sm outline-hidden transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4 [&_svg]:shrink-0'
const PHONE_LIST = 'flex flex-col rounded-xl bg-card p-1 text-card-foreground shadow-gs-border'
const PHONE_LABEL = 'px-3 text-xs font-medium text-gs-900'

function PhoneLink({ to, icon, label, sub, current, count = 0, onNavigate }) {
  return (
    <NavLink to={to} end onClick={onNavigate} aria-current={current ? 'page' : undefined} className={cn(PHONE_ROW, current && 'bg-accent font-medium text-accent-foreground')}>
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {sub && <span className="min-w-0 flex-1 truncate text-right text-xs font-normal text-muted-foreground">{sub}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        <CountBadge count={count} />
        {current && <Check aria-label="Відкрито" />}
      </span>
    </NavLink>
  )
}

/** Шторка знизу з «ручкою» — спільна для «Де я» й «Ще». */
function PhoneSheet({ open, onOpenChange, title, description, children }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="max-h-[85dvh] gap-0 rounded-t-[28px] border-0 p-0 shadow-gs-border">
        <SheetHeader className="sr-only">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <span aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" />
        <div className="safe-bottom min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

/** Шторка з шапки: «Моє робоче місце» → бізнеси (якщо їх кілька або людина — власник) → налаштування, архів, «Створити…». */
export function PhonePlacesSheet() {
  const { openMobile, setOpenMobile } = useSidebar()
  return (
    <PhoneSheet open={openMobile} onOpenChange={setOpenMobile} title="Робоче місце й бізнес" description="Магазин, де ви працюєте, і ваші бізнеси">
      <PhonePlaces onNavigate={() => setOpenMobile(false)} />
    </PhoneSheet>
  )
}

function PhonePlaces({ onNavigate }) {
  const { networks, pathname, network } = useBusiness()
  const notes = useNotifications()
  const staff = isStaff(useAuth().currentUser)
  const settings = useBusinessSettings(network, onNavigate)
  const { items: createItems, dialog } = useCreateItems(onNavigate)
  return (
    <div className="flex flex-col gap-3">
      {network && usesWorkplace(network) && (
        <>
          <h2 className="px-1 text-base font-semibold">Моє робоче місце</h2>
          <WorkplaceList key={network.id} network={network} onNavigate={onNavigate} />
        </>
      )}
      {(!staff || networks.length > 1) && networks.length > 0 && (
        <>
          <div className={PHONE_LABEL}>Бізнес</div>
          <div className={PHONE_LIST}>
            {networks.map((n) => (
              <PhoneLink key={n.id} to={networkPath(n.id)} icon={<BusinessIcon network={n} />} label={placeName(n)} sub={soloOf(n) ? '' : 'мережа'} current={n.id === network?.id} count={countInNetwork(notes, n.id)} onNavigate={onNavigate} />
            ))}
            {networks.length > 1 && <PhoneLink to={networksPath()} icon={<House aria-hidden="true" />} label="Усі бізнеси" current={pathname === networksPath()} onNavigate={onNavigate} />}
          </div>
        </>
      )}
      {(settings || !staff) && (
        <div className={PHONE_LIST}>
          {settings && (
            <button type="button" aria-haspopup="dialog" className={PHONE_ROW} onClick={settings}>
              <Settings aria-hidden="true" />
              {settingsLabelOf(network)}
            </button>
          )}
          {!staff && <PhoneLink to={archivePath()} icon={<Archive aria-hidden="true" />} label="Архів" current={pathname === archivePath()} onNavigate={onNavigate} />}
          {!staff && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={cn(PHONE_ROW, 'text-muted-foreground')}>
                  <Plus aria-hidden="true" />
                  Створити бізнес
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-60">
                {createItems.map(({ key, label, icon: Icon, onSelect }) => (
                  <DropdownMenuItem key={key} onSelect={onSelect}>
                    <Icon aria-hidden="true" />
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      {dialog}
    </div>
  )
}

/** Шторка «Ще»: пошук → решта розділів → сповіщення, налаштування, блокування → профіль. */
function PhoneMore({ more, badge, pathname, onNavigate }) {
  const notes = useNotifications()
  const navigate = useNavigate()
  const openAccountSettings = useAccountSettings()
  const { enabled: canLock } = useLock()
  const [query, setQuery] = useState('')
  const results = useMenuSearch(query)
  const run = (fn) => () => {
    onNavigate()
    fn()
  }
  return (
    <div className="flex flex-col gap-3">
      <SearchInput query={query} setQuery={setQuery} results={results} go={(to) => run(() => navigate(to))()} placeholder="Пошук розділів, точок і товарів" />
      {results ? (
        results.length ? (
          results.map((group) => (
            <div key={group.title} className="flex flex-col gap-3">
              <div className={PHONE_LABEL}>{group.title}</div>
              <div className={PHONE_LIST}>
                {group.items.map((item) => (
                  <PhoneLink key={item.key} to={item.to} icon={<item.icon aria-hidden="true" />} label={item.label} sub={item.sub} current={isCurrent(pathname, item)} onNavigate={onNavigate} />
                ))}
              </div>
            </div>
          ))
        ) : (
          <p className="py-3 text-center text-sm text-muted-foreground">Нічого не знайдено</p>
        )
      ) : (
        <>
          {more.length > 0 && (
            <div className={PHONE_LIST}>
              {more.map((item) => (
                <PhoneLink key={item.key} to={item.to} icon={<item.icon aria-hidden="true" />} label={item.label} current={isCurrent(pathname, item)} count={badge(item)} onNavigate={onNavigate} />
              ))}
            </div>
          )}
          <div className={PHONE_LIST}>
            <button type="button" aria-haspopup="dialog" className={PHONE_ROW} onClick={run(openNotifications)}>
              <Bell aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Сповіщення</span>
              <CountBadge count={notes.length} />
            </button>
            {canLock && (
              <button type="button" className={PHONE_ROW} onClick={run(lockDevice)}>
                <Lock aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">Заблокувати</span>
              </button>
            )}
            <button type="button" aria-haspopup="dialog" className={PHONE_ROW} onClick={run(openAccountSettings)}>
              <Settings aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Налаштування</span>
            </button>
          </div>
          <div className={PHONE_LIST}>
            <ProfileMenu onNavigate={onNavigate} />
          </div>
        </>
      )}
    </div>
  )
}

/** Нижні вкладки (до 1024px): перші чотири розділи бізнесу і «Ще» — решта. Над смугою жестів — відступ безпечної зони. */
export function MobileTabBar() {
  const { isMobile } = useSidebar()
  const { networks, pathname, network, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const [moreOpen, setMoreOpen] = useState(false)
  if (!isMobile) return null
  const items = groups.flatMap((g) => g.items)
  const tabs = items.length ? items.slice(0, 4) : [{ key: 'home', to: networksPath(), label: 'Головна', icon: House, end: true }]
  const more = items.slice(4)
  const moreActive = moreOpen || more.some((item) => isCurrent(pathname, item))
  const moreCount = more.reduce((n, item) => n + badge(item), 0)
  const tab = 'relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md text-2xs leading-tight font-medium outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  const pill = (active) => cn('relative flex size-9 items-center justify-center rounded-md transition-colors [&_svg]:size-5', active && 'bg-gs-a200')
  return (
    <>
      <nav aria-label="Розділи" className="surface-host glass-panel fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col border-t border-gs-a400 px-2 pt-1.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-1px_0_var(--border)]">
        {tabs.map((item) => {
          const active = isCurrent(pathname, item)
          const count = badge(item)
          return (
            <NavLink key={item.key} to={item.to} end={item.end} aria-current={active ? 'page' : undefined} className={cn(tab, active ? 'text-foreground' : 'text-muted-foreground')}>
              <span className={pill(active)}>
                <item.icon aria-hidden="true" />
                {count > 0 && <CountBadge count={count} className="absolute -top-1 -right-1 h-4.5 min-w-4.5 px-1 text-2xs" />}
              </span>
              <span className="w-full truncate px-1 text-center">{item.label}</span>
            </NavLink>
          )
        })}
        <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} className={cn(tab, moreActive ? 'text-foreground' : 'text-muted-foreground')} onClick={() => setMoreOpen(true)}>
          <span className={pill(moreActive)}>
            <Ellipsis aria-hidden="true" />
            <CountBadge count={moreCount} dot className="top-1 right-1 ring-sidebar" />
          </span>
          <span>Ще</span>
        </button>
      </nav>
      <PhoneSheet open={moreOpen} onOpenChange={setMoreOpen} title="Ще" description="Пошук, інші розділи, налаштування й профіль">
        <PhoneMore more={more} badge={badge} pathname={pathname} onNavigate={() => setMoreOpen(false)} />
      </PhoneSheet>
    </>
  )
}
