import { cloneElement, Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Loader2, Trash2 } from 'lucide-react'
import { NAV_ITEM, NAV_ITEM_IDLE } from '@/components/nav-item'
import { IconBox } from '@/components/list-box'
import { SearchBox } from '@/components/search-box'
import { Breadcrumbs } from '@/components/breadcrumbs'
import { SettingsCrumbsContext, useClearDialogSub } from '@/components/summary'

import { useTypeToFocus } from '@/hooks/use-type-to-focus'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogSlots,
  DialogTitle,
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
 * высота 40px, px-2, иконка → текст 8px (gap-2), скругление rounded-md (12; кут вікна 20 = 12 + поле 8),
 * наведение — підкладка кнопки, активний пункт — об’ємний, як кнопка (як у лівій панелі, 2026-11-20).
 */
/** Пункт «Видалити …» у списку вкладок на телефоні — не вкладка, а відкриває підтвердження. */
const ACTION_ITEM = '__action'

/**
 * Назва групи вкладок над її пунктами («ОБЛІКОВИЙ ЗАПИС», «ПРОГРАМА») — точно як назва групи в головній лівій панелі
 * (app-menu.jsx GROUP_TITLE): великі літери, 11px, жирна, сіра, урівень зі значками пунктів (DESIGN.md «Одна будова налаштувань»).
 */
const GROUP_HEADING = 'flex h-8 shrink-0 items-end px-3.5 pb-1 text-2xs font-bold tracking-wider text-muted-foreground uppercase'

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
  // вибрана — як у лівій панелі: «пігулка» кольору акценту (2026-12-04)
  'flex-none justify-start border-0 shadow-none data-[state=active]:bg-gs-accent data-[state=active]:font-semibold data-[state=active]:text-gs-accent-fg data-[state=active]:[&_svg]:text-gs-accent-fg dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-gs-accent'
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
      {/* bare: каркас будує SettingsLayout; × — у правому верхньому куті вікна.
          Розмір вікна на ПК — ОДИН для всіх вкладок (1024 × 768px, не більше за екран): вікно не «стрибає», коли перемикаєш вкладки;
          1024 — щоб біля колонки полів 360px лишалось місце назві й поясненню в один-два рядки (DESIGN.md «Одна будова налаштувань») */}
      <DialogContent bare showCloseButton className="sm:h-[min(48rem,calc(100dvh-2rem))] sm:max-w-5xl">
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
  // підсторінка вкладки (?section) — лише поки відкрита ця вкладка й вікно
  const clearSub = useClearDialogSub()
  const setTabOnly = onTabChange ?? setInnerTab
  const setTab = (value) => {
    clearSub()
    setTabOnly(value)
  }
  // і при відкритті вікна: «Назад» браузера після закриття міг повернути ?section — вікно завжди відкривається зі зведення
  useEffect(() => {
    clearSub()
    return clearSub
  }, [clearSub])
  const current = tabs.find((t) => t.value === tab && !t.onOpen) ?? tabs.find((t) => !t.onOpen)
  const groups = groupTabs(tabs)

  // Действие внизу панели (ConfirmDeleteButton) — одно на ПК и телефон: на ПК его открывает
  // кнопка в самом низу левой панели, на телефоне — последний красный пункт списка вкладок.
  const [actionOpen, setActionOpen] = useState(false)
  // місце для нижньої панелі з кнопками вкладки
  const [footerSlot, setFooterSlot] = useState(null)
  // лінія під назвою / над кнопками — коли вміст прокручено під них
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
  const [crumbs, setCrumbs] = useState(null)
  const crumbsCtx = useMemo(() => ({ label: current.label, setCrumbs }), [current.label])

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
      <div className={cn('surface-host flex shrink-0 flex-col gap-3 glass-window-side p-3 sm:hidden', !place && 'pr-16')}>
        {place && <PlaceHeading place={place} className="pr-12" />}
        <Select value={tab} onValueChange={onSelectTab}>
          <SelectTrigger
            bare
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
      <aside className="surface-host glass-window-side hidden min-h-0 shrink-0 flex-col gap-3 border-e border-gs-line p-3 sm:flex sm:w-60">
        {place && <PlaceHeading place={place} />}
        <SearchBox
          ref={searchRef}
          className="shrink-0"
          hidden={!search}
          value={query}
          onChange={setQuery}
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
          label="Пошук налаштувань"
        />
        {/* поля 4px навколо списку — щоб рамку фокуса пункту не обрізало прокручування */}
        <div className="-mx-2 -my-1 min-h-0 flex-1 overflow-y-auto px-2 py-1">
          <TabsList
            aria-label="Розділи налаштувань"
            className="h-auto w-full flex-col items-stretch gap-3 rounded-none border-0 bg-transparent p-0"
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
        {/* кнопка — своя (ConfirmDeleteButton під керуванням вікна кнопки не малює), червона, як пункт панелі; вікно підтвердження — action */}
        {action && (
          <div className="shrink-0">
            <button type="button" aria-haspopup="dialog" className={cn(TAB_ITEM, 'text-destructive hover:text-destructive [&_svg]:text-destructive')} onClick={() => setActionOpen(true)}>
              <ActionIcon aria-hidden="true" />
              <span className="flex-1 truncate text-left">{bottomAction.props.label}</span>
            </button>
            {action}
          </div>
        )}
      </aside>

      {/* Права частина: верхня панель → вміст (прокручується лише він) → нижня панель */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* на телефоні назву вкладки вже показує список розділів угорі — вдруге не пишемо (лишається для диктора) */}
        <DialogHeader showCloseButton={false} className="max-sm:sr-only">
          {crumbs ? (
            <>
              <DialogTitle className="sr-only">
                {titlePrefix}
                {crumbs.map((c) => c.label).join(' › ')}
              </DialogTitle>
              {/* підсторінка вкладки (components/summary): шлях «Профіль › Особисті дані» — на місці назви, текст першого кроку рівно з краєм */}
              <Breadcrumbs items={crumbs} className="-my-0.5" />
            </>
          ) : (
            <DialogTitle>
              <span className="sr-only">{titlePrefix}</span>
              {current.label}
            </DialogTitle>
          )}
        </DialogHeader>

        {/* Край → вміст 12px; кнопки вкладки (DialogFooter) переносяться в нижню панель.
            Де смуга прокрутки займає місце (миша: ПК, програма для Windows), її 10px зарезервовані завжди — картки однієї ширини на всіх вкладках, є прокрутка чи ні:
            праворуч 2px поля + 10px смуги = ті самі 12px, що й ліворуч */}
        <DialogSlots footer={footerSlot}>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [&>*:not([class*=min-h-0])]:shrink-0 p-3 pointer-fine:pr-0.5 pointer-fine:[scrollbar-gutter:stable] has-[+div:not(:empty)]:-mb-1 has-[+div:not(:empty)]:pb-1">
            <SettingsCrumbsContext.Provider value={crumbsCtx}>
              {contentTabs.map(({ value, content }) => (
                <TabsContent key={value} value={value} className="min-w-0 data-[state=active]:animate-fade">
                  <Suspense fallback={<TabLoading />}>{content}</Suspense>
                </TabsContent>
              ))}
            </SettingsCrumbsContext.Provider>
          </div>
          {footer}
        </DialogSlots>
        <div ref={setFooterSlot} className="shrink-0 empty:hidden" />
      </div>
    </Tabs>
  )
}

/** Чиє вікно: квадрат 32px зі значком → назва (14px) і вид сірим (12px); 40px заввишки, як пункт. */
function PlaceHeading({ place, className }) {
  return (
    <div className={cn('flex min-h-9 shrink-0 items-center gap-2 px-1', className)}>
      <IconBox icon={place.icon} className="size-4 [&_svg]:size-4" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm leading-tight font-medium">{place.name}</span>
        <span className="truncate text-xs text-muted-foreground">{place.sub}</span>
      </span>
    </div>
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
