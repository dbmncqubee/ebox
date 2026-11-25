import { useState, useSyncExternalStore } from 'react'
import { matchPath, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Archive, Bell, Check, Globe, History, Users, Ellipsis, Building2, ChevronsUpDown, ClipboardList, House, Package, Plus, Receipt, Search, Settings, ShoppingCart, Store, Truck, Wallet, Warehouse, Lock } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { SyncButton } from '@/components/app/sync-button'
import { CountBadge } from '@/components/count-badge'
import { openNotifications } from '@/components/notifications-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Hint } from '@/components/ui/tooltip'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useSidebar } from '@/components/ui/sidebar'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetworks } from '@/hooks/use-networks'
import { useOrders } from '@/hooks/use-orders'
import { useNotifications } from '@/hooks/use-notifications'
import { can, canAny, canCreateIn, soloOf } from '@/lib/networks'
import { countAt } from '@/lib/notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { canSeeCustomers } from '@/lib/customers'
import { canFinance } from '@/lib/finance'
import { canSuppliers } from '@/lib/suppliers'
import { canSeeOrders, getOrdersSnapshot } from '@/lib/orders'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { archivePath, customersPath, financePath, ordersPath, journalPath, locationPath, locationProductsPath, locationStockPath, networkPath, networksPath, productsPath, receiptsPath, salePath, stockPath, suppliersPath, networkProductsPath } from '@/lib/routes'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { cn } from '@/lib/utils'
import { lockDevice, useLock } from '@/lib/lock'
import { isStaff } from '@/lib/staff'
import { canOpenPlaceSettings, openSettingsOf, usePlaceSettings, usePointSettings } from '@/lib/place-settings-context'

/*
 * Ліва панель EBox (DESIGN.md, «Оболонка»), рішення власника 2026-11-19 — «Живі місця»:
 *   ПК (від 1280px)      — LivePanel (304px): пошук → «Журнал», «Архів» → дерево місць з коренем «Головна»: мережа →
 *                          її магазини й склади → розділи відкритого місця; під назвою кожного — живий стан («Працює ·
 *                          12 чеків», «Зміна закрита», «Закінчуються 3 товари», у мережі — виручка за сьогодні); шестерня
 *                          налаштувань — значком у рядку → сповіщення, налаштування програми, профіль;
 *   планшет (1024–1279)  — CompactPanel (88px: кнопка вибору місця → розділи значками з підписами → дзвіночок,
 *                          налаштування, профіль);
 *   телефон (до 1024)    — бічної панелі немає: шапка «де я» + шторка «Місця», нижні вкладки + «Ще» (кінець файлу).
 * onNavigate — закрити висувну панель після переходу (телефон).
 */

const KIND_LABEL = { stores: 'Магазин', warehouses: 'Склад' }

/** Дві літери назви: «Кав’ярня на Садовій» → «КС», «Форсаж» → «ФО». */
/** «Замовлення» з сайту (API, етап 3): є право й увімкнено інтернет-магазин (або вже є замовлення); лічильник — нові. */
function ordersItem(network) {
  if (!canSeeOrders(network)) return null
  const list = getOrdersSnapshot().filter((o) => o.networkId === network.id)
  if (!list.length && !network.shop?.enabled) return null
  return { to: ordersPath(network.id), label: 'Замовлення', icon: Globe, badge: list.filter((o) => o.status === 'new').length }
}

export function initialsOf(name) {
  const words = String(name ?? '').replace(/[«»"'’ʼ.,()]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  const big = words.filter((w) => w.length > 2)
  const pick = big.length >= 2 ? big : words
  if (pick.length >= 2) return (pick[0][0] + pick[1][0]).toLocaleUpperCase('uk')
  return (pick[0] ?? '?').slice(0, 2).toLocaleUpperCase('uk')
}

/** Що зараз відкрито: мережа й точка з адреси сторінки. */
/** «Товари» мережі — якщо хоч в одній точці людині можна бачити товари. */
const canSeeNetworkProducts = (network) =>
  ['stores', 'warehouses'].some((kind) => network[kind].some((x) => can(network, x.id, 'productsView')))

/** Гроші мережі чи окремої точки: «Постачальники» і «Фінанси» (правила мережі; у точці мережі — на рівні мережі). */
const moneySections = (network) =>
  [
    canSuppliers(network) && { to: suppliersPath(network.id), label: 'Постачальники', icon: Truck },
    canFinance(network) && { to: financePath(network.id), label: 'Фінанси', icon: Wallet },
  ].filter(Boolean)

function useNavContext() {
  const networks = useNetworks()
  useOrders() // лічильник нових замовлень оновлюється сам
  const { pathname } = useLocation()
  const networkId = matchPath('/networks/:networkId/*', pathname)?.params.networkId
  const network = networks.find((n) => n.id === networkId) ?? null
  const loc = matchPath('/networks/:networkId/:kind/:itemId/*', pathname)
  const kind = KIND_LABEL[loc?.params.kind] ? loc.params.kind : null
  const item = network && kind ? network[kind].find((x) => x.id === loc.params.itemId) ?? null : null
  // точка без мережі: сторінка «мережі» — це сторінка самої точки
  const solo = network ? soloOf(network) : null
  const place = item ? { kind, item } : solo
  return { networks, pathname, network, place }
}

/** Розділи точки групами (за правилами людини): магазин — «Продажі» (Каса, Чеки) і «Запаси», склад — лише «Запаси» (не «Склад»: так зветься точка). */
function placeGroups(network, kind, item, solo = false) {
  const id = item.id
  const stock = [
    // «Товари» точки мережі — у мережі (товар один на мережу, рішення власника 2026-11-20); у точці — лише в окремого магазину
    solo && can(network, id, 'productsView') && { to: kind === 'stores' ? productsPath(network.id, id) : locationProductsPath(network.id, kind, id), label: 'Товари', icon: Package },
    canAny(network, id, STOCK_RULES) && { to: kind === 'stores' ? stockPath(network.id, id) : locationStockPath(network.id, kind, id), label: 'Облік', icon: ClipboardList, badgeAt: id },
  ].filter(Boolean)
  const cash =
    kind === 'stores'
      ? [
          can(network, id, 'sell') && { to: salePath(network.id, id), label: 'Каса', icon: ShoppingCart },
          canAny(network, id, RECEIPT_RULES) && { to: receiptsPath(network.id, id), label: 'Чеки', icon: Receipt },
          // окремий магазин — його власна база покупців
          solo && canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users },
          solo && ordersItem(network),
        ].filter(Boolean)
      : []
  return [
    { title: 'Продажі', items: cash },
    { title: 'Запаси', items: stock },
    { title: 'Гроші', items: solo ? moneySections(network) : [] },
  ].filter((g) => g.items.length)
}

/**
 * Що показує панель розділів: назва, підпис, посилання назви й групи пунктів. Першою завжди йде група без заголовка
 * «Звіти» (якщо є право) і «Архів» (не працівнику) — однакова в будь-якому місці (top: true — не йде в нижні вкладки телефона).
 * Налаштувань місця в панелі немає: олівець на «Головній» / сторінці мережі.
 */
/** «Журнал» (власник / правило «Бачити журнал дій», лічильник нових важливих записів) і «Архів» (не працівнику). */
function useTopItems() {
  const networks = useNetworks()
  // працівник не має свого бізнесу — архіву (своїх точок) у нього немає
  const staffUser = isStaff(useAuth().currentUser)
  const journal = networks.some(canSeeJournal)
  const journalUnread = useJournalUnread(journal)
  return [
    // «Звіти» ПРИХОВАНО (рішення власника 2026-11-19): сторінка в git, не підключена (App.jsx — /reports веде на «Головну»)
    journal && { to: journalPath(), label: 'Журнал', icon: History, top: true, badge: journalUnread },
    !staffUser && { to: archivePath(), label: 'Архів', icon: Archive, top: true },
  ].filter(Boolean)
}

function useSections() {
  const { pathname, network, place } = useNavContext()
  const top = useTopItems()
  if (network && place) {
    const solo = Boolean(soloOf(network))
    return {
      pathname,
      title: place.item.name,
      subtitle: solo ? KIND_LABEL[place.kind] : network.name,
      to: locationPath(network.id, place.kind, place.item.id),
      initials: initialsOf(place.item.name),
      kind: place.kind,
      groups: [{ title: '', items: top }, ...placeGroups(network, place.kind, place.item, solo)],
    }
  }
  if (network) {
    const places = (kind, icon) => network[kind].map((x) => ({ to: locationPath(network.id, kind, x.id), label: x.name, icon, badgeAt: x.id }))
    return {
      pathname,
      title: network.name,
      subtitle: 'Мережа',
      to: networkPath(network.id),
      initials: initialsOf(network.name),
      kind: 'network',
      groups: [
        { title: '', items: top },
        {
          title: 'Мережа',
          items: [
            // «Огляд мережі» пунктом немає (рішення власника 2026-11-20) — сторінку мережі відкриває кнопка місця вгорі
            canSeeNetworkProducts(network) && { to: networkProductsPath(network.id), label: 'Товари', icon: Package },
            // база покупців — своя в кожної мережі
            canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users }, ordersItem(network),
            ...moneySections(network),
          ].filter(Boolean),
        },
        { title: 'Магазини', items: places('stores', Store) },
        { title: 'Склади', items: places('warehouses', Warehouse) },
      ].filter((g) => g.items.length),
    }
  }
  return {
    pathname,
    title: 'Головна',
    subtitle: 'Усі ваші бізнеси',
    to: networksPath(),
    initials: null,
    kind: 'home',
    groups: [
      {
        title: '',
        items: [
          { to: networksPath(), label: 'Усі бізнеси', icon: House, end: true },
          ...top,
        ],
      },
    ],
  }
}



const isCurrent = (pathname, item) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

/* ---------- панель розділів ---------- */

/** Пункт панелі розділів: 40px, заокруглення 10px; вибраний — світліший фон і зелена іконка. */
function SectionLink({ item, pathname, notes, onNavigate }) {
  const active = isCurrent(pathname, item)
  const className = cn(NAV_ITEM, active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)
  const body = (
    <>
      <item.icon aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.badgeAt && <CountBadge count={countAt(notes, item.badgeAt)} />}
      {item.badge > 0 && <CountBadge count={item.badge} />}
    </>
  )
  return (
    <NavLink to={item.to} end={item.end} onClick={onNavigate} className={className}>
      {body}
    </NavLink>
  )
}

/** Знак місця 36px (ні сірого, ні зеленого квадрата під значком — рішення власника 2026-11-20): Головна — домик, мережа — будинок, магазин — вітрина, склад — склад (значки замість літер — рішення власника 2026-11-19). */
function PlaceMark({ kind, className }) {
  return (
    <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-foreground [&_svg]:size-4.5 [&_svg]:text-muted-foreground', className)}>
      {kind === 'home' ? <House /> : kind === 'network' ? <Building2 /> : kind === 'warehouses' ? <Warehouse /> : <Store />}
    </span>
  )
}

/**
 * Панель розділів (256px): перемикач місця (квадрат 36px → назва й підпис → стрілки; натиснули — список усіх місць і
 * «Створити…») і стан синхронізації → пункти групами з дрібними заголовками → блок профілю.
 */
const GROUP_TITLE = 'flex h-8 shrink-0 items-center px-2.5 text-xs font-medium text-muted-foreground'

/** Усі місця людини одним списком (мережі, магазини, склади) — для пошуку і списку на «Головній». */
function allPlaces(networks) {
  return networks.flatMap((network) => {
    const solo = soloOf(network)
    const own = ['stores', 'warehouses'].flatMap((kind) =>
      network[kind].map((item) => ({ to: locationPath(network.id, kind, item.id), label: item.name, sub: solo ? KIND_LABEL[kind] : `${KIND_LABEL[kind]} · ${network.name}`, kind, initials: initialsOf(item.name), badgeAt: item.id, nested: !solo, settings: { network, kind, itemId: item.id } }))
    )
    // покупці мережі — одразу під мережею, перед її точками (окремий магазин — у його розділах, placeGroups)
    const customers = !solo && canSeeCustomers(network) ? [{ to: customersPath(network.id), label: 'Покупці', sub: `Покупці · ${network.name}`, icon: Users, kind: 'customers', nested: true }] : []
    const orders = !solo && ordersItem(network) ? [{ ...ordersItem(network), sub: `Замовлення · ${network.name}`, kind: 'customers', nested: true }] : []
    return solo ? own : [{ to: networkPath(network.id), label: network.name, sub: 'Мережа', kind: 'network', end: true, settings: { network } }, ...customers, ...orders, ...own]
  })
}

/**
 * Пошук угорі панелі: розділи, місця й товари. Порожнє поле — звичайна панель; набрали — замість пунктів результати
 * групами («Розділи», «Місця», «Товари»), Enter — перший результат, Esc — очистити.
 */
function useNavSearch(query, topItems) {
  const networks = useNetworks()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const words = query.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
  if (!words.length) return null
  // кожне слово запиту має знайтися хоч в одному полі: «каса садов» → «Каса» магазину «Кав’ярня на Садовій»
  const hit = (...xs) => {
    const text = xs.map((x) => String(x ?? '').toLocaleLowerCase('uk')).join(' ')
    return words.every((w) => text.includes(w))
  }
  // розділи ВСІХ місць (не лише відкритого): «Каса», «Чеки», «Товари», «Облік» кожного магазину й складу
  const placeSections = networks.flatMap((network) =>
    ['stores', 'warehouses'].flatMap((kind) =>
      network[kind].flatMap((item) =>
        placeGroups(network, kind, item, Boolean(soloOf(network)))
          .flatMap((g) => g.items)
          .map((s) => ({ ...s, sub: soloOf(network) ? item.name : `${item.name} · ${network.name}`, place: item.name, network: network.name }))
      )
    )
  )
  // «Товари» мережі (не окремої точки)
  const networkSections = networks
    .filter((network) => !soloOf(network) && canSeeNetworkProducts(network))
    .map((network) => ({ to: networkProductsPath(network.id), label: 'Товари', icon: Package, sub: network.name, place: '', network: network.name }))
  networkSections.push(
    ...networks.filter((network) => !soloOf(network)).flatMap((network) => moneySections(network).map((s) => ({ ...s, sub: network.name, place: '', network: network.name })))
  )
  const sectionHits = [
    ...topItems.filter((s) => hit(s.label)),
    ...networkSections.filter((s) => hit(s.label, s.network)),
    ...placeSections.filter((s) => hit(s.label, s.place, s.network)),
  ].slice(0, 12)
  const placeHits = allPlaces(networks).filter((p) => hit(p.label, p.sub))
  // товари — лише мереж і магазинів, де людина їх бачить
  const productPlaces = new Map(networks.map((n) => [n.id, { network: n, stores: n.stores.filter((s) => can(n, s.id, 'productsView')) }]))
  const productHits = products
    .filter((p) => productPlaces.get(p.networkId)?.stores.length && hit(p.name, p.sku, p.code))
    .slice(0, 8)
    .map((p) => {
      const { network, stores } = productPlaces.get(p.networkId)
      // магазин, де товар є; немає ніде — перший магазин мережі
      const store = stores.find((s) => Number(p.stock?.[s.id]) > 0) ?? stores[0]
      return { to: productsPath(network.id, store.id), label: p.name, sub: [p.sku, network.name].filter(Boolean).join(' · '), icon: Package, key: p.id }
    })
  return [
    { title: 'Розділи', items: sectionHits },
    { title: 'Місця', items: placeHits },
    { title: 'Товари', items: productHits },
  ].filter((g) => g.items.length)
}

/**
 * Рядок місця: квадрат 28px (дві літери / значок) → назва й підпис → лічильник → шестерня «Налаштування …» (мережа,
 * магазин, склад — якщо людина може їх налаштовувати). Шестерню видно при наведенні / фокусі, у відкритого місця й на
 * дотикових екранах завжди; правий клік по рядку — те саме вікно (як у Discord / Slack / Linear).
 */
function PlaceLink({ place, pathname, notes, onNavigate }) {
  const active = isCurrent(pathname, place)
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()
  const s = place.settings
  const canSettings = Boolean(s && canOpenPlaceSettings(s.network, s.kind, s.itemId))
  const openSettings = () => {
    onNavigate?.()
    openSettingsOf(openPlace, openPoint, s.network, s.kind, s.itemId)
  }
  const what = !s?.kind ? 'мережі' : s.kind === 'stores' ? 'магазину' : 'складу'
  const link = (
    <NavLink
      to={place.to}
      end={place.end}
      onClick={onNavigate}
      onContextMenu={
        canSettings
          ? (event) => {
              event.preventDefault()
              openSettings()
            }
          : undefined
      }
      className={cn(
        'flex min-h-8 w-full items-center gap-2 rounded-2xl px-2.5 py-1.5 text-left text-sm outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        canSettings && 'pr-10',
        active ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent hover:text-accent-foreground'
      )}
    >
      {place.icon ? (
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
          <place.icon />
        </span>
      ) : (
        <PlaceMark kind={place.kind} className="size-4 rounded-sm text-2xs [&_svg]:size-4" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate leading-tight">{place.label}</span>
        {place.sub && <span className="truncate text-xs text-muted-foreground">{place.sub}</span>}
      </span>
      {place.badgeAt && <CountBadge count={countAt(notes, place.badgeAt)} />}
    </NavLink>
  )
  if (!canSettings) return link
  return (
    <div className="group/place relative">
      {link}
      <Hint label={`Налаштування ${what}`} side="right">
        <Button
          type="button"
          variant="quiet"
          size="icon-sm"
          aria-haspopup="dialog"
          aria-label={`Налаштування ${what} «${place.label}»`}
          onClick={openSettings}
          className={cn(
            'absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover/place:opacity-100 focus-visible:opacity-100 hover:text-foreground [@media(hover:none)]:opacity-100',
            active && 'opacity-100'
          )}
        >
          <Settings aria-hidden="true" />
        </Button>
      </Hint>
    </div>
  )
}


/**
 * «Додати точку» всередині мережі (рішення власника 2026-11-21): меню «Магазин» / «Склад» — нова точка одразу в цій мережі.
 * Лише ті види, які людині можна створювати в мережі (правила «Створювати магазини / склади»).
 */
function AddPointRow({ network, level = 0, onNavigate, className }) {
  const openCreate = useCreatePlace()
  const kinds = ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind))
  if (!kinds.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" style={level ? { marginLeft: level * NEST, width: `calc(100% - ${level * NEST}px)` } : undefined} className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'text-muted-foreground', className)}>
          <Plus aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Додати точку</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" className="w-52">
        {kinds.includes('stores') && (
          <DropdownMenuItem onSelect={() => { onNavigate?.(); openCreate('stores', network.id) }}>
            <Store aria-hidden="true" />
            Магазин
          </DropdownMenuItem>
        )}
        {kinds.includes('warehouses') && (
          <DropdownMenuItem onSelect={() => { onNavigate?.(); openCreate('warehouses', network.id) }}>
            <Warehouse aria-hidden="true" />
            Склад
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ---------- «Живі місця» (ПК і висувна панель телефона) ---------- */

/**
 * Вкладений рядок починається праворуч від лінії дерева (як у дереві), а не від краю панелі, і тягнеться до правого краю:
 * рівень = 30px (лінія — під центром квадрата батька, 22px від його краю, + 8px до дитини).
 */
const NEST = 30
const nest = (level) => ({ paddingLeft: level * NEST })

/** Лінія дерева від квадрата батька до його дітей: центр квадрата 28px = 8 + 14 + 20 на рівень. */
function TreeKids({ level, children }) {
  return (
    <div className="relative flex flex-col gap-1">
      <span aria-hidden="true" className="pointer-events-none absolute top-0 bottom-1.5 w-px bg-border" style={{ left: 22 + level * NEST }} />
      {children}
    </div>
  )
}

/**
 * Рядок місця 40px — як усі кнопки (рішення власника 2026-11-19) — від свого рівня дерева до правого краю панелі
 * (вкладений — праворуч від лінії дерева): квадрат 28px → назва; що це (мережа, магазин, склад) — видно зі значка, підпису
 * під назвою НЕМАЄ → лічильник сповіщень → шестерня «Налаштування …» поверх рядка праворуч (при наведенні /
 * фокусі, у відкритого місця й на сенсорних екранах — завжди; лічильник тоді відсувається ліворуч). Правий клік по
 * рядку — те саме вікно налаштувань.
 */
function LivePlaceRow({ to, level, kind, name, count = 0, open, active, settingsLabel, onSettings, onNavigate }) {
  const gear = Boolean(onSettings)
  return (
    <div className="group/row relative" style={nest(level)}>
      <NavLink
        to={to}
        end
        onClick={onNavigate}
        onContextMenu={
          gear
            ? (event) => {
                event.preventDefault()
                onSettings()
              }
            : undefined
        }
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-2xl pl-2.5 text-left text-sm outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          gear && count > 0 ? 'pr-19' : 'pr-10',
          active ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent hover:text-accent-foreground'
        )}
      >
        <PlaceMark kind={kind} className="size-4 rounded-sm text-2xs [&_svg]:size-4" />
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
      </NavLink>
      {count > 0 && (
        <CountBadge
          count={count}
          className={cn(
            'pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 transition-[right]',
            gear && 'group-hover/row:right-11 group-focus-within/row:right-11 [@media(hover:none)]:right-11',
            gear && open && 'right-11'
          )}
        />
      )}
      {gear && (
        <Hint label={settingsLabel} side="right">
          <Button
            type="button"
            variant="quiet"
            size="icon-sm"
            aria-haspopup="dialog"
            aria-label={`${settingsLabel} «${name}»`}
            onClick={onSettings}
            className={cn(
              'absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 hover:text-foreground [@media(hover:none)]:opacity-100',
              open && 'opacity-100'
            )}
          >
            <Settings aria-hidden="true" />
          </Button>
        </Hint>
      )}
    </div>
  )
}

/** Рядок розділу 40px від свого рівня дерева до правого краю: значок 18px (по центру квадрата місця) → назва; вибраний — тло raised і зелений значок. */
function LiveSectionRow({ item, level, pathname, notes, onNavigate }) {
  const active = isCurrent(pathname, item)
  const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
  return (
    <div style={nest(level)}>
    <NavLink to={item.to} end={item.end} onClick={onNavigate} className={cn(NAV_ITEM, 'pr-3 pl-3.25', active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
      <item.icon aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      <CountBadge count={count} />
    </NavLink>
    </div>
  )
}

/** «Створити місце» — рядок у кінці дерева (не працівнику): меню «Створити магазин» / «склад» / «мережу». */
function AddPlaceRow({ level = 0, onNavigate, className }) {
  const openCreate = useCreatePlace()
  const navigate = useNavigate()
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" style={{ marginLeft: level * NEST, width: `calc(100% - ${level * NEST}px)` }} className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'text-muted-foreground', className)}>
            <Plus aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Створити місце</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" className="w-60">
          <DropdownMenuItem onSelect={() => { onNavigate?.(); openCreate('stores') }}>
            <Store aria-hidden="true" />
            Створити магазин
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { onNavigate?.(); openCreate('warehouses') }}>
            <Warehouse aria-hidden="true" />
            Створити склад
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setCreatingNetwork(true)}>
            <Building2 aria-hidden="true" />
            Створити мережу
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CreateNetworkDialog
        open={creatingNetwork}
        onOpenChange={setCreatingNetwork}
        onCreated={({ network }) => {
          onNavigate?.()
          navigate(networkPath(network.id))
        }}
      />
    </>
  )
}

/**
 * Дерево місць: мережа (рядок зі станом і шестернею; відкрита — її «Огляд мережі» й «Покупці») → її магазини й склади →
 * у відкритого місця — його розділи; далі місця без мережі; у кінці «Створити…». Працівнику мережі без доступу до її
 * спільного (покупці, налаштування) рядка мережі немає — його точки йдуть першим рівнем. Одне-єдине місце — розгорнуте
 * завжди (касиру одразу видно Касу).
 */
function LivePlaces({ onNavigate }) {
  const { networks, pathname, network: currentNetwork, place: currentPlace } = useNavContext()
  const notes = useNotifications()
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()
  const staffUser = isStaff(useAuth().currentUser)
  const total = networks.reduce((n, net) => n + net.stores.length + net.warehouses.length, 0)
  const settingsOf = (network, kind, itemId) =>
    canOpenPlaceSettings(network, kind, itemId)
      ? () => {
          onNavigate?.()
          openSettingsOf(openPlace, openPoint, network, kind, itemId)
        }
      : undefined
  const point = (network, kind, item, level) => {
    // розділи точки — лише коли її відкрито; єдина точка розгорнута сама, але тільки окрема (не в мережі):
    // у мережі вміст магазину не показуємо, поки його не відкрили (рішення власника 2026-11-20)
    const open = currentPlace?.item.id === item.id || (total === 1 && Boolean(soloOf(network)))
    const to = locationPath(network.id, kind, item.id)
    const sections = open ? placeGroups(network, kind, item, Boolean(soloOf(network))).flatMap((g) => g.items) : []
    return (
      <div key={item.id} className="flex flex-col gap-1">
        <LivePlaceRow
          to={to}
          level={level}
          kind={kind}
          name={item.name}
          count={countAt(notes, item.id)}
          open={open}
          active={pathname === to}
          settingsLabel={kind === 'warehouses' ? 'Налаштування складу' : 'Налаштування магазину'}
          onSettings={settingsOf(network, kind, item.id)}
          onNavigate={onNavigate}
        />
        {sections.length > 0 && (
          <TreeKids level={level}>
            {sections.map((s) => (
              <LiveSectionRow key={s.to} item={s} level={level + 1} pathname={pathname} notes={notes} onNavigate={onNavigate} />
            ))}
          </TreeKids>
        )}
      </div>
    )
  }
  // «Головна» — корінь дерева: під нею всі бізнеси (рішення власника 2026-11-19 — «так понятніше»)
  const home = networksPath()
  return (
    <div className="flex flex-col gap-1">
      <LivePlaceRow
        to={home}
        level={0}
        kind="home"
        name="Головна"
        open={pathname === home}
        active={pathname === home}
        onNavigate={onNavigate}
      />
      <TreeKids level={0}>
      {networks.map((network) => {
        const solo = soloOf(network)
        if (solo) return point(network, solo.kind, solo.item, 1)
        const points = ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => [kind, item]))
        const showNetwork = !staffUser || canSeeCustomers(network) || moneySections(network).length > 0 || canOpenPlaceSettings(network)
        if (!showNetwork) return points.map(([kind, item]) => point(network, kind, item, 1))
        const open = currentNetwork?.id === network.id && !currentPlace
        // розділи мережі («Огляд мережі», «Покупці») видно, поки людина будь-де в цій мережі — і на сторінці мережі,
        // і в її магазині чи складі (рішення власника 2026-11-20)
        const inNetwork = currentNetwork?.id === network.id
        // «Огляд мережі» окремим пунктом НЕМАЄ (рішення власника 2026-11-20): сторінку мережі відкриває сам рядок мережі
        const netSections = [
          canSeeNetworkProducts(network) && { to: networkProductsPath(network.id), label: 'Товари', icon: Package },
          canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users }, ordersItem(network),
          ...moneySections(network),
        ].filter(Boolean)
        const netTo = networkPath(network.id)
        return (
          <div key={network.id} className="flex flex-col gap-1">
            <LivePlaceRow
              to={netTo}
              level={1}
              kind="network"
              name={network.name}
              open={open}
              active={pathname === netTo}
              settingsLabel="Налаштування мережі"
              onSettings={settingsOf(network)}
              onNavigate={onNavigate}
            />
            {((inNetwork && netSections.length > 0) || points.length > 0 || inNetwork) && (
              <TreeKids level={1}>
                {inNetwork && netSections.map((s) => <LiveSectionRow key={s.to} item={s} level={2} pathname={pathname} notes={notes} onNavigate={onNavigate} />)}
                {points.map(([kind, item]) => point(network, kind, item, 2))}
                {/* у відкритій мережі — створити магазин чи склад одразу в ній */}
                {inNetwork && <AddPointRow network={network} level={2} onNavigate={onNavigate} />}
              </TreeKids>
            )}
          </div>
        )
      })}
      {!staffUser && <AddPlaceRow level={1} onNavigate={onNavigate} />}
      </TreeKids>
    </div>
  )
}

/** Низ панелі: «Сповіщення» (лічильник), «Налаштування», «Заблокувати» (спільний пристрій) → профіль. */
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
    <div className="flex shrink-0 flex-col gap-1 p-2">
      <button type="button" aria-haspopup="dialog" className={row} onClick={run(openNotifications)}>
        <Bell aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Сповіщення</span>
        <CountBadge count={notifications} />
      </button>
      <button type="button" aria-haspopup="dialog" className={row} onClick={run(openAccountSettings)}>
        <Settings aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Налаштування</span>
      </button>
      {canLock && (
        <button type="button" className={row} onClick={run(lockDevice)}>
          <Lock aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Заблокувати</span>
        </button>
      )}
      <div className="flex">
        <ProfileMenu onNavigate={onNavigate} />
      </div>
    </div>
  )
}

/**
 * Ліва панель ПК і висувна панель телефона — «Живі місця» (304px): пошук і хмара синхронізації → «Журнал»,
 * «Архів» → лінія → дерево місць з коренем «Головна» зі станом і шестернями (гортається) → лінія → сповіщення, налаштування, профіль.
 * Набрали в пошуку — замість дерева результати групами («Розділи», «Місця», «Товари»).
 */
export function LivePanel({ onNavigate, className }) {
  const { pathname } = useNavContext()
  const top = useTopItems()
  const notes = useNotifications()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  // «Головна» — корінь дерева місць; над деревом лишаються «Журнал» і «Архів» (у пошуку «Головна» є)
  const results = useNavSearch(query, [{ to: networksPath(), label: 'Головна', icon: House, end: true }, ...top])
  const go = (to) => {
    setQuery('')
    onNavigate?.()
    navigate(to)
  }
  const done = () => {
    setQuery('')
    onNavigate?.()
  }
  return (
    <nav aria-label="Місця й розділи" className={cn('surface-host glass-panel flex w-76 shrink-0 flex-col', className)}>
      <div className="flex shrink-0 items-center gap-2 p-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
              if (e.key === 'Enter') {
                const first = results?.[0]?.items[0]
                if (first) go(first.to)
              }
            }}
            placeholder="Пошук"
            aria-label="Пошук розділів, місць і товарів"
            className="pl-9"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <SyncButton onNavigate={onNavigate} />
      </div>
      {!results && top.length > 0 && (
        <div className="flex shrink-0 flex-col gap-1 px-2">
          {top.map((item) => (
            <SectionLink key={item.to} item={item} pathname={pathname} notes={notes} onNavigate={onNavigate} />
          ))}
          <span aria-hidden="true" className="mx-3 mt-1 h-px shrink-0 bg-border" />
        </div>
      )}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 [&>*]:shrink-0">
        {results ? (
          results.length ? (
            results.map((group) => (
              <div key={group.title} className="flex flex-col gap-1">
                <div className={GROUP_TITLE}>{group.title}</div>
                {group.items.map((item) =>
                  item.sub || group.title !== 'Розділи' ? (
                    <PlaceLink key={item.key ?? item.to} place={item} pathname={pathname} notes={notes} onNavigate={done} />
                  ) : (
                    <SectionLink key={item.to} item={item} pathname={pathname} notes={notes} onNavigate={done} />
                  )
                )}
              </div>
            ))
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Нічого не знайдено</p>
          )
        ) : (
          <LivePlaces onNavigate={onNavigate} />
        )}
      </div>
      <span aria-hidden="true" className="mx-5 h-px shrink-0 bg-border" />
      <PanelFooter onNavigate={onNavigate} />
    </nav>
  )
}

/* ---------- вузька панель (планшет, малий ноутбук) ---------- */


/**
 * Вузька панель (88px) для планшета й малого ноутбука (1024–1279px; каса там ділить екран із кошиком, тож повна панель
 * не вміщається): кнопка відкритого місця — натиснули, і поверх екрана виїжджає та сама панель «Живі місця» (дерево
 * з коренем «Головна», стан під назвами, шестерні; рішення власника 2026-11-19) → «Журнал», «Архів», розділи значками
 * з підписами → сповіщення, налаштування, профіль.
 */
export function CompactPanel() {
  useOrders()
  const { pathname, title, kind, groups } = useSections()
  const [placesOpen, setPlacesOpen] = useState(false)
  const networks = useNetworks()
  const notes = useNotifications()
  const openAccountSettings = useAccountSettings()
  const notifications = notes.length
  const items = groups.flatMap((g) => g.items)
  const iconButton = 'relative flex size-12 shrink-0 items-center justify-center rounded-card outline-none transition-colors hover:bg-(--btn-bg) focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <nav aria-label="Магазин і розділи" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-2 px-2 py-3">
      <Sheet open={placesOpen} onOpenChange={setPlacesOpen}>
        <SheetContent side="left" onOpenAutoFocus={(event) => event.preventDefault()} className="w-76 max-w-[calc(100vw-3rem)] gap-0 bg-surface p-0 [&>button]:hidden">
          <SheetHeader className="sr-only">
            <SheetTitle>Місця й розділи</SheetTitle>
            <SheetDescription>Усі бізнеси, магазини й склади</SheetDescription>
          </SheetHeader>
          <div className="safe-top safe-bottom safe-left flex min-h-0 flex-1">
            <LivePanel onNavigate={() => setPlacesOpen(false)} className="w-auto min-w-0 flex-1" />
          </div>
        </SheetContent>
      </Sheet>
        <button type="button" aria-haspopup="dialog" aria-expanded={placesOpen} onClick={() => setPlacesOpen(true)} aria-label={`${title}. Усі місця`} className="group flex w-18 shrink-0 flex-col items-center gap-1 rounded-2xl pt-1 pb-1.5 outline-none hover:bg-(--btn-bg) focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-(--btn-bg)">
          <span
            className={cn(
              'relative flex size-12 items-center justify-center rounded-2xl text-sm font-semibold [&_svg]:size-5',
              'bg-(--btn-bg) shadow-(--lift) group-hover:bg-(--btn-bg-hover) group-aria-expanded:bg-(--btn-bg-hover)'
            )}
          >
            {kind === 'home' ? <House aria-hidden="true" /> : kind === 'network' ? <Building2 aria-hidden="true" /> : kind === 'warehouses' ? <Warehouse aria-hidden="true" /> : <Store aria-hidden="true" />}
            <span aria-hidden="true" className="absolute -right-1.5 -bottom-1 flex size-5 items-center justify-center rounded-full bg-surface text-muted-foreground">
              <ChevronsUpDown className="size-3" />
            </span>
          </span>
          <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{title}</span>
        </button>
      <span aria-hidden="true" className="h-0.5 w-10 shrink-0 rounded-full bg-border" />
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto">
        {items.map((item) => {
          const active = isCurrent(pathname, item)
          const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
          const cls = cn(
            'relative flex h-15 w-18 shrink-0 flex-col items-center justify-center gap-1 rounded-card outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
            active ? 'bg-(--btn-bg-hover) shadow-(--lift) text-foreground' : 'text-muted-foreground hover:bg-(--btn-bg) hover:text-foreground'
          )
          const body = (
            <>
              <item.icon className={cn('size-5.5', active && 'text-primary')} aria-hidden="true" />
              <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.label}</span>
              {count > 0 && <CountBadge count={count} className="absolute top-1 right-2 h-4.5 min-w-4.5 px-1 text-2xs" />}
            </>
          )
          return (
            <NavLink key={item.to} to={item.to} end={item.end} className={cls}>
              {body}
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

/*
 * Варіант 2 (рішення власника 2026-11-20): бічної панелі на телефоні НЕМАЄ.
 *   угорі   — MobileTopBar: «де я» (значок, назва місця, мережа) — тап відкриває шторку «Місця»; праворуч синхронізація
 *             (лише в програмі для ПК) і дзвіночок сповіщень;
 *   шторка  — PhonePlacesSheet: знизу, «Головна» → мережі (уся мережа, магазини, склади) → окремі місця →
 *             «Створити місце»; поточне — з галочкою, у кожного — шестерня налаштувань;
 *   унизу   — MobileTabBar: до 4 розділів відкритого місця (магазин мережі: Каса, Чеки, Облік, Товари) і «Ще» —
 *             шторка з рештою: пошук, інші розділи, «Журнал», «Архів», сповіщення, налаштування, профіль.
 */

/** Розділи для нижніх вкладок: розділи точки + спільні розділи її мережі; на «Головній» — «Головна», «Журнал», «Архів». */
function usePhoneSections() {
  const { pathname, network, place } = useNavContext()
  const top = useTopItems()
  let own = []
  if (network) {
    const solo = Boolean(soloOf(network))
    const shared = solo
      ? []
      : [
          canSeeNetworkProducts(network) && { to: networkProductsPath(network.id), label: 'Товари', icon: Package },
          canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users }, ordersItem(network),
          ...moneySections(network),
        ].filter(Boolean)
    own = place ? [...placeGroups(network, place.kind, place.item, solo).flatMap((g) => g.items), ...shared] : shared
  }
  if (!own.length) own = [{ to: networksPath(), label: 'Головна', icon: House, end: true }, ...top]
  const tabs = own.slice(0, 4)
  const taken = new Set(tabs.map((t) => t.to))
  const more = [...own.slice(4), ...top].filter((item) => !taken.has(item.to))
  return { pathname, tabs, more }
}

/** Значок місця для шапки й шторки: Головна — домик, мережа — будинок, магазин — вітрина, склад — склад. */
function PlaceIcon({ kind, className }) {
  const Icon = kind === 'home' ? House : kind === 'network' ? Building2 : kind === 'warehouses' ? Warehouse : Store
  return <Icon aria-hidden="true" className={className} />
}

/** Шапка телефона: «де я» на всю ширину (тап — шторка «Місця») → синхронізація → сповіщення. */
export function MobileTopBar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const { title, subtitle, kind } = useSections()
  const notes = useNotifications()
  if (!isMobile) return null
  const where = kind === 'home' ? 'Усі ваші бізнеси' : subtitle
  return (
    <header className="sticky top-0 z-30 flex shrink-0 items-center gap-2 bg-background px-2 py-2">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={openMobile}
        aria-label={`${title}. Змінити місце`}
        onClick={() => setOpenMobile(true)}
        className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-secondary pr-3 pl-1.5 text-left text-secondary-foreground outline-none transition-colors hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-expanded:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background/60">
          <PlaceIcon kind={kind} className="size-4" />
        </span>
        <span className="min-w-0 shrink truncate text-sm font-medium">{title}</span>
        {where && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{where}</span>}
        <ChevronsUpDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" />
      </button>
      <SyncButton />
      <Button type="button" variant="secondary" size="icon-lg" aria-haspopup="dialog" aria-label={notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'} onClick={openNotifications} className="relative rounded-full">
        <Bell aria-hidden="true" />
        <CountBadge count={notes.length} dot className="top-2 right-2.5 ring-secondary" />
      </Button>
    </header>
  )
}

/** Рядок шторки 44px: значок → назва й підпис → лічильник → галочка (поточне) → шестерня налаштувань. */
const PHONE_ROW = 'flex h-11 w-full min-w-0 items-center gap-3 rounded-[20px] px-3 text-left text-sm outline-hidden transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0'
const PHONE_LIST = 'flex flex-col rounded-[24px] bg-card p-1 text-card-foreground shadow-sm ring-1 ring-foreground/5 dark:ring-foreground/10'
const PHONE_LABEL = 'px-3 text-xs font-medium text-muted-foreground'

function PhonePlaceRow({ to, end = true, kind, icon: Icon, label, sub, current, count = 0, settingsLabel, onSettings, onNavigate }) {
  return (
    <div className="relative flex items-center">
      <NavLink to={to} end={end} onClick={onNavigate} aria-current={current ? 'page' : undefined} className={cn(PHONE_ROW, onSettings && 'pr-12', current ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-accent')}>
        {Icon ? <Icon aria-hidden="true" /> : <PlaceIcon kind={kind} />}
        <span className="min-w-0 truncate">{label}</span>
        {sub && <span className="min-w-0 flex-1 truncate text-right text-xs font-normal text-muted-foreground">{sub}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <CountBadge count={count} />
          {current && <Check aria-label="Зараз тут" />}
        </span>
      </NavLink>
      {onSettings && (
        <Button type="button" variant="ghost" size="icon" aria-haspopup="dialog" aria-label={`${settingsLabel} «${label}»`} onClick={onSettings} className="absolute right-1.5 rounded-full text-muted-foreground">
          <Settings aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

/** Шторка «Місця» (знизу): «Головна» → кожна мережа своєю групою → окремі місця → «Створити місце». */
function PhonePlaces({ onNavigate }) {
  const { networks, pathname, network: currentNetwork, place: currentPlace } = useNavContext()
  const notes = useNotifications()
  const openPlace = usePlaceSettings()
  const openPoint = usePointSettings()
  const staffUser = isStaff(useAuth().currentUser)
  const settingsOf = (network, kind, itemId) =>
    canOpenPlaceSettings(network, kind, itemId)
      ? () => {
          onNavigate()
          openSettingsOf(openPlace, openPoint, network, kind, itemId)
        }
      : undefined
  const pointRow = (network, kind, item, sub) => (
    <PhonePlaceRow
      key={item.id}
      to={locationPath(network.id, kind, item.id)}
      kind={kind}
      label={item.name}
      sub={sub}
      current={currentPlace?.item.id === item.id}
      count={countAt(notes, item.id)}
      settingsLabel={kind === 'warehouses' ? 'Налаштування складу' : 'Налаштування магазину'}
      onSettings={settingsOf(network, kind, item.id)}
      onNavigate={onNavigate}
    />
  )
  const solos = networks.filter((n) => soloOf(n))
  const grouped = networks.filter((n) => !soloOf(n))
  const home = networksPath()
  return (
    <div className="flex flex-col gap-4">
      <div className={PHONE_LIST}>
        <PhonePlaceRow to={home} kind="home" label="Головна" sub="усі бізнеси" current={pathname === home} onNavigate={onNavigate} />
      </div>
      {grouped.map((network) => {
        const points = ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => [kind, item]))
        const showNetwork = !staffUser || canSeeCustomers(network) || moneySections(network).length > 0 || canOpenPlaceSettings(network)
        return (
          <div key={network.id} className="flex flex-col gap-2">
            <div className={PHONE_LABEL}>Мережа «{network.name}»</div>
            <div className={PHONE_LIST}>
              {showNetwork && (
                <PhonePlaceRow
                  to={networkPath(network.id)}
                  kind="network"
                  label="Уся мережа"
                  current={currentNetwork?.id === network.id && !currentPlace}
                  settingsLabel="Налаштування мережі"
                  onSettings={settingsOf(network)}
                  onNavigate={onNavigate}
                />
              )}
              {points.map(([kind, item]) => pointRow(network, kind, item))}
              <AddPointRow network={network} onNavigate={onNavigate} className={cn(PHONE_ROW, 'h-11 px-3 [&_svg]:size-4')} />
            </div>
          </div>
        )
      })}
      {solos.length > 0 && (
        <div className="flex flex-col gap-2">
          {grouped.length > 0 && <div className={PHONE_LABEL}>Окремі місця</div>}
          <div className={PHONE_LIST}>
            {solos.map((network) => {
              const solo = soloOf(network)
              return pointRow(network, solo.kind, solo.item, KIND_LABEL[solo.kind].toLocaleLowerCase('uk'))
            })}
          </div>
        </div>
      )}
      {!staffUser && (
        <div className={PHONE_LIST}>
          <AddPlaceRow onNavigate={onNavigate} className={cn(PHONE_ROW, 'h-11 px-3 [&_svg]:size-4')} />
        </div>
      )}
    </div>
  )
}

/** Шторка знизу з «ручкою» — спільна для «Місця» й «Ще». */
function PhoneSheet({ open, onOpenChange, title, description, children }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="max-h-[85dvh] gap-0 rounded-t-[28px] border-0 p-0 ring-1 ring-foreground/5 dark:ring-foreground/10">
        <SheetHeader className="sr-only">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <span aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" />
        <div className="safe-bottom min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

/** Шторка «Місця» на телефоні — замість бічної панелі (відкривається з шапки; стан — openMobile панелі). */
export function PhonePlacesSheet() {
  const { openMobile, setOpenMobile } = useSidebar()
  return (
    <PhoneSheet open={openMobile} onOpenChange={setOpenMobile} title="Місця" description="Головна, мережі, магазини й склади">
        <PhonePlaces onNavigate={() => setOpenMobile(false)} />
    </PhoneSheet>
  )
}

/** Шторка «Ще»: пошук (розділи, місця, товари) → решта розділів → сповіщення, налаштування, блокування → профіль. */
function PhoneMore({ more, onNavigate }) {
  const { pathname } = useNavContext()
  const top = useTopItems()
  const notes = useNotifications()
  const navigate = useNavigate()
  const openAccountSettings = useAccountSettings()
  const { enabled: canLock } = useLock()
  const [query, setQuery] = useState('')
  const results = useNavSearch(query, [{ to: networksPath(), label: 'Головна', icon: House, end: true }, ...top])
  const run = (fn) => () => {
    onNavigate()
    fn()
  }
  const row = cn(PHONE_ROW, 'hover:bg-accent')
  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const first = results?.[0]?.items[0]
              if (first) {
                onNavigate()
                navigate(first.to)
              }
            }
          }}
          placeholder="Пошук розділів, місць і товарів"
          aria-label="Пошук розділів, місць і товарів"
          className="h-10 pl-9"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {results ? (
        results.length ? (
          results.map((group) => (
            <div key={group.title} className="flex flex-col gap-2">
              <div className={PHONE_LABEL}>{group.title}</div>
              <div className={PHONE_LIST}>
                {group.items.map((item) => (
                  <PhonePlaceRow key={item.key ?? item.to} to={item.to} end={Boolean(item.end)} kind={item.kind} icon={item.icon} label={item.label} sub={item.sub} current={isCurrent(pathname, item)} onNavigate={onNavigate} />
                ))}
              </div>
            </div>
          ))
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">Нічого не знайдено</p>
        )
      ) : (
        <>
          {more.length > 0 && (
            <div className={PHONE_LIST}>
              {more.map((item) => (
                <PhonePlaceRow
                  key={item.to}
                  to={item.to}
                  end={Boolean(item.end)}
                  icon={item.icon}
                  label={item.label}
                  current={isCurrent(pathname, item)}
                  count={item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          )}
          <div className={PHONE_LIST}>
            <button type="button" aria-haspopup="dialog" className={row} onClick={run(openNotifications)}>
              <Bell aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Сповіщення</span>
              <CountBadge count={notes.length} />
            </button>
            <button type="button" aria-haspopup="dialog" className={row} onClick={run(openAccountSettings)}>
              <Settings aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Налаштування</span>
            </button>
            {canLock && (
              <button type="button" className={row} onClick={run(lockDevice)}>
                <Lock aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">Заблокувати</span>
              </button>
            )}
          </div>
          <div className={cn(PHONE_LIST, 'p-2')}>
            <ProfileMenu onNavigate={onNavigate} />
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Нижні вкладки (до 1024px): до чотирьох розділів відкритого місця і «Ще». Вибрана — «пігулка» під значком і світлий
 * підпис. Над смугою жестів телефона — відступ безпечної зони. На ширших екранах не показується.
 */
export function MobileTabBar() {
  const { isMobile } = useSidebar()
  const { pathname, tabs, more } = usePhoneSections()
  const notes = useNotifications()
  const [moreOpen, setMoreOpen] = useState(false)
  if (!isMobile) return null
  const moreActive = moreOpen || more.some((item) => isCurrent(pathname, item))
  const moreCount = more.reduce((n, item) => n + (item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)), 0)
  const tab = 'relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl text-2xs leading-tight font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50'
  const pill = (active) => cn('relative flex size-9 items-center justify-center rounded-full transition-colors [&_svg]:size-5', active && 'bg-accent')
  return (
    <>
      <nav aria-label="Розділи" className="surface-host glass-panel fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col px-2 pt-1.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-1px_0_var(--border)]">
        {tabs.map((item) => {
          const active = isCurrent(pathname, item)
          const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
          return (
            <NavLink key={item.to} to={item.to} end={item.end} className={cn(tab, active ? 'text-foreground' : 'text-muted-foreground')}>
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
        <PhoneMore more={more} onNavigate={() => setMoreOpen(false)} />
      </PhoneSheet>
    </>
  )
}
