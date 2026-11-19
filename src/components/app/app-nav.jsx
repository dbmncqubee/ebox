import { useState, useSyncExternalStore } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Archive, Bell, Building2, ChevronsUpDown, ClipboardList, History, House, LayoutGrid, Lock, MoreHorizontal, Package, Plus, Receipt, Search, Settings, ShoppingCart, Store, Users, Warehouse } from '@/components/icons'
import { ProfileMenu } from '@/components/app/profile-menu'
import { SyncButton } from '@/components/app/sync-button'
import { CountBadge } from '@/components/count-badge'
import { openNotifications } from '@/components/notifications-dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Hint } from '@/components/ui/tooltip'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useSidebar } from '@/components/ui/sidebar'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { can, canAny, soloOf } from '@/lib/networks'
import { countAt } from '@/lib/notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { canSeeCustomers } from '@/lib/customers'
import { placeSubtitle, placeTitle, resolvePlace, useCurrentPlace } from '@/lib/current-place'
import { canOpenNetworkSettings, canOpenPlaceSettings } from '@/lib/place-settings-context'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import {
  appSettingsPath,
  archivePath,
  customersPath,
  journalPath,
  locationPath,
  locationProductsPath,
  locationSettingsPath,
  locationStockPath,
  morePath,
  networkPath,
  networkSettingsPath,
  networksPath,
  productsPath,
  receiptsPath,
  salePath,
  stockPath,
} from '@/lib/routes'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'
import { lockDevice, useLock } from '@/lib/lock'
import { isStaff } from '@/lib/staff'

/*
 * Навігація EBox (DESIGN.md, «Оболонка»; дизайн 2026-11-19) — за шириною екрана:
 *   компʼютер (від 1200)  — SectionPanel 256px: картка «де я» (місце + шестерня його налаштувань) → пошук →
 *                           розділи місця на ПОСТІЙНИХ місцях (Огляд · Каса · Чеки · Товари · Облік) → група мережі
 *                           (назва + шестерня мережі; Огляд мережі, Покупці) → Головна, Журнал → Сповіщення, профіль;
 *   планшет (768–1199)    — CompactPanel 88px: кнопка місця → ті самі розділи значками з підписами → сповіщення, профіль;
 *   телефон (до 768)      — PhoneTopBar угорі («де я» + сповіщення) і MobileTabBar унизу (4 розділи + «Ще»).
 * «Де я» — ОДИН перемикач місця (lib/current-place): вибрали інше місце — лишаєтесь у тому самому розділі.
 * Налаштування — у кожного обʼєкта свої: шестерня біля місця й мережі; «Налаштування» внизу — акаунт і цей пристрій разом.
 * Вибраний пункт — уся кнопка залита акцентом (NAV_ITEM_ACTIVE).
 */

const KIND_LABEL = { stores: 'Магазин', warehouses: 'Склад' }

/** Дві літери назви: «Кав’ярня на Садовій» → «КС», «Форсаж» → «ФО». */
export function initialsOf(name) {
  const words = String(name ?? '').replace(/[«»"'’ʼ.,()]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  const big = words.filter((w) => w.length > 2)
  const pick = big.length >= 2 ? big : words
  if (pick.length >= 2) return (pick[0][0] + pick[1][0]).toLocaleUpperCase('uk')
  return (pick[0] ?? '?').slice(0, 2).toLocaleUpperCase('uk')
}

/* ---------- модель: розділи місця ---------- */

/** Розділ сторінки за адресою: home · sale · receipts · products · stock · customers · settings (null — не розділ місця). */
function sectionKeyOf(pathname) {
  if (/\/settings(\/|$)/.test(pathname)) return 'settings'
  const m = pathname.match(/^\/networks\/[^/]+(?:\/(?:stores|warehouses)\/[^/]+)?(?:\/([a-z]+))?/)
  if (!m) return null
  return m[1] ?? 'home'
}

/** Розділи місця за правилами людини: { key, to, label, icon, end?, badgeAt?, noTab? }. */
function placeSections(place) {
  if (!place) return []
  const { network, kind, item, solo } = place
  if (kind === 'network') {
    return [
      { key: 'home', to: networkPath(network.id), label: 'Огляд мережі', icon: LayoutGrid, end: true, noTab: true },
      canSeeCustomers(network) && { key: 'customers', to: customersPath(network.id), label: 'Покупці', icon: Users },
    ].filter(Boolean)
  }
  const id = item.id
  const isStore = kind === 'stores'
  return [
    { key: 'home', to: locationPath(network.id, kind, id), label: 'Огляд', icon: LayoutGrid, end: true, noTab: true },
    isStore && can(network, id, 'sell') && { key: 'sale', to: salePath(network.id, id), label: 'Каса', icon: ShoppingCart },
    isStore && canAny(network, id, RECEIPT_RULES) && { key: 'receipts', to: receiptsPath(network.id, id), label: 'Чеки', icon: Receipt },
    can(network, id, 'productsView') && { key: 'products', to: isStore ? productsPath(network.id, id) : locationProductsPath(network.id, kind, id), label: 'Товари', icon: Package },
    canAny(network, id, STOCK_RULES) && { key: 'stock', to: isStore ? stockPath(network.id, id) : locationStockPath(network.id, kind, id), label: 'Облік', icon: ClipboardList, badgeAt: id },
    // окремий магазин — його власна база покупців
    solo && isStore && canSeeCustomers(network) && { key: 'customers', to: customersPath(network.id), label: 'Покупці', icon: Users },
  ].filter(Boolean)
}

/** Група мережі під розділами точки (точка в мережі): Огляд мережі, Покупці. */
function networkGroup(place) {
  if (!place || place.kind === 'network' || place.solo) return []
  const { network } = place
  return [
    { key: 'net-home', to: networkPath(network.id), label: 'Огляд мережі', icon: LayoutGrid, end: true },
    canSeeCustomers(network) && { key: 'net-customers', to: customersPath(network.id), label: 'Покупці', icon: Users },
  ].filter(Boolean)
}

/** Налаштування місця (мережа — мережі; точка — точки). */
export function placeSettingsPath(place) {
  if (place.kind === 'network') return networkSettingsPath(place.network.id)
  return locationSettingsPath(place.network.id, place.kind, place.item.id)
}

const canPlaceSettings = (place) => canOpenPlaceSettings(place.network, place.kind === 'network' ? null : place.kind, place.item?.id)

/** Усе для навігації: місце, розділи, група мережі, журнал. */
function useNav() {
  const { place, networks, pathname } = useCurrentPlace()
  const journal = networks.some(canSeeJournal)
  const journalUnread = useJournalUnread(journal)
  return {
    place,
    networks,
    pathname,
    sections: placeSections(place),
    group: networkGroup(place),
    journal: journal ? { key: 'journal', to: journalPath(), label: 'Журнал', icon: History, badge: journalUnread } : null,
  }
}

const isCurrent = (pathname, item) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

/** Перейти в інше місце, лишаючись у тому самому розділі (немає його там — огляд місця й пояснення). */
function useSwitchPlace() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const networks = useNetworks()
  return (ref, done) => {
    const place = resolvePlace(networks, ref)
    if (!place) return
    done?.()
    const key = sectionKeyOf(pathname)
    if (key === 'settings' && canPlaceSettings(place)) return navigate(placeSettingsPath(place))
    const sections = placeSections(place)
    const same = key && sections.find((s) => s.key === key)
    if (same) return navigate(same.to)
    const was = { sale: 'Каса', receipts: 'Чеки', products: 'Товари', stock: 'Облік', customers: 'Покупці' }[key]
    if (was) showNotice({ title: `У «${placeTitle(place)}» немає розділу «${was}»`, text: 'Відкрито огляд місця.' })
    navigate(sections[0].to)
  }
}

/* ---------- значок місця ---------- */

/** Квадрат місця: мережа — будівля, склад — склад, магазин — дві літери; on — на залитому акцентом рядку. */
function PlaceMark({ place, on = false, accent = false, className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold [&_svg]:size-5.5',
        accent ? 'bg-action text-white' : on ? 'bg-white/20 text-white' : 'bg-raised text-foreground [&_svg]:text-muted-foreground',
        className
      )}
    >
      {place.kind === 'network' ? <Building2 /> : place.kind === 'warehouses' ? <Warehouse /> : initialsOf(placeTitle(place))}
    </span>
  )
}

/* ---------- список місць («де я») ---------- */

/**
 * Усі місця людини деревом: «Головна» → мережі (Огляд мережі, точки) → «Без мережі» → «Створити», «Архів».
 * Рядок — ОДНА смуга: місце + шестерня його налаштувань; вибране — уся смуга залита акцентом (без галочки).
 */
function PlaceList({ current, onDone }) {
  const networks = useNetworks()
  const navigate = useNavigate()
  const switchPlace = useSwitchPlace()
  const openCreate = useCreatePlace()
  const staffUser = isStaff(useAuth().currentUser)
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  const { pathname } = useLocation()

  const row = (place) => {
    const { ref } = place
    const on = Boolean(current) && ref.n === current.ref.n && (ref.k ?? null) === (current.ref.k ?? null) && (ref.i ?? null) === (current.ref.i ?? null)
    const label = place.kind === 'network' ? 'Огляд мережі' : placeTitle(place)
    const sub = place.kind === 'network' ? placeSubtitle(place) : KIND_LABEL[place.kind]
    return (
      <div key={`${ref.n}/${ref.k ?? ''}/${ref.i ?? ''}`} className={cn('flex items-center gap-1 rounded-card pr-1', on ? 'bg-action text-white' : 'text-foreground')}>
        <button
          type="button"
          aria-current={on ? 'true' : undefined}
          onClick={() => switchPlace(ref, onDone)}
          className={cn('flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-card px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring', !on && 'hover:bg-raised/60')}
        >
          <PlaceMark place={place} on={on} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-nav font-semibold">{label}</span>
            <span className={cn('truncate text-xs', on ? 'text-white/85' : 'text-muted-foreground')}>{sub}</span>
          </span>
        </button>
        {canPlaceSettings(place) && (
          <Button
            type="button"
            variant="quiet"
            size="icon"
            aria-label={`Налаштування «${place.kind === 'network' ? place.network.name : label}»`}
            className={cn('shrink-0 rounded-lg', on && 'bg-white/15 text-white hover:text-white')}
            onClick={() => {
              onDone?.()
              navigate(placeSettingsPath(place))
            }}
          >
            <Settings aria-hidden="true" />
          </Button>
        )}
      </div>
    )
  }

  const multi = networks.filter((n) => !soloOf(n))
  const solos = networks.filter((n) => soloOf(n))
  const groupTitle = 'px-2 pt-3 pb-1 text-xs font-semibold text-muted-foreground'
  const homeOn = pathname === networksPath()
  return (
    <div className="flex flex-col gap-1">
      <NavLink to={networksPath()} end onClick={onDone} className={cn(NAV_ITEM, homeOn ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE, 'h-12')}>
        <House aria-hidden="true" />
        <span className="flex-1">Головна · усі бізнеси</span>
      </NavLink>
      {multi.map((network) => (
        <div key={network.id} className="flex flex-col gap-1">
          <div className={groupTitle}>Мережа «{network.name}»</div>
          {row(resolvePlace(networks, { n: network.id }))}
          {['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => row(resolvePlace(networks, { n: network.id, k: kind, i: item.id }))))}
        </div>
      ))}
      {solos.length > 0 && (
        <div className="flex flex-col gap-1">
          {multi.length > 0 && <div className={groupTitle}>Без мережі</div>}
          {solos.map((network) => row(resolvePlace(networks, { n: network.id })))}
        </div>
      )}
      {!staffUser && (
        <div className="mt-2 grid grid-cols-2 gap-2 border-t pt-3">
          <CreateMenu
            onCreateStore={() => {
              onDone?.()
              openCreate('stores')
            }}
            onCreateWarehouse={() => {
              onDone?.()
              openCreate('warehouses')
            }}
            onCreateNetwork={() => setCreatingNetwork(true)}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onDone?.()
              navigate(archivePath())
            }}
          >
            <Archive aria-hidden="true" />
            Архів
          </Button>
        </div>
      )}
      <CreateNetworkDialog
        open={creatingNetwork}
        onOpenChange={setCreatingNetwork}
        onCreated={({ network }) => {
          onDone?.()
          navigate(networkPath(network.id))
        }}
      />
    </div>
  )
}

/** «Створити» — магазин, склад чи мережу (невелике меню над кнопкою). */
function CreateMenu({ onCreateStore, onCreateWarehouse, onCreateNetwork }) {
  const [open, setOpen] = useState(false)
  const pick = (fn) => () => {
    setOpen(false)
    fn()
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary">
          <Plus aria-hidden="true" />
          Створити
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="flex w-60 flex-col gap-1 p-2">
        <button type="button" className={cn(NAV_ITEM, NAV_ITEM_IDLE)} onClick={pick(onCreateStore)}>
          <Store aria-hidden="true" />
          Магазин
        </button>
        <button type="button" className={cn(NAV_ITEM, NAV_ITEM_IDLE)} onClick={pick(onCreateWarehouse)}>
          <Warehouse aria-hidden="true" />
          Склад
        </button>
        <button type="button" className={cn(NAV_ITEM, NAV_ITEM_IDLE)} onClick={pick(onCreateNetwork)}>
          <Building2 aria-hidden="true" />
          Мережу
        </button>
      </PopoverContent>
    </Popover>
  )
}

/** Вибір місця: на компʼютері й планшеті — спливне вікно біля кнопки, на телефоні — шторка знизу. */
function PlacePicker({ current, children, side = 'right', align = 'start' }) {
  const { isMobile } = useSidebar()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <span className="contents" onClickCapture={() => setOpen(true)}>
          {children}
        </span>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-window p-0">
          <SheetHeader className="px-4 pt-4 pb-1">
            <SheetTitle className="text-xl">Де ви працюєте</SheetTitle>
            <SheetDescription className="sr-only">Виберіть магазин, склад або мережу</SheetDescription>
          </SheetHeader>
          <div className="safe-bottom overflow-y-auto px-3 pb-4">
            <PlaceList current={current} onDone={close} />
          </div>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} align={align} className="max-h-[min(36rem,85dvh)] w-80 overflow-y-auto p-2">
        <PlaceList current={current} onDone={close} />
      </PopoverContent>
    </Popover>
  )
}

/* ---------- пошук ---------- */

/** Пошук угорі панелі: розділи місць, місця й товари. Порожнє поле — звичайна панель. */
function useNavSearch(query) {
  const networks = useNetworks()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const words = query.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const hit = (...xs) => {
    const text = xs.map((x) => String(x ?? '').toLocaleLowerCase('uk')).join(' ')
    return words.every((w) => text.includes(w))
  }
  const places = networks.flatMap((network) => {
    const points = ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => resolvePlace(networks, { n: network.id, k: kind, i: item.id })))
    return soloOf(network) ? points : [resolvePlace(networks, { n: network.id }), ...points]
  })
  const sectionHits = places
    .filter((p) => p.kind !== 'network')
    .flatMap((p) => placeSections(p).filter((s) => s.key !== 'home').map((s) => ({ ...s, sub: p.solo ? placeTitle(p) : `${placeTitle(p)} · ${p.network.name}`, place: placeTitle(p), network: p.network.name })))
    .filter((s) => hit(s.label, s.place, s.network))
    .slice(0, 12)
  const placeHits = places
    .filter((p) => hit(placeTitle(p), placeSubtitle(p)))
    .map((p) => ({ to: p.kind === 'network' ? networkPath(p.network.id) : locationPath(p.network.id, p.kind, p.item.id), label: placeTitle(p), sub: placeSubtitle(p), placeObj: p }))
  const productHits = products
    .filter((p) => hit(p.name, p.sku, p.code))
    .slice(0, 8)
    .map((p) => {
      const network = networks.find((n) => n.id === p.networkId)
      const store = network?.stores.find((s) => Number(p.stock?.[s.id]) > 0) ?? network?.stores[0]
      return network && store && { to: productsPath(network.id, store.id), label: p.name, sub: [p.sku, network.name].filter(Boolean).join(' · '), icon: Package, key: p.id }
    })
    .filter(Boolean)
  return [
    { title: 'Розділи', items: sectionHits },
    { title: 'Місця', items: placeHits },
    { title: 'Товари', items: productHits },
  ].filter((g) => g.items.length)
}

/** Рядок результату пошуку: значок / квадрат місця → назва й підпис. */
function ResultLink({ item, onNavigate }) {
  return (
    <NavLink to={item.to} onClick={onNavigate} className="flex min-h-12 items-center gap-3 rounded-lg px-2 py-1 outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-ring">
      {item.placeObj ? (
        <PlaceMark place={item.placeObj} className="size-8 text-xs [&_svg]:size-4.5" />
      ) : (
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-raised text-muted-foreground [&_svg]:size-4.5">
          <item.icon />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-nav font-medium">{item.label}</span>
        {item.sub && <span className="truncate text-xs text-muted-foreground">{item.sub}</span>}
      </span>
    </NavLink>
  )
}

/* ---------- компʼютер: панель 256px ---------- */

/** Пункт панелі: 44px, вибраний — залитий акцентом. */
function SectionLink({ item, pathname, notes, onNavigate }) {
  const active = isCurrent(pathname, item)
  const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
  return (
    <NavLink to={item.to} end={item.end} onClick={onNavigate} className={cn(NAV_ITEM, active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
      <item.icon aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {count > 0 && <CountBadge count={count} className={active ? 'bg-white text-action' : undefined} />}
    </NavLink>
  )
}

/** Шестерня налаштувань (місця чи мережі): вибрана, коли відкрито ці налаштування. */
function GearButton({ to, label, hint, pathname, size = 'icon', onNavigate }) {
  const navigate = useNavigate()
  const on = pathname.startsWith(to)
  return (
    <Hint label={hint} side="right">
      <Button
        type="button"
        variant="quiet"
        size={size}
        aria-label={label}
        aria-current={on ? 'page' : undefined}
        className={cn('shrink-0 rounded-lg', on && 'bg-action text-white hover:text-white')}
        onClick={() => {
          onNavigate?.()
          navigate(to)
        }}
      >
        <Settings aria-hidden="true" />
      </Button>
    </Hint>
  )
}

/** Картка «де я»: місце (натиснули — список місць) + шестерня налаштувань саме цього місця. */
function PlaceCard({ place, pathname, onNavigate }) {
  const sub = place.kind === 'network' ? placeSubtitle(place) : place.solo ? KIND_LABEL[place.kind] : `${place.network.name} · ${KIND_LABEL[place.kind].toLocaleLowerCase('uk')}`
  return (
    <div className="flex items-center gap-1 rounded-card bg-raised/70 p-1">
      <PlacePicker current={place}>
        <button type="button" aria-label={`Де я: ${placeTitle(place)}. Змінити місце`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-raised">
          <PlaceMark place={place} accent />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-nav font-semibold">{placeTitle(place)}</span>
            <span className="truncate text-xs text-muted-foreground">{sub}</span>
          </span>
          <ChevronsUpDown className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PlacePicker>
      {canPlaceSettings(place) && (
        <GearButton
          to={placeSettingsPath(place)}
          label={`Налаштування «${placeTitle(place)}»`}
          hint={place.kind === 'network' ? 'Налаштування мережі' : place.kind === 'stores' ? 'Налаштування магазину' : 'Налаштування складу'}
          pathname={pathname}
          onNavigate={onNavigate}
        />
      )}
    </div>
  )
}

/** Низ панелі: «Сповіщення», «Налаштування» (акаунт + цей пристрій), «Заблокувати» (спільний компʼютер), профіль. */
function ProfileBlock({ onNavigate }) {
  const notifications = useNotifications().length
  const { enabled: canLock } = useLock()
  const row = cn(NAV_ITEM, NAV_ITEM_IDLE)
  const run = (fn) => () => {
    onNavigate?.()
    fn()
  }
  return (
    <div className="flex flex-col gap-1 p-2">
      <button type="button" aria-haspopup="dialog" className={row} onClick={run(openNotifications)}>
        <Bell aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Сповіщення</span>
        <CountBadge count={notifications} />
      </button>
      {/* «Налаштування» програми — обліковий запис і цей пристрій разом (як було; рішення власника 2026-11-19) */}
      <NavLink to={appSettingsPath()} onClick={onNavigate} className={({ isActive }) => cn(NAV_ITEM, isActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
        <Settings aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Налаштування</span>
      </NavLink>
      {canLock && (
        <button type="button" className={row} onClick={run(lockDevice)}>
          <Lock aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Заблокувати</span>
        </button>
      )}
      <span aria-hidden="true" className="mx-1 my-1 h-px bg-border" />
      <div className="flex">
        <ProfileMenu onNavigate={onNavigate} />
      </div>
    </div>
  )
}

/** Панель компʼютера (256px): «де я» → пошук → розділи → група мережі → Головна, Журнал → сповіщення, профіль. */
export function SectionPanel({ onNavigate, className }) {
  const { place, pathname, sections, group, journal } = useNav()
  const notes = useNotifications()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const results = useNavSearch(query)
  const done = () => {
    setQuery('')
    onNavigate?.()
  }
  const homeItem = { to: networksPath(), label: 'Головна', icon: House, end: true }
  return (
    <nav aria-label="Навігація" className={cn('surface-host glass-panel flex w-64 shrink-0 flex-col', className)}>
      <div className="flex flex-col gap-2 p-2">
        {place ? <PlaceCard place={place} pathname={pathname} onNavigate={onNavigate} /> : <SectionLink item={homeItem} pathname={pathname} notes={notes} onNavigate={onNavigate} />}
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('')
                if (e.key === 'Enter') {
                  const first = results?.[0]?.items[0]
                  if (first) {
                    done()
                    navigate(first.to)
                  }
                }
              }}
              placeholder="Пошук"
              aria-label="Пошук розділів, місць і товарів"
              className="h-11 bg-transparent pl-10 shadow-[inset_0_0_0_1px_var(--border)]"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <SyncButton onNavigate={onNavigate} />
        </div>
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 [&>*]:shrink-0">
        {results ? (
          results.length ? (
            results.map((g) => (
              <div key={g.title} className="flex flex-col gap-1">
                <div className="px-3 pt-3 pb-1 text-xs font-semibold text-muted-foreground">{g.title}</div>
                {g.items.map((item) => (
                  <ResultLink key={item.key ?? item.to} item={item} onNavigate={done} />
                ))}
              </div>
            ))
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Нічого не знайдено</p>
          )
        ) : (
          <>
            {sections.map((item) => (
              <SectionLink key={item.to} item={item} pathname={pathname} notes={notes} onNavigate={onNavigate} />
            ))}
            {group.length > 0 && (
              <>
                <div className="flex items-center gap-2 pt-3 pr-1 pl-3">
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground">Мережа «{place.network.name}»</span>
                  {canOpenNetworkSettings(place.network) && (
                    <GearButton
                      to={networkSettingsPath(place.network.id)}
                      label={`Налаштування мережі «${place.network.name}»`}
                      hint="Налаштування мережі"
                      pathname={pathname}
                      size="icon-sm"
                      onNavigate={onNavigate}
                    />
                  )}
                </div>
                {group.map((item) => (
                  <SectionLink key={item.to} item={item} pathname={pathname} notes={notes} onNavigate={onNavigate} />
                ))}
              </>
            )}
            {place && <span aria-hidden="true" className="mx-3 my-2 h-px bg-border" />}
            {place && <SectionLink item={homeItem} pathname={pathname} notes={notes} onNavigate={onNavigate} />}
            {journal && <SectionLink item={journal} pathname={pathname} notes={notes} onNavigate={onNavigate} />}
          </>
        )}
      </div>
      <ProfileBlock onNavigate={onNavigate} />
    </nav>
  )
}

/* ---------- планшет: смуга 88px ---------- */

/** Пункт смуги: значок над підписом, 72×60; вибраний — залитий акцентом. */
function RailLink({ item, pathname, notes }) {
  const active = isCurrent(pathname, item)
  const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={cn(
        'relative flex h-15 w-18 shrink-0 flex-col items-center justify-center gap-1 rounded-card outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'bg-action text-white' : 'text-muted-foreground hover:bg-raised/60 hover:text-foreground'
      )}
    >
      <item.icon className="size-6" aria-hidden="true" />
      <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.label}</span>
      {count > 0 && <CountBadge count={count} className="absolute top-1 right-2 h-4.5 min-w-4.5 px-1 text-2xs" />}
    </NavLink>
  )
}

/** Смуга планшета: кнопка місця (список місць із шестернями) → розділи → сповіщення, профіль. */
export function CompactPanel() {
  const { place, pathname, sections, group, journal } = useNav()
  const notes = useNotifications()
  const items = [...sections, ...group.filter((g) => g.key === 'net-customers'), ...(journal ? [journal] : [])]
  const iconButton = 'relative flex size-12 shrink-0 items-center justify-center rounded-card outline-none transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <nav aria-label="Навігація" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-1 px-2 py-3">
      {place ? (
        <PlacePicker current={place}>
          <button type="button" aria-label={`${placeTitle(place)}. Змінити місце`} className="mb-2 flex w-18 shrink-0 flex-col items-center gap-1 rounded-card pt-1 pb-1.5 outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-raised">
            <PlaceMark place={place} accent className="size-14 rounded-card text-base [&_svg]:size-6" />
            <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{placeTitle(place)}</span>
          </button>
        </PlacePicker>
      ) : (
        <RailLink item={{ to: networksPath(), label: 'Головна', icon: House, end: true }} pathname={pathname} notes={notes} />
      )}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
        {items.map((item) => (
          <RailLink key={item.to} item={item} pathname={pathname} notes={notes} />
        ))}
      </div>
      <Hint label={notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'} side="right">
        <button type="button" aria-haspopup="dialog" aria-label={notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'} className={iconButton} onClick={openNotifications}>
          <Bell className="size-6" aria-hidden="true" />
          <CountBadge count={notes.length} dot className="top-2.5 right-2.5 ring-surface" />
        </button>
      </Hint>
      <SyncButton compact />
      <Hint label="Налаштування" side="right">
        <NavLink to={appSettingsPath()} aria-label="Налаштування" className={({ isActive }) => cn(iconButton, isActive && 'bg-action text-white hover:bg-action')}>
          <Settings className="size-6" aria-hidden="true" />
        </NavLink>
      </Hint>
      <ProfileMenu compact />
    </nav>
  )
}

/* ---------- телефон: угорі «де я», унизу вкладки ---------- */

/** Верхня смуга телефона: «де я» (натиснули — шторка місць) → сповіщення. */
export function PhoneTopBar() {
  const { isMobile } = useSidebar()
  const { place, pathname, sections } = useNav()
  const notes = useNotifications()
  if (!isMobile) return null
  const section = sections.find((s) => isCurrent(pathname, s))
  return (
    <header className="safe-top surface-host glass-panel sticky top-0 z-30 flex items-center gap-2 px-3 py-2">
      {place ? (
        <PlacePicker current={place}>
          <button type="button" aria-label={`Де я: ${placeTitle(place)}. Змінити місце`} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-card px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <PlaceMark place={place} accent />
            <span className="flex min-w-0 flex-col">
              <span className="flex items-center gap-1 text-base font-bold">
                <span className="truncate">{placeTitle(place)}</span>
                <ChevronsUpDown className="size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="truncate text-xs text-muted-foreground">{section?.label ?? placeSubtitle(place)}</span>
            </span>
          </button>
        </PlacePicker>
      ) : (
        <span className="flex-1 px-2 text-base font-bold">EBox</span>
      )}
      <Button type="button" variant="secondary" size="icon" aria-label={notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'} className="relative rounded-card" onClick={openNotifications}>
        <Bell aria-hidden="true" />
        <CountBadge count={notes.length} dot className="top-2.5 right-2.5 ring-surface" />
      </Button>
    </header>
  )
}

/**
 * Нижні вкладки телефона: до 4 розділів місця (Каса, Чеки, Товари, Облік) і «Ще». Кнопки — ПРЯМОКУТНІ на всю клітинку
 * (48px, заокруглення 12), вибрана — уся залита акцентом (рішення власника 2026-11-19).
 */
export function MobileTabBar() {
  const { isMobile } = useSidebar()
  const { pathname, sections } = useNav()
  const notes = useNotifications()
  if (!isMobile) return null
  const items = sections.filter((s) => !s.noTab).slice(0, 4)
  const tabs = items.length ? items : [{ to: networksPath(), label: 'Головна', icon: House, end: true }]
  const more = { to: morePath(), label: 'Ще', icon: MoreHorizontal }
  const tab = 'relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <nav aria-label="Розділи" className="surface-host glass-panel fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col gap-1 border-t px-1.5 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      {[...tabs, more].map((item) => {
        const active = isCurrent(pathname, item)
        const count = item.badgeAt ? countAt(notes, item.badgeAt) : 0
        return (
          <NavLink key={item.to} to={item.to} end={item.end} aria-current={active ? 'page' : undefined} className={cn(tab, active ? 'bg-action text-white' : 'text-muted-foreground')}>
            <item.icon className="size-6" aria-hidden="true" />
            <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.label}</span>
            {count > 0 && <CountBadge count={count} className="absolute top-0.5 right-[calc(50%-1.5rem)] h-4.5 min-w-4.5 px-1 text-2xs" />}
          </NavLink>
        )
      })}
    </nav>
  )
}
