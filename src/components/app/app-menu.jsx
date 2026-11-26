import { useEffect, useState, useSyncExternalStore } from 'react'
import { matchPath, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Archive, Bell, Building2, Check, ChevronsUpDown, Ellipsis, House, Lock, MapPinOff, Package, Pencil, Plus, Search, Settings, Store, Trash2, Warehouse, Wifi } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { SyncButton } from '@/components/app/sync-button'
import { LOCK_TEXT, RequestAccessDialog, useStartWork, WorkplaceList, workplaceStatus } from '@/components/app/workplace'
import { CountBadge } from '@/components/count-badge'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { DeleteNetworkDialog, RenameNetworkDialog } from '@/components/networks/network-actions'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { NotFound } from '@/components/not-found'
import { openNotifications } from '@/components/notifications-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from '@/components/ui/sidebar'
import { Hint } from '@/components/ui/tooltip'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork, useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { lockDevice, useLock } from '@/lib/lock'
import { canSeePeople, canSeePoints } from '@/lib/menu'
import { can, placeName, setNetworkMode, soloOf } from '@/lib/networks'
import { countInNetwork } from '@/lib/notifications'
import { plural } from '@/lib/plural'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { archivePath, locationProductsPath, networkPath, networkProductsPath, networksPath, pointSettingsPath, pointsPath, salePath, settingsPath } from '@/lib/routes'
import { homeOf, panelGroupsOf } from '@/lib/settings-menu'
import { isStaff } from '@/lib/staff'
import { usesWorkplace, useWorkplace, workplaceLabel, workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/*
 * Меню EBox (DESIGN.md, «Оболонка»), рішення власника 2026-11-25 — ОДНЕ меню для всіх, варіант «А» (lib/menu): власник, довірений
 * і продавець бачать ту саму панель, лише без того, чого їм не дозволено. Розділи належать мережі, а не точці; «Каса» — у робочому
 * місці людини. Окремих «Налаштувань мережі» немає (рішення власника 2026-11-26): керування — групами в тій самій панелі
 * (lib/settings-menu), перейменувати й видалити мережу — з меню плитки, точку — з «⋯» (components/networks/network-actions).
 *   ПК (від 1280px)      — LivePanel 304px: пошук і хмара → плитка «бізнес · де я працюю» → «Каса» головною кнопкою → розділи
 *                          групами з назвами → профіль, сповіщення, блокування, свої налаштування одним рядком;
 *   планшет (1024–1279)  — CompactPanel 88px: кнопка місця (відкриває ту саму панель) → розділи значками з підписами;
 *   телефон (до 1024)    — шапка «де працюю» → шторка (робоче місце, бізнеси) і нижні вкладки + «Ще».
 */

const isCurrent = (pathname, item) => (!item.to ? false : item.match ? item.match(pathname) : item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

const BUSINESS_FORMS = ['мережа', 'мережі', 'мереж']

/* ---------- який бізнес відкрито ---------- */

const LAST_KEY = (userId) => `ebox.lastNetwork.${userId}`

/** Відкритий бізнес: з адреси; на сторінках без бізнесу (журнал, архів) — останній відкритий; «Усі мережі» — немає. */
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
  const staff = isStaff(currentUser)
  // уся панель — щоденна робота й керування групами; «Усі мережі» — «Архів» унизу
  const tail = !network ? [networks.some((n) => n.access?.isOwner) && !staff && { key: 'archive', to: archivePath(), label: 'Архів', icon: Archive }].filter(Boolean) : []
  const groups = [...panelGroupsOf(network, workplace.storeId), ...(tail.length ? [{ key: 'settings', items: tail }] : [])]
  return { networks, pathname, network, workplace, groups }
}

/** Лічильники пунктів: «Облік» — що чекає дії в мережі, «Журнал дій» — нові важливі записи, «Каси й термінали» — магазини без каси. */
function useBadges(networks, network) {
  const notes = useNotifications()
  const unread = useJournalUnread(networks.some(canSeeJournal))
  return (item) => {
    if (item.badge === 'journal') return unread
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
function useMenuSearch(query) {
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
  const points = networks.flatMap((network) =>
    soloOf(network) || !canSeePoints(network)
      ? []
      : ['stores', 'warehouses'].flatMap((kind) =>
          network[kind].map((item) => ({ key: item.id, to: pointSettingsPath(network.id, kind, item.id), label: item.name, sub: network.name, icon: kind === 'stores' ? Store : Warehouse, match: () => false }))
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
    { title: 'Розділи', items: sections.filter((s) => hit(s.label, s.sub, ...s.words)).slice(0, 12) },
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

/** «Каса» — головна кнопка панелі (варіант «А»). */
function PrimaryLink({ item, pathname, onNavigate }) {
  return (
    <Button asChild className="w-full shrink-0">
      <NavLink to={item.to} aria-current={isCurrent(pathname, item) ? 'page' : undefined} onClick={onNavigate}>
        <item.icon aria-hidden="true" />
        {item.label}
      </NavLink>
    </Button>
  )
}

/** Розділи групами: з назвою — назва над пунктами, без назви — лінія; порожньої групи немає. */
function MenuGroups({ groups, pathname, badge, onNavigate, line = false }) {
  return groups.map((group, i) => (
    <div key={group.key} role={group.title ? 'group' : undefined} aria-label={group.title} className={cn('flex flex-col gap-1', !group.title && (i > 0 || line) && 'border-t border-gs-a400 pt-3')}>
      {group.title && <div className={GROUP_TITLE}>{group.title}</div>}
      {group.items.map((item) => (
        <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
      ))}
    </div>
  ))
}

/** «Каса» окремо, «Налаштування мережі» — внизу панелі, решта — групами (порожні відкидаємо). */
function splitGroups(groups) {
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
function PlaceTile({ networks, network, onNavigate }) {
  const navigate = useNavigate()
  const notes = useNotifications()
  const staff = isStaff(useAuth().currentUser)
  const here = useWorkplace(network)
  const { create, dialog } = useCreateNetwork(onNavigate)
  const actions = useNetworkActions(network, onNavigate)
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
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {sells && place.shiftOpen && <span aria-label="Зміна відкрита" role="img" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />}
          <span className="truncate">{sub}</span>
        </span>
      </span>
      {!menu && place.locked ? <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : menu && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const box = 'flex min-h-14 w-full items-center gap-3 rounded-md bg-gs-bg px-3 py-2 text-left shadow-gs-border outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  return (
    <div className="flex shrink-0 flex-col gap-2">
      {menu ? (
        <DropdownMenu onOpenChange={() => setError('')}>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`${label}, ${sub}. Мережа і робоче місце`} className={cn(box, 'transition-colors hover:bg-gs-100 aria-expanded:bg-gs-100')}>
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
              <DropdownMenuItem onSelect={create}>
                <Plus aria-hidden="true" />
                Створити мережу
              </DropdownMenuItem>
            )}
            {actions.owner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{`«${network.name}»`}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={actions.rename}>
                  <Pencil aria-hidden="true" />
                  {actions.renameLabel}
                </DropdownMenuItem>
                {actions.solo && (
                  <DropdownMenuItem onSelect={actions.addPoint}>
                    <Plus aria-hidden="true" />
                    Додати магазин чи склад
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem variant="destructive" onSelect={actions.remove}>
                  <Trash2 aria-hidden="true" />
                  Видалити мережу…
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
      {actions.dialogs}
    </div>
  )
}

/**
 * Що власник робить із самою мережею (рішення власника 2026-11-26 — без сторінки налаштувань): перейменувати (окремий магазин чи склад —
 * ще й його назву й адресу), додати другу точку (окремий магазин стає мережею — «Магазини й склади»), видалити.
 */
function useNetworkActions(network, onNavigate) {
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const owner = Boolean(network?.access?.isOwner)
  const solo = network ? soloOf(network) : null
  const addPoint = async () => {
    setError('')
    try {
      await setNetworkMode(network.id, true)
      onNavigate?.()
      navigate(pointsPath(network.id))
    } catch (err) {
      setError(err?.message || 'Не вдалося. Спробуйте ще раз.')
    }
  }
  return {
    owner,
    solo,
    renameLabel: solo ? 'Змінити назву й адресу' : 'Перейменувати мережу',
    rename: () => setRenaming(true),
    remove: () => setDeleting(true),
    addPoint,
    dialogs: owner && (
      <>
        {error && (
          <p role="alert" className="px-1 text-xs text-destructive">
            {error}
          </p>
        )}
        <RenameNetworkDialog network={network} open={renaming} onOpenChange={setRenaming} />
        <DeleteNetworkDialog network={network} open={deleting} onOpenChange={setDeleting} />
      </>
    ),
  }
}

/** Шестерня внизу — лише налаштування самої людини (рішення власника 2026-11-25). */
function SettingsButton({ onNavigate, className }) {
  const openAccountSettings = useAccountSettings()
  return (
    <Hint label="Мої налаштування" side="top">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Мої налаштування"
        className={className}
        onClick={() => {
          onNavigate?.()
          openAccountSettings()
        }}
      >
        <Settings aria-hidden="true" />
      </button>
    </Hint>
  )
}

/** Хто людина в цьому бізнесі — під іменем внизу панелі. */
const roleOf = (user, network) => (network ? (network.access?.isOwner ? 'Власник' : canSeePeople(network) ? 'Довірений' : 'Працівник') : isStaff(user) ? 'Працівник' : 'Власник')

/** Низ панелі одним рядком: профіль → «Сповіщення» → «Заблокувати» (спільний пристрій) → «Налаштування». */
function PanelFooter({ network, onNavigate }) {
  const { currentUser } = useAuth()
  const notifications = useNotifications().length
  const { enabled: canLock } = useLock()
  const icon =
    'relative flex size-9 shrink-0 items-center justify-center rounded-md text-gs-900 outline-none transition-colors hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a100 [&>svg]:size-4'
  const run = (fn) => () => {
    onNavigate?.()
    fn()
  }
  const notesLabel = notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'
  return (
    <div className="flex shrink-0 items-center border-t border-gs-a400 p-2">
      <ProfileMenu role={roleOf(currentUser, network)} onNavigate={onNavigate} />
      <Hint label={notesLabel} side="top">
        <button type="button" aria-haspopup="dialog" aria-label={notesLabel} className={icon} onClick={run(openNotifications)}>
          <Bell aria-hidden="true" />
          <CountBadge count={notifications} className="absolute -top-0.5 -right-0.5 h-4.5 min-w-4.5 px-1 text-2xs" />
        </button>
      </Hint>
      {canLock && (
        <Hint label="Заблокувати" side="top">
          <button type="button" aria-label="Заблокувати" className={icon} onClick={run(lockDevice)}>
            <Lock aria-hidden="true" />
          </button>
        </Hint>
      )}
      <SettingsButton onNavigate={onNavigate} className={icon} />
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

/** Ліва панель ПК (і висувна панель планшета): пошук → місце → «Каса» → розділи → низ. */
export function LivePanel({ onNavigate, className }) {
  const { networks, pathname, network, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const results = useMenuSearch(query)
  const { primary, rest, bottom } = splitGroups(groups)
  const done = () => {
    setQuery('')
    onNavigate?.()
  }
  return (
    <nav aria-label="Меню" className={cn('surface-host glass-panel flex w-76 shrink-0 flex-col border-e border-gs-a400', className)}>
      <div className="flex shrink-0 flex-col gap-3 p-3">
        <div className="flex items-center gap-3">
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
        {/* key: інша мережа — плитка з нуля */}
        {!results && <PlaceTile key={network?.id ?? 'home'} networks={networks} network={network} onNavigate={onNavigate} />}
        {!results && primary && <PrimaryLink item={primary} pathname={pathname} onNavigate={onNavigate} />}
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-0.5 pb-3 [&>*]:shrink-0">
        {results ? (
          <SearchResults results={results} pathname={pathname} onNavigate={done} />
        ) : (
          <>
            {!network && <HomeMenu networks={networks} pathname={pathname} onNavigate={onNavigate} />}
            <MenuGroups groups={rest} pathname={pathname} badge={badge} onNavigate={onNavigate} line={!network} />
          </>
        )}
      </div>
      {!results && bottom.length > 0 && (
        <div className="flex shrink-0 flex-col gap-1 px-3 pb-2">
          {bottom[0].items.map((item) => (
            <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
          ))}
        </div>
      )}
      <PanelFooter network={network} onNavigate={onNavigate} />
    </nav>
  )
}

/** «Усі мережі»: список бізнесів у панелі. */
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
  const notifications = useNotifications().length
  // у мережі підпис кнопки — робоче місце (де людина продає), інакше — назва бізнесу
  const atWork = network && usesWorkplace(network) && workplace.store
  const title = atWork ? workplace.store.name : network ? placeName(network) : 'Усі мережі'
  const iconButton = 'relative flex size-9 shrink-0 items-center justify-center rounded-card outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue aria-expanded:bg-gs-a100 [&>svg]:size-5'
  return (
    <nav aria-label="Меню" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-3 border-e border-gs-a400 px-2 py-3">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" onOpenAutoFocus={(event) => event.preventDefault()} className="w-76 max-w-[calc(100vw-3rem)] gap-0 bg-surface p-0 [&>button]:hidden">
          <SheetHeader className="sr-only">
            <SheetTitle>Меню</SheetTitle>
            <SheetDescription>Мережа, робоче місце й розділи</SheetDescription>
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
        aria-label={`${title}. Мережа і робоче місце`}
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
        {groups.map((group, i) => (
          <div key={group.key} className={cn('flex flex-col gap-0.5', i > 0 && 'mt-0.5 border-t border-gs-a400 pt-1.5')}>
            {group.items.map((item) => {
              const active = isCurrent(pathname, item)
              const count = badge(item)
              return (
                <NavLink
                  key={item.key}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex h-12 w-18 shrink-0 flex-col items-center justify-center gap-1 rounded-card outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue',
                    item.primary ? 'bg-gs-1000 text-gs-bg hover:bg-gs-primary-hover' : active ? 'bg-gs-a200 text-gs-1000' : 'text-gs-900 hover:text-gs-1000'
                  )}
                >
                  <item.icon className="size-5" aria-hidden="true" />
                  <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.short ?? item.label}</span>
                  {count > 0 && <CountBadge count={count} className="absolute top-1 right-2 h-4.5 min-w-4.5 px-1 text-2xs" />}
                </NavLink>
              )
            })}
          </div>
        ))}
      </div>
      <Hint label={notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'} side="right">
        <button type="button" aria-haspopup="dialog" aria-label={notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'} className={iconButton} onClick={openNotifications}>
          <Bell className="size-5" aria-hidden="true" />
          <CountBadge count={notifications} dot className="top-2.5 right-2.5 ring-surface" />
        </button>
      </Hint>
      <SyncButton compact />
      <SettingsButton className={iconButton} />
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
  const title = atWork ? workplaceLabel(workplace) : network ? placeName(network) : 'Усі мережі'
  const sub = atWork ? (workplace.shiftOpen ? '' : workplaceStatus(workplace)) : network && !soloOf(network) ? 'Мережа' : ''
  return (
    <header className="sticky top-0 z-30 flex shrink-0 items-center gap-3 bg-background px-3 py-3">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={openMobile}
        aria-label={`${title}. Робоче місце й мережа`}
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
    <PhoneSheet open={openMobile} onOpenChange={setOpenMobile} title="Робоче місце й мережа" description="Магазин, де ви працюєте, і ваші мережі">
      <PhonePlaces onNavigate={() => setOpenMobile(false)} />
    </PhoneSheet>
  )
}

function PhonePlaces({ onNavigate }) {
  const { networks, pathname, network } = useBusiness()
  const notes = useNotifications()
  const staff = isStaff(useAuth().currentUser)
  const { create, dialog } = useCreateNetwork(onNavigate)
  const actions = useNetworkActions(network, onNavigate)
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
          <div className={PHONE_LABEL}>Мережа</div>
          <div className={PHONE_LIST}>
            {networks.map((n) => (
              <PhoneLink key={n.id} to={networkPath(n.id)} icon={<BusinessIcon network={n} />} label={placeName(n)} sub={!soloOf(n) ? 'кілька точок' : soloOf(n).kind === 'stores' ? 'один магазин' : 'один склад'} current={n.id === network?.id} count={countInNetwork(notes, n.id)} onNavigate={onNavigate} />
            ))}
            {networks.length > 1 && <PhoneLink to={networksPath()} icon={<House aria-hidden="true" />} label="Усі мережі" current={pathname === networksPath()} onNavigate={onNavigate} />}
          </div>
        </>
      )}
      {!staff && (
        <div className={PHONE_LIST}>
          <button type="button" aria-haspopup="dialog" className={cn(PHONE_ROW, 'text-muted-foreground')} onClick={create}>
            <Plus aria-hidden="true" />
            Створити мережу
          </button>
        </div>
      )}
      {actions.owner && (
        <>
          <div className={cn(PHONE_LABEL, 'truncate')}>{`«${network.name}»`}</div>
          <div className={PHONE_LIST}>
            <button type="button" aria-haspopup="dialog" className={PHONE_ROW} onClick={actions.rename}>
              <Pencil aria-hidden="true" />
              {actions.renameLabel}
            </button>
            {actions.solo && (
              <button type="button" className={PHONE_ROW} onClick={actions.addPoint}>
                <Plus aria-hidden="true" />
                Додати магазин чи склад
              </button>
            )}
            <button type="button" aria-haspopup="dialog" className={cn(PHONE_ROW, 'text-destructive')} onClick={actions.remove}>
              <Trash2 aria-hidden="true" />
              Видалити мережу…
            </button>
          </div>
        </>
      )}
      {dialog}
      {actions.dialogs}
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
          {more.map((group) => (
            <div key={group.key} className="flex flex-col gap-2">
              {group.title && <div className={PHONE_LABEL}>{group.title}</div>}
              <div className={PHONE_LIST}>
                {group.items.map((item) => (
                  <PhoneLink key={item.key} to={item.to} icon={<item.icon aria-hidden="true" />} label={item.label} current={isCurrent(pathname, item)} count={badge(item)} onNavigate={onNavigate} />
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

/** Нижні вкладки (до 1024px): перші чотири розділи бізнесу і «Ще» — решта. Над смугою жестів — відступ безпечної зони. */
export function MobileTabBar() {
  const { isMobile } = useSidebar()
  const { networks, pathname, network, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const [moreOpen, setMoreOpen] = useState(false)
  if (!isMobile) return null
  const items = groups.flatMap((g) => g.items)
  const pages = items.filter((x) => x.key !== 'archive' && x.key !== 'settings')
  const tabs = pages.length ? pages.slice(0, 4) : [{ key: 'home', to: networksPath(), label: 'Головна', icon: House, end: true }]
  const moreItems = items.filter((x) => !tabs.includes(x))
  const more = groups.map((g) => ({ ...g, items: g.items.filter((x) => moreItems.includes(x)) })).filter((g) => g.items.length)
  const moreActive = moreOpen || moreItems.some((item) => isCurrent(pathname, item))
  const moreCount = moreItems.reduce((n, item) => n + badge(item), 0)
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
