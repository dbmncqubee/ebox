import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { matchPath, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Archive, Bell, Building2, Check, ChevronsUpDown, Ellipsis, House, Lock, LogOut, Package, PanelLeftClose, PanelLeftOpen, Plus, Receipt, Settings, Settings2, Store, UserRound, Warehouse, Zap } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { ScanButton } from '@/components/scan-button'
import { PhoneSheet } from '@/components/app/phone-sheet'
import { LOCK_TEXT, useStartWork, WorkplaceList, workplaceStatus } from '@/components/app/workplace'
import { CountBadge } from '@/components/count-badge'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { NotFound } from '@/components/not-found'
import { openNotifications } from '@/components/notifications-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { SearchBox } from '@/components/search-box'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from '@/components/ui/sidebar'
import { Hint } from '@/components/ui/tooltip'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useAuth } from '@/hooks/use-auth'
import { useCustomers } from '@/hooks/use-customers'
import { useNetwork, useNetworks } from '@/hooks/use-networks'
import { useNotifications, useSettingsDots, useVisibleNotifications } from '@/hooks/use-notifications'
import { useDayRequests, waitsForMe } from '@/lib/day-requests'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { lockDevice, useLock } from '@/lib/lock'
import { useWhatsNewUnseen } from '@/lib/whats-new'
import { baseName, isVariant, optionLabel } from '@/lib/variants'
import { isStaffAccount, leaveNetwork } from '@/lib/members'
import { canSeePoints, placesHere, placesWith } from '@/lib/menu'
import { STOCK_RULES } from '@/lib/rules'
import { ALL_PLACES } from '@/components/networks/place-select'
import { canSeePartners, isPartner } from '@/lib/customer-debts'
import { canSeeCustomers, customerName, phoneLabel } from '@/lib/customers'
import { can, canNetwork, placeName, soloOf } from '@/lib/networks'
import { countInNetwork } from '@/lib/notifications'
import { plural } from '@/lib/plural'
import { getProductsSnapshot, subscribe as subscribeProducts } from '@/lib/products'
import { archivePath, customersPath, suppliersPath, locationProductsPath, networkPath, networkProductsPath, networksListPath, networksPath, pointSettingsPath, salePath, settingsPath } from '@/lib/routes'
import { homeOf, panelGroupsOf } from '@/lib/settings-menu'
import { followWorkplace, usesWorkplace, useWorkplace, workplaceLabel, workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'
import { MessagePage } from '@/components/page'

/*
 * Меню EBox (DESIGN.md, «Оболонка»), рішення власника 2026-11-25 — ОДНЕ меню для всіх, варіант «А» (lib/menu): власник, довірений
 * і продавець бачать ту саму панель, лише без того, чого їм не дозволено. Розділи належать мережі, а не точці; «Каса» — у робочому
 * місці людини. Окремих «Налаштувань мережі» немає (рішення власника 2026-11-26): керування — групами в тій самій панелі
 * (lib/settings-menu): у «Мережі» — сама мережа й під нею її магазини та склади; назва й видалення — на їхніх сторінках (варіант «В»).
 *   ПК (від 1280px)      — LivePanel 304px: пошук → плитка «бізнес · де я працюю» → «Каса» головною кнопкою → розділи
 *                          групами з назвами → профіль, сповіщення, блокування, свої налаштування одним рядком;
 *                          Згорнута (власник 2026-12-17, варіант C) — лише значки, 64px: та сама панель, nav[data-thin], назви — для читачів екрана;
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
  // уся панель — щоденна робота й керування групами; «Усі мережі» — «Архів» унизу
  const tail = !network ? [networks.some((n) => n.access?.isOwner) && { key: 'archive', to: archivePath(), label: 'Архів', icon: Archive }].filter(Boolean) : []
  const groups = [...panelGroupsOf(network, workplace.storeId), ...(tail.length ? [{ key: 'settings', items: tail }] : [])]
  return { networks, pathname, network, workplace, groups }
}

/** Лічильники пунктів: «Графік» — запити на вихідний, що чекають моєї відповіді, «Облік» — що чекає дії в мережі, «Журнал дій» — нові важливі записи, «Магазини й склади» — магазини без каси. */
function useBadges(networks, network, storeId) {
  const notes = useNotifications()
  const unread = useJournalUnread(networks.some(canSeeJournal))
  const dayRequests = useDayRequests(network?.id)
  return (item) => {
    if (item.badge === 'schedule') return dayRequests.filter(waitsForMe).length
    if (item.badge === 'journal') return unread
    // «Облік» — поточний магазин і точки з його списку; решта — у сповіщеннях
    if (item.badge === 'network' && network) {
      const { places } = placesHere(network, STOCK_RULES, storeId)
      return notes.filter((n) => n.networkId === network.id && places.some((p) => p.item.id === n.locationId)).length
    }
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
  return <MessagePage title="Доступу ще немає" description="Власник ще не дав вам правил у цьому бізнесі. Щойно дасть — розділи з’являться тут." />
}

/* ---------- пошук ---------- */

/**
 * Пошук угорі панелі: розділи всіх бізнесів, точки й товари. Порожнє поле — звичайна панель; набрали — результати групами,
 * Enter — перший результат, Esc — очистити.
 */
// текст товару для пошуку в меню — раз на об’єкт товару (незмінні товари лишаються тими самими об’єктами, lib/products)
const menuText = new WeakMap()
const menuTextOf = (p) => {
  let text = menuText.get(p)
  if (text === undefined) {
    text = [p.name, p.sku, p.code, ...(p.altCodes ?? [])].map((x) => String(x ?? '').toLocaleLowerCase('uk')).join(' ')
    menuText.set(p, text)
  }
  return text
}

function useMenuSearch(input) {
  // пошук не гальмує набір: результати рахуються після кадру з літерою (20 000+ товарів)
  const query = useDeferredValue(input)
  const networks = useNetworks()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const customersAll = useCustomers()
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
  // перші 8 збігів — далі каталог не перебираємо
  const found = []
  for (const p of products) {
    if (!seen.get(p.networkId)?.places.length || !words.every((w) => menuTextOf(p).includes(w))) continue
    found.push(p)
    if (found.length === 8) break
  }
  const productHits = found
    .map((p) => {
      const { network, places } = seen.get(p.networkId)
      const place = places.find((x) => Number(p.stock?.[x.item.id]) > 0) ?? places[0]
      const to = soloOf(network) ? locationProductsPath(network.id, place.kind, place.item.id) : networkProductsPath(network.id, `${place.kind}:${place.item.id}`)
      // варіант — спершу чим відрізняється: довга назва обрізається, а «Чорний, M» має бути видно
      const label = isVariant(p) ? `${optionLabel(p)} · ${baseName(p)}` : p.name
      return { key: p.id, to, label, sub: [p.sku, many ? network.name : ''].filter(Boolean).join(' · '), icon: Package, match: () => false }
    })
  // дії: «Додати товар», «Нова акція» — сторінка відкриває вікно сама (?new=…, hooks/use-url-action)
  const withParam = (to, key, value) => `${to}${to.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`
  const actions = networks.flatMap((network) => {
    const items = panelGroupsOf(network, workplaceOf(network).storeId).flatMap((g) => g.items)
    const products = items.find((x) => x.key === 'products')
    const sub = many ? placeName(network) : ''
    return [
      products && placesWith(network, ['productsAdd']).length > 0 && { key: `${network.id}:new-product`, to: withParam(products.to, 'new', 'product'), label: 'Додати товар', words: 'новий товар створити картка', sub },
      canNetwork(network, 'productGroups') && items.some((x) => x.key === 'discounts') && { key: `${network.id}:new-promo`, to: withParam(settingsPath(network.id, 'discounts'), 'new', 'promo'), label: 'Нова акція', words: 'акція знижка розпродаж додати', sub },
    ]
      .filter(Boolean)
      .map((x) => ({ ...x, icon: Zap, match: () => false }))
  })
  // покупці: за телефоном (3+ цифри) чи ім’ям — сторінка «Покупці» з цим пошуком; покупці-підприємці — «Контрагенти»
  const digits = query.replace(/\D/g, '')
  const customerHits = []
  for (const c of customersAll) {
    if (customerHits.length === 5) break
    const network = networks.find((n) => n.id === c.networkId)
    const partner = isPartner(c)
    if (!network || !(partner ? canSeePartners(network) : canSeeCustomers(network))) continue
    const name = customerName(c)
    const byPhone = digits.length >= 3 && String(c.phone ?? '').includes(digits)
    if (!byPhone && !(name && hit(name))) continue
    customerHits.push({ key: `c:${c.id}`, to: withParam((partner ? suppliersPath : customersPath)(network.id), 'q', byPhone ? digits : name), label: name || phoneLabel(c.phone), sub: [name ? phoneLabel(c.phone) : '', many ? placeName(network) : ''].filter(Boolean).join(' · '), icon: UserRound, match: () => false })
  }
  // чек за номером (3+ цифри) — «Чеки» з цим пошуком у кожній мережі, де людина бачить чеки
  const receiptHits =
    digits.length >= 3 && digits === query.trim().replace(/^№\s*/, '')
      ? networks.flatMap((network) => {
          const receipts = panelGroupsOf(network, workplaceOf(network).storeId).flatMap((g) => g.items).find((x) => x.key === 'receipts')
          return receipts ? [{ key: `r:${network.id}`, to: withParam(withParam(receipts.to, 'at', ALL_PLACES), 'q', digits), label: `Чек № ${digits}`, sub: many ? placeName(network) : 'Знайти в «Чеках»', icon: Receipt, match: () => false }] : []
        })
      : []
  return [
    { title: 'Дії', items: actions.filter((a) => hit(a.label, a.words, a.sub)).slice(0, 6) },
    { title: 'Розділи', items: sections.filter((s) => hit(s.label, s.sub, ...s.words)).slice(0, 12) },
    { title: 'Товари', items: productHits },
    { title: 'Покупці', items: customerHits },
    { title: 'Чеки', items: receiptHits },
  ].filter((g) => g.items.length)
}

/* ---------- частини ---------- */

// назва групи — 12px звичайними літерами, сірим; над групою — тонка лінія (вигляд «1 · Чіткі групи», рішення власника 2026-12-03)
// від назви до пункту над нею й під нею — однаково, 12px, як між пунктами (власник 2026-12-19: «отступы от категорий до елементов
// сделай со всех сторон одинаковые»): рядок 12px заввишки, без власних полів
const GROUP_TITLE = 'flex h-3 shrink-0 items-center px-3.5 group-data-[compact]/menu:px-3 text-2xs leading-none font-bold tracking-wider text-muted-foreground uppercase'

// згорнута панель (data-thin): назви не видно (місця немає), але читач екрана їх чує. data-compact — той самий режим, і коли панель
// виїхала: поле ліворуч 12px, а не 14 — значки стоять рівно там, де були
// назва групи в режимі значків стоїть на місці лінії між групами (у згорнутій замість неї — лінія посередині рядка), тож значки не
// зсуваються, коли панель виїжджає (власник 2026-12-17), а від назви до пунктів — по 12px згори й знизу
const GROUP_ON_LINE =
  'group-data-[compact]/menu:absolute group-data-[compact]/menu:inset-x-0 group-data-[compact]/menu:top-0 group-data-[thin]/menu:overflow-hidden group-data-[thin]/menu:text-transparent group-data-[thin]/menu:before:absolute group-data-[thin]/menu:before:inset-x-0 group-data-[thin]/menu:before:top-1/2 group-data-[thin]/menu:before:h-px group-data-[thin]/menu:before:bg-gs-line'
const THIN_HIDE = 'group-data-[thin]/menu:sr-only'

function MenuLink({ item, pathname, count = 0, onNavigate }) {
  const active = isCurrent(pathname, item)
  return (
    <NavLink to={item.to} end={item.end} aria-current={active ? 'page' : undefined} onClick={onNavigate} className={cn(NAV_ITEM, 'relative group-data-[thin]/menu:w-10 group-data-[compact]/menu:pl-3', item.sub && 'h-8 pl-9', active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE)}>
      <item.icon aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate', THIN_HIDE)}>{item.label}</span>
      {item.sub && <span className={cn('max-w-32 truncate text-xs font-normal text-muted-foreground', THIN_HIDE)}>{item.sub}</span>}
      <CountBadge count={count} className={THIN_HIDE} />
      {count > 0 && <span aria-hidden="true" className="absolute top-2.5 right-2.5 hidden size-2 rounded-full bg-destructive ring-2 ring-sidebar group-data-[thin]/menu:block" />}
    </NavLink>
  )
}

/** Розділи групами: з назвою — назва над пунктами, без назви — лінія; порожньої групи немає. */
function MenuGroups({ groups, pathname, badge, onNavigate, line = false }) {
  return groups.map((group, i) => (
    // згорнута панель виїхала — лінії немає, лишається сама назва групи (власник 2026-12-18: «разделитель удали когда меню открыто»)
    // пункти групи — через 12px, як і від краю панелі до кнопок (власник 2026-12-03: «відступи між кнопками такі самі, як від країв,
    // як було»; «Чіткі групи» стискали до 2px); група з назвою чи після іншої — з лінією згори і 12px під нею
    <div key={group.key} role={group.title ? 'group' : undefined} aria-label={group.title} className={cn('relative flex flex-col gap-3', group.title ? 'border-t border-gs-line pt-3 group-data-[compact]/menu:border-t-0 group-data-[compact]/menu:pt-6' : (i > 0 || line) && 'border-t border-gs-line pt-3 [[data-compact]:not([data-thin])_&]:border-transparent')}>
      {group.title && (
        <div aria-hidden="true" className={cn(GROUP_TITLE, GROUP_ON_LINE)}>
          {group.title}
        </div>
      )}
      {group.items.map((item) => (
        <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
      ))}
    </div>
  ))
}

/** «Налаштування мережі» — внизу панелі, решта — групами (порожні відкидаємо); «Каса» — звичайний пункт першої групи. */
function splitGroups(groups) {
  const rest = groups.filter((g) => g.items.length)
  return { rest: rest.filter((g) => g.key !== 'settings'), bottom: rest.filter((g) => g.key === 'settings') }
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

const EMPTY_PLACE = { stores: [], requests: [], store: null, storeId: null, locked: null, owner: true }

/**
 * Плитка вгорі панелі: бізнес, під ним — де людина сьогодні працює («● Центр · Каса 1»). Натиснули — список: магазини, де вона
 * продає, → її бізнеси → «Усі мережі», «Мережі» (усі мережі й їхні налаштування; власник 2026-12-12). Відкрита зміна — решта магазинів із замком.
 * Вибирати нічого — просто плитка (із замком, якщо магазин зафіксовано).
 */
function PlaceTile({ networks, network, onNavigate }) {
  const navigate = useNavigate()
  const notes = useNotifications()
  const here = useWorkplace(network)
  const { create, dialog } = useCreateNetwork(onNavigate)
  const [leaving, setLeaving] = useState(false)
  // акаунт працівника (створив власник): свого бізнесу немає, звільняє лише власник
  const staff = isStaffAccount(useAuth().currentUser)
  const go = (to) => {
    onNavigate?.()
    navigate(to)
  }
  const openStore = (storeId) => go(salePath(network.id, storeId))
  const { start, error, setError } = useStartWork(network, openStore)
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
  const stores = sells && (place.stores.length > 1 || place.locked) ? place.stores : []
  const lockText = place.locked ? LOCK_TEXT[place.locked](place) : ''
  // що є під списком мереж: «Мережі» (не працівнику), «Вийти з мережі» (чужа мережа, не працівник)
  const hasTail = !staff
  // «Мережі» відкриваються в контексті відкритої мережі (на головній — першої)
  const listOf = network ?? networks[0] ?? null
  const content = (
    <>
      <BusinessIcon network={network} className="size-4 shrink-0 text-muted-foreground" />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', THIN_HIDE)}>
        <span className="truncate text-sm font-medium">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {sells && place.shiftOpen && <span aria-label="Зміна відкрита" role="img" className="size-1.5 shrink-0 rounded-full bg-gs-green" />}
          <span className="truncate">{sub}</span>
        </span>
      </span>
      <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-data-[thin]/menu:hidden" />
    </>
  )
  const box = 'flex min-h-14 w-full items-center gap-3 rounded-md px-3.5 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  return (
    <div className="flex shrink-0 flex-col gap-2">
      <DropdownMenu onOpenChange={() => setError('')}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`${label}, ${sub}. Мережа і робоче місце`} className={cn(box, 'group-data-[compact]/menu:pl-3 transition-colors hover:bg-gs-a200 focus-visible:bg-gs-a200 aria-expanded:bg-gs-a200')}>
            {content}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" className="max-h-[70vh] w-(--radix-dropdown-menu-trigger-width) min-w-64 overflow-y-auto">
          {(stores.length > 0 || place.locked) && (
            <>
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{lockText || 'Моє робоче місце'}</DropdownMenuLabel>
              {stores.map((s) => (
                <DropdownMenuItem key={s.id} disabled={Boolean(place.locked) && s.id !== place.storeId} onSelect={() => (s.id === place.storeId ? (followWorkplace(network.id), openStore(s.id)) : start(s.id))}>
                  <Store aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  {s.id === place.storeId ? <Check aria-label="Зараз тут" /> : place.locked && <Lock aria-label="Змінити не можна" />}
                </DropdownMenuItem>
              ))}
              {(networks.length > 0 || hasTail) && <DropdownMenuSeparator />}
            </>
          )}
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
          {/* розділювач — лише коли під ним щось є: працівник мережу не створює, список закінчується на останній мережі (власник 2026-12-03) */}
          {networks.length > 0 && hasTail && <DropdownMenuSeparator />}
          {/* «Мережі» замість «Створити мережу» (власник 2026-12-12): усі мережі, їхні налаштування й видалення; створити — там угорі праворуч.
              Мереж ще немає — одразу «Створити мережу» */}
          {!staff &&
            (listOf ? (
              <DropdownMenuItem onSelect={() => go(networksListPath(listOf.id))}>
                {/* не значок мережі: інакше «Мережі» схожі на ще одну мережу в списку над ними */}
                <Settings2 aria-hidden="true" />
                Мережі
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={create}>
                <Plus aria-hidden="true" />
                Створити мережу
              </DropdownMenuItem>
            ))}
          {/* чужа мережа (старий власний акаунт) — вийти самому; працівника звільняє лише власник (server/members.js) */}
          {network && !network.access?.isOwner && !staff && (
            <DropdownMenuItem variant="destructive" onSelect={() => setLeaving(true)}>
              <LogOut aria-hidden="true" />
              Вийти з мережі
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p role="alert" className={cn('px-1 text-xs text-destructive', THIN_HIDE)}>
          {error}
        </p>
      )}
      {network && !network.access?.isOwner && !staff && (
        <ConfirmDialog
          open={leaving}
          onOpenChange={setLeaving}
          title={`Вийти з «${label}»?`}
          description="Ви більше не бачитимете цієї мережі. Ваш акаунт лишається."
          confirmLabel="Вийти"
          onConfirm={async () => {
            await leaveNetwork(network.id)
            go(networksPath())
          }}
        />
      )}
      {dialog}
    </div>
  )
}

/** Значок-кнопка панелі (сповіщення, замок, шестерня): без тла в спокої, як усі кнопки (власник 2026-12-17). */
const ICON_BUTTON = cn(buttonVariants({ variant: 'secondary', size: 'icon' }), 'relative')

/** Шестерня внизу — лише налаштування самої людини (рішення власника 2026-11-25). */
function SettingsButton({ onNavigate, className, side = 'top', row = false }) {
  const openAccountSettings = useAccountSettings()
  // справа в налаштуваннях (ключ касира, оновлення програми) — червона крапка, поки не зроблено (і коли сповіщення сховали)
  const { total: dots, first } = useSettingsDots()
  const label = dots ? 'Мої налаштування · є що зробити' : 'Мої налаштування'
  const open = () => {
    onNavigate?.()
    openAccountSettings(first)
  }
  if (row) return <FooterRow icon={Settings} label="Мої налаштування" ariaLabel={label} aria-haspopup="dialog" dot={dots ? 'bg-destructive' : ''} onClick={open} />
  return (
    <Hint label={label} side={side}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        className={cn('relative', className)}
        onClick={open}
      >
        <Settings aria-hidden="true" />
        <CountBadge count={dots} dot className="top-2.5 right-2.5" />
      </button>
    </Hint>
  )
}

/**
 * Рядок низу в режимі значків: згорнута — кнопка-значок 40px (крапка на значку), виїхала — значок і назва, як пункт меню, на тому самому
 * місці. Від наведення панель виїжджає (власник 2026-12-17: «при наведении на эти кнопки панель тоже должна разворачиваться»).
 */
function FooterRow({ icon: Icon, label, ariaLabel = label, count = 0, dot = '', onClick, ...props }) {
  const mark = count > 0 ? 'bg-destructive' : dot
  return (
    <button type="button" aria-label={ariaLabel} onClick={onClick} className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'relative pl-3 group-data-[thin]/menu:w-10')} {...props}>
      <Icon aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate', THIN_HIDE)}>{label}</span>
      <CountBadge count={count} className={THIN_HIDE} />
      {!count && dot && <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full group-data-[thin]/menu:hidden', dot)} />}
      {mark && <span aria-hidden="true" className={cn('absolute top-2.5 right-2.5 hidden size-2 rounded-full ring-2 ring-sidebar group-data-[thin]/menu:block', mark)} />}
    </button>
  )
}

/**
 * Низ панелі одним рядком; відступи — ті самі 12px, що й у панелі над ним, від країв і між кнопками (власник 2026-12-03): профіль (аватар 24,
 * ім’я) → «Сповіщення» → «Заблокувати» (спільний пристрій) → «Мої налаштування». Режим значків (compact) — стовпчиком (FooterRow).
 */
function PanelFooter({ onNavigate, compact = false }) {
  const notifications = useVisibleNotifications().list.length
  // «Що нового» ще не відкривали — синя крапка на дзвіночку (сам рядок — угорі «Сповіщень»)
  const whatsNew = useWhatsNewUnseen()
  const { enabled: canLock } = useLock()
  const icon = ICON_BUTTON
  const run = (fn) => () => {
    onNavigate?.()
    fn()
  }
  const notesLabel = (notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення') + (whatsNew ? ' · є нове в EBox' : '')
  // режим значків — стовпчиком, однаково й згорнутою, і коли виїхала: висота та сама, нічого не зсувається
  if (compact) {
    return (
      <div className="flex shrink-0 flex-col gap-3 border-t border-gs-line p-3">
        <FooterRow icon={Bell} label="Сповіщення" ariaLabel={notesLabel} aria-haspopup="dialog" count={notifications} dot={whatsNew ? 'bg-gs-accent' : ''} onClick={run(openNotifications)} />
        {canLock && <FooterRow icon={Lock} label="Заблокувати" onClick={run(lockDevice)} />}
        <SettingsButton onNavigate={onNavigate} row />
        <ProfileMenu onNavigate={onNavigate} />
      </div>
    )
  }
  return (
    <div className="flex shrink-0 items-center gap-3 border-t border-gs-line p-3">
      <ProfileMenu onNavigate={onNavigate} />
      <Hint label={notesLabel} side="top">
        <button type="button" aria-haspopup="dialog" aria-label={notesLabel} className={icon} onClick={run(openNotifications)}>
          <Bell aria-hidden="true" />
          <CountBadge count={notifications} className="absolute -top-0.5 -right-0.5 h-4.5 min-w-4.5 px-1 text-2xs" />
          {whatsNew && notifications === 0 && <span aria-hidden="true" className="absolute top-2.5 right-2.5 size-2 rounded-full bg-gs-accent ring-2 ring-sidebar" />}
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
    <div key={group.title} className="flex flex-col gap-3">
      <div className={GROUP_TITLE}>{group.title}</div>
      {group.items.map((item) => (
        <MenuLink key={item.key} item={item} pathname={pathname} onNavigate={onNavigate} />
      ))}
    </div>
  ))
}

// Ctrl+K (на Mac — ⌘K) — у пошук панелі з будь-якої сторінки (рішення власника 2026-11-30); e.code — працює й в українській розкладці
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const SEARCH_KEYS = IS_MAC ? '⌘K' : 'Ctrl K'
const isSearchKey = (e) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK'
function useSearchShortcut(run) {
  useEffect(() => {
    const onKey = (e) => {
      if (!isSearchKey(e)) return
      e.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
}

function SearchInput({ query, setQuery, results, go, className, placeholder = 'Пошук', inputRef }) {
  return (
    <SearchBox
      ref={inputRef}
      className={className}
      value={query}
      onChange={setQuery}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setQuery('')
        if (e.key === 'Enter' && results?.[0]?.items[0]) go(results[0].items[0].to)
      }}
      placeholder={placeholder}
      label="Пошук: розділи, товари, покупці, чеки й дії"
      aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
      // товар за штрихкодом — камерою (сенсорні пристрої)
      extraEnd={<ScanButton onScan={setQuery} />}
    />
  )
}

/* ---------- ПК ---------- */

/**
 * Розділи ПК не вміщаються на невисокому екрані (власник 2026-12-16): відкритий розділ сам прокручується у видиме, а поки нижче
 * є ще — низ списку м’яко тане. → [ref, чи є ще нижче]
 */
function useOpenInView(pathname, compact) {
  const ref = useRef(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    const list = ref.current
    if (!list) return
    const check = () => setMore(list.scrollHeight - list.scrollTop - list.clientHeight > 8)
    const watch = new ResizeObserver(check)
    watch.observe(list)
    for (const child of list.children) watch.observe(child)
    list.addEventListener('scroll', check, { passive: true })
    return () => {
      watch.disconnect()
      list.removeEventListener('scroll', check)
    }
  }, [])
  useEffect(() => {
    const list = ref.current
    const open = list?.querySelector('[aria-current="page"]')
    if (!open) return
    const box = list.getBoundingClientRect()
    const row = open.getBoundingClientRect()
    if (row.top < box.top) list.scrollTop -= box.top - row.top + 12
    else if (row.bottom > box.bottom - 44) list.scrollTop += row.bottom - box.bottom + 56 // 44px — де низ тане
    // compact — щойно згорнули: низ став вищим і міг закрити відкритий розділ
  }, [pathname, compact])
  return [ref, more]
}

/**
 * Ліва панель ПК (і висувна панель планшета): пошук → місце → «Каса» → розділи → низ.
 * thin — згорнута до значків; onOpen — виїхати повною (Ctrl+K у згорнутій); compact / onCompact — режим і кнопка, що його перемикає
 * (components/app/app-sidebar.jsx); у висувній панелі планшета кнопки немає.
 */
export function LivePanel({ onNavigate, className, focusSearch = false, thin = false, onOpen, compact = false, onCompact }) {
  const { networks, pathname, network, workplace, groups } = useBusiness()
  const badge = useBadges(networks, network, workplace.storeId)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const searchRef = useRef(null)
  const focus = () => {
    searchRef.current?.focus()
    searchRef.current?.select()
  }
  const wantSearch = useRef(false)
  useSearchShortcut(() => {
    if (!thin) return focus()
    wantSearch.current = true
    onOpen?.()
  })
  useEffect(() => {
    // сховалась — пошук порожній; виїхала з Ctrl+K — курсор у пошуку
    if (thin) setQuery('')
    else if (wantSearch.current) focus()
    wantSearch.current = false
  }, [thin])
  useEffect(() => {
    if (focusSearch) focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const results = useMenuSearch(query)
  const { rest, bottom } = splitGroups(groups)
  const [listRef, more] = useOpenInView(pathname, compact)
  const done = () => {
    setQuery('')
    onNavigate?.()
  }
  return (
    <nav aria-label="Меню" data-thin={thin ? '' : undefined} data-compact={compact ? '' : undefined} className={cn('group/menu surface-host glass-panel flex w-76 shrink-0 flex-col border-e border-gs-line', className)}>
      <div className="flex shrink-0 flex-col gap-3 p-3">
        {/* data-menu-still — з полями навколо: від кута екрана панель не виїжджає, і «Розгорнути» не тікає з-під миші */}
        <div data-menu-still="" className="-m-3 flex items-center gap-3 p-3">
          {!thin && (
            <>
              <SearchInput
                query={query}
                setQuery={setQuery}
                results={results}
                go={(to) => {
                  done()
                  navigate(to)
                }}
                className="flex-1"
                inputRef={searchRef}
                placeholder={`Пошук · ${SEARCH_KEYS}`}
              />
            </>
          )}
          {onCompact && (
            <Hint label={compact ? 'Розгорнути меню' : 'Згорнути меню'} side={thin ? 'right' : 'bottom'}>
              <button type="button" aria-label={compact ? 'Розгорнути меню' : 'Згорнути меню'} className={ICON_BUTTON} onClick={() => onCompact(!compact)}>
                {compact ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
              </button>
            </Hint>
          )}
        </div>
        {/* key: інша мережа — плитка з нуля */}
        {!results && <PlaceTile key={network?.id ?? 'home'} networks={networks} network={network} onNavigate={onNavigate} />}
      </div>
      <div ref={listRef} className={cn('scroll-quiet flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-0.5 pt-0.5 pb-3 [scrollbar-gutter:stable_both-edges] [&>*]:shrink-0', more && '[mask-image:linear-gradient(to_bottom,#000_calc(100%-44px),transparent)]')}>
        {results ? (
          <SearchResults results={results} pathname={pathname} onNavigate={done} />
        ) : (
          <>
            {!network && <HomeMenu networks={networks} pathname={pathname} onNavigate={onNavigate} />}
            <MenuGroups groups={rest} pathname={pathname} badge={badge} onNavigate={onNavigate} line={!network} />
            {/* у режимі значків — разом зі списком: окремо над низом він стрибав би, коли панель виїжджає (низ у неї нижчий) */}
            {compact && bottom.length > 0 && <MenuGroups groups={bottom} pathname={pathname} badge={badge} onNavigate={onNavigate} line />}
          </>
        )}
      </div>
      {!results && !compact && bottom.length > 0 && (
        <div className="flex shrink-0 flex-col gap-3 px-3 pb-3">
          {bottom[0].items.map((item) => (
            <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
          ))}
        </div>
      )}
      <PanelFooter onNavigate={onNavigate} compact={compact} />
    </nav>
  )
}

/** «Усі мережі»: список бізнесів у панелі. */
function HomeMenu({ networks, pathname, onNavigate }) {
  const notes = useNotifications()
  return (
    <div className="flex flex-col gap-3">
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
  const badge = useBadges(networks, network, workplace.storeId)
  const [open, setOpen] = useState(false)
  // Ctrl+K — виїжджає повна панель одразу з курсором у пошуку
  const [searchOnOpen, setSearchOnOpen] = useState(false)
  useSearchShortcut(() => {
    if (open) return
    setSearchOnOpen(true)
    setOpen(true)
  })
  const notifications = useVisibleNotifications().list.length
  const whatsNew = useWhatsNewUnseen()
  const compactNotesLabel = (notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення') + (whatsNew ? ' · є нове в EBox' : '')
  // у мережі підпис кнопки — робоче місце (де людина продає), інакше — назва бізнесу
  const atWork = network && usesWorkplace(network) && workplace.store
  const title = atWork ? workplace.store.name : network ? placeName(network) : 'Усі мережі'
  const iconButton = ICON_BUTTON
  return (
    <nav aria-label="Меню" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-3 border-e border-gs-line px-2 py-3">
      <Sheet
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          if (!v) setSearchOnOpen(false)
        }}
      >
        <SheetContent side="left" onOpenAutoFocus={(event) => event.preventDefault()} className="w-76 max-w-[calc(100vw-3rem)] gap-0 bg-surface p-0 [&>button]:hidden">
          <SheetHeader className="sr-only">
            <SheetTitle>Меню</SheetTitle>
            <SheetDescription>Мережа, робоче місце й розділи</SheetDescription>
          </SheetHeader>
          <div className="safe-top safe-bottom safe-left flex min-h-0 flex-1">
            <LivePanel
              onNavigate={() => {
                setOpen(false)
                setSearchOnOpen(false)
              }}
              focusSearch={searchOnOpen}
              className="w-auto min-w-0 flex-1"
            />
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
        <span className="relative flex size-10 items-center justify-center rounded-ctl text-sm font-semibold group-hover:bg-gs-a200 group-aria-expanded:bg-gs-a200 [&_svg]:size-4">
          {atWork ? <Store aria-hidden="true" /> : <BusinessIcon network={network} />}
          <span aria-hidden="true" className="absolute -right-1.5 -bottom-1 flex size-5 items-center justify-center rounded-full bg-surface text-muted-foreground">
            <ChevronsUpDown className="size-3" />
          </span>
        </span>
        <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{title}</span>
      </button>
      <span aria-hidden="true" className="h-0.5 w-10 shrink-0 rounded-full bg-border" />
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto">
        {groups.map((group, i) => (
          <div key={group.key} className={cn('flex flex-col gap-2', i > 0 && 'border-t border-gs-line pt-2')}>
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
                    active ? 'bg-gs-accent text-gs-accent-fg' : 'text-gs-900 hover:text-gs-1000'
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
      <Hint label={compactNotesLabel} side="right">
        <button type="button" aria-haspopup="dialog" aria-label={compactNotesLabel} className={iconButton} onClick={openNotifications}>
          <Bell aria-hidden="true" />
          <CountBadge count={notifications} dot className="top-2.5 right-2.5 ring-surface" />
          {whatsNew && notifications === 0 && <span aria-hidden="true" className="absolute top-2.5 right-2.5 size-2 rounded-full bg-gs-accent ring-2 ring-surface" />}
        </button>
      </Hint>
      <SettingsButton className={iconButton} />
      <ProfileMenu compact />
    </nav>
  )
}

/* ---------- телефон і вертикальний планшет (до 1024px) ---------- */

/**
 * Робоче місце й мережа на телефоні — першим рядком шторки «Ще» (власник 2026-12-07: «выбор сети перенеси в настройки»;
 * до того — смуга вгорі екрана, яка забирала місце в пошуку й кнопок): «Центр · Каса 1» або мережа (тап — шторка
 * «Робоче місце й мережа») → стан зв’язку. Сповіщення — рядком нижче в тій самій шторці.
 */
function PhonePlaceRow({ onNavigate }) {
  const { setOpenMobile } = useSidebar()
  const { network, workplace } = useBusiness()
  const atWork = network && usesWorkplace(network) && workplace.store
  const title = atWork ? workplaceLabel(workplace) : network ? placeName(network) : 'Усі мережі'
  const sub = atWork ? (workplace.shiftOpen ? '' : workplaceStatus(workplace)) : network && !soloOf(network) ? 'Мережа' : ''
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${title}. Робоче місце й мережа`}
        onClick={() => {
          onNavigate()
          setOpenMobile(true)
        }}
        className={PHONE_ROW}
      >
        {atWork ? <Store aria-hidden="true" className="size-4 shrink-0" /> : <BusinessIcon network={network} className="size-4 shrink-0" />}
        <span className="min-w-0 shrink truncate text-sm font-medium">{title}</span>
        {atWork && workplace.shiftOpen && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-gs-green" />}
        {sub && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{sub}</span>}
        {atWork && workplace.locked ? <Lock aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" /> : <ChevronsUpDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground" />}
      </button>
    </div>
  )
}

const PHONE_ROW =
  'flex h-10 w-full min-w-0 items-center gap-2 rounded-full px-3.5 text-left text-sm font-medium outline-hidden transition-colors hover:bg-gs-a200 active:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4 [&_svg]:shrink-0'
// кнопки — прямо на шторці, без панелей-карток (власник 2026-12-10: «удали кнопки из панелей они сразу должны быть на окне
// меню … оставь группы кнопок мережа продаж»): від краю шторки 12px і між кнопками 12px; групи — підписом над кнопками
const PHONE_LIST = 'flex flex-col gap-3 text-card-foreground'
// назва групи — рядок 12px: від неї до пунктів згори й знизу однаково (власник 2026-12-19)
const PHONE_LABEL = 'flex h-3 items-center px-3.5 text-2xs leading-none font-bold tracking-wider text-muted-foreground uppercase'

function PhoneLink({ to, icon, label, sub, current, count = 0, onNavigate }) {
  return (
    <NavLink to={to} end onClick={onNavigate} aria-current={current ? 'page' : undefined} className={cn(PHONE_ROW, current && 'bg-gs-accent font-semibold text-gs-accent-fg hover:bg-gs-accent')}>
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {sub && <span className={cn('min-w-0 flex-1 truncate text-right text-xs font-normal', !current && 'text-muted-foreground')}>{sub}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2">
        <CountBadge count={count} />
        {current && <Check aria-label="Відкрито" />}
      </span>
    </NavLink>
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
  const { create, dialog } = useCreateNetwork(onNavigate)
  const staff = isStaffAccount(useAuth().currentUser)
  const listOf = network ?? networks[0] ?? null
  return (
    <div className="flex flex-col gap-3">
      {network && usesWorkplace(network) && (
        <>
          <h2 className="px-1 text-base font-semibold">Моє робоче місце</h2>
          <WorkplaceList key={network.id} network={network} onNavigate={onNavigate} />
        </>
      )}
      {networks.length > 0 && (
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
          {listOf ? (
            <PhoneLink to={networksListPath(listOf.id)} icon={<Settings2 aria-hidden="true" />} label="Мережі" current={pathname.startsWith(networksListPath(listOf.id))} onNavigate={onNavigate} />
          ) : (
            <button type="button" aria-haspopup="dialog" className={PHONE_ROW} onClick={create}>
              <Plus aria-hidden="true" />
              Створити мережу
            </button>
          )}
        </div>
      )}
      {dialog}
    </div>
  )
}

/**
 * Шторка «Ще»: місце → решта розділів групами, по одній кнопці в рядку (власник 2026-12-17: «1 кнопка в 1 строчку друг под
 * другом … группы оставь»; до того — дві колонки) → внизу профіль, блокування, сповіщення й налаштування, як у панелі ПК. Список
 * довший за екран — прокручується, а місце вгорі й нижній ряд завжди видно. Пошуку тут немає (власник 2026-12-17: «на телефоне удали
 * поиск в меню»).
 */
function PhoneMore({ more, badge, pathname, onNavigate }) {
  const notes = useVisibleNotifications().list
  const { total: settingsDots, first: settingsTab } = useSettingsDots()
  const openAccountSettings = useAccountSettings()
  const { enabled: canLock } = useLock()
  const whatsNew = useWhatsNewUnseen()
  const run = (fn) => () => {
    onNavigate()
    fn()
  }
  return (
    <div className="flex flex-col gap-3">
      {/* магазин і каса — закріплені вгорі, розділи прокручуються під ними (власник 2026-12-17: «поле выбор сети закрепи») */}
      <div className="sticky -top-3 z-10 -mx-3 -mt-3 -mb-3 bg-popover px-3 pt-3 pb-3">
        <PhonePlaceRow onNavigate={onNavigate} />
      </div>
      {more.map((group) => (
        <div key={group.key} role={group.title ? 'group' : undefined} aria-label={group.title} className="flex flex-col gap-3">
          {group.title && <div className={PHONE_LABEL}>{group.title}</div>}
          <div className={PHONE_LIST}>
            {group.items.map((item) => (
              <PhoneLink key={item.key} to={item.to} icon={<item.icon aria-hidden="true" />} label={item.label} current={isCurrent(pathname, item)} count={badge(item)} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      ))}
      <div className="sticky -bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 -mx-3 -mt-3 -mb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-3 bg-popover px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <ProfileMenu pill onNavigate={onNavigate} />
        {canLock && (
          <Button variant="outline" size="icon" aria-label="Заблокувати" onClick={run(lockDevice)}>
            <Lock aria-hidden="true" />
          </Button>
        )}
        <Button variant="outline" size="icon" aria-haspopup="dialog" aria-label={notes.length ? `Сповіщення: ${notes.length}` : whatsNew ? 'Сповіщення, є нове' : 'Сповіщення'} className="relative" onClick={run(openNotifications)}>
          <Bell aria-hidden="true" />
          <CountBadge count={notes.length} className="absolute -top-1 -right-1 h-4.5 min-w-4.5 px-1 text-2xs" />
          {/* «Що нового» — першим рядком у «Сповіщеннях» (власник 2026-12-12: «на телефоне удали новое все также в уведомлениях»); не відкривали — синій кружок */}
          {whatsNew && notes.length === 0 && <span aria-hidden="true" className="absolute top-2 right-2 size-2 rounded-full bg-gs-accent" />}
        </Button>
        <Button variant="outline" size="icon" aria-haspopup="dialog" aria-label={settingsDots ? `Налаштування, чекає справ: ${settingsDots}` : 'Налаштування'} className="relative" onClick={run(() => openAccountSettings(settingsTab))}>
          <Settings aria-hidden="true" />
          <CountBadge count={settingsDots} dot className="top-2 right-2" />
        </Button>
      </div>
    </div>
  )
}

/** Нижні вкладки (до 1024px): перші чотири розділи бізнесу і «Ще» — решта. Над смугою жестів — відступ безпечної зони. */
export function MobileTabBar() {
  const { isMobile } = useSidebar()
  const { networks, pathname, network, workplace, groups } = useBusiness()
  const badge = useBadges(networks, network, workplace.storeId)
  const notes = useVisibleNotifications().list
  const settingsDots = useSettingsDots().total
  const whatsNew = useWhatsNewUnseen()
  const [moreOpen, setMoreOpen] = useState(false)
  if (!isMobile) return null
  const items = groups.flatMap((g) => g.items)
  const pages = items.filter((x) => x.key !== 'archive' && x.key !== 'settings')
  const tabs = pages.length ? pages.slice(0, 4) : [{ key: 'home', to: networksPath(), label: 'Головна', icon: House, end: true }]
  const moreItems = items.filter((x) => !tabs.includes(x))
  const more = groups.map((g) => ({ ...g, items: g.items.filter((x) => moreItems.includes(x)) })).filter((g) => g.items.length)
  const moreActive = moreOpen || moreItems.some((item) => isCurrent(pathname, item))
  // крапка на «Ще» — і нові сповіщення (дзвіночка вгорі екрана на телефоні більше немає)
  // і справи в «Налаштуваннях» (ключ касира) — рядок «Налаштування» в «Ще» теж з крапкою
  const moreCount = moreItems.reduce((n, item) => n + badge(item), 0) + notes.length + settingsDots
  // Смуга — «пігулка» над краєм екрана: у світлій темі біла з тонкою рамкою, як картки (власник 2026-12-09: варіант A),
  // рамка — від shadow-gs-menu (index.css); у темній — як була (#1c1c1f); вибраний пункт — акцентна «пігулка».
  // Між вкладками — той самий відступ, що й від країв смуги (власник 2026-12-08: «отступы между кнопками должны быть такие самые
  // как отступы от краев»), 4px — як у кнопки з круглим значком усередині (власник 2026-12-17); від країв екрана — 12px.
  // Вкладка — «пігулка» 56px на всю свою частку; висота смуги з відступом знизу — --phone-bar (index.css)
  const tab = 'relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-full text-2xs leading-tight font-semibold outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'
  const tabIcon = 'relative flex size-6 items-center justify-center [&_svg]:size-5'
  return (
    <>
      {/* тло сторінки під смугою: інакше текст видно біля її круглих країв і під нею */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-[19] h-[calc(var(--phone-bar)+env(safe-area-inset-bottom))] bg-background" />
      <nav aria-label="Розділи" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 grid auto-cols-fr grid-flow-col gap-1 rounded-full bg-surface p-1 shadow-gs-menu dark:bg-[#1c1c1f] dark:shadow-gs-modal">
        {tabs.map((item) => {
          const active = isCurrent(pathname, item)
          const count = badge(item)
          return (
            <NavLink key={item.key} to={item.to} end={item.end} aria-current={active ? 'page' : undefined} className={cn(tab, active ? 'bg-gs-accent text-gs-accent-fg' : 'text-gs-900 hover:text-gs-1000 dark:text-[#fafafa]/70 dark:hover:text-[#fafafa]')}>
              <span className={tabIcon}>
                <item.icon aria-hidden="true" />
                {count > 0 && <CountBadge count={count} className="absolute -top-1 -right-1 h-4.5 min-w-4.5 px-1 text-2xs" />}
              </span>
              <span className="w-full truncate px-1 text-center">{item.label}</span>
            </NavLink>
          )
        })}
        <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} className={cn(tab, moreActive ? 'bg-gs-accent text-gs-accent-fg' : 'text-gs-900 hover:text-gs-1000 dark:text-[#fafafa]/70 dark:hover:text-[#fafafa]')} onClick={() => setMoreOpen(true)}>
          <span className={tabIcon}>
            <Ellipsis aria-hidden="true" />
            {/* у куті значка, не на третій крапці «⋯» (власник 2026-12-10: «кнопку в панели навигации ещё нужно пометить красной точкой») */}
            <CountBadge count={moreCount} dot className="-top-0.5 -right-1 size-2.5 ring-surface dark:ring-[#1c1c1f]" />
            {/* лише «Що нового» ще не відкривали — синій кружок, як на дзвіночку (на синій «пігулці» — білий; червоний — коли чекає справа) */}
            {whatsNew && moreCount === 0 && <span aria-hidden="true" className={cn('absolute -top-0.5 -right-1 size-2.5 rounded-full', moreActive ? 'bg-gs-accent-fg' : 'bg-gs-accent ring-2 ring-surface dark:ring-[#1c1c1f]')} />}
          </span>
          <span>Ще</span>
        </button>
      </nav>
      <PhoneSheet open={moreOpen} onOpenChange={setMoreOpen} title="Ще" description="Інші розділи, налаштування й профіль">
        <PhoneMore more={more} badge={badge} pathname={pathname} onNavigate={() => setMoreOpen(false)} />
      </PhoneSheet>
    </>
  )
}
