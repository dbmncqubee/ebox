import { useMemo, useState, useSyncExternalStore } from 'react'
import { matchPath, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Archive, Bell, History, Users, Menu, Building2, Check, ChevronsUpDown, ClipboardList, House, LayoutGrid, Package, Plus, Receipt, Search, Settings, ShoppingCart, Store, Warehouse, Lock } from 'lucide-react'

import { ProfileMenu } from '@/components/app/profile-menu'
import { SyncButton } from '@/components/app/sync-button'
import { CountBadge } from '@/components/count-badge'
import { openNotifications } from '@/components/notifications-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Hint } from '@/components/ui/tooltip'
import { CreateNetworkDialog } from '@/components/networks/network-select'
import { useAuth } from '@/hooks/use-auth'
import { useSidebar } from '@/components/ui/sidebar'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useNetworks } from '@/hooks/use-networks'
import { useNotifications } from '@/hooks/use-notifications'
import { can, canAny, soloOf } from '@/lib/networks'
import { countAt } from '@/lib/notifications'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { canSeeCustomers } from '@/lib/customers'
import { getProductsSnapshot, minStockAt, stockAt, subscribe as subscribeProducts } from '@/lib/products'
import { plural } from '@/lib/plural'
import { storeCashState } from '@/lib/prro'
import { useShiftHistory, useShifts } from '@/hooks/use-shifts'
import { archivePath, customersPath, journalPath, locationPath, locationProductsPath, locationStockPath, networkPath, networksPath, productsPath, receiptsPath, salePath, stockPath } from '@/lib/routes'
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
 *   телефон (до 1024)    — та сама LivePanel у висувній панелі.
 * onNavigate — закрити висувну панель після переходу (телефон).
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

/** Що зараз відкрито: мережа й точка з адреси сторінки. */
function useNavContext() {
  const networks = useNetworks()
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
    can(network, id, 'productsView') && { to: kind === 'stores' ? productsPath(network.id, id) : locationProductsPath(network.id, kind, id), label: 'Товари', icon: Package },
    canAny(network, id, STOCK_RULES) && { to: kind === 'stores' ? stockPath(network.id, id) : locationStockPath(network.id, kind, id), label: 'Облік', icon: ClipboardList, badgeAt: id },
  ].filter(Boolean)
  const cash =
    kind === 'stores'
      ? [
          can(network, id, 'sell') && { to: salePath(network.id, id), label: 'Каса', icon: ShoppingCart },
          canAny(network, id, RECEIPT_RULES) && { to: receiptsPath(network.id, id), label: 'Чеки', icon: Receipt },
          // окремий магазин — його власна база покупців
          solo && canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users },
        ].filter(Boolean)
      : []
  return [
    { title: 'Продажі', items: cash },
    { title: 'Запаси', items: stock },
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
            { to: networkPath(network.id), label: 'Огляд мережі', icon: LayoutGrid, end: true },
            // база покупців — своя в кожної мережі
            canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users },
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

/** Квадрат місця 36px: Головна — зелений з домиком, мережа — будинок, магазин — дві літери, склад — іконка. */
function PlaceMark({ kind, initials, className }) {
  if (kind === 'home') {
    return (
      <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground [&_svg]:size-4.5', className)}>
        <House />
      </span>
    )
  }
  return (
    <span aria-hidden="true" className={cn('flex size-9 shrink-0 items-center justify-center rounded-md bg-raised text-xs font-semibold text-foreground [&_svg]:size-4.5 [&_svg]:text-muted-foreground', className)}>
      {kind === 'network' ? <Building2 /> : kind === 'warehouses' ? <Warehouse /> : initials}
    </span>
  )
}

/**
 * Панель розділів (256px): перемикач місця (квадрат 36px → назва й підпис → стрілки; натиснули — список усіх місць і
 * «Створити…») і стан синхронізації → пункти групами з дрібними заголовками → блок профілю.
 */
const GROUP_TITLE = 'px-3 pt-3 pb-1 type-overline'

/** Усі місця людини одним списком (мережі, магазини, склади) — для пошуку і списку на «Головній». */
function allPlaces(networks) {
  return networks.flatMap((network) => {
    const solo = soloOf(network)
    const own = ['stores', 'warehouses'].flatMap((kind) =>
      network[kind].map((item) => ({ to: locationPath(network.id, kind, item.id), label: item.name, sub: solo ? KIND_LABEL[kind] : `${KIND_LABEL[kind]} · ${network.name}`, kind, initials: initialsOf(item.name), badgeAt: item.id, nested: !solo, settings: { network, kind, itemId: item.id } }))
    )
    // покупці мережі — одразу під мережею, перед її точками (окремий магазин — у його розділах, placeGroups)
    const customers = !solo && canSeeCustomers(network) ? [{ to: customersPath(network.id), label: 'Покупці', sub: `Покупці · ${network.name}`, icon: Users, kind: 'customers', nested: true }] : []
    return solo ? own : [{ to: networkPath(network.id), label: network.name, sub: 'Мережа', kind: 'network', end: true, settings: { network } }, ...customers, ...own]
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
        placeGroups(network, kind, item)
          .flatMap((g) => g.items)
          .map((s) => ({ ...s, sub: soloOf(network) ? item.name : `${item.name} · ${network.name}`, place: item.name, network: network.name }))
      )
    )
  )
  const sectionHits = [
    ...topItems.filter((s) => hit(s.label)),
    ...placeSections.filter((s) => hit(s.label, s.place, s.network)),
  ].slice(0, 12)
  const placeHits = allPlaces(networks).filter((p) => hit(p.label, p.sub))
  const productHits = products
    .filter((p) => hit(p.name, p.sku, p.code))
    .slice(0, 8)
    .map((p) => {
      const network = networks.find((n) => n.id === p.networkId)
      // магазин, де товар є; немає ніде — перший магазин мережі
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
        'flex min-h-10 w-full items-center gap-3 rounded-lg px-2 py-1 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        canSettings && 'pr-10',
        active ? 'bg-raised' : 'hover:bg-raised/60'
      )}
    >
      {place.icon ? (
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-raised text-muted-foreground [&_svg]:size-4">
          <place.icon />
        </span>
      ) : (
        <PlaceMark kind={place.kind} initials={place.initials} className="size-7 rounded-lg text-2xs [&_svg]:size-4" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-nav leading-tight font-medium">{place.label}</span>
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


/* ---------- «Живі місця» (ПК і висувна панель телефона) ---------- */

const RECEIPT_FORMS = ['чек', 'чеки', 'чеків']
const LOW_FORMS = ['товар', 'товари', 'товарів']
const POINT_FORMS = ['точка', 'точки', 'точок']
const wholeUah = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 })

/**
 * Живий стан місць для підпису під назвою (рішення власника 2026-11-19, «Живі місця»):
 *   магазин — «Працює · 12 чеків» (зелений; відкрита зміна, чеки продажу в ній) → «Закінчуються 3 товари» (жовтий) →
 *             «Зміна закрита» / «Каса не підключена» (сірий);
 *   склад   — «Закінчуються 3 товари» (жовтий) або «Склад»;
 *   мережа  — власнику «Сьогодні 18 400 ₴ · 3 точки» (продажі мінус повернення за сьогодні), працівнику «3 точки».
 * Зміни й чеки синхронізуються між пристроями (lib/sync), тож стан — спільний для всіх.
 */
function useLiveStatus() {
  const shifts = useShifts()
  const history = useShiftHistory()
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const staffUser = isStaff(useAuth().currentUser)
  return useMemo(() => {
    const open = Object.values(shifts)
    const dayStart = new Date()
    dayStart.setHours(0, 0, 0, 0)
    const today = (iso) => Boolean(iso) && new Date(iso) >= dayStart
    const lowAt = (networkId, id) =>
      products.filter((p) => p.networkId === networkId && minStockAt(p, id) > 0 && stockAt(p, id) < minStockAt(p, id)).length
    const point = (network, kind, item) => {
      if (kind === 'stores') {
        const here = open.filter((s) => s.storeId === item.id)
        if (here.length) {
          const sold = here.reduce((sum, s) => sum + s.receipts.filter((r) => r.type !== 'return').length, 0)
          return { tone: 'ok', text: sold ? `Працює · ${plural(sold, RECEIPT_FORMS)}` : 'Зміна відкрита' }
        }
      }
      const low = can(network, item.id, 'productsView') ? lowAt(network.id, item.id) : 0
      if (low) return { tone: 'warn', text: `${low === 1 ? 'Закінчується' : 'Закінчуються'} ${plural(low, LOW_FORMS)}` }
      if (kind === 'warehouses') return { tone: 'idle', text: 'Склад' }
      return { tone: 'idle', text: storeCashState(network, item.id) === 'none' ? 'Каса не підключена' : 'Зміна закрита' }
    }
    const net = (network) => {
      const points = plural(network.stores.length + network.warehouses.length, POINT_FORMS)
      if (staffUser) return { tone: 'idle', text: points }
      let sum = 0
      for (const shift of [...open, ...history]) {
        if (shift.networkId !== network.id || (shift.closedAt && !today(shift.closedAt))) continue
        for (const r of shift.receipts) if (today(r.createdAt)) sum += (r.type === 'return' ? -1 : 1) * r.total
      }
      return sum > 0 ? { tone: 'money', text: `Сьогодні ${wholeUah.format(Math.round(sum))} ₴ · ${points}` } : { tone: 'idle', text: points }
    }
    return { point, net }
  }, [shifts, history, products, staffUser])
}

const STATUS_TONE = {
  ok: 'text-emerald-700 dark:text-emerald-400 [&>i]:bg-primary',
  warn: 'text-amber-600 dark:text-amber-400 [&>i]:bg-amber-500',
  money: 'text-foreground tabular-nums [&>i]:bg-primary',
  idle: 'text-muted-foreground [&>i]:bg-muted-foreground/60',
}

/**
 * Вкладений рядок починається праворуч від лінії дерева (як у дереві), а не від краю панелі, і тягнеться до правого краю:
 * рівень = 30px (лінія — під центром квадрата батька, 22px від його краю, + 8px до дитини).
 */
const NEST = 30
const nest = (level) => ({ paddingLeft: level * NEST })

/** Лінія дерева від квадрата батька до його дітей: центр квадрата 28px = 8 + 14 + 20 на рівень. */
function TreeKids({ level, children }) {
  return (
    <div className="relative flex flex-col gap-0.5">
      <span aria-hidden="true" className="pointer-events-none absolute top-0 bottom-1.5 w-px bg-border" style={{ left: 22 + level * NEST }} />
      {children}
    </div>
  )
}

/**
 * Рядок місця 56px від свого рівня дерева до правого краю панелі (вкладений — праворуч від лінії дерева): квадрат 28px → назва (напівжирна) і живий
 * стан з кольоровою крапкою → лічильник сповіщень → шестерня «Налаштування …» поверх рядка праворуч (при наведенні /
 * фокусі, у відкритого місця й на сенсорних екранах — завжди; лічильник тоді відсувається ліворуч). Правий клік по
 * рядку — те саме вікно налаштувань.
 */
function LivePlaceRow({ to, level, kind, initials, name, status, count = 0, open, active, settingsLabel, onSettings, onNavigate }) {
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
          'flex min-h-14 w-full items-center gap-3 rounded-lg py-2 pl-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          gear && count > 0 ? 'pr-19' : 'pr-10',
          active ? 'bg-raised' : open ? 'bg-raised/55 hover:bg-raised/75' : 'hover:bg-raised/60'
        )}
      >
        <PlaceMark kind={kind} initials={initials} className="size-7 rounded-lg text-2xs [&_svg]:size-4" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-nav leading-tight font-semibold">{name}</span>
          <span className={cn('flex min-w-0 items-center gap-1.5 text-xs leading-tight', STATUS_TONE[status.tone])}>
            <i aria-hidden="true" className="size-1.5 shrink-0 rounded-full" />
            <span className="truncate">{status.text}</span>
          </span>
        </span>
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
function AddPlaceRow({ level = 0, onNavigate }) {
  const openCreate = useCreatePlace()
  const navigate = useNavigate()
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" style={{ marginLeft: level * NEST, width: `calc(100% - ${level * NEST}px)` }} className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'text-muted-foreground')}>
            <Plus aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Створити місце</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" className="w-60">
          <DropdownMenuItem className="min-h-10" onSelect={() => openCreate('stores')}>
            <Store aria-hidden="true" />
            Створити магазин
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-10" onSelect={() => openCreate('warehouses')}>
            <Warehouse aria-hidden="true" />
            Створити склад
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-10" onSelect={() => setCreatingNetwork(true)}>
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
  const live = useLiveStatus()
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
    const open = currentPlace?.item.id === item.id || total === 1
    const to = locationPath(network.id, kind, item.id)
    const sections = open ? placeGroups(network, kind, item, Boolean(soloOf(network))).flatMap((g) => g.items) : []
    return (
      <div key={item.id} className="flex flex-col gap-0.5">
        <LivePlaceRow
          to={to}
          level={level}
          kind={kind}
          initials={initialsOf(item.name)}
          name={item.name}
          status={live.point(network, kind, item)}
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
    <div className="flex flex-col gap-0.5">
      <LivePlaceRow
        to={home}
        level={0}
        kind="home"
        name="Головна"
        status={{ tone: 'idle', text: networks.length ? `Усі бізнеси · ${networks.length}` : 'Почніть звідси' }}
        open={pathname === home}
        active={pathname === home}
        onNavigate={onNavigate}
      />
      <TreeKids level={0}>
      {networks.map((network) => {
        const solo = soloOf(network)
        if (solo) return point(network, solo.kind, solo.item, 1)
        const points = ['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => [kind, item]))
        const showNetwork = !staffUser || canSeeCustomers(network) || canOpenPlaceSettings(network)
        if (!showNetwork) return points.map(([kind, item]) => point(network, kind, item, 1))
        const open = currentNetwork?.id === network.id && !currentPlace
        const netSections = [
          { to: networkPath(network.id), label: 'Огляд мережі', icon: LayoutGrid, end: true },
          canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users },
        ].filter(Boolean)
        return (
          <div key={network.id} className="flex flex-col gap-0.5">
            <LivePlaceRow
              to={networkPath(network.id)}
              level={1}
              kind="network"
              name={network.name}
              status={live.net(network)}
              open={open}
              active={false}
              settingsLabel="Налаштування мережі"
              onSettings={settingsOf(network)}
              onNavigate={onNavigate}
            />
            {(open || points.length > 0) && (
              <TreeKids level={1}>
                {open && netSections.map((s) => <LiveSectionRow key={s.to} item={s} level={2} pathname={pathname} notes={notes} onNavigate={onNavigate} />)}
                {points.map(([kind, item]) => point(network, kind, item, 2))}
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

/** Низ панелі: «Сповіщення» (лічильник), «Налаштування програми», «Заблокувати» (спільний пристрій) → профіль. */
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
        <span className="min-w-0 flex-1 truncate">Налаштування програми</span>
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
      <div className="flex shrink-0 items-center gap-1 p-2">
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
 * Список місць для перемикача: «Головна» → мережі (огляд і точки) → точки без мережі → «Створити магазин» /
 * «Створити склад» → «Створити мережу». Пункти 40–48px, вибране — зелена галочка.
 */
function PlacesMenu({ children, onNavigate, side = 'right', align = 'start', contentClassName }) {
  const { networks, pathname, network: currentNetwork, place: currentPlace } = useNavContext()
  const openCreate = useCreatePlace()
  const navigate = useNavigate()
  const staffUser = isStaff(useAuth().currentUser)
  const [creatingNetwork, setCreatingNetwork] = useState(false)
  const row = (network, kind, item) => {
    const active = currentPlace?.item.id === item.id
    return (
      <DropdownMenuItem key={item.id} asChild className="min-h-12 gap-3">
        <NavLink to={locationPath(network.id, kind, item.id)} onClick={onNavigate}>
          <PlaceMark kind={kind} initials={initialsOf(item.name)} />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate font-medium">{item.name}</span>
            <span className="text-xs text-muted-foreground">{KIND_LABEL[kind]}</span>
          </span>
          {active && <Check className="text-primary" aria-label="Відкрито" />}
        </NavLink>
      </DropdownMenuItem>
    )
  }
  const solos = networks.filter((n) => soloOf(n))
  const multi = networks.filter((n) => !soloOf(n))
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={cn('max-h-[80dvh] w-72 overflow-y-auto', contentClassName)}>
        <DropdownMenuItem asChild className="min-h-12 gap-3">
          <NavLink to={networksPath()} end onClick={onNavigate}>
            <PlaceMark kind="home" className="[&_svg]:text-primary-foreground" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-medium">Головна</span>
              <span className="text-xs text-muted-foreground">Усі бізнеси, звіти</span>
            </span>
            {pathname === networksPath() && <Check className="text-primary" aria-label="Відкрито" />}
          </NavLink>
        </DropdownMenuItem>
        {multi.map((network) => (
          <DropdownMenuGroup key={network.id}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="type-overline">Мережа «{network.name}»</DropdownMenuLabel>
            <DropdownMenuItem asChild className="min-h-10 gap-3">
              <NavLink to={networkPath(network.id)} end onClick={onNavigate}>
                <PlaceMark kind="network" />
                <span className="flex-1 font-medium">Огляд мережі</span>
                {currentNetwork?.id === network.id && !currentPlace && <Check className="text-primary" aria-label="Відкрито" />}
              </NavLink>
            </DropdownMenuItem>
            {['stores', 'warehouses'].flatMap((kind) => network[kind].map((item) => row(network, kind, item)))}
          </DropdownMenuGroup>
        ))}
        {solos.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuSeparator />
            {multi.length > 0 && <DropdownMenuLabel className="type-overline">Без мережі</DropdownMenuLabel>}
            {solos.map((network) => {
              const solo = soloOf(network)
              return row(network, solo.kind, solo.item)
            })}
          </DropdownMenuGroup>
        )}
        {!staffUser && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-10 text-primary" onSelect={() => openCreate('stores')}>
              <Store aria-hidden="true" />
              Створити магазин
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-10 text-primary" onSelect={() => openCreate('warehouses')}>
              <Warehouse aria-hidden="true" />
              Створити склад
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-10 text-primary" onSelect={() => setCreatingNetwork(true)}>
              <Building2 aria-hidden="true" />
              Створити мережу
            </DropdownMenuItem>
          </>
        )}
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
 * Вузька панель (88px) для планшета й малого ноутбука — одна замість двох колонок: кнопка відкритого магазину
 * (натиснули — список бізнесів) → «Звіти», «Архів», далі розділи значками з підписами →
 * сповіщення, налаштування, профіль.
 */
export function CompactPanel() {
  const { pathname, title, initials, kind, groups } = useSections()
  const networks = useNetworks()
  const notes = useNotifications()
  const openAccountSettings = useAccountSettings()
  const notifications = notes.length
  const items = groups.flatMap((g) => g.items)
  const iconButton = 'relative flex size-12 shrink-0 items-center justify-center rounded-card outline-none transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <nav aria-label="Магазин і розділи" className="surface-host glass-panel flex w-22 shrink-0 flex-col items-center gap-1 px-2 py-3">
      <PlacesMenu>
        <button type="button" aria-label={`${title}. Змінити магазин`} className="group flex w-18 shrink-0 flex-col items-center gap-1 rounded-2xl pt-1 pb-1.5 outline-none hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-raised">
          <span
            className={cn(
              'relative flex size-12 items-center justify-center rounded-2xl text-nav font-semibold [&_svg]:size-5',
              kind === 'home' ? 'bg-primary text-primary-foreground' : 'bg-raised group-hover:bg-background group-data-[state=open]:bg-background'
            )}
          >
            {kind === 'home' ? <House aria-hidden="true" /> : kind === 'network' ? <Building2 aria-hidden="true" /> : kind === 'warehouses' ? <Warehouse aria-hidden="true" /> : initials}
            <span aria-hidden="true" className="absolute -right-1.5 -bottom-1 flex size-5 items-center justify-center rounded-full bg-surface text-muted-foreground">
              <ChevronsUpDown className="size-3" />
            </span>
          </span>
          <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{title}</span>
        </button>
      </PlacesMenu>
      <span aria-hidden="true" className="h-0.5 w-10 shrink-0 rounded-full bg-border" />
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
        {items.map((item) => {
          const active = isCurrent(pathname, item)
          const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
          const cls = cn(
            'relative flex h-15 w-18 shrink-0 flex-col items-center justify-center gap-1 rounded-card outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
            active ? 'bg-raised text-foreground' : 'text-muted-foreground hover:bg-raised/60 hover:text-foreground'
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

/* ---------- нижні вкладки (до 1024px) ---------- */

/**
 * Нижні вкладки телефона й вертикального планшета: до чотирьох розділів відкритого (магазин: Продаж, Чеки,
 * Товари, Облік) і «Меню» — висувна панель з усіма бізнесами, розділами й профілем. Кнопки 52px, підписи 11px;
 * вибрана — зелена. Над смугою жестів телефона — відступ безпечної зони. На ширших екранах не показується.
 */
export function MobileTabBar() {
  const { isMobile, setOpenMobile } = useSidebar()
  const { pathname, groups } = useSections()
  const notes = useNotifications()
  if (!isMobile) return null
  const items = groups.flatMap((g) => g.items).filter((item) => !item.top).slice(0, 4)
  const tab = 'relative flex h-13 min-w-0 flex-col items-center justify-center gap-1 rounded-xl outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <nav aria-label="Розділи" className="surface-host glass-panel fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col px-2 pt-1.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
      {items.map((item) => {
        const active = isCurrent(pathname, item)
        const count = item.badgeAt ? countAt(notes, item.badgeAt) : (item.badge ?? 0)
        return (
          <NavLink key={item.to} to={item.to} end={item.end} className={cn(tab, active ? 'text-primary' : 'text-muted-foreground')}>
            <item.icon className="size-5.5" aria-hidden="true" />
            <span className="w-full truncate px-1 text-center text-2xs leading-tight font-semibold">{item.label}</span>
            {count > 0 && <CountBadge count={count} className="absolute top-0.5 right-[calc(50%-1.5rem)] h-4.5 min-w-4.5 px-1 text-2xs" />}
          </NavLink>
        )
      })}
      <button type="button" aria-haspopup="dialog" className={cn(tab, 'text-muted-foreground')} onClick={() => setOpenMobile(true)}>
        <span className="relative flex">
          <Menu className="size-5.5" aria-hidden="true" />
          <CountBadge count={notes.length} dot className="-top-0.5 -right-1 ring-surface" />
        </span>
        <span className="text-2xs leading-tight font-semibold">Меню</span>
      </button>
    </nav>
  )
}
