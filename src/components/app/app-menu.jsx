import { useEffect, useState, useSyncExternalStore } from 'react'
import { matchPath, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Archive, Bell, Building2, Check, ChevronsUpDown, House, Lock, MapPinOff, Package, Plus, Search, Settings, Store, Warehouse, Wifi } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { LOCK_TEXT, RequestAccessDialog, useStartWork, workplaceStatus } from '@/components/app/workplace'
import { CountBadge } from '@/components/count-badge'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { NotFound } from '@/components/not-found'
import { openNotifications } from '@/components/notifications-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Hint } from '@/components/ui/tooltip'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork, useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { lockDevice, useLock } from '@/lib/lock'
import { canSeePoints } from '@/lib/menu'
import { can, placeName, soloOf } from '@/lib/networks'
import { countInNetwork } from '@/lib/notifications'
import { newOrdersCount, useOrders } from '@/lib/orders'
import { plural } from '@/lib/plural'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { archivePath, networkPath, networksPath, pointSettingsPath, productRecordPath, salePath, settingsPath } from '@/lib/routes'
import { homeOf, panelGroupsOf } from '@/lib/settings-menu'
import { isStaff } from '@/lib/staff'
import { usesWorkplace, useWorkplace, workplaceLabel, workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/*
 * Меню EBox (DESIGN.md, «Оболонка»), рішення власника 2026-11-25 — ОДНЕ меню для всіх, варіант «А» (lib/menu): власник, довірений
 * і продавець бачать ту саму панель, лише без того, чого їм не дозволено. Розділи належать мережі, а не точці; «Каса» — у робочому
 * місці людини. Окремих «Налаштувань мережі» немає (рішення власника 2026-11-26): керування — групами в тій самій панелі
 * (lib/settings-menu): у «Мережі» — сама мережа й під нею її магазини та склади; назва й видалення — на їхніх сторінках (варіант «В»).
 *   від 1024px           — каркас Obsidian (components/app/obsidian-shell.jsx): стрічка, панель-дерево, вкладки, рядок стану;
 *                          тут — спільні частини (useBusiness, PlaceTile, пошук, MenuLink);
 *   телефон (до 1024)    — шапка «де працюю» → шторка (робоче місце, бізнеси) і нижні вкладки + «Ще».
 */

export const isCurrent = (pathname, item) => (!item.to ? false : item.match ? item.match(pathname) : item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

const BUSINESS_FORMS = ['мережа', 'мережі', 'мереж']

/* ---------- який бізнес відкрито ---------- */

const LAST_KEY = (userId) => `ebox.lastNetwork.${userId}`

/** Відкритий бізнес: з адреси; на сторінках без бізнесу (журнал, архів) — останній відкритий; «Усі мережі» — немає. */
export function useBusiness() {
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
  const staff = isStaff(currentUser)
  // уся панель — щоденна робота й керування групами; «Усі мережі» — «Архів» унизу
  const tail = !network ? [networks.some((n) => n.access?.isOwner) && !staff && { key: 'archive', to: archivePath(), label: 'Архів', icon: Archive }].filter(Boolean) : []
  const groups = [...panelGroupsOf(network, workplace.storeId), ...(tail.length ? [{ key: 'settings', items: tail }] : [])]
  return { networks, pathname, network, workplace, groups }
}

/** Лічильники пунктів: «Облік» — що чекає дії в мережі, «Журнал дій» — нові важливі записи, «Каси й термінали» — магазини без каси. */
export function useBadges(networks, network) {
  const notes = useNotifications()
  const unread = useJournalUnread(networks.some(canSeeJournal))
  const orders = useOrders()
  return (item) => {
    if (item.badge === 'journal') return unread
    if (item.badge === 'orders' && network) return newOrdersCount(orders, network.id)
    if (item.badge === 'network' && network) return countInNetwork(notes, network.id)
    return item.warn ?? 0
  }
}

function BusinessIcon({ network, className }) {
  const solo = network ? soloOf(network) : null
  const Icon = !network ? House : !solo ? Building2 : solo.kind === 'warehouses' ? Warehouse : Store
  return <Icon aria-hidden="true" className={className} />
}

/** Сторінка бізнесу (/networks/:id) і стара сторінка точки: куди вона тепер веде. */
export function BusinessRedirect({ point = null }) {
  const { networkId, itemId } = useParams()
  const network = useNetwork(networkId)
  if (!network) return <NotFound title="Мережу не знайдено" />
  // точка мережі — її сторінка; окремий магазин чи склад — перший розділ
  if (point && !soloOf(network) && network[point].some((x) => x.id === itemId) && canSeePoints(network)) return <Navigate to={pointSettingsPath(network.id, point, itemId)} replace />
  const to = homeOf(network, workplaceOf(network).storeId)
  return to ? <Navigate to={to} replace /> : <NoAccess />
}

/** Стара адреса «Точок» і «Працівників». */
export function OldSettingsRedirect({ section }) {
  const { networkId } = useParams()
  const { search } = useLocation()
  return <Navigate to={`${settingsPath(networkId, section)}${search}`} replace />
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
export function useMenuSearch(query) {
  const networks = useNetworks()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const words = query.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const hit = (...xs) => {
    const text = xs.map((x) => String(x ?? '').toLocaleLowerCase('uk')).join(' ')
    return words.every((w) => text.includes(w))
  }
  const many = networks.length > 1
  const sections = networks.flatMap((network) =>
    panelGroupsOf(network, workplaceOf(network).storeId)
      .flatMap((g) => g.items)
      .map((item) => ({ key: `${network.id}:${item.key}`, to: item.to, label: item.label, icon: item.icon, words: [item.hint, item.words], sub: many ? placeName(network) : '', match: () => false }))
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
      // товар — своєю сторінкою (Obsidian, етап 3): як нотатка з пошуку
      const to = productRecordPath(network.id, place.kind, place.item.id, p.id)
      return { key: p.id, to, label: p.name, sub: [p.sku, many ? network.name : ''].filter(Boolean).join(' · '), icon: Package, match: () => false }
    })
  return [
    { title: 'Розділи', items: sections.filter((s) => hit(s.label, s.sub, ...s.words)).slice(0, 12) },
    { title: 'Товари', items: productHits },
  ].filter((g) => g.items.length)
}

/* ---------- частини ---------- */

// Geist: назва групи — 12px medium, gray-900
const GROUP_TITLE = 'flex h-8 shrink-0 items-center px-3 text-xs font-medium text-gs-900'

export function MenuLink({ item, pathname, count = 0, onNavigate }) {
  const active = isCurrent(pathname, item)
  return (
    <NavLink to={item.to} end={item.end} aria-current={active ? 'page' : undefined} onClick={onNavigate} className={cn(NAV_ITEM, item.sub && 'h-8 pl-9', active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
      <item.icon aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.sub && <span className="max-w-32 truncate text-xs font-normal text-muted-foreground">{item.sub}</span>}
      <CountBadge count={count} />
    </NavLink>
  )
}

/** «Каса» окремо, «Налаштування мережі» — внизу панелі, решта — групами (порожні відкидаємо). */
export function splitGroups(groups) {
  const primary = groups.flatMap((g) => g.items).find((x) => x.primary) ?? null
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((x) => !x.primary) })).filter((g) => g.items.length)
  return { primary, rest: rest.filter((g) => g.key !== 'settings'), bottom: rest.filter((g) => g.key === 'settings') }
}

/** «Створити мережу» (не працівнику) і її вікно: що в мережі — вирішує власник. */
function useCreateNetwork(onNavigate) {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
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
  return { create: () => setCreating(true), dialog }
}

const EMPTY_PLACE = { stores: [], requests: [], store: null, storeId: null, locked: null, bound: null, owner: true, inside: () => null }

/**
 * Плитка вгорі панелі: бізнес, під ним — де людина сьогодні працює («● Центр · Каса 1»). Натиснули — список: магазини, де вона
 * продає, → її бізнеси → «Усі мережі», «Створити мережу». Прив’язаний комп’ютер чи відкрита зміна — магазини з замком.
 * Вибирати нічого — просто плитка (із замком, якщо магазин зафіксовано).
 */
export function PlaceTile({ networks, network, onNavigate }) {
  const navigate = useNavigate()
  const notes = useNotifications()
  const staff = isStaff(useAuth().currentUser)
  const here = useWorkplace(network)
  const { create, dialog } = useCreateNetwork(onNavigate)
  const [asking, setAsking] = useState(false)
  const go = (to) => {
    onNavigate?.()
    navigate(to)
  }
  const { start, error, setError, dialog: startDialog } = useStartWork(network, (storeId) => go(salePath(network.id, storeId)))
  const sells = Boolean(network && usesWorkplace(network))
  const place = sells ? here : EMPTY_PLACE
  const solo = network ? soloOf(network) : null
  const label = network ? placeName(network) : 'Усі мережі'
  const sub = sells
    ? place.store
      ? workplaceLabel(place)
      : workplaceStatus(place)
    : !network
      ? plural(networks.length, BUSINESS_FORMS)
      : solo
        ? [solo.item.name === network.name ? (solo.kind === 'stores' ? 'Магазин' : 'Склад') : solo.item.name, solo.item.address].filter(Boolean).join(' · ')
        : 'Мережа'
  const canAsk = sells && !place.owner && place.locked !== 'bound'
  const stores = sells && (place.stores.length > 1 || place.locked) ? (place.locked === 'bound' ? [] : place.stores) : []
  const business = !staff || networks.length > 1
  const menu = business || canAsk || (stores.length > 1 && !place.locked)
  const lockText = place.locked ? LOCK_TEXT[place.locked](place) : ''
  const content = (
    <>
      <BusinessIcon network={network} className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {sells && place.shiftOpen && <span aria-label="Зміна відкрита" role="img" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />}
          <span className="truncate">{sub}</span>
        </span>
      </span>
      {!menu && place.locked ? <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : menu && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const box = 'flex h-10 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  return (
    <div className="flex shrink-0 flex-col gap-2">
      {menu ? (
        <DropdownMenu onOpenChange={() => setError('')}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`${label}, ${sub}. Мережа і робоче місце`} className={cn(box, 'transition-colors hover:bg-gs-a100 aria-expanded:bg-gs-a100')}>
              {content}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="start" className="max-h-[70vh] w-(--radix-dropdown-menu-trigger-width) overflow-y-auto">
            {(stores.length > 0 || canAsk || place.locked) && (
              <>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{lockText || 'Моє робоче місце'}</DropdownMenuLabel>
                {stores.map((s) => (
                  <DropdownMenuItem key={s.id} disabled={Boolean(place.locked) && s.id !== place.storeId} onSelect={() => (s.id === place.storeId ? go(salePath(network.id, s.id)) : start(s.id))}>
                    <Store aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    {place.inside(s.id) === true && <Wifi aria-label="Ви в мережі цього магазину" />}
                    {s.id === place.storeId ? <Check aria-label="Зараз тут" /> : place.locked && <Lock aria-label="Змінити не можна" />}
                  </DropdownMenuItem>
                ))}
                {canAsk && (
                  <DropdownMenuItem onSelect={() => setAsking(true)}>
                    <MapPinOff aria-hidden="true" />
                    Мого магазину немає у списку
                  </DropdownMenuItem>
                )}
                {business && <DropdownMenuSeparator />}
              </>
            )}
            {business && (
              <>
                {networks.length > 0 && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Мережа</DropdownMenuLabel>}
                {networks.map((n) => (
                  <DropdownMenuItem key={n.id} onSelect={() => go(networkPath(n.id))}>
                    <BusinessIcon network={n} />
                    <span className="min-w-0 flex-1 truncate">{placeName(n)}</span>
                    <CountBadge count={n.id === network?.id ? 0 : countInNetwork(notes, n.id)} />
                    {n.id === network?.id && <Check aria-label="Відкрито" />}
                  </DropdownMenuItem>
                ))}
                {networks.length > 1 && (
                  <DropdownMenuItem onSelect={() => go(networksPath())}>
                    <House aria-hidden="true" />
                    Усі мережі
                  </DropdownMenuItem>
                )}
              </>
            )}
            {!staff && (
              <>
                {networks.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem onSelect={create}>
                  <Plus aria-hidden="true" />
                  Створити мережу
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : lockText ? (
        <Hint label={lockText} side="right">
          <div tabIndex={0} className={box}>
            {content}
          </div>
        </Hint>
      ) : (
        <div className={box}>{content}</div>
      )}
      {error && (
        <p role="alert" className="px-1 text-xs text-destructive">
          {error}
        </p>
      )}
      {startDialog}
      {sells && !place.owner && <RequestAccessDialog network={network} open={asking} onOpenChange={setAsking} />}
      {dialog}
    </div>
  )
}

export function SearchResults({ results, pathname, onNavigate }) {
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

export function SearchInput({ query, setQuery, results, go, className, placeholder = 'Пошук' }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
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
        className="pl-8"
        autoComplete="off"
        spellCheck={false}
      />
    </div>
  )
}

/** «Усі мережі»: список бізнесів у панелі. */
export function HomeMenu({ networks, pathname, onNavigate }) {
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

/* ---------- телефон і вертикальний планшет (до 1024px) ---------- */

// телефон: рядки 48 (палець), кут 4
const PHONE_ROW =
  'flex h-12 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left text-sm outline-hidden transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4 [&_svg]:shrink-0'
const PHONE_LIST = 'flex flex-col rounded-lg bg-card p-1 text-card-foreground shadow-gs-border'
const PHONE_LABEL = 'px-3 text-xs font-medium text-gs-900'

function PhoneLink({ to, icon, label, sub, current, count = 0, inset = false, onNavigate }) {
  return (
    <NavLink to={to} end onClick={onNavigate} aria-current={current ? 'page' : undefined} className={cn(PHONE_ROW, inset && 'pl-9', current && 'bg-accent font-medium text-accent-foreground')}>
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
export function PhoneSheet({ open, onOpenChange, title, description, children }) {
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

/** Шторка «Ще»: пошук → решта розділів → сповіщення, налаштування, блокування → профіль. */
export function PhoneMore({ more, badge, pathname, onNavigate }) {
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
          {more.map((group) => (
            <div key={group.key} className="flex flex-col gap-2">
              {group.title && <div className={PHONE_LABEL}>{group.title}</div>}
              <div className={PHONE_LIST}>
                {group.items.map((item) => (
                  <PhoneLink key={item.key} to={item.to} icon={<item.icon aria-hidden="true" />} label={item.label} inset={item.sub} current={isCurrent(pathname, item)} count={badge(item)} onNavigate={onNavigate} />
                ))}
              </div>
            </div>
          ))}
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

