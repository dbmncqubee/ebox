import { cloneElement, Fragment, Suspense, useRef, useState } from 'react'
import { ChevronRight, Loader2, Search, Trash2 } from 'lucide-react'
import { NAV_ITEM, NAV_ITEM_IDLE } from '@/components/nav-item'
import { IconBox } from '@/components/list-box'

import { Input } from '@/components/ui/input'
import { useTypeToFocus } from '@/hooks/use-type-to-focus'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogSlots,
  DialogTitle,
  EDGE_BOTTOM,
  EDGE_TOP,
  useScrollEdges,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

/*
 * Пункты вкладок оформлены как пункты главной левой панели (SidebarMenuButton):
 * высота 40px, px-2, иконка → текст 8px (gap-2), скругление rounded-lg (12; кут вікна 20 = 12 + поле 8),
 * наведение — підкладка кнопки, активний пункт — об’ємний, як кнопка (як у лівій панелі, 2026-11-20).
 */
/** Пункт «Видалити …» у списку вкладок на телефоні — не вкладка, а відкриває підтвердження. */
const ACTION_ITEM = '__action'

/** Назва групи вкладок над її пунктами («ОБЛІКОВИЙ ЗАПИС», «ПРОГРАМА»): великі літери, сіра, 12px. */
const GROUP_HEADING = 'flex h-8 items-center px-2.5 text-xs font-medium text-muted-foreground'

/** Вкладки по групах (порядок — як у tabs; без group — окрема група без назви). */
function groupTabs(tabs) {
  const groups = []
  for (const tab of tabs) {
    const last = groups[groups.length - 1]
    if (last && last.name === (tab.group ?? null)) last.tabs.push(tab)
    else groups.push({ name: tab.group ?? null, tabs: [tab] })
  }
  return groups
}

// вкладка — той самий пункт, що й у лівій панелі (components/nav-item.js); вибрана — data-[state=active]
const TAB_ITEM = cn(
  NAV_ITEM,
  NAV_ITEM_IDLE,
  'flex-none justify-start border-0 shadow-none group-data-[variant=default]/tabs-list:data-[state=active]:shadow-(--lift) dark:text-foreground dark:hover:text-foreground data-[state=active]:bg-(--btn-bg-hover) data-[state=active]:shadow-(--lift) data-[state=active]:[&_svg]:text-primary dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-(--btn-bg-hover)'
)

/**
 * Окно настроек (сеть, магазин, склад, акаунт, права участника) — единый вид:
 *   ПК (с sm): слева панель как главная левая панель (фон bg-sidebar, p-2, шапка 48px,
 *     пункты 40px), справа содержимое вкладки (24px / 32px) и «Закрити» (×);
 *   телефон: окно на весь экран, сверху шапка и выпадающий список вкладок,
 *     ниже — содержимое; прокручивается только содержимое, шапка и × остаются на месте.
 *
 * item — объект, чьи настройки открыты (пока окно закрывается, показывается последний,
 * даже если его уже удалили). children(item) — возвращает <SettingsLayout />.
 */
export function SettingsDialog({ item, open, onOpenChange, children }) {
  const [shown, setShown] = useState(item)
  if (item && item !== shown) setShown(item)

  // Каждое открытие — с чистого листа: первая вкладка и свежие данные в формах,
  // даже если содержимое прошлого открытия ещё не успело размонтироваться.
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession((value) => value + 1)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* bare: каркас будує SettingsLayout; × — у правому верхньому куті вікна */}
      <DialogContent bare showCloseButton className="sm:max-w-4xl">
        {shown && <Fragment key={session}>{children(shown)}</Fragment>}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Разметка окна настроек.
 * @param {{
 *   // назви вікна в лівій панелі немає — лише категорії вкладок (titlePrefix — для диктора)
 *   titlePrefix: string,        // для экранного диктора: «Налаштування мережі «…»: »
 *   tabs: { value, label, icon, group?, badge?, danger?, keywords?, content }[],  // підказок під заголовком немає
 *   // group — назва категорії («Обліковий запис», «Програма»): вкладки однієї групи йдуть підряд,
 *   // над ними — назва великими літерами (і в списку на телефоні)
 *   // keywords — слова для пошуку налаштувань (що є всередині вкладки: «пароль», «ПРРО»…)
 *   // onOpen — пункт-перехід в інше вікно (стрілка праворуч), не вкладка
 *   place?: { icon, name, sub },  // ЧИЄ це вікно (мережа / магазин / склад): угорі списку вкладок — значок, назва, вид
 * }} props
 */
export function SettingsLayout({ titlePrefix, tabs, bottomAction, defaultTab, place, tab: controlledTab, onTabChange, search = true, footer }) {
  // defaultTab — вкладка, з якої відкривати (напр. «Магазини» з вкладки «Касири»)
  // tab + onTabChange — вкладкою керує вікно (вікно товару: «Зберегти» з помилкою відкриває вкладку з нею)
  // search=false — без пошуку (вкладок мало); footer — нижня панель, однакова на всіх вкладках
  const [innerTab, setInnerTab] = useState(
    tabs.some((t) => t.value === defaultTab && !t.onOpen) ? defaultTab : tabs.find((t) => !t.onOpen).value
  )
  const tab = controlledTab ?? innerTab
  const setTab = onTabChange ?? setInnerTab
  const current = tabs.find((t) => t.value === tab && !t.onOpen) ?? tabs.find((t) => !t.onOpen)
  const groups = groupTabs(tabs)

  // Действие внизу панели (ConfirmDeleteButton) — одно на ПК и телефон: на ПК его открывает
  // кнопка в самом низу левой панели, на телефоне — последний красный пункт списка вкладок.
  const [actionOpen, setActionOpen] = useState(false)
  // місце для нижньої панелі з кнопками вкладки
  const [footerSlot, setFooterSlot] = useState(null)
  // лінія під назвою / над кнопками — коли вміст прокручено під них
  const [setScroller, edges] = useScrollEdges()
  const action =
    bottomAction &&
    cloneElement(bottomAction, { open: actionOpen, onOpenChange: setActionOpen })
  // нижньої дії може не бути (немає правила) — false / null
  const ActionIcon = (bottomAction && bottomAction.props?.icon) || Trash2
  // пункт-перехід (onOpen — напр. «Мої місця» → налаштування магазину): не перемикає вкладку, а відкриває своє
  const onSelectTab = (value) => {
    if (value === ACTION_ITEM) return setActionOpen(true)
    const item = tabs.find((t) => t.value === value)
    if (item?.onOpen) return item.onOpen()
    setTab(value)
  }
  const contentTabs = tabs.filter((t) => !t.onOpen)

  // Пошук налаштувань (ліва панель на ПК): за назвою вкладки і словами того, що всередині
  const [query, setQuery] = useState('')
  // набір у вікні (не в полі вкладки) — одразу в пошук налаштувань
  const searchRef = useRef(null)
  useTypeToFocus(searchRef, search)
  const needle = query.trim().toLocaleLowerCase('uk')
  const found = needle
    ? tabs.filter(({ label, keywords = [] }) =>
        [label, ...keywords].some((word) => word.toLocaleLowerCase('uk').includes(needle))
      )
    : tabs

  return (
    <Tabs
      orientation="vertical"
      value={tab}
      onValueChange={setTab}
      className="min-h-0 flex-1 flex-col gap-0 sm:min-h-96 sm:flex-row"
    >
      {/* Телефон: лише список розділів (по категоріях) замість лівої панелі; праворуч місце під × */}
      <div className={cn('surface-host flex shrink-0 flex-col gap-2 glass-window-side p-2 sm:hidden', !place && 'pr-14')}>
        {place && <PlaceHeading place={place} className="pr-12" />}
        <Select value={tab} onValueChange={onSelectTab}>
          <SelectTrigger
            aria-label="Розділ налаштувань"
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groups.map((group, index) => (
              <SelectGroup key={group.name ?? `group-${index}`}>
                {group.name && <SelectLabel className={`${GROUP_HEADING} ${index > 0 ? 'mt-2' : ''}`}>{group.name}</SelectLabel>}
                {group.tabs.map(({ value, label, icon: Icon, badge, danger }) => (
                  <SelectItem key={value} value={value}>
                    <Icon aria-hidden="true" className={danger ? 'text-destructive' : undefined} />
                    {label}
                    {badge}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
            {/* «Видалити …» — останнім, після лінії, червоним (як унизу панелі на ПК) */}
            {bottomAction && (
              <>
                <SelectSeparator />
                <SelectItem
                  value={ACTION_ITEM}
                  className="text-destructive focus:bg-destructive/10 focus:text-destructive dark:focus:bg-destructive/20"
                >
                  <ActionIcon aria-hidden="true" className="text-destructive" />
                  {bottomAction.props.label}
                </SelectItem>
              </>
            )}
          </SelectContent>
        </Select>
      </div>

      {/*
        ПК: ліва панель вікна — як головна ліва панель. Згори пошук (закріплений, не прокручується) →
        вкладки по категоріях (назви категорій великими літерами; прокручуються лише вони) → дія внизу
        (закріплена); 8px. Заголовка «Налаштування» немає — лише категорії; у вікна місця (place) над пошуком —
        чиє воно (значок, назва, «Мережа» / «Магазин · мережа «…»»), щоб вікна мережі й точки не плутати.
      */}
      <aside className="surface-host hidden min-h-0 shrink-0 flex-col gap-2 glass-window-side p-2 sm:flex sm:w-56">
        {place && <PlaceHeading place={place} />}
        <div className="relative shrink-0" hidden={!search}>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter — перший знайдений розділ; Esc — очистити пошук (а не закрити вікно)
              if (event.key === 'Enter' && found[0]) {
                event.preventDefault()
                onSelectTab(found[0].value)
              } else if (event.key === 'Escape' && query) {
                event.preventDefault()
                event.stopPropagation()
                setQuery('')
              }
            }}
            placeholder="Пошук"
            aria-label="Пошук налаштувань"
            autoComplete="off"
            spellCheck={false}
            className="pl-9"
          />
        </div>
        {/* поля 4px навколо списку — щоб рамку фокуса пункту не обрізало прокручування */}
        <div className="-mx-2 -my-1 min-h-0 flex-1 overflow-y-auto px-2 py-1">
          <TabsList
            aria-label="Розділи налаштувань"
            className="h-auto w-full flex-col items-stretch gap-1 rounded-none bg-transparent p-0"
          >
            {/* знайдені — видно, решта приховані (але лишаються вкладками); назва групи — над її
              пунктами (перша — 4px, наступні — 16px від попереднього пункту), без знайдених — прихована */}
            {groups.map((group, index) => {
              const visible = group.tabs.some((t) => found.includes(t))
              const firstVisible = groups.findIndex((g) => g.tabs.some((t) => found.includes(t)))
              return (
                <Fragment key={group.name ?? `group-${index}`}>
                  {group.name && visible && (
                    <div role="presentation" className={`${GROUP_HEADING} ${index === firstVisible ? '' : 'mt-2'}`}>
                      {group.name}
                    </div>
                  )}
                  {group.tabs.map(({ value, label, icon: Icon, badge, danger, onOpen }) =>
                    onOpen ? (
                      // перехід в інше вікно (налаштування магазину / мережі) — стрілка праворуч
                      <button key={value} type="button" className={cn(TAB_ITEM, 'whitespace-nowrap')} hidden={!found.some((t) => t.value === value)} onClick={onOpen}>
                        <Icon aria-hidden="true" />
                        <span className="flex-1 truncate text-left">{label}</span>
                        <ChevronRight aria-hidden="true" className="text-muted-foreground" />
                      </button>
                    ) : (
                      <TabsTrigger key={value} value={value} className={TAB_ITEM} hidden={!found.some((t) => t.value === value)}>
                        <Icon aria-hidden="true" className={danger ? 'text-destructive' : undefined} />
                        <span className="flex-1 truncate text-left">{label}</span>
                        {badge}
                      </TabsTrigger>
                    )
                  )}
                </Fragment>
              )
            })}
          </TabsList>
          {found.length === 0 && (
            <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
              Нічого не знайдено
            </p>
          )}
        </div>
        {/* «Вийти з акаунта» / «Видалити …» — окремо від вкладок: лінія на всю ширину панелі, 8px */}
        {action && <div className="shrink-0 pt-2">{action}</div>}
      </aside>

      {/* Права частина: верхня панель → вміст (прокручується лише він) → нижня панель */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <DialogHeader showCloseButton={false} className={cn('transition-shadow', edges.top && EDGE_TOP)}>
          <DialogTitle>
            <span className="sr-only">{titlePrefix}</span>
            {current.label}
          </DialogTitle>
        </DialogHeader>

        {/* Край → вміст 8px; кнопки вкладки (DialogFooter) переносяться в нижню панель */}
        <DialogSlots footer={footerSlot}>
          <div ref={setScroller} className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto [&>*:not([class*=min-h-0])]:shrink-0 px-6 pt-2 pb-6 [&:has(+*:not(:empty))]:pb-2">
            {contentTabs.map(({ value, content }) => (
              <TabsContent key={value} value={value} className="min-w-0 data-[state=active]:animate-fade">
                <Suspense fallback={<TabLoading />}>{content}</Suspense>
              </TabsContent>
            ))}
          </div>
          {footer}
        </DialogSlots>
        <div ref={setFooterSlot} className={cn('shrink-0 transition-shadow empty:hidden', edges.bottom && EDGE_BOTTOM)} />
      </div>
    </Tabs>
  )
}

/** Чиє вікно: квадрат 32px зі значком → назва (14px) і вид сірим (12px); 40px заввишки, як пункт. */
function PlaceHeading({ place, className }) {
  return (
    <div className={cn('flex min-h-10 shrink-0 items-center gap-2 px-1', className)}>
      <IconBox icon={place.icon} className="size-4 [&_svg]:size-4" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm leading-tight font-medium">{place.name}</span>
        <span className="truncate text-xs text-muted-foreground">{place.sub}</span>
      </span>
    </div>
  )
}

/**
 * Кількість на пункті вкладки (учасників, увімкнених правил) — просто число праворуч, сірим,
 * без кружечка й червоного (червоний кружечок — лише для того, що потребує уваги).
 */
export function TabBadge({ count, label }) {
  if (!count) return null
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label ?? count}</span>
    </span>
  )
}

/** Поки вкладка вантажиться (уперше): колесо по центру, 40px від верху. */
function TabLoading() {
  return (
    <div className="flex justify-center pt-10" role="status" aria-label="Завантажуємо">
      <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
    </div>
  )
}
