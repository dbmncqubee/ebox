import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ChevronRight, CircleAlert, Search, UserCog } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { CountBadge } from '@/components/count-badge'
import { NetworkCashTab, StoreCashCard } from '@/components/networks/cash-registers'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { LocationGeneralTab, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { NetworkGeneralTab } from '@/components/networks/network-general-tab'
import { NetworkDiscountsTab } from '@/components/networks/network-groups-tab'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkRoundingTab } from '@/components/networks/network-rounding-tab'
import { MoveToNewNetwork } from '@/components/networks/network-select'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { PointComputers, PointWorkers } from '@/components/networks/point-work'
import { SettingsHeader } from '@/components/networks/settings-header'
import { StaffHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAccountSettings } from '@/hooks/use-account-settings'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { useKep } from '@/hooks/use-kep'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { archiveLocation, can, canCreateIn, canNetwork, deleteLocation, deleteNetwork, locationTotal, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { prroOf, storeCashState } from '@/lib/prro'
import { networkPath, networksPath, peoplePath, pointsPath, settingsPath } from '@/lib/routes'
import { settingsMenuOf } from '@/lib/settings-menu'
import { settingsStatus } from '@/lib/settings-status'
import { smartMatch } from '@/lib/smart-search'
import { useAccessRequests } from '@/lib/staff'
import { cn } from '@/lib/utils'

/** Розділи мережі: key → { text — для чого сторінка, blocks: [{ title, text, content }] }. Люди, точки, журнал і архів — свої сторінки. */
const SECTIONS = {
  general: (network) => ({
    text: 'Так ваш бізнес називається в меню — для вас і працівників.',
    blocks: [
      { title: locationTotal(network) === 1 ? 'Назва й кількість точок' : 'Назва', content: <NetworkGeneralTab network={network} /> },
      { title: 'Видалити мережу', text: 'Зникнуть товари, залишки, працівники й усі налаштування. Повернути їх не можна.', content: <DeleteNetwork network={network} /> },
    ],
  }),
  hours: (network) => ({ text: 'Коли працівники можуть працювати. В інший час вони можуть лише переглядати.', blocks: [{ title: 'Спільний графік', content: <StaffHoursSection network={network} /> }] }),
  cash: (network) => ({
    text: 'Каси беремо з кабінету податкової за вашим ключем КЕП. У кожного магазину має бути хоча б одна.',
    blocks: [{ title: 'Каси магазинів', content: <NetworkCashTab network={network} /> }],
  }),
  discounts: (network) => ({
    text: 'Скільки може знизити продавець і що отримує покупець.',
    blocks: [
      canNetwork(network, 'productGroups') && { title: 'Знижки', text: 'Для окремої групи товарів — «Товари», кнопка «Групи».', content: <NetworkDiscountsTab network={network} /> },
      canNetwork(network, 'bonuses') && { title: 'Бонуси', text: 'Покупець збирає бонуси за чеки й платить ними: 1 бонус = 1 ₴.', content: <NetworkBonusTab network={network} /> },
    ],
  }),
  currencies: (network) => ({
    text: soloOf(network)?.kind === 'warehouses' ? 'Якщо закуповуєте не лише в гривні.' : 'Якщо закуповуєте чи ставите ціни не лише в гривні, і як округлювати суми.',
    blocks: [
      { title: 'Валюти', text: 'Ціну в іншій валюті програма сама переведе в гривні за курсом.', content: <NetworkCurrenciesSection network={network} /> },
      soloOf(network)?.kind !== 'warehouses' && { title: 'Заокруглення', content: <NetworkRoundingTab network={network} /> },
    ],
  }),
  print: (network) => ({
    text: 'Як виглядають етикетки з цінами й чеки — в усіх магазинах однаково. Принтер вибирають у «Моїх налаштуваннях».',
    blocks: [{ title: 'Шаблони', content: <NetworkPrintTab network={network} /> }],
  }),
}

/**
 * Налаштування мережі — сторінками на всю ширину, згори вниз (рішення власника 2026-11-25: має зрозуміти будь-хто, і 18, і 50 років;
 * DESIGN.md «Налаштування мережі»): «Усі налаштування» — що є і що зараз увімкнено; розділ — назва, одне речення, рядки.
 * Кнопки «Зберегти» немає ніде: усе зберігається одразу, внизу — «Збережено». Текст 16, пояснення 14.
 */
export function SettingsPage() {
  const { networkId, section, kind, itemId } = useParams()
  const network = useNetwork(networkId)
  const groups = settingsMenuOf(network)
  const items = groups.flatMap((g) => g.items)
  const point = network && (kind === 'stores' || kind === 'warehouses') ? network[kind].find((x) => x.id === itemId) : null
  const current = point ? (items.find((x) => x.key === 'points' || x.key === 'point') ?? null) : section && SECTIONS[section] ? (items.find((x) => x.key === section) ?? null) : null
  const title = current ? (point && current.key === 'points' ? point.name : current.label) : 'Налаштування мережі'
  const key = point ? `${kind}:${itemId}` : section
  useSavedNotice(network)

  useEffect(() => {
    if (network) document.title = `${title} · ${network.name} — EBox`
  }, [network, title])
  // інший розділ — з початку сторінки
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [key])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!items.length) return <Navigate to={networkPath(network.id)} replace />
  if (!current) {
    if (section || kind || items.length === 1) return <Navigate to={items.length === 1 ? items[0].to : settingsPath(network.id)} replace />
    return <SettingsHome network={network} groups={groups} />
  }
  const { text, blocks: all } = point ? pointSections(network, kind, point) : SECTIONS[section](network)
  const blocks = all.filter(Boolean)
  return (
    <div className={cn(PAGE, blocks.length === 1 ? 'gap-4' : 'gap-6')}>
      <SettingsHeader network={network} title={title} text={text} parent={point && current.key === 'points' ? { to: pointsPath(network.id), label: current.label } : null} />
      <div key={`${network.id}:${key}`} className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-gs-a400 [&>*+*]:pt-6">
        {blocks.map((b) => (
          <Block key={b.title} title={b.title} text={b.text} single={blocks.length === 1}>
            {b.content}
          </Block>
        ))}
      </div>
    </div>
  )
}

/** Текст налаштувань більший, ніж у таблицях: назва рядка 16, пояснення 14 — щоб читалось у будь-якому віці. */
const PAGE = 'flex w-full flex-col [--text-sm:1rem] [--text-xs:0.875rem]'

/** «Збережено», щойно щось змінили на сторінці: мережа змінилась одразу після дії людини (не синхронізацією). */
function useSavedNotice(network) {
  const touched = useRef(0)
  const before = useRef({ id: null, text: '' })
  useEffect(() => {
    const mark = () => {
      touched.current = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'focusout']
    events.forEach((e) => window.addEventListener(e, mark, true))
    return () => events.forEach((e) => window.removeEventListener(e, mark, true))
  }, [])
  const id = network?.id ?? null
  const text = network ? JSON.stringify(network) : ''
  useEffect(() => {
    const last = before.current
    before.current = { id, text }
    if (id && last.id === id && last.text !== text && Date.now() - touched.current < 2500) showNotice({ title: 'Збережено' })
  }, [id, text])
}

/* ---------- «Усі налаштування» ---------- */

const ROW = 'flex min-h-16 w-full items-center gap-3 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue'

/**
 * Перша сторінка налаштувань: пошук звичайними словами → «Потребує уваги» (з кнопкою, що зробити) → усі розділи групами: назва, а під нею —
 * що зараз увімкнено. Унизу — куди йти по своє: «Мої налаштування».
 */
function SettingsHome({ network, groups }) {
  const unread = useJournalUnread(canSeeJournal(network))
  const openAccountSettings = useAccountSettings()
  const [query, setQuery] = useState('')
  const roomy = useMediaQuery('(min-width: 1280px)')
  const words = query.trim()
  const shown = words ? groups.map((g) => ({ ...g, items: g.items.filter((x) => smartMatch(words, [x.label, x.hint, x.words, g.title])) })).filter((g) => g.items.length) : groups
  const mine = !words || smartMatch(words, MINE)
  return (
    <div className={cn(PAGE, 'gap-6')}>
      <header className="flex flex-col gap-1">
        <h1 className="flex min-h-9 items-center text-2xl leading-tight font-semibold tracking-tight">Налаштування мережі</h1>
        <p className="text-sm text-muted-foreground">{roomy ? 'Натисніть розділ. Зміни зберігаються самі.' : `${network.name}. Зміни зберігаються самі.`}</p>
      </header>
      {/* шукає одразу, без Enter */}
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 z-10 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Що змінити? Наприклад: знижка, термінал, графік" aria-label="Пошук налаштувань" autoComplete="off" className="h-11 pl-10" />
      </div>
      {!words && <Attention network={network} />}
      {shown.length === 0 && !mine && <p className="py-6 text-center text-sm text-muted-foreground">Такого налаштування немає. Спробуйте інше слово.</p>}
      {/* дві колонки, кожна — згори вниз */}
      <div className="gap-x-10 md:columns-2 [&>*]:mb-6 [&>*]:break-inside-avoid">
        {shown.map((group) => (
          <nav key={group.title} aria-label={group.title} className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{group.title}</h2>
            <ul className="-mx-3 flex flex-col">
              {group.items.map((item) => (
                <li key={item.key}>
                  <Link to={item.to} className={ROW}>
                    <item.icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium">{item.label}</span>
                      <span className="truncate text-xs text-muted-foreground">{(!words && settingsStatus(network, item.key)) || item.hint}</span>
                    </span>
                    <CountBadge count={item.badge === 'journal' ? unread : (item.warn ?? 0)} />
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        {mine && (
          <section aria-label="Лише для вас" className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">Лише для вас</h2>
            <div className="-mx-3">
              <button type="button" aria-haspopup="dialog" className={ROW} onClick={() => openAccountSettings()}>
                <UserCog aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">Мої налаштування</span>
                  <span className="truncate text-xs text-muted-foreground">Профіль, пароль, ключ КЕП, тема, звук, принтер</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

const MINE = ['Мої налаштування', 'профіль пароль пін ключ кеп підпис тема темна світла звук принтер друкувати запуск трей оновлення вигляд']

/** «Потребує уваги»: чого бракує, щоб працювати, — і одна кнопка, яка веде, куди треба. Усе гаразд — блоку немає. */
function Attention({ network }) {
  const openAccountSettings = useAccountSettings()
  const kep = useKep()
  const requests = useAccessRequests()
  const owner = Boolean(network.access?.isOwner)
  const noCash = canNetwork(network, 'cash') ? network.stores.filter((s) => storeCashState(network, s.id) === 'none') : []
  const asking = owner ? requests.filter((r) => network.memberIds?.includes(r.staffId)) : []
  const list = [
    owner && locationTotal(network) === 0 && { key: 'points', text: 'У мережі ще немає жодного магазину чи складу', to: pointsPath(network.id), label: 'Додати' },
    owner && network.stores.length > 0 && !kep && { key: 'kep', text: 'Немає ключа КЕП — без нього чеки не потраплять у податкову', onClick: () => openAccountSettings('kep'), label: 'Завантажити ключ' },
    noCash.length > 0 && { key: 'cash', text: noCash.length === 1 ? `Магазин «${noCash[0].name}» без каси` : `Без каси: ${noCash.map((s) => `«${s.name}»`).join(', ')}`, to: settingsPath(network.id, 'cash'), label: 'Підключити касу' },
    asking.length > 0 && { key: 'people', text: asking.length === 1 ? 'Працівник просить дозволу' : `Просять дозволу: ${asking.length}`, to: peoplePath(network.id), label: 'Переглянути' },
  ].filter(Boolean)
  if (!list.length) return null
  return (
    <section aria-label="Потребує уваги" className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">Потребує уваги</h2>
      <ul className="flex flex-col divide-y divide-gs-a400 border-y border-gs-a400">
        {list.map((x) => (
          <li key={x.key} className="flex flex-wrap items-center gap-3 py-3">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="min-w-48 flex-1 text-sm">{x.text}</span>
            {x.to ? (
              <Button asChild className="max-sm:w-full">
                <Link to={x.to}>{x.label}</Link>
              </Button>
            ) : (
              <Button type="button" className="max-sm:w-full" aria-haspopup="dialog" onClick={x.onClick}>
                {x.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ---------- розділ ---------- */

/** Блок сторінки згори вниз: назва 16/600 → пояснення → вміст (single — без назви: вона вже вгорі сторінки). */
function Block({ title, text, single, children }) {
  return (
    // останній список блока — без лінії знизу: блоки вже розділяє сторінка
    <section
      aria-label={title}
      className="@container flex min-w-0 flex-col gap-3 [&>*>:is([data-list-box],[data-block]):last-child]:shadow-none! [&>:is([data-list-box],[data-block]):last-child]:shadow-none!"
    >
      {(!single || text) && (
        <div className="flex flex-col gap-1">
          {!single && <h2 className="text-lg font-semibold">{title}</h2>}
          {text && <p className="text-sm text-muted-foreground">{text}</p>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Магазин чи склад: усе на одній сторінці. */
function pointSections(network, kind, item) {
  const isStore = kind === 'stores'
  const other = isStore ? 'warehouses' : 'stores'
  const config = isStore ? STORE : WAREHOUSE
  const solo = soloOf(network)
  const canEdit = can(network, item.id, 'editLocation')
  return {
    text: solo ? (isStore ? 'Так магазин називається в меню, чеках і документах.' : 'Так склад називається в меню й документах.') : isStore ? 'Усе про цей магазин.' : 'Усе про цей склад.',
    blocks: [
      {
        title: 'Назва й адреса',
        content: <LocationGeneralTab config={config} network={network} item={item} readOnly={!canEdit} />,
      },
      isStore && !solo && { title: 'Сьогодні працюють', content: <PointWorkers network={network} store={item} /> },
      !solo && canNetwork(network, 'members') && { title: 'Працівники', text: isStore ? 'Хто має доступ до цього магазину.' : 'Хто має доступ до цього складу.', content: <PlacePeopleTab network={network} item={item} /> },
      // каси окремого магазину — на сторінці «Каси й термінали»
      isStore &&
        !solo &&
        canNetwork(network, 'cash') && {
          title: 'Каси й термінали',
          content: prroOf(network) ? (
            <StoreCashCard network={network} store={item} canManage terminals />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-48 flex-1 text-sm text-muted-foreground">Каси ще не отримано з податкової.</p>
              <Button asChild>
                <Link to={settingsPath(network.id, 'cash')}>Підключити касу</Link>
              </Button>
            </div>
          ),
        },
      isStore &&
        !solo && {
          title: 'Комп’ютери магазину',
          text: 'З прив’язаного комп’ютера продають лише в цьому магазині. А телефони продавців за ним бачать, чи вони в мережі магазину.',
          content: <PointComputers network={network} store={item} />,
        },
      // зв’язувати нема з чим і створити не можна — блоку немає
      canEdit &&
        !solo &&
        (network[other].length > 0 || canCreateIn(network, other)) && {
          title: isStore ? 'Склади, що постачають' : 'Магазини, які постачає',
          text: isStore ? 'Звідки товар переміщують у цей магазин.' : 'Куди звідси переміщують товар.',
          content: <LinkedLocationsTab network={network} kind={kind} item={item} />,
        },
      !solo &&
        network.access?.isOwner &&
        locationTotal(network) > 1 && {
          title: 'Винести в нову мережу',
          text: `${isStore ? 'Магазин' : 'Склад'} стане окремим бізнесом зі своїм меню й налаштуваннями.`,
          content: <MoveToNewNetwork network={network} kind={kind} item={item} />,
        },
      !solo &&
        can(network, item.id, 'deleteLocation') && {
          title: config.deleteLabel,
          text: 'Можна закрити на час: у «Архіві» залишаться залишки, чеки й документи, і точку можна буде відновити.',
          content: <DeletePoint network={network} kind={kind} item={item} config={config} />,
        },
    ],
  }
}

function DeletePoint({ network, kind, item, config }) {
  const navigate = useNavigate()
  return (
    <div className="flex">
      <ConfirmDeleteButton
        label={config.deleteLabel}
        title={config.deleteTitle(item)}
        description={config.deleteHint}
        confirmText={item.name}
        errorMessage={config.deleteError}
        onDelete={() => deleteLocation(network.id, kind, item.id)}
        onArchive={() => archiveLocation(network.id, kind, item.id)}
        archiveHint={config.archiveHint}
        onDeleted={() => navigate(pointsPath(network.id), { replace: true })}
      />
    </div>
  )
}

/** «Видалити мережу» (власник); один магазин / склад — можна й у архів. */
function DeleteNetwork({ network }) {
  const navigate = useNavigate()
  const solo = soloOf(network)
  const parts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS), (network.memberIds?.length ?? 0) > 0 && 'працівників'].filter(Boolean)
  return (
    <div className="flex">
      <ConfirmDeleteButton
        label="Видалити мережу"
        title={`Видалити мережу «${network.name}»?`}
        description={`${parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}. ` : ''}Цю дію не можна скасувати.`}
        confirmText={network.name}
        errorMessage="Не вдалося видалити мережу. Спробуйте ще раз."
        onDelete={() => deleteNetwork(network.id)}
        onArchive={solo ? () => archiveLocation(network.id, solo.kind, solo.item.id) : undefined}
        archiveHint={solo ? (solo.kind === 'stores' ? STORE : WAREHOUSE).archiveHint : undefined}
        onDeleted={() => navigate(networksPath(), { replace: true })}
      />
    </div>
  )
}
