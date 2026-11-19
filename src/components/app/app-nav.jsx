import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Archive, Bell, Building2, ChevronsUpDown, ClipboardList, History, House, LayoutGrid, MoreHorizontal, Package, Plus, Receipt, Settings, ShoppingCart, Store, Users, Warehouse } from '@/components/icons'
import { CountBadge } from '@/components/count-badge'
import { openNotifications } from '@/components/notifications-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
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
import { canOpenPlaceSettings } from '@/lib/place-settings-context'
import { archivePath, customersPath, journalPath, locationPath, locationProductsPath, locationSettingsPath, locationStockPath, morePath, networkPath, networkSettingsPath, networksPath, productsPath, receiptsPath, salePath, stockPath } from '@/lib/routes'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'
import { isStaff } from '@/lib/staff'

/*
 * Навігація телефона (до 768px; дизайн 2026-11-19): PhoneTopBar угорі («де я» — шторка місць, сповіщення) і MobileTabBar унизу
 * (4 розділи місця + «Ще»). Ліва панель компʼютера й планшета — components/app/places-panel.jsx (як була до редизайну).
 * «Де я» — lib/current-place: вибрали інше місце — лишаєтесь у тому самому розділі. Вибраний пункт — залитий акцентом.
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
