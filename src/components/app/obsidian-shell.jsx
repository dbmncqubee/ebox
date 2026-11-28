import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Bell, ChevronDown, Cloud, CloudOff, Ellipsis, FileText, Lock, Menu, PanelLeft, Plus, RefreshCw, Search, Settings, ShoppingCart, X } from 'lucide-react'

import { HomeMenu, MenuLink, PhoneMore, PhoneSheet, PlaceTile, SearchInput, SearchResults, isCurrent, splitGroups, useBadges, useBusiness, useMenuSearch } from '@/components/app/app-menu'
import { CommandPalette, openCommandPalette } from '@/components/app/command-palette'
import { ProfileMenu } from '@/components/app/profile-menu'
import { openSyncDialog } from '@/components/app/sync-dialog'
import { CountBadge } from '@/components/count-badge'
import { NAV_ITEM, NAV_ITEM_IDLE } from '@/components/nav-item'
import { openNotifications } from '@/components/notifications-dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from '@/components/ui/sidebar'
import { Hint } from '@/components/ui/tooltip'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useNotifications } from '@/hooks/use-notifications'
import { lockDevice, useLock } from '@/lib/lock'
import { homeOf } from '@/lib/settings-menu'
import { getSyncSnapshot, subscribeSync } from '@/lib/sync'
import { activateTab, closeTab, followLocation, getPanelOpen, getTabsSnapshot, openTab, setActiveTitle, setPanelOpen, subscribeTabs, titleFromDocument } from '@/lib/tabs'
import { workplaceLabel } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/*
 * Каркас у стилі Obsidian (етап 2, 2026-11-28; макет ux-plan/obsidian-2026-11-28): від 1024px —
 *   стрічка 44 (значки 28, у стрічці — 18) → панель-дерево 256 (можна сховати) → вкладки 40 над вмістом → рядок стану внизу праворуч.
 * Сітка: смуги 40, усе в них — у нижній смузі 32, кнопки 28 по її центру → одна вісь на 24 px від верху для стрічки, дерева й вкладок.
 * Перший значок або текст у панелі — у 16 від краю (поле 8 + відступ пункту 8). Кути: пункт 4, вкладка 8, рядок стану 8 (поле 4).
 */

const RIB_BTN =
  'relative grid size-7 shrink-0 place-items-center rounded-md text-gs-900 outline-none transition-colors hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ob-accent [&_svg]:size-4.5'
const HEAD_BTN =
  'grid size-7 shrink-0 place-items-center rounded-md text-gs-900 outline-none transition-colors hover:bg-gs-a100 hover:text-gs-1000 disabled:pointer-events-none disabled:text-gs-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ob-accent [&_svg]:size-4'
/** Смуга 40 з лінією знизу (тінь усередину — висота вмісту лишається рівно 40), вміст — у нижній смузі 32. */
const BAR = 'flex h-10 shrink-0 items-end bg-ob-panel shadow-[inset_0_-1px_0_var(--ob-line)]'

const usePanelOpen = () => useSyncExternalStore(subscribeTabs, getPanelOpen, getPanelOpen)
const useTabs = () => useSyncExternalStore(subscribeTabs, getTabsSnapshot, getTabsSnapshot)

/* ---------- стрічка ---------- */

export function Ribbon() {
  const open = usePanelOpen()
  const { pathname, groups } = useBusiness()
  const { primary } = splitGroups(groups)
  const notifications = useNotifications().length
  const { enabled: canLock } = useLock()
  const openAccountSettings = useAccountSettings()
  const notesLabel = notifications > 0 ? `Сповіщення: ${notifications}` : 'Сповіщення'
  return (
    <nav aria-label="Стрічка" className="flex w-11 shrink-0 flex-col items-center bg-ob-panel pb-2 shadow-[inset_-1px_0_0_var(--ob-line)]">
      <div className="flex h-10 items-end pb-0.5">
        <Hint label={open ? 'Сховати панель' : 'Показати панель'} side="right">
          <button type="button" aria-pressed={open} aria-label={open ? 'Сховати панель' : 'Показати панель'} className={RIB_BTN} onClick={() => setPanelOpen(!open)}>
            <PanelLeft aria-hidden="true" />
          </button>
        </Hint>
      </div>
      <div className="flex flex-col gap-1 pt-2">
        {primary && (
          <Hint label={primary.label} side="right">
            <NavLink to={primary.to} aria-label={primary.label} aria-current={isCurrent(pathname, primary) ? 'page' : undefined} className={cn(RIB_BTN, isCurrent(pathname, primary) && 'text-ob-accent-text')}>
              <ShoppingCart aria-hidden="true" />
            </NavLink>
          </Hint>
        )}
        {/* «Пошук і команди» — одне вікно для дій і записів (етап 4) */}
        <Hint label="Пошук і команди" side="right">
          <button type="button" aria-haspopup="dialog" aria-label="Пошук і команди" className={RIB_BTN} onClick={openCommandPalette}>
            <Search aria-hidden="true" />
          </button>
        </Hint>
        <CommandPalette />
        <Hint label={notesLabel} side="right">
          <button type="button" aria-haspopup="dialog" aria-label={notesLabel} className={RIB_BTN} onClick={openNotifications}>
            <Bell aria-hidden="true" />
            <CountBadge count={notifications} className="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-2xs" />
          </button>
        </Hint>
      </div>
      <div className="flex-1" />
      <div className="flex flex-col items-center gap-1">
        <RibbonSync />
        {canLock && (
          <Hint label="Заблокувати" side="right">
            <button type="button" aria-label="Заблокувати" className={RIB_BTN} onClick={lockDevice}>
              <Lock aria-hidden="true" />
            </button>
          </Hint>
        )}
        <Hint label="Мої налаштування" side="right">
          <button type="button" aria-haspopup="dialog" aria-label="Мої налаштування" className={RIB_BTN} onClick={() => openAccountSettings()}>
            <Settings aria-hidden="true" />
          </button>
        </Hint>
        <ProfileMenu compact />
      </div>
    </nav>
  )
}

const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)

/** Синхронізація в стрічці — лише в програмі для Windows (на сайті черги без інтернету немає). */
function RibbonSync() {
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  if (!sync.signedIn || !isDesktopApp) return null
  const label = sync.syncing ? 'Синхронізуємо…' : sync.online ? (sync.pending ? `Синхронізація: у черзі ${sync.pending}` : 'Синхронізовано') : 'Немає зв’язку'
  const Icon = sync.syncing ? RefreshCw : sync.online ? Cloud : CloudOff
  return (
    <Hint label={label} side="right">
      <button type="button" aria-haspopup="dialog" aria-label={label} className={cn(RIB_BTN, !sync.online && 'text-gs-red-fg')} onClick={openSyncDialog}>
        <Icon aria-hidden="true" className={cn(sync.syncing && 'animate-spin')} />
        <CountBadge count={sync.pending} className="absolute -top-1 -right-1 h-4 min-w-4 px-1 text-2xs" />
      </button>
    </Hint>
  )
}

/* ---------- панель-дерево ---------- */

const CLOSED_KEY = 'ebox.tree.closed'
function useClosedGroups() {
  const [closed, setClosed] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]'))
    } catch {
      return new Set()
    }
  })
  const toggle = (key) =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      try {
        localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]))
      } catch {
        // не запам’ятали
      }
      return next
    })
  return [closed, toggle]
}

/**
 * Панель 256: угорі пошук (у смузі 40), далі дерево — «Каса» і розділи без групи, групи («Гроші», «Мережа», «Продаж»,
 * «Історія») — папки зі стрілкою: вкладені пункти на 16 правіше, лінія — під центром стрілки. Унизу — мережа й робоче місце.
 */
export function TreePanel({ onNavigate, className }) {
  const { networks, pathname, network, groups } = useBusiness()
  const badge = useBadges(networks, network)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const results = useMenuSearch(query)
  const [closed, toggle] = useClosedGroups()
  const searchRef = useRef(null)
  const { primary, rest, bottom } = splitGroups(groups)
  const all = [...rest, ...bottom]

  return (
    <nav aria-label="Меню" className={cn('surface-host flex w-64 shrink-0 flex-col bg-ob-panel shadow-[inset_-1px_0_0_var(--ob-line)]', className)}>
      <div ref={searchRef} className={cn(BAR, 'px-2 pb-0.5')}>
        <SearchInput
          query={query}
          setQuery={setQuery}
          results={results}
          go={(to) => {
            setQuery('')
            navigate(to)
            onNavigate?.()
          }}
          className="flex-1"
        />
      </div>
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
        {results ? (
          <div className="flex flex-col gap-2">
            <SearchResults results={results} pathname={pathname} onNavigate={() => (setQuery(''), onNavigate?.())} />
          </div>
        ) : (
          <>
            {!network && <HomeMenu networks={networks} pathname={pathname} onNavigate={onNavigate} />}
            {primary && <MenuLink item={primary} pathname={pathname} onNavigate={onNavigate} />}
            {all.map((group) =>
              group.title ? (
                <div key={group.key} role="group" aria-label={group.title} className="flex flex-col">
                  <button
                    type="button"
                    aria-expanded={!closed.has(group.key)}
                    onClick={() => toggle(group.key)}
                    className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'gap-1 font-medium text-gs-1000')}
                  >
                    <ChevronDown aria-hidden="true" className={cn('size-3! stroke-[2.25] text-gs-700 transition-transform', closed.has(group.key) && '-rotate-90')} style={{ margin: '0 2px' }} />
                    <span className="min-w-0 flex-1 truncate">{group.title}</span>
                  </button>
                  {!closed.has(group.key) && (
                    <div className="ml-4 flex flex-col border-l border-gs-a400 [&>a]:pl-[7px]">
                      {group.items.map((item) => (
                        <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                group.items.map((item) => <MenuLink key={item.key} item={item} pathname={pathname} count={badge(item)} onNavigate={onNavigate} />)
              )
            )}
          </>
        )}
      </div>
      <div className="shrink-0 p-2 shadow-[inset_0_1px_0_var(--ob-line)]">
        <PlaceTile key={network?.id ?? 'home'} networks={networks} network={network} onNavigate={onNavigate} />
      </div>
    </nav>
  )
}

/* ---------- вкладки ---------- */

/** Значок вкладки — розділу меню, якому належить адреса. */
function useTabIcon(groups) {
  const items = groups.flatMap((g) => g.items)
  return (path) => {
    const pathname = path.split('?')[0]
    const item = items.find((x) => isCurrent(pathname, x))
    return item?.icon ?? FileText
  }
}

/**
 * Вкладки над вмістом (40): ← → (історія), вкладки 32 з кутами 8 угорі (вибрана — тло вмісту, «з’єднана» з ним), «+».
 * Поточна вкладка йде за адресою; назва — з заголовка сторінки.
 */
export function TabBar() {
  const location = useLocation()
  const navigate = useNavigate()
  const { tabs, active } = useTabs()
  const { network, workplace, groups } = useBusiness()
  const iconOf = useTabIcon(groups)
  const path = `${location.pathname}${location.search}`

  // поточна вкладка — за адресою
  useEffect(() => {
    followLocation(path)
  }, [path])

  // назва — з заголовка сторінки (сторінки ставлять його самі)
  useEffect(() => {
    const update = () => setActiveTitle(titleFromDocument(document.title))
    update()
    const el = document.querySelector('title')
    if (!el) return undefined
    const observer = new MutationObserver(update)
    observer.observe(el, { childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [path])

  const go = (to) => to && to !== path && navigate(to)
  const landing = network ? homeOf(network, workplace.storeId) : '/'

  return (
    <div className={cn(BAR, 'sticky top-0 z-20 gap-1 px-2')}>
      <div className="flex h-8 items-center gap-1">
        <Hint label="Назад">
          <button type="button" aria-label="Назад" className={HEAD_BTN} onClick={() => navigate(-1)}>
            <ArrowLeft aria-hidden="true" />
          </button>
        </Hint>
        <Hint label="Вперед">
          <button type="button" aria-label="Вперед" className={HEAD_BTN} onClick={() => navigate(1)}>
            <ArrowRight aria-hidden="true" />
          </button>
        </Hint>
      </div>
      <div role="tablist" aria-label="Вкладки" className="no-scrollbar flex min-w-0 flex-1 items-end overflow-x-auto pl-1">
        {tabs.map((tab, i) => {
          const on = tab.id === active
          const Icon = iconOf(tab.path)
          const prevOn = tabs[i - 1]?.id === active
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={on}
              title={tab.title || undefined}
              onClick={() => go(activateTab(tab.id))}
              onKeyDown={(e) => e.key === 'Enter' && go(activateTab(tab.id))}
              onAuxClick={(e) => e.button === 1 && go(closeTab(tab.id))}
              className={cn(
                'group/tab relative flex h-8 w-46 min-w-24 shrink cursor-pointer items-center gap-2 rounded-t-lg pr-1 pl-3 text-sm outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ob-accent',
                on
                  ? 'bg-background text-gs-1000 shadow-[0_0_0_1px_var(--ob-line)] [clip-path:inset(-1px_-1px_0_-1px)]'
                  : 'text-gs-900 hover:text-gs-1000 before:absolute before:inset-x-0 before:inset-y-1 before:-z-0 before:rounded-md hover:before:bg-gs-a100',
                // риска-розділювач між двома невибраними вкладками
                !on && i > 0 && !prevOn && 'after:absolute after:top-[9px] after:left-0 after:h-3.5 after:w-px after:bg-gs-a400'
              )}
            >
              <Icon aria-hidden="true" className="relative size-4 shrink-0 text-gs-700" />
              <span className="relative min-w-0 flex-1 truncate">{tab.title || 'Нова вкладка'}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Закрити вкладку «${tab.title || 'Нова вкладка'}»`}
                  onClick={(e) => {
                    e.stopPropagation()
                    go(closeTab(tab.id))
                  }}
                  className={cn('relative grid size-6 shrink-0 place-items-center rounded-md text-gs-700 hover:bg-gs-a100 hover:text-gs-1000 [&_svg]:size-3.5', on ? 'opacity-100' : 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100')}
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </div>
          )
        })}
        <div className="flex h-8 shrink-0 items-center pl-1">
          <Hint label="Нова вкладка">
            <button type="button" aria-label="Нова вкладка" className={HEAD_BTN} onClick={() => navigate(openTab(landing))}>
              <Plus aria-hidden="true" />
            </button>
          </Hint>
        </div>
      </div>
    </div>
  )
}

/* ---------- рядок стану ---------- */

/** Рядок стану внизу праворуч (28 = 4 + 20 + 4, кут 8 = 4 + 4): синхронізація, робоче місце, зміна. */
export function StatusBar() {
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot)
  const { network, workplace } = useBusiness()
  const items = []
  if (sync.signedIn) {
    items.push({
      key: 'sync',
      label: sync.syncing ? 'Синхронізуємо…' : sync.online ? (sync.pending ? `У черзі: ${sync.pending}` : 'Синхронізовано') : 'Без інтернету',
      tone: sync.online ? 'ok' : 'bad',
      onClick: isDesktopApp ? openSyncDialog : null,
    })
  }
  if (network && workplace?.store) items.push({ key: 'place', label: workplaceLabel(workplace) })
  if (network && workplace?.shiftOpen) items.push({ key: 'shift', label: 'Зміна відкрита' })
  if (!items.length) return null
  return (
    <div role="status" className="fixed right-0 bottom-0 z-30 flex h-7 items-center rounded-tl-lg bg-ob-panel p-1 text-xs text-gs-900 tabular-nums shadow-[inset_1px_1px_0_var(--ob-line)] max-lg:hidden">
      {items.map((x) => {
        const Tag = x.onClick ? 'button' : 'span'
        return (
          <Tag
            key={x.key}
            type={x.onClick ? 'button' : undefined}
            onClick={x.onClick ?? undefined}
            className={cn('flex h-5 items-center gap-1 rounded-md px-2 whitespace-nowrap', x.onClick && 'hover:bg-gs-a100', x.tone === 'bad' && 'text-gs-red-fg')}
          >
            {x.label}
          </Tag>
        )
      })}
    </div>
  )
}

/* ---------- телефон (до 1024px) — як мобільний Obsidian, етап 5 ---------- */

/** Назва відкритої сторінки — з її заголовка («Товари · ФОРСАЖ — EBox» → «Товари»). */
function usePageTitle() {
  const { pathname, search } = useLocation()
  const [title, setTitle] = useState(() => titleFromDocument(document.title))
  useEffect(() => {
    const update = () => setTitle(titleFromDocument(document.title))
    update()
    const el = document.querySelector('title')
    if (!el) return undefined
    const observer = new MutationObserver(update)
    observer.observe(el, { childList: true, characterData: true, subtree: true })
    return () => observer.disconnect()
  }, [pathname, search])
  return title
}

/** Ліва шторка телефона: те саме дерево, що на ПК (пошук → розділи → мережа й робоче місце внизу). */
export function PhoneDrawer() {
  const { openMobile, setOpenMobile } = useSidebar()
  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetContent side="left" showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="safe-top safe-bottom safe-left w-[min(20rem,85vw)] max-w-none gap-0 border-0 bg-ob-panel p-0">
        <SheetHeader className="sr-only">
          <SheetTitle>Меню</SheetTitle>
          <SheetDescription>Розділи, мережа й робоче місце</SheetDescription>
        </SheetHeader>
        {/* телефон: рядки дерева 40 — під палець */}
        <TreePanel onNavigate={() => setOpenMobile(false)} className="min-h-0 w-full flex-1 shadow-none [&_a]:h-10 [&_[role=group]>button]:h-10" />
      </SheetContent>
    </Sheet>
  )
}

/** Верх телефона (48): ☰ (шторка з деревом) → назва сторінки, під нею — де працюю → сповіщення. Кнопки 28 за 8 від краю. */
export function MobileTopBar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const notes = useNotifications()
  const title = usePageTitle()
  const { network, workplace } = useBusiness()
  if (!isMobile) return null
  const sub = network && workplace?.store ? workplaceLabel(workplace) : ''
  const notesLabel = notes.length > 0 ? `Сповіщення: ${notes.length}` : 'Сповіщення'
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2 bg-ob-panel px-2 shadow-[inset_0_-1px_0_var(--ob-line)]">
      <button type="button" aria-haspopup="dialog" aria-expanded={openMobile} aria-label="Меню" className={HEAD_BTN} onClick={() => setOpenMobile(true)}>
        <Menu aria-hidden="true" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col items-center text-center">
        <span className="max-w-full truncate text-sm font-semibold">{title || 'EBox'}</span>
        {sub && <span className="max-w-full truncate text-xs text-gs-700">{sub}</span>}
      </div>
      <button type="button" aria-haspopup="dialog" aria-label={notesLabel} className={cn(HEAD_BTN, 'relative')} onClick={openNotifications}>
        <Bell aria-hidden="true" />
        <CountBadge count={notes.length} dot className="top-1 right-1 ring-sidebar" />
      </button>
    </header>
  )
}

const PHONE_BTN =
  'relative grid size-10 shrink-0 place-items-center rounded-md text-gs-900 outline-none transition-colors hover:bg-gs-a100 hover:text-gs-1000 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ob-accent [&_svg]:size-5'

/**
 * Низ телефона (56 = 8 + 40 + 8, над смугою жестів): «Назад» · «Пошук і команди» · «Каса» (кружок акценту посередині) ·
 * «Меню» (шторка з деревом) · «Ще» (сповіщення, налаштування, блокування, профіль).
 */
export function MobileTabBar() {
  const { isMobile, setOpenMobile } = useSidebar()
  const navigate = useNavigate()
  const { pathname, groups } = useBusiness()
  const notes = useNotifications()
  const [moreOpen, setMoreOpen] = useState(false)
  if (!isMobile) return null
  const { primary } = splitGroups(groups)
  return (
    <>
      <nav aria-label="Кнопки телефона" className="fixed inset-x-0 bottom-0 z-30 flex items-start justify-around bg-ob-panel px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[inset_0_1px_0_var(--ob-line)]">
        <button type="button" aria-label="Назад" className={PHONE_BTN} onClick={() => navigate(-1)}>
          <ArrowLeft aria-hidden="true" />
        </button>
        <button type="button" aria-haspopup="dialog" aria-label="Пошук і команди" className={PHONE_BTN} onClick={openCommandPalette}>
          <Search aria-hidden="true" />
        </button>
        {primary ? (
          <NavLink
            to={primary.to}
            aria-label={primary.label}
            aria-current={isCurrent(pathname, primary) ? 'page' : undefined}
            className="grid size-10 shrink-0 place-items-center rounded-full bg-ob-accent text-white outline-none hover:bg-ob-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ob-accent [&_svg]:size-5"
          >
            <ShoppingCart aria-hidden="true" />
          </NavLink>
        ) : (
          <span aria-hidden="true" className="size-10" />
        )}
        <button type="button" aria-haspopup="dialog" aria-label="Меню" className={PHONE_BTN} onClick={() => setOpenMobile(true)}>
          <PanelLeft aria-hidden="true" />
        </button>
        <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-label="Ще" className={PHONE_BTN} onClick={() => setMoreOpen(true)}>
          <Ellipsis aria-hidden="true" />
          <CountBadge count={notes.length} dot className="top-1.5 right-1.5 ring-sidebar" />
        </button>
      </nav>
      <CommandPalette />
      <PhoneSheet open={moreOpen} onOpenChange={setMoreOpen} title="Ще" description="Пошук, сповіщення, налаштування й профіль">
        <PhoneMore more={[]} badge={() => 0} pathname={pathname} onNavigate={() => setMoreOpen(false)} />
      </PhoneSheet>
    </>
  )
}
